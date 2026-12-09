import {
  EVENTS_PATH,
  inEffect,
  predictPath,
  requestsBesidesRemoteConfig,
  sleep,
  startSdk,
  tap,
} from "./support/testSdk";

const MODEL = "checkout-model";

/** An SDK with a session whose prediction requests are never answered. */
async function startSdkWithUnansweredPredictions() {
  const started = await startSdk();
  started.sdk.calculateLatency(false);
  started.sdk.start("checkout_screen");
  started.server.respondTo("POST", predictPath(MODEL), { hold: true });
  return started;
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

describe("the predict timeout Option", () => {
  test("once set, the next predict waits that long and says so", async () => {
    const { sdk } = await startSdkWithUnansweredPredictions();

    sdk.setPredictTimeout(200);
    const { result, waited } = await timePredict(sdk);

    expect(result).toEqual({
      success: false,
      status: "timeout",
      message: "Request timed out after 200ms",
    });
    expect(waited).toBeGreaterThanOrEqual(190);
    expect(waited).toBeLessThan(450);
  });

  test("raised, a response that the default would have missed is returned", async () => {
    const { sdk, server } = await startSdkWithUnansweredPredictions();
    server.respondTo("POST", predictPath(MODEL), {
      delayMs: 700,
      body: { prediction_probability: 0.82, prediction_binary: true },
    });

    sdk.setPredictTimeout(1500);

    expect(await sdk.predict(MODEL)).toEqual({
      success: true,
      status: "success",
      prediction_probability: 0.82,
      prediction_binary: true,
    });
  });

  test("limits the request as a whole: a response that arrives after it is not used", async () => {
    const { sdk, server } = await startSdkWithUnansweredPredictions();
    server.respondTo("POST", predictPath(MODEL), {
      delayMs: 350,
      body: { prediction_probability: 0.82, prediction_binary: true },
    });

    sdk.setPredictTimeout(200);
    const { result, waited } = await timePredict(sdk);

    expect(result.status).toBe("timeout");
    expect(waited).toBeLessThan(340);
  });

  test("changed between calls, each predict uses the value set when it was called", async () => {
    const { sdk } = await startSdkWithUnansweredPredictions();

    sdk.setPredictTimeout(300);
    const first = sdk.predict(MODEL);
    sdk.setPredictTimeout(150);
    const second = sdk.predict(MODEL);

    expect((await first).message).toBe("Request timed out after 300ms");
    expect((await second).message).toBe("Request timed out after 150ms");
  });

  test.each([
    [100, "Request timed out after 100ms"], // the lower limit, unchanged
    [99, "Request timed out after 100ms"], // one below it, clamped
    [-1, "Request timed out after 100ms"],
    [-0, "Request timed out after 100ms"],
  ])("set to %p, predict gives up with %p", async (requested, message) => {
    const { sdk } = await startSdkWithUnansweredPredictions();

    sdk.setPredictTimeout(requested);
    const { result, waited } = await timePredict(sdk);

    expect(result.message).toBe(message);
    expect(waited).toBeGreaterThanOrEqual(90);
    expect(waited).toBeLessThan(400);
  });

  test.each([
    [5000, "Request timed out after 5000ms"], // the upper limit, unchanged
    [5001, "Request timed out after 5000ms"], // one above it, clamped
    [1e21, "Request timed out after 5000ms"],
  ])("set to %p, predict gives up with %p", async (requested, message) => {
    const { sdk } = await startSdkWithUnansweredPredictions();

    sdk.setPredictTimeout(requested);
    const { result, waited } = await timePredict(sdk);

    expect(result.message).toBe(message);
    expect(waited).toBeGreaterThanOrEqual(4900);
    expect(waited).toBeLessThan(5900);
  }, 10000);
});

describe("the max buffer size Option", () => {
  test("once set, a flush is forced when that many events are buffered", async () => {
    const { sdk, server } = await startSdk();
    sdk.setMaxBufferSize(20);

    bufferEvents(sdk, 19);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);

    sdk.track("checkout_screen", tap("the_20th"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(20);
  });

  test("lowered below what is already buffered, the next tracked event forces a flush", async () => {
    const { sdk, server } = await startSdk();
    bufferEvents(sdk, 30);

    sdk.setMaxBufferSize(20);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0); // setting it does not flush by itself

    sdk.track("checkout_screen", tap("the_31st"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(31);
  });
});

describe("the limits of the max buffer size Option", () => {
  test.each([
    [10, 10], // the lower limit, unchanged
    [9, 10], // one below it, clamped
    [5000, 5000], // the upper limit, unchanged
    [5001, 5000], // one above it, clamped
  ])("set to %i, a flush is forced at %i buffered events", async (requested, applied) => {
    const { sdk, server } = await startSdk();
    sdk.setMaxBufferSize(requested);

    bufferEvents(sdk, applied - 1);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);

    sdk.track("checkout_screen", tap("the_last"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(applied);
  });
});

const NOT_A_WHOLE_NUMBER = [
  250.5,
  "250",
  null,
  undefined,
  NaN,
  Infinity,
  true,
  {},
  [250],
  Object.create(null),
];

describe("a value that is not a whole number", () => {
  test.each(NOT_A_WHOLE_NUMBER)(
    "%p as the predict timeout is ignored and the default stays",
    async (value) => {
      const { sdk } = await startSdkWithUnansweredPredictions();

      expect(() => sdk.setPredictTimeout(value)).not.toThrow();
      const { result, waited } = await timePredict(sdk);

      expect(result.message).toBe("Request timed out after 500ms");
      expect(waited).toBeGreaterThanOrEqual(490);
    }
  );

  test.each(NOT_A_WHOLE_NUMBER)(
    "%p as the predict timeout is ignored and the timeout set before stays",
    async (value) => {
      const { sdk } = await startSdkWithUnansweredPredictions();
      sdk.setPredictTimeout(200);

      expect(() => sdk.setPredictTimeout(value)).not.toThrow();
      const { result, waited } = await timePredict(sdk);

      expect(result.message).toBe("Request timed out after 200ms");
      expect(waited).toBeLessThan(450);
    }
  );

  test.each(NOT_A_WHOLE_NUMBER)(
    "%p as the max buffer size is ignored and the size set before stays",
    async (value) => {
      const { sdk, server } = await startSdk();
      sdk.setMaxBufferSize(20);

      expect(() => sdk.setMaxBufferSize(value)).not.toThrow();
      bufferEvents(sdk, 19);
      await sleep(100);
      expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
      sdk.track("checkout_screen", tap("the_20th"));

      const [request] = await server.waitForRequests("POST", EVENTS_PATH);
      expect(request.body.events).toHaveLength(20);
    }
  );

  test("as the max buffer size is ignored and the default stays", async () => {
    const { sdk, server } = await startSdk();
    for (const value of NOT_A_WHOLE_NUMBER) {
      sdk.setMaxBufferSize(value);
    }

    bufferEvents(sdk, 499);
    await sleep(100);
    expect(requestsBesidesRemoteConfig(server)).toHaveLength(0);
    sdk.track("checkout_screen", tap("the_500th"));

    const [request] = await server.waitForRequests("POST", EVENTS_PATH);
    expect(request.body.events).toHaveLength(500);
  });
});

describe("with logging on, setting an Option", () => {
  test("logs the requested and applied values when the value is clamped", async () => {
    const { sdk, logs } = await startSdk();
    sdk.setLogging(true);

    sdk.setPredictTimeout(99);
    sdk.setPredictTimeout(5001);
    sdk.setMaxBufferSize(9);
    sdk.setMaxBufferSize(5001);

    expect(logs).toEqual([
      "Predict timeout 99ms is outside 100 to 5000ms; using 100ms.",
      inEffect(0, "100ms (Option)", "500 events (default)"),
      "Predict timeout 5001ms is outside 100 to 5000ms; using 5000ms.",
      inEffect(0, "5000ms (Option)", "500 events (default)"),
      "Max buffer size 9 events is outside 10 to 5000 events; using 10 events.",
      inEffect(0, "5000ms (Option)", "10 events (Option)"),
      "Max buffer size 5001 events is outside 10 to 5000 events; using 5000 events.",
      inEffect(0, "5000ms (Option)", "5000 events (Option)"),
    ]);
  });

  test("logs the requested value and the value kept when the value is ignored", async () => {
    const { sdk, logs } = await startSdk();
    sdk.setLogging(true);

    sdk.setPredictTimeout("250");
    sdk.setPredictTimeout(200);
    sdk.setPredictTimeout(250.5);
    sdk.setMaxBufferSize(undefined);
    sdk.setMaxBufferSize(20);
    sdk.setMaxBufferSize(NaN);
    sdk.setMaxBufferSize(Object.create(null));
    sdk.setMaxBufferSize([250]);

    expect(logs).toEqual([
      'Predict timeout "250" is not a whole number; keeping 500ms.',
      inEffect(0, "200ms (Option)", "500 events (default)"),
      "Predict timeout 250.5 is not a whole number; keeping 200ms.",
      "Max buffer size undefined is not a whole number; keeping 500 events.",
      inEffect(0, "200ms (Option)", "20 events (Option)"),
      "Max buffer size NaN is not a whole number; keeping 20 events.",
      "Max buffer size of type object is not a whole number; keeping 20 events.",
      "Max buffer size of type object is not a whole number; keeping 20 events.",
    ]);
  });

  test("logs only the values now in effect when the value is used as given", async () => {
    const { sdk, logs } = await startSdk({ remoteConfig: { hold: true } });
    sdk.setLogging(true);

    sdk.setPredictTimeout(100);
    sdk.setPredictTimeout(5000);
    sdk.setMaxBufferSize(10);
    sdk.setMaxBufferSize(5000);

    expect(logs).toEqual([
      inEffect(0, "100ms (Option)", "500 events (default)"),
      inEffect(0, "5000ms (Option)", "500 events (default)"),
      inEffect(0, "5000ms (Option)", "10 events (Option)"),
      inEffect(0, "5000ms (Option)", "5000 events (Option)"),
    ]);
  });
});

test("with logging off, a clamped or ignored Option logs nothing", async () => {
  const { sdk, logs } = await startSdk();

  sdk.setPredictTimeout(99);
  sdk.setPredictTimeout("250");
  sdk.setMaxBufferSize(5001);
  sdk.setMaxBufferSize(null);

  expect(logs).toEqual([]);
});
