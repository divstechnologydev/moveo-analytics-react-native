import { buildSdk } from "../../src/internal/buildSdk";
import { startTestServer } from "./testServer";

export const TOKEN = "test-token";

export const EVENTS_PATH = "/api/analytic/event";
export const REMOTE_CONFIG_PATH = "/api/remote-config";
export const LATENCY_PATH = "/api/prediction-latency";
export const predictPath = (modelId) => `/api/models/${modelId}/predict`;

/** What an Integrator passes to `track` for a tap on the button `id`. */
export const tap = (id) => ({
  semanticGroup: "checkout",
  id,
  type: "button",
  action: "tap",
  value: "Pay",
});

const toTearDown = [];

/**
 * Starts a server of its own and builds an SDK instance of its own that sends
 * everything to it. Both are torn down after the current test.
 *
 * The SDK asks for its Remote Config as soon as it is built, so the response
 * to that request is given here: `remoteConfig` is a response as the test
 * server takes it. Without one the server answers `200 {}`, a Remote Config
 * with nothing set.
 *
 * `server` reuses the server of an earlier `startSdk` in the same test.
 *
 * `options` is the second argument an Integrator may give when creating the
 * instance, such as `{ remoteConfigEnabled: false }`; it is passed on as it
 * is, and left out when not given.
 *
 * Returns the SDK, the server and `logs`, the lines the SDK has logged.
 */
export async function startSdk({
  token = TOKEN,
  remoteConfig,
  remoteConfigRetryDelayMs = 150,
  remoteConfigTimeoutMs = 300,
  server,
  ...rest
} = {}) {
  if (!server) {
    server = await startTestServer();
    toTearDown.push({ server });
  }
  if (remoteConfig) {
    server.respondTo("GET", REMOTE_CONFIG_PATH, remoteConfig);
  }
  const logs = [];
  const environment = {
    eventServiceUrl: server.url,
    dolphinUrl: server.url,
    log: (line) => logs.push(line),
    remoteConfigRetryDelayMs,
    remoteConfigTimeoutMs,
  };
  const sdk =
    "options" in rest
      ? buildSdk(token, environment, rest.options)
      : buildSdk(token, environment);
  toTearDown.push({ sdk });
  return { sdk, server, logs };
}

/**
 * `startSdk` with logging on, so that `logs` shows what the SDK received and
 * which values are in effect.
 */
export async function startLoggingSdk(options) {
  const started = await startSdk(options);
  started.sdk.setLogging(true);
  return started;
}

/**
 * `startSdk` with a session started on it, once its Remote Config request has
 * been dealt with. `remoteConfig` is the response to that request.
 */
export async function startWithRemoteConfig(remoteConfig) {
  const started = await startSdk({ remoteConfig });
  await remoteConfigAnswered(started.server);
  started.sdk.start("checkout_screen");
  return started;
}

/** The line the SDK logs when a Remote Config of that version arrives. */
export const received = (version) => `Remote Config version ${version} received.`;

/**
 * The line the SDK logs for the values in effect and where each comes from.
 * The last three are, unless given, what an SDK started by `startLoggingSdk`
 * has with nothing else set: logging on by its Option, the rest by default.
 */
export const inEffect = (
  version,
  predictTimeout,
  maxBufferSize,
  {
    flushInterval = "10000ms (default)",
    logging = "on (Option)",
    latencyTracking = "on (default)",
  } = {}
) =>
  `Remote Config version ${version}. Predict timeout: ${predictTimeout}. ` +
  `Max buffer size: ${maxBufferSize}. Flush interval: ${flushInterval}. ` +
  `Logging: ${logging}. Latency tracking: ${latencyTracking}.`;

/** Resolves once the SDK has logged `line`. */
export function waitForLog(logs, line) {
  return waitUntil(() => logs.includes(line));
}

/**
 * Resolves once the server has answered the SDK's Remote Config request and
 * the SDK has had time to act on the answer. For when the SDK is not logging,
 * so that there is no line to wait for.
 */
export async function remoteConfigAnswered(server) {
  await server.waitForRequests("GET", REMOTE_CONFIG_PATH);
  await server.quiet();
}

/** The requests a server received other than those for the Remote Config. */
export function requestsBesidesRemoteConfig(server) {
  return server.requests.filter((request) => request.path !== REMOTE_CONFIG_PATH);
}

/** Real time passing, for asserting that something did not happen. */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves once `condition()` is true; rejects if it is not within `timeoutMs`. */
export async function waitUntil(condition, { timeoutMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`Condition not met within ${timeoutMs}ms: ${condition}`);
    }
    await sleep(5);
  }
}

afterEach(async () => {
  for (const { sdk, server } of toTearDown.splice(0).reverse()) {
    if (sdk) {
      // flush() is the public way to cancel a pending flush timer.
      sdk.flush();
    } else {
      await server.close();
    }
  }
});
