import { version as LIB_VERSION } from "../package.json";
import {
  EVENTS_PATH,
  LATENCY_PATH,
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
} from "./support/testSdk";

const MODEL = "checkout-model";

/** The Remote Config requests a server has received so far. */
const fetches = (server) => server.requestsTo("GET", REMOTE_CONFIG_PATH);

/** A Remote Config response that depends on the Token asking. */
const perToken = (responses) => (request) => responses[request.authorization];

describe("creating an SDK instance", () => {
  test("asks the Event Service for the Remote Config once, with the Token, the platform and the library version", async () => {
    const { server } = await startSdk();

    const [request] = await server.waitForRequests("GET", REMOTE_CONFIG_PATH);
    await sleep(100);

    expect(fetches(server)).toHaveLength(1);
    expect(request.authorization).toBe(TOKEN);
    expect(request.query).toEqual({
      platform: "react-native",
      lib_version: LIB_VERSION,
    });
    expect(request.headers["cache-control"]).toBe("no-store");
    expect(request.body).toBeUndefined();
  });

  test("returns before the response has arrived, and so does initialize", async () => {
    const { sdk, server } = await startSdk({ remoteConfig: { hold: true } });

    expect(sdk.getToken()).toBe(TOKEN);
    expect(sdk.initialize("another-token")).toBeUndefined();
    expect(sdk.getToken()).toBe("another-token");

    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
  });

  test("is the only thing besides initialize that asks for the Remote Config", async () => {
    const { sdk, server } = await startSdk();
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    sdk.setLogging(true);
    sdk.setFlushInterval(5000);
    sdk.setPredictTimeout(300);
    sdk.setMaxBufferSize(10);
    sdk.start("checkout_screen");
    sdk.track("checkout_screen", tap("pay"));
    sdk.tick(tap("pay"));
    sdk.updateSessionMetadata({ plan: "pro" });
    sdk.updateAdditionalMetadata({ cohort: "b" });
    sdk.flush();
    await sdk.predict(MODEL);
    await server.waitForRequests("POST", EVENTS_PATH);
    await server.waitForRequests("POST", LATENCY_PATH);
    await sleep(300);

    expect(fetches(server)).toHaveLength(1);
  });
});

describe("initialize with a blank Token", () => {
  test.each(["", "   ", "\n\t"])("%p starts no request", async (blank) => {
    const { sdk, server } = await startSdk();
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    expect(() => sdk.initialize(blank)).not.toThrow();
    await sleep(150);

    expect(fetches(server)).toHaveLength(1);
    expect(sdk.getToken()).toBe(blank);
  });

  test.each([undefined, null, 42])("%p in place of a Token starts no request and throws nothing", async (value) => {
    const { sdk, server } = await startSdk();
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    expect(() => sdk.initialize(value)).not.toThrow();
    await sleep(150);

    expect(fetches(server)).toHaveLength(1);
  });
});

describe("initialize with the same Token", () => {
  test("after a fetch has succeeded starts no request and keeps the values fetched", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    await waitForLog(logs, received(3));
    server.respondTo("GET", REMOTE_CONFIG_PATH, {
      body: { version: 4, predict_timeout_ms: 900 },
    });
    logs.length = 0;

    sdk.initialize(TOKEN);
    sdk.initialize(TOKEN);
    await sleep(150);
    sdk.setMaxBufferSize(40);

    expect(fetches(server)).toHaveLength(1);
    expect(logs).toEqual([inEffect(3, "200ms (Remote Config)", "40 events (Option)")]);
  });

  test("after a fetch has failed starts one new request", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { status: 401, body: { detail: "Unauthorized" } },
    });
    await waitForLog(logs, "Remote Config fetch failed: HTTP status 401.");
    server.respondTo("GET", REMOTE_CONFIG_PATH, {
      body: { version: 3, predict_timeout_ms: 200 },
    });

    sdk.initialize(TOKEN);
    await waitForLog(logs, received(3));
    await sleep(150);

    expect(fetches(server)).toHaveLength(2);
    expect(logs).toContain(inEffect(3, "200ms (Remote Config)", "500 events (default)"));
  });

  test("after a fetch and its retry have failed starts one new request, with one retry of its own", async () => {
    const { sdk, server } = await startSdk({
      remoteConfig: { status: 503 },
      remoteConfigRetryDelayMs: 100,
    });
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
    await sleep(300);
    expect(fetches(server)).toHaveLength(2);

    sdk.initialize(TOKEN);
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 4 });
    await sleep(300);

    expect(fetches(server)).toHaveLength(4);
  });

  test("before the first response has arrived may start a second request; both lead to the same values", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 100, body: { version: 3, predict_timeout_ms: 200 } },
    });

    sdk.initialize(TOKEN);
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
    await sleep(250);
    sdk.setMaxBufferSize(40);

    expect(fetches(server).map((request) => request.authorization)).toEqual([TOKEN, TOKEN]);
    expect(logs[logs.length - 1]).toBe(
      inEffect(3, "200ms (Remote Config)", "40 events (Option)")
    );
  });
});

