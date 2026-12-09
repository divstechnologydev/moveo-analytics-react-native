import { inspect } from "util";

import { loadMoveoOne } from "./support/publicSdk";
import {
  EVENTS_PATH,
  LATENCY_PATH,
  TOKEN,
  inEffect,
  predictPath,
  received,
  remoteConfigAnswered,
  sleep,
  startLoggingSdk,
  startSdk,
  tap,
  waitForLog,
  waitUntil,
} from "./support/testSdk";

const MODEL = "checkout-model";

/**
 * A session with events, a flush, a prediction that succeeds, one that is
 * refused, one that times out, and the latency report of each.
 */
async function runSession({ sdk, server }) {
  sdk.start("checkout_screen");
  sdk.track("checkout_screen", tap("pay"));
  sdk.flush();
  await server.waitForRequests("POST", EVENTS_PATH);

  server.respondTo("POST", predictPath(MODEL), {
    body: { prediction_probability: 0.82, prediction_binary: true },
  });
  await sdk.predict(MODEL);
  server.respondTo("POST", predictPath(MODEL), { status: 404 });
  await sdk.predict(MODEL);
  server.respondTo("POST", predictPath(MODEL), { hold: true });
  sdk.setPredictTimeout(100);
  await sdk.predict(MODEL);

  await server.waitForRequests("POST", LATENCY_PATH, { count: 3 });
  await server.quiet();
}

describe("logging turned on in the Remote Config", () => {
  test("logs as setLogging(true) does, from the moment the response arrives", async () => {
    const { sdk, logs } = await startSdk({
      remoteConfig: { delayMs: 150, body: { version: 3, logging_enabled: true } },
    });

    sdk.start("checkout_screen"); // before the response: logging is off
    expect(logs).toEqual([]);
    await waitForLog(logs, received(3));
    sdk.track("checkout_screen", tap("pay"));

    expect(logs).toEqual([
      received(3),
      inEffect(3, "500ms (default)", "500 events (default)", {
        logging: "on (Remote Config)",
      }),
      "track",
    ]);
  });

  test("logs although the Integrator called setLogging(false)", async () => {
    const { sdk, logs } = await startSdk({
      remoteConfig: { body: { version: 3, logging_enabled: true } },
    });
    sdk.setLogging(false);
    await waitForLog(logs, received(3));

    sdk.start("checkout_screen");

    expect(logs.slice(-3)).toEqual(["start", "flush", "setting flush timeout"]);
  });
});

describe("logging turned off in the Remote Config", () => {
  test("stops the SDK logging although the Integrator called setLogging(true)", async () => {
    const started = await startLoggingSdk({
      remoteConfig: { delayMs: 150, body: { version: 3, logging_enabled: false } },
    });
    const { sdk, server, logs } = started;

    sdk.start("checkout_screen"); // before the response: the Option is in effect
    expect(logs).toEqual(["start", "flush", "setting flush timeout"]);
    await remoteConfigAnswered(server);
    logs.length = 0;

    sdk.setLogging(true);
    await runSession(started);

    expect(logs).toEqual([]);
  });
});

describe("a logging value missing from the Remote Config", () => {
  test("leaves setLogging(true) in effect", async () => {
    const { logs } = await startLoggingSdk({
      remoteConfig: { body: { version: 3, flush_interval_ms: 2000 } },
    });

    await waitForLog(logs, received(3));

    expect(logs).toContain(
      inEffect(3, "500ms (default)", "500 events (default)", {
        flushInterval: "2000ms (Remote Config)",
        logging: "on (Option)",
      })
    );
  });

});

describe("with logging off and nothing set remotely, a session with failed requests prints nothing", () => {
  test.each([
    ["a Remote Config with nothing set", { body: { version: 3 } }],
    ["a Remote Config that sets something else", { body: { version: 3, flush_interval_ms: 2000 } }],
    ["a Remote Config request that fails", { status: 500 }],
    ["a Remote Config request that gets no response", { drop: true }],
  ])("after %s", async (_, remoteConfig) => {
    const started = await startSdk({ remoteConfig });
    started.server.respondTo("POST", EVENTS_PATH, { status: 500 });
    started.server.respondTo("POST", LATENCY_PATH, { status: 500 });

    await runSession(started);
    await sleep(400); // past the Remote Config retry

    expect(started.logs).toEqual([]);
  });
});

describe("a logging value that is not true or false", () => {
  test.each(["1", "0", '"true"', '"false"', "null", "[true]", "{}"])(
    "logging_enabled %s is ignored and the rest is applied",
    async (written) => {
      const { logs } = await startLoggingSdk({
        remoteConfig: {
          rawBody: `{"version": 4, "logging_enabled": ${written}, "max_buffer_size": 20}`,
        },
      });

      await waitForLog(logs, received(4));

      expect(logs).toContain(
        inEffect(4, "500ms (default)", "20 events (Remote Config)", {
          logging: "on (Option)",
        })
      );
    }
  );

  test.each(["1", '"true"'])(
    "logging_enabled %s does not turn logging on",
    async (written) => {
      const { sdk, server, logs } = await startSdk({
        remoteConfig: { rawBody: `{"version": 4, "logging_enabled": ${written}}` },
      });
      await remoteConfigAnswered(server);

      sdk.start("checkout_screen");

      expect(logs).toEqual([]);
    }
  );
});

