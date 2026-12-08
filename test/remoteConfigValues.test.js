import {
  EVENTS_PATH,
  REMOTE_CONFIG_PATH,
  inEffect,
  predictPath,
  received,
  requestsBesidesRemoteConfig,
  sleep,
  startLoggingSdk,
  startSdk,
  tap,
  waitForLog,
} from "./support/testSdk";

const MODEL = "checkout-model";

/** Starts a session whose prediction requests are never answered. */
function startUnansweredPredictions({ sdk, server }) {
  sdk.calculateLatency(false);
  sdk.start("checkout_screen");
  server.respondTo("POST", predictPath(MODEL), { hold: true });
}

/** How long `predict` took to give up, and what it returned. */
async function timePredict(sdk) {
  const askedAt = Date.now();
  const result = await sdk.predict(MODEL);
  return { result, waited: Date.now() - askedAt };
}

/** Tracks events until `count` are buffered; the session start is the 1st. */
function bufferEvents(sdk, count) {
  sdk.start("checkout_screen");
  for (let i = 1; i < count; i++) {
    sdk.track("checkout_screen", tap(`button_${i}`));
  }
}

describe("a value set in the Remote Config", () => {
  test("is used for the predict timeout in preference to the Option", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    const { sdk, logs } = started;
    startUnansweredPredictions(started);
    sdk.setPredictTimeout(1000);
    await waitForLog(logs, received(3));

    const { result, waited } = await timePredict(sdk);

    expect(result).toEqual({
      success: false,
      status: "timeout",
      message: "Request timed out after 200ms",
    });
    expect(waited).toBeGreaterThanOrEqual(190);
    expect(waited).toBeLessThan(450);
  });

  test("is used for the predict timeout in preference to the default", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    startUnansweredPredictions(started);
    await waitForLog(started.logs, received(3));

    const { result } = await timePredict(started.sdk);

    expect(result.message).toBe("Request timed out after 200ms");
  });

  test("is used for the max buffer size in preference to the Option", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, max_buffer_size: 20 } },
    });
    sdk.setMaxBufferSize(50);
    await waitForLog(logs, received(3));

    bufferEvents(sdk, 19);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    sdk.track("checkout_screen", tap("the_20th"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(20);
  });

  test("is used for the max buffer size in preference to the default", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, max_buffer_size: 20 } },
    });
    await waitForLog(logs, received(3));

    bufferEvents(sdk, 20);

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(20);
  });

  test("stays in effect when the Option is set after it arrived", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    startUnansweredPredictions(started);
    await waitForLog(started.logs, received(3));

    started.sdk.setPredictTimeout(1000);
    const { result } = await timePredict(started.sdk);

    expect(result.message).toBe("Request timed out after 200ms");
  });
});

describe("a value missing from the Remote Config", () => {
  test("leaves the Option in effect for the max buffer size only", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    const { sdk, server, logs } = started;
    sdk.setMaxBufferSize(20);
    sdk.setPredictTimeout(1000);
    await waitForLog(logs, received(3));

    bufferEvents(sdk, 20);
    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(20);

    server.respondTo("POST", predictPath(MODEL), { hold: true });
    sdk.calculateLatency(false);
    expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 200ms");
  });

  test("leaves the Option in effect for the predict timeout only", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 3, max_buffer_size: 20 } },
    });
    const { sdk, server, logs } = started;
    sdk.setPredictTimeout(200);
    sdk.setMaxBufferSize(50);
    await waitForLog(logs, received(3));

    bufferEvents(sdk, 20);
    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(20);

    server.respondTo("POST", predictPath(MODEL), { hold: true });
    sdk.calculateLatency(false);
    expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 200ms");
  });

  test("leaves the defaults in effect when nothing is set anywhere", async () => {
    const { logs } = await startLoggingSdk({ remoteConfig: { body: { version: 0 } } });

    await waitForLog(logs, received(0));

    expect(logs).toEqual([
      received(0),
      inEffect(0, "500ms (default)", "500 events (default)"),
    ]);
  });
});