describe("initialize with a different Token", () => {
  test("drops the values fetched for the previous Token and fetches for the new one", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: perToken({
        [TOKEN]: { body: { version: 3, predict_timeout_ms: 200, max_buffer_size: 20 } },
        "token-b": { delayMs: 150, body: { version: 8, max_buffer_size: 30 } },
      }),
    });
    await waitForLog(logs, received(3));
    logs.length = 0;

    sdk.initialize("token-b");

    // At once, before the new Token's Remote Config has arrived:
    expect(logs).toEqual([
      "Remote Config dropped: the Token has changed.",
      inEffect(0, "500ms (default)", "500 events (default)"),
    ]);
    await waitForLog(logs, received(8));
    expect(logs).toContain(inEffect(8, "500ms (default)", "30 events (Remote Config)"));
    expect(fetches(server).map((request) => request.authorization)).toEqual([
      TOKEN,
      "token-b",
    ]);
  });

  test("uses the previous Token's values for nothing: predict goes back to the default", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: perToken({
        [TOKEN]: { body: { version: 3, predict_timeout_ms: 200 } },
        "token-b": { hold: true },
      }),
    });
    await waitForLog(logs, received(3));
    sdk.calculateLatency(false);
    sdk.start("checkout_screen");
    server.respondTo("POST", predictPath(MODEL), { hold: true });

    sdk.initialize("token-b");

    expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 500ms");
  });

  test("discards a late response for the previous Token", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: perToken({
        [TOKEN]: { delayMs: 200, body: { version: 3, predict_timeout_ms: 200 } },
        "token-b": { body: { version: 8, max_buffer_size: 30 } },
      }),
    });

    sdk.initialize("token-b");
    await waitForLog(logs, received(8));
    await waitForLog(logs, "Remote Config response discarded: the Token has changed.");
    sdk.setMaxBufferSize(40);

    expect(logs).not.toContain(received(3));
    expect(logs[logs.length - 1]).toBe(
      inEffect(8, "500ms (default)", "30 events (Remote Config)")
    );
    expect(fetches(server)).toHaveLength(2);
  });

  test("discards a late response for the previous Token while the new one's has not arrived", async () => {
    const { sdk, logs } = await startLoggingSdk({
      remoteConfig: perToken({
        [TOKEN]: { delayMs: 100, body: { version: 3, predict_timeout_ms: 200 } },
        "token-b": { hold: true },
      }),
      remoteConfigTimeoutMs: 2000,
    });

    sdk.initialize("token-b");
    await waitForLog(logs, "Remote Config response discarded: the Token has changed.");
    sdk.setMaxBufferSize(40);

    expect(logs).toEqual([
      "Remote Config response discarded: the Token has changed.",
      inEffect(0, "500ms (default)", "40 events (Option)"),
    ]);
  });
});

test("initialize called several times in a row with responses arriving out of order leaves one Token in use for requests and Remote Config alike", async () => {
  const { sdk, server, logs } = await startLoggingSdk({
    remoteConfig: perToken({
      // The earlier the Token, the later its response.
      [TOKEN]: { delayMs: 450, body: { version: 1, predict_timeout_ms: 110, max_buffer_size: 11 } },
      "token-b": { delayMs: 300, body: { version: 2, predict_timeout_ms: 120, max_buffer_size: 12 } },
      "token-c": { delayMs: 150, body: { version: 3, predict_timeout_ms: 130, max_buffer_size: 13 } },
      "token-d": { delayMs: 10, body: { version: 4, predict_timeout_ms: 140, max_buffer_size: 14 } },
    }),
    remoteConfigTimeoutMs: 2000,
  });

  sdk.initialize("token-b");
  sdk.initialize("token-c");
  sdk.initialize("token-d");
  await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 4 });
  await sleep(600); // every response has arrived by now

  expect(logs).toEqual([
    received(4),
    inEffect(4, "140ms (Remote Config)", "14 events (Remote Config)"),
    "Remote Config response discarded: the Token has changed.",
    "Remote Config response discarded: the Token has changed.",
    "Remote Config response discarded: the Token has changed.",
  ]);
  expect(sdk.getToken()).toBe("token-d");

  sdk.setLogging(false);
  server.respondTo("POST", predictPath(MODEL), { hold: true });
  sdk.start("checkout_screen");
  for (let i = 1; i < 14; i++) {
    sdk.track("checkout_screen", tap(`button_${i}`));
  }
  const [events] = await server.waitForRequests("POST", EVENTS_PATH);
  const prediction = await sdk.predict(MODEL);
  const [predictRequest] = await server.waitForRequests("POST", predictPath(MODEL));
  const [latencyReport] = await server.waitForRequests("POST", LATENCY_PATH);

  expect(events.body.events).toHaveLength(14);
  expect(prediction.message).toBe("Request timed out after 140ms");
  expect(events.authorization).toBe("token-d");
  expect(predictRequest.authorization).toBe("token-d");
  expect(latencyReport.authorization).toBe("token-d");
});
