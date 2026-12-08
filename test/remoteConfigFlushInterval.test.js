import {
  EVENTS_PATH,
  inEffect,
  received,
  requestsBesidesRemoteConfig,
  sleep,
  startLoggingSdk,
  tap,
  waitForLog,
} from "./support/testSdk";

/**
 * Starts a session with one tracked event and resolves with how long it took
 * for the flush timer to send them.
 */
async function timeToFlush({ sdk, server }, { timeoutMs = 2000 } = {}) {
  const already = server.requestsTo("POST", EVENTS_PATH).length;
  const scheduledAt = Date.now();
  sdk.track("checkout_screen", tap("pay"));
  const requests = await server.waitForRequests("POST", EVENTS_PATH, {
    count: already + 1,
    timeoutMs,
  });
  return requests[already].time - scheduledAt;
}

describe("a flush interval set in the Remote Config", () => {
  test("is used in preference to the Option, although the setter would refuse it", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, flush_interval_ms: 1000 } },
    });
    started.sdk.setFlushInterval(5000);
    await waitForLog(started.logs, received(3));

    const waited = await timeToFlush(started);

    expect(waited).toBeGreaterThanOrEqual(950);
    expect(waited).toBeLessThan(1900);
    expect(started.logs).toContain(
      inEffect(3, "500ms (default)", "500 events (default)", {
        flushInterval: "1000ms (Remote Config)",
      })
    );
  });

  test("is used in preference to the default", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, flush_interval_ms: 1200 } },
    });
    await waitForLog(started.logs, received(3));

    const waited = await timeToFlush(started);

    expect(waited).toBeGreaterThanOrEqual(1150);
    expect(waited).toBeLessThan(2000);
  });

  test("above what the setter accepts is obeyed", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, flush_interval_ms: 61000 } },
    });
    sdk.setFlushInterval(5000);
    await waitForLog(logs, received(3));

    sdk.track("checkout_screen", tap("pay"));
    await sleep(5500); // the Option's interval has passed

    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    expect(logs).toContain(
      inEffect(3, "500ms (default)", "500 events (default)", {
        flushInterval: "61000ms (Remote Config)",
      })
    );
  }, 10000);

  test("that arrives mid-session leaves the running timer to fire and applies from the next one", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { delayMs: 300, body: { version: 3, flush_interval_ms: 1000 } },
      remoteConfigTimeoutMs: 2000,
    });
    const { sdk, server, logs } = started;
    sdk.setFlushInterval(5000);

    const scheduledAt = Date.now();
    sdk.track("checkout_screen", tap("pay")); // schedules the timer at 5000 ms
    await waitForLog(logs, received(3));
    sdk.track("checkout_screen", tap("cancel")); // a timer is running: none is scheduled

    await sleep(2000); // the remote interval has passed twice
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    const [first] = await server.waitForRequests("POST", EVENTS_PATH, { timeoutMs: 4000 });
    expect(first.time - scheduledAt).toBeGreaterThanOrEqual(4900);

    const waited = await timeToFlush(started);
    expect(waited).toBeGreaterThanOrEqual(950);
    expect(waited).toBeLessThan(1900);
  }, 10000);

  test("missing leaves the Option in effect for the flush interval only", async () => {
    const { logs, sdk } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    sdk.setFlushInterval(7000);

    await waitForLog(logs, received(3));

    expect(logs).toContain(
      inEffect(3, "200ms (Remote Config)", "500 events (default)", {
        flushInterval: "7000ms (Option)",
      })
    );
  });
});

describe("a received flush interval outside 1000 to 300000", () => {
  test.each([
    [1000, "1000ms"], // the lower limit, unchanged
    [999, "1000ms"], // one below it, clamped
    [0, "1000ms"],
    [-5, "1000ms"],
    [300000, "300000ms"], // the upper limit, unchanged
    [300001, "300000ms"], // one above it, clamped
    [1e21, "300000ms"],
  ])("flush_interval_ms %p is used as %s", async (sent, used) => {
    const { logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 1, flush_interval_ms: sent } },
    });

    await waitForLog(logs, received(1));

    expect(logs).toContain(
      inEffect(1, "500ms (default)", "500 events (default)", {
        flushInterval: `${used} (Remote Config)`,
      })
    );
  });

  test("a clamped flush interval is what the flush timer waits", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 1, flush_interval_ms: 5 } },
    });
    await waitForLog(started.logs, received(1));

    const waited = await timeToFlush(started);

    expect(waited).toBeGreaterThanOrEqual(950);
  });
});

describe("a received flush interval that is not a whole number", () => {
  test.each([
    ["a number that is not whole", "2000.5"],
    ["a number given as a string", '"2000"'],
    ["true", "true"],
    ["null", "null"],
    ["a list", "[2000]"],
  ])("%s is ignored for that field and the rest is applied", async (_, written) => {
    const { sdk, logs } = await startLoggingSdk({
      remoteConfig: {
        rawBody: `{"version": 4, "flush_interval_ms": ${written}, "max_buffer_size": 20}`,
      },
    });
    sdk.setFlushInterval(7000);

    await waitForLog(logs, received(4));

    expect(logs).toContain(
      inEffect(4, "500ms (default)", "20 events (Remote Config)", {
        flushInterval: "7000ms (Option)",
      })
    );
  });

  test("a whole number written as 2000.0 is accepted", async () => {
    const { logs } = await startLoggingSdk({
      remoteConfig: { rawBody: '{"version": 4, "flush_interval_ms": 2000.0}' },
    });

    await waitForLog(logs, received(4));

    expect(logs).toContain(
      inEffect(4, "500ms (default)", "500 events (default)", {
        flushInterval: "2000ms (Remote Config)",
      })
    );
  });
});

test("before the Remote Config has arrived, the flush interval follows the Option", async () => {
  const { sdk, logs } = await startLoggingSdk({ remoteConfig: { hold: true } });
  sdk.setFlushInterval(7000);

  sdk.setMaxBufferSize(40);

  expect(logs).toEqual([
    inEffect(0, "500ms (default)", "40 events (Option)", {
      flushInterval: "7000ms (Option)",
    }),
  ]);
});
