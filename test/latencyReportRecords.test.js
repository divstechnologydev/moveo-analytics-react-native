import {
  EVENTS_PATH,
  LATENCY_PATH,
  REMOTE_CONFIG_PATH,
  TOKEN,
  predictPath,
  received,
  remoteConfigAnswered,
  sleep,
  startLoggingSdk,
  startSdk,
  waitForLog,
} from "./support/testSdk";

const MODEL = "checkout-model";

/** Starts an SDK with a session, once its Remote Config has been dealt with. */
async function startWithRemoteConfig(remoteConfig) {
  const started = await startSdk({ remoteConfig });
  await remoteConfigAnswered(started.server);
  started.sdk.start("checkout_screen");
  return started;
}

/** The `latency_data` of the one latency report sent after a `predict`. */
async function recordedAfterPredict({ sdk, server }) {
  await sdk.predict(MODEL);
  const [report] = await server.waitForRequests("POST", LATENCY_PATH);
  return report.body.latency_data;
}

describe("what a latency report records", () => {
  test("the default timeout and version 0 when no Remote Config could be fetched", async () => {
    const started = await startWithRemoteConfig({ status: 404 });

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "500",
      remote_config_version: "0",
    });
  });

  test("version 0 and the default timeout while the first fetch is still under way", async () => {
    const started = await startSdk({ remoteConfig: { hold: true } });
    started.sdk.start("checkout_screen");

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "500",
      remote_config_version: "0",
    });
  });

  test("the timeout and the version of the Remote Config in effect", async () => {
    const started = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 1200 },
    });
    started.sdk.setPredictTimeout(800);

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "1200",
      remote_config_version: "3",
    });
  });

  test("the timeout as clamped, not as the Remote Config wrote it", async () => {
    const started = await startWithRemoteConfig({
      body: { version: 7, predict_timeout_ms: 60000 },
    });

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "5000",
      remote_config_version: "7",
    });
  });

  test("the Option's timeout beside the version of a Remote Config that sets none", async () => {
    const started = await startWithRemoteConfig({
      body: { version: 3, max_buffer_size: 20 },
    });
    started.sdk.setPredictTimeout(800);

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "800",
      remote_config_version: "3",
    });
  });

  test("the Option's timeout and version 0 without a Remote Config", async () => {
    const started = await startWithRemoteConfig({ status: 404 });
    started.sdk.setPredictTimeout(800);

    expect(await recordedAfterPredict(started)).toEqual({
      predict_timeout_ms: "800",
      remote_config_version: "0",
    });
  });

  test("leaves the rest of the report as it was", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 1200 },
    });
    server.respondTo("POST", predictPath(MODEL), { delayMs: 100 });

    await sdk.predict(MODEL);

    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    const [prediction] = server.requestsTo("POST", predictPath(MODEL));
    expect(report.authorization).toBe(TOKEN);
    expect(report.body).toEqual({
      model_id: MODEL,
      session_id: prediction.body.session_id,
      client: "react-native",
      total_execution_time_ms: expect.any(Number),
      latency_data: { predict_timeout_ms: "1200", remote_config_version: "3" },
    });
    expect(report.body.total_execution_time_ms).toBeGreaterThanOrEqual(95);
  });
});

describe("the timeout a latency report records", () => {
  test("is the one the prediction request was sent with", async () => {
    const started = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 200 },
    });
    started.server.respondTo("POST", predictPath(MODEL), { hold: true });

    const askedAt = Date.now();
    const result = await started.sdk.predict(MODEL);
    const waited = Date.now() - askedAt;

    expect(result.message).toBe("Request timed out after 200ms");
    expect(waited).toBeGreaterThanOrEqual(190);
    expect(waited).toBeLessThan(450);
    const [report] = await started.server.waitForRequests("POST", LATENCY_PATH);
    expect(report.body.latency_data).toEqual({
      predict_timeout_ms: "200",
      remote_config_version: "3",
    });
  });
});

