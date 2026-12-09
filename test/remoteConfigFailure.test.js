import {
  EVENTS_PATH,
  REMOTE_CONFIG_PATH,
  TOKEN,
  inEffect,
  predictPath,
  received,
  sleep,
  startLoggingSdk,
  startSdk,
  tap,
  waitForLog,
  waitUntil,
} from "./support/testSdk";

// Jest fails a test during which a promise rejection is left unhandled, so
// every test here also shows that a failed fetch leaves none behind.

const MODEL = "checkout-model";
const RETRY_DELAY_MS = 150;
const FETCH_TIMEOUT_MS = 300;

const fetches = (server) => server.requestsTo("GET", REMOTE_CONFIG_PATH);
const failures = (logs) => logs.filter((line) => line.startsWith("Remote Config fetch failed"));

/** Long enough for a retry, and a retry of the retry, to have been made. */
const pastAnyRetry = () => sleep(FETCH_TIMEOUT_MS + 3 * RETRY_DELAY_MS);

const NO_RESPONSE = [
  ["a dropped connection", { drop: true }],
  ["a response that does not arrive in time", { hold: true }],
];
const SERVER_ERRORS = [
  ["a 500 status", { status: 500 }],
  ["a 503 status", { status: 503, rawBody: "Service Unavailable" }],
  ["a 599 status", { status: 599 }],
];
const CLIENT_ERRORS = [
  ["a rejected Token (401)", { status: 401, body: { detail: "Unauthorized" } }],
  ["a 400 status", { status: 400 }],
  ["a 404 status", { status: 404 }],
  ["a 499 status", { status: 499 }],
];
const NOT_A_REMOTE_CONFIG = [
  ["a 204 status", { status: 204 }],
  ["a 201 status with a Remote Config", { status: 201, body: { version: 3, predict_timeout_ms: 200 } }],
  ["a body that is not JSON", { rawBody: "<html>Bad gateway</html>" }],
  ["an empty body", { rawBody: "" }],
  ["a JSON list", { rawBody: '[{"version": 3}]' }],
  ["a JSON string", { rawBody: '"version 3"' }],
  ["a JSON number", { rawBody: "3" }],
  ["JSON null", { rawBody: "null" }],
];
const RETRIED = [...NO_RESPONSE, ...SERVER_ERRORS];
const NOT_RETRIED = [...CLIENT_ERRORS, ...NOT_A_REMOTE_CONFIG];

describe("a Remote Config fetch that fails", () => {
  test.each([...RETRIED, ...NOT_RETRIED])(
    "with %s leaves the Options and defaults in effect at version 0, logs the failure and throws nothing",
    async (_, response) => {
      const { sdk, server, logs } = await startLoggingSdk({ remoteConfig: response });
      expect(() => sdk.initialize(TOKEN)).not.toThrow();
      server.respondTo("POST", predictPath(MODEL), { hold: true });
      sdk.calculateLatency(false);
      sdk.setPredictTimeout(200);

      await waitUntil(() => failures(logs).length > 0);
      await pastAnyRetry();
      sdk.setMaxBufferSize(40);

      expect(logs[logs.length - 1]).toBe(
        inEffect(0, "200ms (Option)", "40 events (Option)", {
          latencyTracking: "off (Option)",
        })
      );
      sdk.start("checkout_screen");
      expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 200ms");
      expect(logs.some((line) => line.includes("received"))).toBe(false);
    }
  );

  test("with logging off logs nothing", async () => {
    const { logs } = await startSdk({ remoteConfig: { status: 500 } });

    await pastAnyRetry();

    expect(logs).toEqual([]);
  });

  test.each([
    [{ status: 401 }, "Remote Config fetch failed: HTTP status 401."],
    [{ status: 503 }, "Remote Config fetch failed: HTTP status 503."],
    [{ rawBody: "[]" }, "Remote Config fetch failed: the response is not a JSON object."],
    [{ hold: true }, `Remote Config fetch failed: no response within ${FETCH_TIMEOUT_MS}ms.`],
  ])("answered with %p logs %p", async (response, line) => {
    const { logs } = await startLoggingSdk({ remoteConfig: response });

    await waitUntil(() => failures(logs).length > 0);

    expect(failures(logs)[0]).toBe(line);
  });

  test("gives up on a request that takes longer than its time limit, even if a response would follow", async () => {
    const builtAt = Date.now();
    const { logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 600, body: { version: 3, predict_timeout_ms: 200 } },
      remoteConfigRetryDelayMs: 5000,
    });

    await waitUntil(() => failures(logs).length > 0);
    const gaveUpAfter = Date.now() - builtAt;
    await sleep(500);

    expect(gaveUpAfter).toBeGreaterThanOrEqual(FETCH_TIMEOUT_MS - 10);
    expect(gaveUpAfter).toBeLessThan(550);
    expect(logs).not.toContain(received(3));
  });
});

