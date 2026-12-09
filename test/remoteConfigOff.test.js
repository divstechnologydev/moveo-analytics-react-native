import {
  EVENTS_PATH,
  LATENCY_PATH,
  REMOTE_CONFIG_PATH,
  TOKEN,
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
const OFF = { remoteConfigEnabled: false };
const IS_OFF = "Remote Config is off.";

/** A Remote Config that sets all five settings, each against its default. */
const ALL_FIVE = {
  body: {
    version: 3,
    predict_timeout_ms: 200,
    max_buffer_size: 20,
    flush_interval_ms: 1000,
    logging_enabled: true,
    latency_tracking_enabled: false,
  },
};

/** The Remote Config requests a server has received so far. */
const fetches = (server) => server.requestsTo("GET", REMOTE_CONFIG_PATH);

/** Long enough for a Remote Config request to have arrived, had one been made. */
const pastAnyFetch = () => sleep(150);

describe("an SDK instance created with Remote Config off", () => {
  test("makes no Remote Config request, then or at initialize with it off", async () => {
    const { sdk, server } = await startSdk({ options: OFF });

    sdk.initialize(TOKEN, OFF);
    sdk.initialize("token-b", OFF);
    await pastAnyFetch();

    expect(fetches(server)).toHaveLength(0);
    expect(sdk.getToken()).toBe("token-b");
  });

  test("takes all five settings from the defaults, whatever the Remote Config says", async () => {
    const { sdk, server, logs } = await startSdk({ remoteConfig: ALL_FIVE, options: OFF });
    await pastAnyFetch();

    // Logging is off by default, although the Remote Config would turn it on.
    sdk.setMaxBufferSize(500);
    expect(logs).toEqual([]);

    sdk.setLogging(true);
    sdk.setMaxBufferSize(500);
    expect(logs).toEqual([
      IS_OFF,
      inEffect(0, "500ms (default)", "500 events (Option)", {
        flushInterval: "10000ms (default)",
        logging: "on (Option)",
        latencyTracking: "on (default)",
      }),
    ]);
    expect(fetches(server)).toHaveLength(0);
  });

  test("takes all five settings from the Options when they are set", async () => {
    const { sdk, logs } = await startSdk({ remoteConfig: ALL_FIVE, options: OFF });

    sdk.setLogging(true);
    sdk.setFlushInterval(5000);
    sdk.calculateLatency(false);
    sdk.setPredictTimeout(800);
    sdk.setMaxBufferSize(40);
    await pastAnyFetch();

    expect(logs[logs.length - 1]).toBe(
      inEffect(0, "800ms (Option)", "40 events (Option)", {
        flushInterval: "5000ms (Option)",
        logging: "on (Option)",
        latencyTracking: "off (Option)",
      })
    );
  });

  test("obeys the Options: the buffer is flushed at the size set in code and predict times out as set in code", async () => {
    const { sdk, server } = await startSdk({ remoteConfig: ALL_FIVE, options: OFF });
    server.respondTo("POST", predictPath(MODEL), { hold: true });
    sdk.calculateLatency(false);
    sdk.setPredictTimeout(150);
    sdk.setMaxBufferSize(10);
    sdk.start("checkout_screen");

    // The session's first event and nine taps: ten, the size set in code and
    // half of what the Remote Config asks for.
    for (let i = 0; i < 9; i++) {
      sdk.track("checkout_screen", tap(`pay-${i}`));
    }
    const [flushed] = await server.waitForRequests("POST", EVENTS_PATH);

    expect(flushed.body.events).toHaveLength(10);
    expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 150ms");
    expect(fetches(server)).toHaveLength(0);
  });

  test("sends analytics events and predictions as it does with Remote Config on", async () => {
    const { sdk, server } = await startSdk({ options: OFF });
    server.respondTo("POST", predictPath(MODEL), {
      body: { prediction_probability: 0.8, prediction_binary: true },
    });

    sdk.start("checkout_screen", { plan: "pro" });
    sdk.track("checkout_screen", tap("pay"));
    sdk.flush();
    const result = await sdk.predict(MODEL);
    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    await server.quiet();

    expect(result).toEqual({
      success: true,
      status: "success",
      prediction_probability: 0.8,
      prediction_binary: true,
    });
    const sent = requestsBesidesRemoteConfig(server);
    expect(sent.map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST ${EVENTS_PATH}`,
      `POST ${predictPath(MODEL)}`,
      `POST ${LATENCY_PATH}`,
    ]);
    expect(sent.every((request) => request.authorization === TOKEN)).toBe(true);
    expect(sent[0].body.events.map((event) => event.type)).toEqual([
      "start_session",
      "track",
    ]);
    expect(report.body.client).toBe("react-native");
    expect(fetches(server)).toHaveLength(0);
  });

  test("records version 0 in its latency reports, beside the timeout set in code", async () => {
    const { sdk, server } = await startSdk({ remoteConfig: ALL_FIVE, options: OFF });
    sdk.setPredictTimeout(800);
    sdk.start("checkout_screen");

    await sdk.predict(MODEL);
    const [report] = await server.waitForRequests("POST", LATENCY_PATH);

    expect(report.body.latency_data).toEqual({
      predict_timeout_ms: "800",
      remote_config_version: "0",
    });
  });

  test("logs that Remote Config is off when logging is turned on, and at each initialize after", async () => {
    const { sdk, logs } = await startSdk({ options: OFF });

    sdk.initialize(TOKEN, OFF);
    sdk.setLogging(false);
    expect(logs).toEqual([]);

    sdk.setLogging(true);
    expect(logs).toEqual([IS_OFF]);

    sdk.initialize(TOKEN, OFF);
    expect(logs).toEqual([IS_OFF, IS_OFF]);
  });

  test("logs nothing about being off once Remote Config is on", async () => {
    const { sdk, logs } = await startSdk({ options: OFF });

    sdk.initialize(TOKEN);
    sdk.setLogging(true);
    await waitForLog(logs, received(0));

    expect(logs).not.toContain(IS_OFF);
  });

  test("never logs the Token", async () => {
    const { sdk, logs } = await startSdk({ options: OFF });
    sdk.setLogging(true);

    sdk.initialize(TOKEN, OFF);
    sdk.setPredictTimeout(800);
    sdk.initialize(TOKEN);
    await waitForLog(logs, received(0));

    expect(logs.filter((line) => String(line).includes(TOKEN))).toEqual([]);
  });
});

describe("what turns Remote Config off", () => {
  test.each([
    ["no second argument", []],
    ["undefined", [undefined]],
    ["null", [null]],
    ["an empty object", [{}]],
    ["an unknown key", [{ remoteConfig: false, enabled: false }]],
    ["remoteConfigEnabled: true", [{ remoteConfigEnabled: true }]],
    ["remoteConfigEnabled: undefined", [{ remoteConfigEnabled: undefined }]],
    ["remoteConfigEnabled: null", [{ remoteConfigEnabled: null }]],
    ["remoteConfigEnabled: 0", [{ remoteConfigEnabled: 0 }]],
    ["remoteConfigEnabled: ''", [{ remoteConfigEnabled: "" }]],
    ["remoteConfigEnabled: 'false'", [{ remoteConfigEnabled: "false" }]],
    ["remoteConfigEnabled: an object", [{ remoteConfigEnabled: {} }]],
    ["the boolean false itself", [false]],
    ["a number", [0]],
    ["text", ["remoteConfigEnabled: false"]],
    ["an array", [[false]]],
    ["a function", [() => false]],
  ])("%s leaves it on, at creation and at initialize, and throws nothing", async (_, args) => {
    const startOptions = args.length ? { options: args[0] } : {};
    const { sdk, server } = await startSdk(startOptions);
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    expect(() => sdk.initialize("token-b", ...args)).not.toThrow();
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH, { count: 2 });
    await pastAnyFetch();

    expect(fetches(server).map((request) => request.authorization)).toEqual([
      TOKEN,
      "token-b",
    ]);
  });

  test("the boolean false does, with unknown keys beside it ignored", async () => {
    const { sdk, server } = await startSdk({
      options: { remoteConfigEnabled: false, retries: 3 },
    });

    sdk.initialize("token-b", { remoteConfigEnabled: false, retries: 3 });
    await pastAnyFetch();

    expect(fetches(server)).toHaveLength(0);
  });
});

describe("initialize without the second argument, on an instance created with Remote Config off", () => {
  test("turns it on and starts a fetch, and what arrives is obeyed", async () => {
    const { sdk, server, logs } = await startSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
      options: OFF,
    });
    sdk.setLogging(true);
    await pastAnyFetch();
    expect(fetches(server)).toHaveLength(0);

    sdk.initialize(TOKEN);
    await waitForLog(logs, received(3));

    expect(fetches(server).map((request) => request.authorization)).toEqual([TOKEN]);
    expect(logs).toEqual([
      IS_OFF,
      received(3),
      inEffect(3, "200ms (Remote Config)", "500 events (default)"),
    ]);
  });
});

describe("initialize with Remote Config off, on an instance that has it on", () => {
  test("drops the remote values from use at once, and they stay out of use", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200, max_buffer_size: 20 } },
    });
    await waitForLog(logs, received(3));
    server.respondTo("POST", predictPath(MODEL), { hold: true });
    sdk.setPredictTimeout(150);
    sdk.start("checkout_screen");
    logs.length = 0;

    sdk.initialize(TOKEN, OFF);

    expect(logs).toEqual([
      "Remote Config dropped: it has been turned off.",
      inEffect(0, "150ms (Option)", "500 events (default)"),
      IS_OFF,
    ]);
    expect((await sdk.predict(MODEL)).message).toBe("Request timed out after 150ms");
    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    expect(report.body.latency_data).toEqual({
      predict_timeout_ms: "150",
      remote_config_version: "0",
    });
    expect(fetches(server)).toHaveLength(1);
  });

  test("with a different Token changes the Token and fetches nothing for it", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    await waitForLog(logs, received(3));
    logs.length = 0;

    sdk.initialize("token-b", OFF);
    await pastAnyFetch();

    expect(sdk.getToken()).toBe("token-b");
    expect(fetches(server)).toHaveLength(1);
    expect(logs).toEqual([
      "Remote Config dropped: it has been turned off.",
      inEffect(0, "500ms (default)", "500 events (default)"),
      IS_OFF,
    ]);
  });

  test("discards a response still in flight", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 100, body: { version: 3, predict_timeout_ms: 200 } },
    });
    await server.waitForRequests("GET", REMOTE_CONFIG_PATH);

    sdk.initialize(TOKEN, OFF);
    await waitForLog(logs, "Remote Config response discarded: Remote Config is off.");
    sdk.setMaxBufferSize(40);

    expect(logs).toEqual([
      IS_OFF,
      "Remote Config response discarded: Remote Config is off.",
      inEffect(0, "500ms (default)", "40 events (Option)"),
    ]);
  });

  test("makes no retry that falls due afterwards", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { status: 503 },
      remoteConfigRetryDelayMs: 150,
    });
    await waitForLog(logs, "Remote Config fetch failed: HTTP status 503.");

    logs.length = 0;

    sdk.initialize(TOKEN, OFF);
    await sleep(400);

    expect(fetches(server)).toHaveLength(1);
    expect(logs).toEqual([IS_OFF]);
  });

  test("and then on again starts a fetch", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, predict_timeout_ms: 200 } },
    });
    await waitForLog(logs, received(3));
    sdk.initialize(TOKEN, OFF);
    logs.length = 0;

    sdk.initialize(TOKEN, { remoteConfigEnabled: true });
    await waitForLog(logs, received(3));

    expect(fetches(server)).toHaveLength(2);
    expect(logs).toContain(inEffect(3, "200ms (Remote Config)", "500 events (default)"));
  });
});
