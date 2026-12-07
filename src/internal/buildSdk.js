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
 */
export function buildSdk(token, { eventServiceUrl, dolphinUrl, log }) {
  return new MoveoOneCore(token, {
    eventServiceUrl,
    dolphinUrl,
    log: log || PRODUCTION_ENVIRONMENT.log,
  });
}