test("the time limit is for the whole request: a response that keeps arriving slowly past it is given up on", async () => {
  const builtAt = Date.now();
  const { logs } = await startLoggingSdk({
    // About 40 characters, 1.2 seconds in all, never idle for long.
    remoteConfig: { trickleMs: 30, body: { version: 3, predict_timeout_ms: 200 } },
    remoteConfigRetryDelayMs: 5000,
  });

  await waitUntil(() => failures(logs).length > 0);
  const gaveUpAfter = Date.now() - builtAt;
  await sleep(1300);

  expect(gaveUpAfter).toBeGreaterThanOrEqual(FETCH_TIMEOUT_MS - 10);
  expect(gaveUpAfter).toBeLessThan(600);
  expect(logs).toEqual([`Remote Config fetch failed: no response within ${FETCH_TIMEOUT_MS}ms.`]);
});

describe("the retry", () => {
  test.each(RETRIED)("after %s is made exactly once, after the retry delay", async (_, response) => {
    const { server } = await startSdk({ remoteConfig: response });

    const [first, second] = await server.waitForRequests("GET", REMOTE_CONFIG_PATH, {
      count: 2,
    });
    await pastAnyRetry();

    expect(fetches(server)).toHaveLength(2);
    expect(second.time - first.time).toBeGreaterThanOrEqual(RETRY_DELAY_MS - 10);
    expect(second.authorization).toBe(TOKEN);
    expect(second.query).toEqual(first.query);
  });

  test.each(NOT_RETRIED)("is not made after %s", async (_, response) => {
    const { server, logs } = await startLoggingSdk({ remoteConfig: response });

    await waitUntil(() => failures(logs).length > 0);
    await pastAnyRetry();

    expect(fetches(server)).toHaveLength(1);
    expect(failures(logs)).toHaveLength(1);
  });

  test("that succeeds brings the Remote Config into effect", async () => {
    let asked = 0;
    const { server, logs } = await startLoggingSdk({
      remoteConfig: () =>
        ++asked === 1 ? { drop: true } : { body: { version: 3, predict_timeout_ms: 200 } },
    });

    await waitForLog(logs, received(3));

    expect(fetches(server)).toHaveLength(2);
    expect(logs).toContain(inEffect(3, "200ms (Remote Config)", "500 events (default)"));
  });

  test("that fails is not retried again, and logs its own failure", async () => {
    const { server, logs } = await startLoggingSdk({ remoteConfig: { status: 502 } });

    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
    await pastAnyRetry();
    await pastAnyRetry();

    expect(fetches(server)).toHaveLength(2);
    expect(logs).toEqual([
      "Remote Config fetch failed: HTTP status 502.",
      "Remote Config fetch failed: HTTP status 502.",
    ]);
  });

  test("makes no request when the Token has changed during the wait", async () => {
    // The new Token's own fetch fails in a way that is not retried, so any
    // further request could only be the retry that was waiting.
    const { sdk, server } = await startSdk({
      remoteConfig: (request) =>
        request.authorization === TOKEN ? { status: 503 } : { status: 404 },
    });
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);
    await sleep(50); // the failure has arrived and the retry is waiting

    sdk.initialize("token-b");
    await pastAnyRetry();

    expect(fetches(server).map((request) => request.authorization)).toEqual([
      TOKEN,
      "token-b",
    ]);
  });

  test("makes no request when the Token has become blank during the wait", async () => {
    const { sdk, server } = await startSdk({ remoteConfig: { status: 503 } });
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);
    await sleep(50);

    sdk.initialize("");
    await pastAnyRetry();

    expect(fetches(server)).toHaveLength(1);
  });

  test("makes no request when remote values have arrived for the Token during the wait", async () => {
    const { sdk, server, logs } = await startLoggingSdk({ remoteConfig: { status: 503 } });
    await waitUntil(() => failures(logs).length > 0); // the retry is now waiting
    server.respondTo("GET", REMOTE_CONFIG_PATH, {
      body: { version: 3, predict_timeout_ms: 200 },
    });

    sdk.initialize(TOKEN); // fetches again, and succeeds
    await waitForLog(logs, received(3));
    await pastAnyRetry();

    expect(fetches(server)).toHaveLength(2);
  });

  test("is not waited for by tracking, flushing or predict", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { status: 503 },
      remoteConfigRetryDelayMs: 3000,
    });
    await waitUntil(() => failures(logs).length > 0);
    server.respondTo("POST", predictPath(MODEL), {
      body: { prediction_probability: 0.82, prediction_binary: true },
    });
    sdk.calculateLatency(false);
    const askedAt = Date.now();

    sdk.start("checkout_screen");
    sdk.track("checkout_screen", tap("pay"));
    sdk.flush();
    await server.waitForRequests("POST", EVENTS_PATH);
    const prediction = await sdk.predict(MODEL);

    expect(prediction.status).toBe("success");
    expect(Date.now() - askedAt).toBeLessThan(1000);
    expect(fetches(server)).toHaveLength(1);
  });
});

