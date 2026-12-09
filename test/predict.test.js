import {
  LATENCY_PATH,
  TOKEN,
  predictPath,
  requestsBesidesRemoteConfig,
  sleep,
  startSdk,
} from "./support/testSdk";

const MODEL = "checkout-model";

async function startSdkWithSession() {
  const started = await startSdk();
  started.sdk.start("checkout_screen");
  return started;
}

describe("predict", () => {
  test("sends the buffered events and the session to Dolphin and returns the prediction", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), {
      body: { prediction_probability: 0.82, prediction_binary: true },
    });

    const result = await sdk.predict(MODEL);

    expect(result).toEqual({
      success: true,
      status: "success",
      prediction_probability: 0.82,
      prediction_binary: true,
    });
    const [request] = server.requestsTo("POST", predictPath(MODEL));
    expect(request.address).toBe(`${server.url}/api/models/checkout-model/predict`);
    expect(request.authorization).toBe(TOKEN);
    expect(request.body.session_id).toMatch(/^sid_/);
    expect(request.body.events).toHaveLength(1);
    expect(request.body.events[0]).toMatchObject({
      type: "start_session",
      sId: request.body.session_id,
    });
  });

  test("returns the prediction when the response arrives within the timeout", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), {
      delayMs: 150,
      body: { prediction_probability: 0.1, prediction_binary: false },
    });

    const result = await sdk.predict(MODEL);

    expect(result.status).toBe("success");
  });

  test("returns the timeout result when the response does not arrive in time", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), { hold: true });

    const askedAt = Date.now();
    const result = await sdk.predict(MODEL);
    const waited = Date.now() - askedAt;

    expect(result).toEqual({
      success: false,
      status: "timeout",
      message: "Request timed out after 500ms",
    });
    expect(waited).toBeGreaterThanOrEqual(490);
    expect(waited).toBeLessThan(1500);
  });

  test("returns the timeout result when the response arrives too late", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), {
      delayMs: 700,
      body: { prediction_probability: 0.82, prediction_binary: true },
    });

    const result = await sdk.predict(MODEL);

    expect(result.status).toBe("timeout");
  });

  test("returns pending while the model is loading", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), {
      status: 202,
      body: { message: "Model is warming up" },
    });

    expect(await sdk.predict(MODEL)).toEqual({
      success: false,
      status: "pending",
      message: "Model is warming up",
    });
  });

  test.each([
    [401, {}, "unauthorized", "Authentication token is invalid or expired"],
    [403, {}, "forbidden", "Access denied to this model"],
    [404, {}, "not_found", "Model not found or not accessible"],
    [409, {}, "conflict", "Conditional event not found for prediction"],
    [
      422,
      { detail: "Completion target already reached" },
      "target_already_reached",
      "Completion target already reached - prediction not applicable",
    ],
    [422, { detail: "events must not be empty" }, "invalid_data", "events must not be empty"],
    [500, {}, "server_error", "Server error processing prediction request"],
    [503, { detail: "Overloaded" }, "server_error", "Overloaded"],
  ])("maps a %i response %j to %s", async (status, body, expectedStatus, message) => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), { status, body });

    expect(await sdk.predict(MODEL)).toEqual({
      success: false,
      status: expectedStatus,
      message,
    });
  });

  test("returns network_error when the connection is dropped", async () => {
    const { sdk, server } = await startSdkWithSession();
    server.respondTo("POST", predictPath(MODEL), { drop: true });

    expect(await sdk.predict(MODEL)).toEqual({
      success: false,
      status: "network_error",
      message: "Network error - please check your connection",
    });
  });

  describe("without making any request", () => {
    test("returns invalid_model_id for a blank model", async () => {
      const { sdk, server } = await startSdkWithSession();

      for (const blank of ["", "   ", undefined, null, 7]) {
        expect(await sdk.predict(blank)).toEqual({
          success: false,
          status: "invalid_model_id",
          message: "Model ID is required and must be a non-empty string",
        });
      }
      expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    });

    test("returns not_initialized for an empty token", async () => {
      const { sdk, server } = await startSdkWithSession();
      sdk.initialize("");

      expect(await sdk.predict(MODEL)).toEqual({
        success: false,
        status: "not_initialized",
        message:
          "MoveoOne must be initialized with a valid token before using predict method",
      });
      expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    });

    test("returns no_session before start", async () => {
      const { sdk, server } = await startSdk();

      expect(await sdk.predict(MODEL)).toEqual({
        success: false,
        status: "no_session",
        message:
          "Session must be started before making predictions. Call start() method first.",
      });
      expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    });
  });

  describe("latency tracking", () => {
    test("left on, a latency report is sent to Dolphin after predict", async () => {
      const { sdk, server } = await startSdkWithSession();
      server.respondTo("POST", predictPath(MODEL), {
        delayMs: 100,
        body: { prediction_probability: 0.82, prediction_binary: true },
      });

      await sdk.predict(MODEL);

      const [report] = await server.waitForRequests("POST", LATENCY_PATH);
      const [prediction] = server.requestsTo("POST", predictPath(MODEL));
      expect(report.address).toBe(`${server.url}/api/prediction-latency`);
      expect(report.authorization).toBe(TOKEN);
      expect(report.body).toEqual({
        model_id: MODEL,
        session_id: prediction.body.session_id,
        client: "react-native",
        total_execution_time_ms: expect.any(Number),
        latency_data: { predict_timeout_ms: "500", remote_config_version: "0" },
      });
      expect(report.body.total_execution_time_ms).toBeGreaterThanOrEqual(95);
    });

    test("left on, a latency report is sent after a predict that timed out", async () => {
      const { sdk, server } = await startSdkWithSession();
      server.respondTo("POST", predictPath(MODEL), { hold: true });

      await sdk.predict(MODEL);

      const [report] = await server.waitForRequests("POST", LATENCY_PATH);
      expect(report.body.total_execution_time_ms).toBeGreaterThanOrEqual(490);
    });

    test("with calculateLatency(false), no latency report is sent", async () => {
      const { sdk, server } = await startSdkWithSession();
      sdk.calculateLatency(false);

      const result = await sdk.predict(MODEL);
      await sleep(300);

      expect(result.status).toBe("success");
      expect(server.requestsTo("POST", predictPath(MODEL))).toHaveLength(1);
      expect(server.requestsTo("POST", LATENCY_PATH)).toHaveLength(0);
    });
  });
});