describe("a received value outside its range", () => {
  test.each([
    [100, "100ms"], // the lower limit, unchanged
    [99, "100ms"], // one below it, clamped
    [-1, "100ms"],
    [0, "100ms"],
    [5000, "5000ms"], // the upper limit, unchanged
    [5001, "5000ms"], // one above it, clamped
    [1e21, "5000ms"],
  ])("predict_timeout_ms %p is used as %s", async (sent, used) => {
    const { logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 1, predict_timeout_ms: sent } },
    });

    await waitForLog(logs, received(1));

    expect(logs).toContain(inEffect(1, `${used} (Remote Config)`, "500 events (default)"));
  });

  test.each([
    [10, "10 events"], // the lower limit, unchanged
    [9, "10 events"], // one below it, clamped
    [-1, "10 events"],
    [5000, "5000 events"], // the upper limit, unchanged
    [5001, "5000 events"], // one above it, clamped
  ])("max_buffer_size %p is used as %s", async (sent, used) => {
    const { logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 1, max_buffer_size: sent } },
    });

    await waitForLog(logs, received(1));

    expect(logs).toContain(inEffect(1, "500ms (default)", `${used} (Remote Config)`));
  });

  test("a clamped predict timeout is what predict waits", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { body: { version: 1, predict_timeout_ms: 5 } },
    });
    startUnansweredPredictions(started);
    await waitForLog(started.logs, received(1));

    const { result, waited } = await timePredict(started.sdk);

    expect(result.message).toBe("Request timed out after 100ms");
    expect(waited).toBeGreaterThanOrEqual(90);
  });

  test("a clamped max buffer size is where a flush is forced", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 1, max_buffer_size: 2 } },
    });
    await waitForLog(logs, received(1));

    bufferEvents(sdk, 9);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    sdk.track("checkout_screen", tap("the_10th"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(10);
  });
});

describe("a received value of the wrong type", () => {
  test.each([
    ["a number that is not whole", "700.5"],
    ["a number given as a string", '"700"'],
    ["true", "true"],
    ["false", "false"],
    ["null", "null"],
    ["a list", "[700]"],
    ["an object", "{}"],
  ])("%s is ignored for that field and the rest is applied", async (_, written) => {
    const { sdk, logs } = await startLoggingSdk({
      remoteConfig: {
        rawBody: `{"version": 4, "predict_timeout_ms": ${written}, "max_buffer_size": 20}`,
      },
    });
    sdk.setPredictTimeout(300);

    await waitForLog(logs, received(4));

    expect(logs).toContain(inEffect(4, "300ms (Option)", "20 events (Remote Config)"));
  });

  test.each(["20.5", '"20"', "true"])(
    "max_buffer_size %s is ignored and the predict timeout is applied",
    async (written) => {
      const { logs } = await startLoggingSdk({
        remoteConfig: {
          rawBody: `{"version": 4, "predict_timeout_ms": 700, "max_buffer_size": ${written}}`,
        },
      });

      await waitForLog(logs, received(4));

      expect(logs).toContain(inEffect(4, "700ms (Remote Config)", "500 events (default)"));
    }
  );

  test("a whole number written as 700.0 is accepted", async () => {
    const { logs } = await startLoggingSdk({
      remoteConfig: {
        rawBody: '{"version": 4, "predict_timeout_ms": 700.0, "max_buffer_size": 20.0}',
      },
    });

    await waitForLog(logs, received(4));

    expect(logs).toContain(inEffect(4, "700ms (Remote Config)", "20 events (Remote Config)"));
  });
});

test("a flush interval, logging and latency tracking set together in one Remote Config are each in effect in preference to the Option", async () => {
  const { sdk, logs } = await startSdk({
    remoteConfig: {
      body: {
        version: 9,
        flush_interval_ms: 2000,
        logging_enabled: true,
        latency_tracking_enabled: false,
      },
    },
  });
  sdk.setFlushInterval(7000);
  sdk.calculateLatency(true);

  await waitForLog(logs, received(9));

  expect(logs).toEqual([
    received(9),
    inEffect(9, "500ms (default)", "500 events (default)", {
      flushInterval: "2000ms (Remote Config)",
      logging: "on (Remote Config)",
      latencyTracking: "off (Remote Config)",
    }),
  ]);
});