describe("a Remote Config response that came from another address", () => {
  const ELSEWHERE = "/api/elsewhere";

  test.each([301, 302, 303, 307, 308])(
    "after a %i redirect is discarded, logged, and not retried",
    async (status) => {
      const started = await startLoggingSdk({
        remoteConfig: { status, headers: { Location: ELSEWHERE } },
      });
      const { sdk, server, logs } = started;
      server.respondTo("GET", ELSEWHERE, {
        body: { version: 3, predict_timeout_ms: 200, max_buffer_size: 20 },
      });

      await server.waitForRequests("GET", ELSEWHERE);
      await waitUntil(() => failures(logs).length > 0);
      await pastAnyRetry();
      sdk.setMaxBufferSize(40);

      expect(logs).toEqual([
        "Remote Config fetch failed: the response came from another address and was discarded.",
        inEffect(0, "500ms (default)", "40 events (Option)"),
      ]);
      expect(fetches(server)).toHaveLength(1);
      expect(server.requestsTo("GET", ELSEWHERE)).toHaveLength(1);
    }
  );

  test("on another host is discarded", async () => {
    const other = await startSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    const { server, logs } = await startLoggingSdk({
      remoteConfig: {
        status: 302,
        headers: { Location: `${other.server.url}${REMOTE_CONFIG_PATH}` },
      },
    });

    await other.server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
    await waitUntil(() => failures(logs).length > 0);
    await pastAnyRetry();

    expect(logs).toEqual([
      "Remote Config fetch failed: the response came from another address and was discarded.",
    ]);
    expect(fetches(server)).toHaveLength(1);
  });

  test("with an error status is discarded as coming from another address, and not retried", async () => {
    const { server, logs } = await startLoggingSdk({
      remoteConfig: { status: 302, headers: { Location: "/api/elsewhere" } },
    });
    server.respondTo("GET", "/api/elsewhere", { status: 503 });

    await waitUntil(() => failures(logs).length > 0);
    await pastAnyRetry();

    expect(logs).toEqual([
      "Remote Config fetch failed: the response came from another address and was discarded.",
    ]);
    expect(fetches(server)).toHaveLength(1);
  });
});