describe("a failed request, with logging on", () => {
  test("for events is logged as the error's text and the HTTP status", async () => {
    const { sdk, server, logs } = await startLoggingSdk();
    server.respondTo("POST", EVENTS_PATH, { status: 500 });

    sdk.start("checkout_screen");
    sdk.flush();

    await waitForLog(
      logs,
      "Failed to send events: Request failed with status code 500 (HTTP status 500)."
    );
  });

  test("for events that got no response is logged as the error's text alone", async () => {
    const { sdk, server, logs } = await startLoggingSdk();
    server.respondTo("POST", EVENTS_PATH, { drop: true });

    sdk.start("checkout_screen");
    sdk.flush();

    await waitUntil(() => logs.some((line) => line.startsWith("Failed to send events: ")));
    const line = logs.find((entry) => entry.startsWith("Failed to send events: "));
    expect(line).toMatch(/^Failed to send events: .+\.$/);
    expect(line).not.toContain("HTTP status");
  });

  test("for a prediction is logged whole: the model, the error's text and the HTTP status", async () => {
    const { sdk, server, logs } = await startLoggingSdk();
    server.respondTo("POST", predictPath(MODEL), { status: 404 });
    sdk.calculateLatency(false);
    sdk.start("checkout_screen");

    await sdk.predict(MODEL);

    expect(logs).toContain(
      'predict - error for model "checkout-model": ' +
        "Request failed with status code 404 (HTTP status 404)."
    );
  });

  test("for a prediction that timed out is logged whole, with no HTTP status", async () => {
    const { sdk, server, logs } = await startLoggingSdk();
    server.respondTo("POST", predictPath(MODEL), { hold: true });
    sdk.calculateLatency(false);
    sdk.setPredictTimeout(100);
    sdk.start("checkout_screen");

    await sdk.predict(MODEL);

    expect(logs).toContain(
      'predict - error for model "checkout-model": timeout of 100ms exceeded.'
    );
  });

  test("for a latency report is logged whole: the model, the error's text and the HTTP status", async () => {
    const { sdk, server, logs } = await startLoggingSdk();
    server.respondTo("POST", LATENCY_PATH, { status: 503 });
    sdk.start("checkout_screen");

    await sdk.predict(MODEL);

    await waitForLog(
      logs,
      'Failed to send latency data for model "checkout-model": ' +
        "Request failed with status code 503 (HTTP status 503)."
    );
  });

  test("for the Remote Config is logged as a message with the HTTP status", async () => {
    const { logs } = await startLoggingSdk({ remoteConfig: { status: 401 } });

    await waitForLog(logs, "Remote Config fetch failed: HTTP status 401.");
  });
});

test("events that were sent are logged as a message", async () => {
  const { sdk, server, logs } = await startLoggingSdk();
  server.respondTo("POST", EVENTS_PATH, { body: { received: 2, token: TOKEN } });

  sdk.start("checkout_screen");
  sdk.track("checkout_screen", tap("pay"));
  sdk.flush();

  await waitForLog(logs, "2 events sent.");
});

describe("with logging on, a session with successful and failed requests of every kind", () => {
  /** Runs it, and returns everything the SDK handed to its log function. */
  async function everythingLogged(remoteConfig) {
    const started = await startLoggingSdk({ remoteConfig });
    const { sdk, server, logs } = started;

    await runSession(started); // every request succeeds, bar the predictions meant to fail
    server.respondTo("POST", EVENTS_PATH, { status: 500 });
    server.respondTo("POST", LATENCY_PATH, { status: 500 });
    server.respondTo("POST", predictPath(MODEL), { status: 401 });
    sdk.track("checkout_screen", tap("cancel"));
    sdk.flush();
    await sdk.predict(MODEL);
    server.respondTo("POST", EVENTS_PATH, { drop: true });
    server.respondTo("POST", LATENCY_PATH, { drop: true });
    server.respondTo("POST", predictPath(MODEL), { drop: true });
    sdk.track("checkout_screen", tap("back"));
    sdk.flush();
    await sdk.predict(MODEL);
    await waitUntil(
      () => logs.filter((line) => String(line).startsWith("Failed to send")).length >= 4
    );
    await sleep(100);
    return logs;
  }

  test.each([
    ["a Remote Config that arrives", { body: { version: 3, predict_timeout_ms: 300 } }],
    ["a Remote Config request that is refused", { status: 401 }],
    ["a Remote Config request that gets no response", { drop: true }],
  ])("and %s, logs messages only and never the Token", async (_, remoteConfig) => {
    const logs = await everythingLogged(remoteConfig);

    expect(logs.some((line) => String(line).startsWith("predict - error"))).toBe(true);
    for (const line of logs) {
      expect(typeof line).toBe("string");
      expect(inspect(line, { depth: null })).not.toContain(TOKEN);
    }
  });
});

test("an Integrator's instance prints a failed request as one message after the unchanged prefix", async () => {
  const { MoveoOne, server } = await loadMoveoOne();
  server.respondTo("POST", EVENTS_PATH, { status: 500 });
  const printed = jest.spyOn(console, "log").mockImplementation(() => {});
  const sdk = new MoveoOne(TOKEN);
  const failure = ([, message]) => String(message).startsWith("Failed to send events");
  try {
    sdk.setLogging(true);
    sdk.start("checkout_screen");
    sdk.flush();
    await waitUntil(() => printed.mock.calls.some(failure));

    expect(printed.mock.calls.find(failure)).toEqual([
      "MoveoOne ->",
      "Failed to send events: Request failed with status code 500 (HTTP status 500).",
    ]);
    for (const call of printed.mock.calls) {
      expect(call).toHaveLength(2);
      expect(call[0]).toBe("MoveoOne ->");
      expect(typeof call[1]).toBe("string");
      expect(call[1]).not.toContain(TOKEN);
    }
  } finally {
    sdk.setLogging(false);
    printed.mockRestore();
  }
});