test("unknown fields in the Remote Config are ignored", async () => {
  const { logs } = await startLoggingSdk({
    remoteConfig: {
      body: {
        version: 2,
        predict_timeout_ms: 700,
        event_service_url: "https://elsewhere.example",
        something_new: { nested: [1, 2] },
      },
    },
  });

  await waitForLog(logs, received(2));

  expect(logs).toEqual([
    received(2),
    inEffect(2, "700ms (Remote Config)", "500 events (default)"),
  ]);
});

describe("before the Remote Config has arrived", () => {
  test("it is version 0 with nothing set, and Options and defaults are in effect", async () => {
    const { sdk, logs } = await startLoggingSdk({ remoteConfig: { hold: true } });

    sdk.setPredictTimeout(200);

    expect(logs).toEqual([inEffect(0, "200ms (Option)", "500 events (default)")]);
  });

  test("tracking, flushing and predict do not wait for it", async () => {
    const { sdk, server } = await startSdk({ remoteConfig: { hold: true } });
    server.respondTo("POST", predictPath(MODEL), {
      body: { prediction_probability: 0.82, prediction_binary: true },
    });
    sdk.calculateLatency(false);
    sdk.setMaxBufferSize(10);

    bufferEvents(sdk, 10);
    const [flushed] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(flushed.body.events).toHaveLength(10);

    sdk.track("checkout_screen", tap("pay"));
    sdk.flush();
    await server.waitForRequests("POST", EVENTS_PATH, { count: 2 });

    expect((await sdk.predict(MODEL)).status).toBe("success");
  });

  test("predict uses the Option, and the Remote Config value from the next call after it arrives", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { delayMs: 400, body: { version: 3, predict_timeout_ms: 250 } },
      remoteConfigTimeoutMs: 2000,
    });
    const { sdk, logs } = started;
    startUnansweredPredictions(started);
    sdk.setPredictTimeout(150);

    const before = await sdk.predict(MODEL);
    await waitForLog(logs, received(3));
    const after = await sdk.predict(MODEL);

    expect(before.message).toBe("Request timed out after 150ms");
    expect(after.message).toBe("Request timed out after 250ms");
  });

  test("the buffer uses the Option, and the Remote Config value from the next check after it arrives", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 200, body: { version: 3, max_buffer_size: 20 } },
    });
    sdk.setMaxBufferSize(50);

    bufferEvents(sdk, 30); // more than 20, fewer than 50
    await waitForLog(logs, received(3));
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0); // arriving does not flush by itself

    sdk.track("checkout_screen", tap("the_31st"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(31);
  });
});

test("a new SDK instance starts at version 0 with nothing set, even after an earlier one fetched", async () => {
  const first = await startLoggingSdk({
    remoteConfig: { body: { version: 7, predict_timeout_ms: 200, max_buffer_size: 20 } },
  });
  await waitForLog(first.logs, received(7));

  const second = await startLoggingSdk({
    server: first.server,
    remoteConfig: { hold: true },
  });
  await first.server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
  second.sdk.setMaxBufferSize(40);

  expect(second.logs).toEqual([inEffect(0, "500ms (default)", "40 events (Option)")]);
});

describe("with logging on", () => {
  test("the version received and each value in effect with its source are logged when the Remote Config arrives", async () => {
    const { sdk, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 12, predict_timeout_ms: 700 } },
    });
    sdk.setMaxBufferSize(40);

    await waitForLog(logs, received(12));

    expect(logs).toEqual([
      inEffect(0, "500ms (default)", "40 events (Option)"),
      received(12),
      inEffect(12, "700ms (Remote Config)", "40 events (Option)"),
    ]);
  });

  test("each value in effect with its source is logged when an Option changes", async () => {
    const { sdk, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 12, predict_timeout_ms: 700 } },
    });
    await waitForLog(logs, received(12));
    logs.length = 0;

    sdk.setPredictTimeout(300);
    sdk.setMaxBufferSize(40);

    expect(logs).toEqual([
      inEffect(12, "700ms (Remote Config)", "500 events (default)"),
      inEffect(12, "700ms (Remote Config)", "40 events (Option)"),
    ]);
  });
});

test("with logging off, an arriving Remote Config logs nothing", async () => {
  const { server, logs } = await startSdk({
    remoteConfig: { body: { version: 12, predict_timeout_ms: 700 } },
  });

  await server.waitForRequests("GET", REMOTE_CONFIG_PATH);
  await sleep(100);

  expect(logs).toEqual([]);
});
