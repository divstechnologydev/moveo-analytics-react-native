import axios from "axios";

import { version as LIB_VERSION } from "../../package.json";
import { remoteConfigFrom } from "./settings";

const REMOTE_CONFIG_PATH = "/api/remote-config";

/**
 * Asks the Event Service once for the Remote Config of the Organization the
 * Token belongs to. Never rejects. Resolves with one of:
 *
 *   { remoteConfig }       the Remote Config received, ready to be obeyed
 *   { failure, mayPass }   why there is none, as a line for the log, and
 *                          whether the cause may pass so that trying again
 *                          is worthwhile
 *
 * @param {Object} request
 * @param {string} request.eventServiceUrl - address of the Event Service, no trailing slash
 * @param {string} request.token
 * @param {number} request.timeoutMs - the longest the whole request may take
 */
export async function fetchRemoteConfig({ eventServiceUrl, token, timeoutMs }) {
  const address = `${eventServiceUrl}${REMOTE_CONFIG_PATH}`;
  let response;
  try {
    response = await axios.get(address, {
      params: { platform: "react-native", lib_version: LIB_VERSION },
      headers: { Authorization: token, "Cache-Control": "no-store" },
      timeout: timeoutMs,
    });
  } catch (error) {
    if (!error || !error.response) {
      // No response at all: no network, or the time limit passed.
      const reason = (error && error.message) || "no response";
      return { failure: reason, mayPass: true };
    }
    response = error.response;
  }

  // The other SDKs refuse to follow a redirect. This one cannot: React
  // Native's networking follows redirects natively before JavaScript sees
  // anything, and offers JavaScript no way to turn that off. So the check is
  // made afterwards, on where the response finally came from, whatever its
  // status.
  const finalAddress = finalAddressOf(response);
  if (finalAddress !== undefined && withoutQuery(finalAddress) !== address) {
    return {
      failure: "the response came from another address and was discarded",
      mayPass: false,
    };
  }

  if (response.status !== 200) {
    return { failure: `HTTP status ${response.status}`, mayPass: response.status >= 500 };
  }
  const remoteConfig = remoteConfigFrom(response.data);
  if (!remoteConfig) {
    return { failure: "the response is not a JSON object", mayPass: false };
  }
  return { remoteConfig };
}

/**
 * The address the response was finally served from, after any redirects, or
 * undefined when the HTTP stack does not say. On a phone axios sends through
 * XMLHttpRequest, which has `responseURL`; under Node it sends through Node's
 * HTTP stack, which puts `responseUrl` on the incoming message.
 */
function finalAddressOf(response) {
  const request = response.request;
  const address =
    request && (request.responseURL || (request.res && request.res.responseUrl));
  return typeof address === "string" && address !== "" ? address : undefined;
}

function withoutQuery(address) {
  return address.split(/[?#]/)[0];
}