describe("a latency report after a prediction that did not succeed", () => {
  test.each([
    ["timed out", { hold: true }, "timeout"],
    ["is pending", { status: 202, body: { message: "Model is warming up" } }, "pending"],
    ["was refused", { status: 404 }, "not_found"],
    ["failed in Dolphin", { status: 500 }, "server_error"],
    ["lost its connection", { drop: true }, "network_error"],
    ["was answered with nothing", { rawBody: "" }, "server_error"],
  ])("that %s carries both values", async (_outcome, response, status) => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 150 },
    });
    server.respondTo("POST", predictPath(MODEL), response);

    const result = await sdk.predict(MODEL);

    expect(result.status).toBe(status);
    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    expect(report.body.latency_data).toEqual({
      predict_timeout_ms: "150",
      remote_config_version: "3",
    });
  });
});

describe("a Remote Config that arrives during a predict call", () => {
  test("changes neither value of that call's report, and both of the next one's", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 250, body: { version: 3, predict_timeout_ms: 2000 } },
      remoteConfigTimeoutMs: 2000,
    });
    sdk.setPredictTimeout(1000);
    sdk.start("checkout_screen");
    server.respondTo("POST", predictPath(MODEL), { delayMs: 500 });

    const underWay = sdk.predict(MODEL); // starts before it arrives, finishes after
    await waitForLog(logs, received(3));
    expect(server.requestsTo("POST", LATENCY_PATH)).toHaveLength(0);
    await underWay;
    await sdk.predict(MODEL);

    const [first, second] = await server.waitForRequests("POST", LATENCY_PATH, { count: 2 });
    expect(first.body.latency_data).toEqual({
      predict_timeout_ms: "1000",
      remote_config_version: "0",
    });
    expect(second.body.latency_data).toEqual({
      predict_timeout_ms: "2000",
      remote_config_version: "3",
    });
  });
});

describe("a Token changed during a predict call", () => {
  test("leaves that call's report with the Remote Config version the call started under", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 1200 },
    });
    server.respondTo("POST", predictPath(MODEL), { delayMs: 200 });

    const underWay = sdk.predict(MODEL);
    await sleep(50);
    server.respondTo("GET", REMOTE_CONFIG_PATH, { hold: true });
    sdk.initialize("another-token"); // drops the Remote Config held for the first
    await underWay;

    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    expect(report.body.latency_data).toEqual({
      predict_timeout_ms: "1200",
      remote_config_version: "3",
    });
  });
});

describe("with latency tracking off", () => {
  test.each([
    ["by Remote Config", { version: 3, latency_tracking_enabled: false }, () => {}],
    ["in code", { version: 3 }, (sdk) => sdk.calculateLatency(false)],
  ])("%s, nothing the SDK sends records either value", async (_how, body, turnOff) => {
    const { sdk, server } = await startWithRemoteConfig({ body });
    turnOff(sdk);

    await sdk.predict(MODEL);
    sdk.flush();
    await sleep(300);

    expect(server.requestsTo("POST", LATENCY_PATH)).toHaveLength(0);
    const sent = server.requests.filter((request) => request.method === "POST");
    expect(sent.length).toBeGreaterThanOrEqual(2); // the events and the prediction
    for (const request of sent) {
      expect(JSON.stringify(request.body)).not.toMatch(
        /predict_timeout_ms|remote_config_version/
      );
    }
  });
});

describe("the session-start event", () => {
  test("is as it was: no timeout and no Remote Config version on it", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, predict_timeout_ms: 1200 },
    });
    await sdk.predict(MODEL);
    sdk.flush();

    const [flush] = await server.waitForRequests("POST", EVENTS_PATH);
    const [sessionStart] = flush.body.events;
    expect(sessionStart).toEqual({
      c: "checkout_screen",
      type: "start_session",
      t: expect.any(Number),
      prop: {},
      meta: { libVersion: expect.any(String) },
      sId: expect.stringMatching(/^sid_/),
    });
  });
});
