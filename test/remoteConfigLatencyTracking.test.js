import {
  LATENCY_PATH,
  REMOTE_CONFIG_PATH,
  inEffect,
  predictPath,
  received,
  sleep,
  startLoggingSdk,
  startSdk,
  waitForLog,
} from "./support/testSdk";

const MODEL = "checkout-model";

const reports = (server) => server.requestsTo("POST", LATENCY_PATH);

/** Starts an SDK with a session, once its Remote Config has been dealt with. */
async function startWithRemoteConfig(remoteConfig) {
  const started = await startSdk({ remoteConfig });
  await started.server.waitForRequests("GET", REMOTE_CONFIG_PATH);
  await started.server.quiet();
  started.sdk.start("checkout_screen");
  return started;
}

/** Long enough for a latency report to have been sent, had there been one. */
const pastAnyReport = () => sleep(300);

describe("latency tracking turned off in the Remote Config", () => {
  test("sends no latency report after predict, although the Integrator called calculateLatency(true)", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, latency_tracking_enabled: false },
    });
    sdk.calculateLatency(true);

    const result = await sdk.predict(MODEL);
    await pastAnyReport();

    expect(result.status).toBe("success");
    expect(reports(server)).toHaveLength(0);
  });

  test("sends none after the default either, whatever the prediction's outcome", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, latency_tracking_enabled: false, predict_timeout_ms: 100 },
    });

    for (const response of [{ status: 202 }, { status: 404 }, { drop: true }, { hold: true }]) {
      server.respondTo("POST", predictPath(MODEL), response);
      await sdk.predict(MODEL);
    }
    await pastAnyReport();

    expect(server.requestsTo("POST", predictPath(MODEL))).toHaveLength(4);
    expect(reports(server)).toHaveLength(0);
  });
});

describe("latency tracking turned on in the Remote Config", () => {
  test("sends a latency report after predict, although the Integrator called calculateLatency(false)", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, latency_tracking_enabled: true },
    });
    sdk.calculateLatency(false);

    await sdk.predict(MODEL);

    const [report] = await server.waitForRequests("POST", LATENCY_PATH);
    expect(report.body.model_id).toBe(MODEL);
  });
});

describe("a latency tracking value missing from the Remote Config", () => {
  test("leaves calculateLatency(false) in effect", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, logging_enabled: false },
    });
    sdk.calculateLatency(false);

    await sdk.predict(MODEL);
    await pastAnyReport();

    expect(reports(server)).toHaveLength(0);
  });

  test("leaves latency tracking on by default", async () => {
    const { sdk, server } = await startWithRemoteConfig({
      body: { version: 3, logging_enabled: false },
    });

    await sdk.predict(MODEL);

    await server.waitForRequests("POST", LATENCY_PATH);
  });
});

describe("a latency tracking value that is not true or false", () => {
  test.each(["0", "1", '"false"', '"true"', "null", "[false]"])(
    "latency_tracking_enabled %s is ignored and the rest is applied",
    async (written) => {
      const { sdk, logs } = await startLoggingSdk({
        remoteConfig: {
          rawBody: `{"version": 4, "latency_tracking_enabled": ${written}, "max_buffer_size": 20}`,
        },
      });
      sdk.calculateLatency(false);

      await waitForLog(logs, received(4));

      expect(logs).toContain(
        inEffect(4, "500ms (default)", "20 events (Remote Config)", {
          latencyTracking: "off (Option)",
        })
      );
    }
  );

  test.each(["0", '"false"'])(
    "latency_tracking_enabled %s does not turn latency tracking off",
    async (written) => {
      const { sdk, server } = await startWithRemoteConfig({
        rawBody: `{"version": 4, "latency_tracking_enabled": ${written}}`,
      });

      await sdk.predict(MODEL);

      await server.waitForRequests("POST", LATENCY_PATH);
    }
  );
});

describe("a latency tracking value that arrives mid-session", () => {
  test("is read when each predict finishes: none for the Option before it, a report from the prediction it arrived during", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 250, body: { version: 3, latency_tracking_enabled: true } },
      remoteConfigTimeoutMs: 2000,
    });
    sdk.calculateLatency(false);
    sdk.setPredictTimeout(1000);
    sdk.start("checkout_screen");

    await sdk.predict(MODEL); // finishes before the Remote Config arrives
    await sleep(100);
    expect(reports(server)).toHaveLength(0);

    server.respondTo("POST", predictPath(MODEL), { delayMs: 500 });
    const underWay = sdk.predict(MODEL); // starts before it arrives, finishes after
    await waitForLog(logs, received(3));
    expect(reports(server)).toHaveLength(0);
    await underWay;

    await server.waitForRequests("POST", LATENCY_PATH);
    await sdk.predict(MODEL);
    await server.waitForRequests("POST", LATENCY_PATH, { count: 2 });
  });

  test("turned off, stops the reports from the next prediction", async () => {
    const { sdk, server, logs } = await startLoggingSdk({
      remoteConfig: { delayMs: 250, body: { version: 3, latency_tracking_enabled: false } },
      remoteConfigTimeoutMs: 2000,
    });
    sdk.start("checkout_screen");

    await sdk.predict(MODEL);
    await server.waitForRequests("POST", LATENCY_PATH);
    await waitForLog(logs, received(3));
    await sdk.predict(MODEL);
    await pastAnyReport();

    expect(reports(server)).toHaveLength(1);
  });
});

test("the three settings set together in one Remote Config are each obeyed and logged with their source", async () => {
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
