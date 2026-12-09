import { MoveoOneCore, PRODUCTION_ENVIRONMENT } from "./MoveoOneCore";

/**
 * Builds a separate SDK instance that talks to the given addresses. This is
 * the test seam: it is not exported from index.js and Integrators must not
 * use it.
 *
 * @param {string} token
 * @param {Object} environment
 * @param {string} environment.eventServiceUrl - address of the Event Service, no trailing slash
 * @param {string} environment.dolphinUrl - address of Dolphin, no trailing slash
 * @param {(line: any) => void} [environment.log] - receives each line the SDK logs;
 *   without it the SDK prints with console.log
 * @param {number} [environment.remoteConfigTimeoutMs] - the longest a Remote
 *   Config request may take; without it, the 10 seconds Integrators get
 * @param {number} [environment.remoteConfigRetryDelayMs] - how long after a
 *   failed Remote Config request the one retry is made; without it, the 5
 *   seconds Integrators get
 * @param {Object} [options] - what an Integrator may pass as the second
 *   argument when creating an instance, such as `{ remoteConfigEnabled: false }`
 */
export function buildSdk(
  token,
  { eventServiceUrl, dolphinUrl, log, remoteConfigTimeoutMs, remoteConfigRetryDelayMs },
  options
) {
  return new MoveoOneCore(
    token,
    {
      eventServiceUrl,
      dolphinUrl,
      log: log || PRODUCTION_ENVIRONMENT.log,
      remoteConfigTimeoutMs:
        remoteConfigTimeoutMs ?? PRODUCTION_ENVIRONMENT.remoteConfigTimeoutMs,
      remoteConfigRetryDelayMs:
        remoteConfigRetryDelayMs ?? PRODUCTION_ENVIRONMENT.remoteConfigRetryDelayMs,
    },
    options
  );
}
