import axios from "axios";

import { version as LIB_VERSION } from "../../package.json";
import { fetchRemoteConfig } from "./remoteConfig";
import { Settings, remoteConfigEnabledIn } from "./settings";

/**
 * Where an SDK instance sends its requests and its log lines, and how long it
 * waits when fetching its Remote Config. Integrators always get this one,
 * through `MoveoOne`; only the tests build another.
 */
export const PRODUCTION_ENVIRONMENT = Object.freeze({
  eventServiceUrl: "https://api.moveo.one",
  dolphinUrl: "https://dolphin-prod-229920351162.europe-west1.run.app",
  log: (msg) => console.log("MoveoOne ->", msg),
  remoteConfigTimeoutMs: 10 * 1000,
  remoteConfigRetryDelayMs: 5 * 1000,
});

/**
 * Starts a Remote Config request in the background unless Remote Config is
 * off, which it logs, or the SDK's Token is blank or a Remote Config is
 * already held for it. Whether to fetch is decided from what `sdk.settings`
 * holds alone; no record of requests under way is kept, so two calls in quick
 * succession can each start a request, and both responses carry the same
 * values.
 *
 * Returns at once, and nothing it starts can throw or reject into the caller.
 * Only creating an SDK instance and `initialize` call it.
 */
function fetchRemoteConfigIfNeeded(sdk, { isRetry = false } = {}) {
  const { settings, environment } = sdk;
  const token = settings.token;
  if (!settings.remoteConfigEnabled) {
    sdk.log("Remote Config is off.");
    return;
  }
  if (typeof token !== "string" || token.trim() === "" || settings.hasRemoteConfig) {
    return;
  }
  fetchRemoteConfig({
    eventServiceUrl: environment.eventServiceUrl,
    token,
    timeoutMs: environment.remoteConfigTimeoutMs,
  })
    .then((result) => {
      if (settings.token !== token) {
        sdk.log("Remote Config response discarded: the Token has changed.");
        return;
      }
      if (!settings.remoteConfigEnabled) {
        sdk.log("Remote Config response discarded: Remote Config is off.");
        return;
      }
      if (result.remoteConfig) {
        settings.setRemoteConfig(result.remoteConfig);
        return;
      }
      sdk.log(`Remote Config fetch failed: ${result.failure}.`);
      if (result.mayPass && !isRetry) {
        setTimeout(() => {
          if (settings.token === token && settings.remoteConfigEnabled) {
            fetchRemoteConfigIfNeeded(sdk, { isRetry: true });
          }
        }, environment.remoteConfigRetryDelayMs);
      }
    })
    .catch(() => {});
}

/**
 * A failed request as it is logged: the error's text and, when the service
 * answered, the HTTP status. The error itself is never logged, because it
 * carries the request's headers and so the Token.
 */
function failureText(error) {
  const text = (error && error.message) || "unknown error";
  const status = error && error.response && error.response.status;
  return status ? `${text} (HTTP status ${status})` : text;
}

/**
 * The whole SDK, with its environment passed in. Internal: Integrators use
 * `MoveoOne`, which fixes the environment to production.
 */
export class MoveoOneCore {
  /**
   * @param {string} token
   * @param {Object} environment - see `PRODUCTION_ENVIRONMENT`
   * @param {Object} [options] - `{ remoteConfigEnabled: false }` turns Remote
   *   Config off; anything else leaves it on
   */
  constructor(token, environment, options) {
    if (typeof token !== "string" || token.trim() === "") {
      throw new Error("Invalid token provided");
    }
    this.environment = environment;
    this.buffer = [];
    this.settings = new Settings(
      token,
      (line) => this.log(line),
      remoteConfigEnabledIn(options)
    );
    this.flushTimeout = null;
    this.started = false;
    this.context = "";
    this.sessionId = "";
    this.customPush = false;
    fetchRemoteConfigIfNeeded(this);
  }

  /**
   * Sets the Token and whether Remote Config is on, and fetches the Remote
   * Config if it is.
   * @param {string} token
   * @param {Object} [options] - `{ remoteConfigEnabled: false }` turns Remote
   *   Config off; anything else, and leaving it out, turns it on
   */
  initialize(token, options) {
    this.settings.initialize(token, remoteConfigEnabledIn(options));
    fetchRemoteConfigIfNeeded(this);
  }

  getToken() {
    return this.settings.token;
  }

  setLogging(enabled) {
    this.settings.setLogging(enabled);
    // Said here because an instance is created with logging off, so the line
    // logged then is never seen.
    if (!this.settings.remoteConfigEnabled) {
      this.log("Remote Config is off.");
    }
  }

  setFlushInterval(interval) {
    this.settings.setFlushInterval(interval);
  }

  /**
   * Sets the longest `predict` waits for the prediction request.
   * @param {number} timeoutMs - whole milliseconds, 100 to 5000
   */
  setPredictTimeout(timeoutMs) {
    this.settings.setPredictTimeout(timeoutMs);
  }

  /**
   * Sets the number of buffered events at which a flush is forced.
   * @param {number} size - whole number of events, 10 to 5000
   */
  setMaxBufferSize(size) {
    this.settings.setMaxBufferSize(size);
  }

  isCustomFlush() {
    return this.customPush;
  }

  calculateLatency(enabled) {
    this.settings.setLatencyTracking(enabled);
  }

  start(context, metadata = {}) {
    if (!this.started) {
      this.log("start");
      this.flushOrRecord(true);
      this.started = true;
      this.context = context;
      this.sessionId = `sid_${this.generateUUID()}`;

      const modifiedMetadata = {
        libVersion: LIB_VERSION,
        ...metadata,
      };

      this.addEventToBuffer(
        context,
        "start_session",
        {},
        modifiedMetadata
      );
      this.flushOrRecord(false);
    }
  }

  track(context, moveoOneData) {
    this.log("track");
    const properties = this.prepareProperties(moveoOneData);
    this.trackInternal(context, properties, moveoOneData.metadata || {});
  }

  tick(moveoOneData) {
    this.log("tick");
    const properties = this.prepareProperties(moveoOneData);
    this.tickInternal(properties, moveoOneData.metadata || {});
  }

  updateSessionMetadata(metadata) {
    this.log("update session metadata");
    if (this.started) {
      this.addEventToBuffer(
        this.context,
        "update_metadata",
        {},
        metadata
      );
      this.flushOrRecord(false);
    }
  }

  updateAdditionalMetadata(additionalMetadata) {
    this.log("update additional metadata");
    if (this.started) {
      this.buffer.push({
        c: this.context,
        type: "update_metadata",
        t: Date.now(),
        prop: {},
        meta: {},
        additionalMeta: additionalMetadata,
        sId: this.sessionId,
      });
      this.flushOrRecord(false);
    }
  }

  trackInternal(context, properties, metadata) {
    if (!this.started) {
      this.start(context, metadata);
    }
    this.addEventToBuffer(context, "track", properties, metadata);
    this.flushOrRecord(false);
  }

  tickInternal(properties, metadata) {
    if (!this.context) {
      this.verifyContext(this.context);
      this.start(this.context, metadata);
    }
    this.addEventToBuffer(
      this.context,
      "track",
      properties,
      metadata
    );
    this.flushOrRecord(false);
  }

  flushOrRecord(isStopOrStart) {
    if (!this.customPush) {
      if (this.buffer.length >= this.settings.maxBufferSize || isStopOrStart) {
        this.flush();
      } else {
        if (!this.flushTimeout) {
          this.setFlushTimeout();
        }
      }
    }
  }

  addEventToBuffer(context, type, prop, metadata) {
    this.buffer.push({
      c: context,
      type: type,
      t: Date.now(),
      prop: prop,
      meta: metadata,
      sId: this.sessionId,
    });
  }

  flush() {
    if (!this.customPush) {
      this.log("flush");
      this.clearFlushTimeout();
      if (this.buffer.length > 0) {
        const dataToSend = [...this.buffer];
        this.sendDataToServer(dataToSend);
        this.buffer = [];
      }
    }
  }

  customFlush() {
    if (this.customPush) {
      const dataToSend = [...this.buffer];
      this.buffer = [];
      return dataToSend;
    }
    return [];
  }

  sendDataToServer(dataToSend) {
    axios
      .post(
        `${this.environment.eventServiceUrl}/api/analytic/event`,
        { events: dataToSend },
        {
          headers: { Authorization: this.settings.token },
        }
      )
      .then(() => this.log(`${dataToSend.length} events sent.`))
      .catch((error) => this.log(`Failed to send events: ${failureText(error)}.`));
  }

  /**
   * Sends the latency report of one `predict` call, under the Token that
   * call was sent with, which may no longer be the current one.
   */
  async sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData) {
    try {
      const latencyRequest = {
        model_id: modelId,
        session_id: this.sessionId,
        client: "react-native",
        total_execution_time_ms: totalExecutionTimeMs,
        latency_data: latencyData
      };

      await axios.post(
        `${this.environment.dolphinUrl}/api/prediction-latency`,
        latencyRequest,
        {
          headers: {
            Authorization: token,
            "Content-Type": "application/json"
          },
          timeout: 5000 // 5 second timeout for latency tracking
        }
      );

    } catch (error) {
      this.log(`Failed to send latency data for model "${modelId}": ${failureText(error)}.`);
    }
  }

  setFlushTimeout() {
    this.log("setting flush timeout");
    this.flushTimeout = setTimeout(() => {
      this.flush();
    }, this.settings.flushIntervalMs);
  }

  clearFlushTimeout() {
    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
      this.flushTimeout = null;
    }
  }

  verifyContext(context) {
    if (typeof context !== "string" || context.trim() === "") {
      throw new Error("Invalid context provided.");
    }
  }

  verifyProps(props) {
    if (typeof props !== "object" || props === null) {
      throw new Error("Invalid properties provided.");
    }
  }

  /**
   * The one way the SDK prints. `line` is always a message: never an error
   * object or a response, which can carry a request's headers and so the
   * Token.
   */
  log(line) {
    if (this.settings.loggingEnabled) {
      this.environment.log(line);
    }
  }

  isStarted() {
    return this.started;
  }

  getContext() {
    return this.context;
  }

  prepareProperties(moveoOneData) {
    let properties = {};
    properties["sg"] = moveoOneData.semanticGroup || "";
    properties["eID"] = moveoOneData.id || "";
    properties["eA"] = moveoOneData.action || "";
    properties["eT"] = moveoOneData.type || "";

    if (typeof moveoOneData.value === "string") {
      properties["eV"] = moveoOneData.value;
    } else if (Array.isArray(moveoOneData.value)) {
      properties["eV"] = moveoOneData.value.join(",");
    } else if (typeof moveoOneData.value === "number") {
      properties["eV"] = moveoOneData.value.toString();
    } else {
      properties["eV"] = "-";
    }

    return properties;
  }

  /**
   * Makes a prediction request to the Dolphin service
   * @param {string} modelId - The model ID to use for prediction
   * @returns {Promise<Object>} Promise that resolves to prediction result or error
   */
  async predict(modelId) {
    // Validate model ID
    if (typeof modelId !== "string" || modelId.trim() === "") {
      return {
        success: false,
        status: "invalid_model_id",
        message: "Model ID is required and must be a non-empty string"
      };
    }

    // The Token this call's request and latency report are sent with, the
    // timeout of the request, and the Remote Config version they were in
    // effect under: taken once, here, and kept, whatever arrives while the
    // call waits
    const { token, predictTimeoutMs: timeoutMs, remoteConfigVersion } =
      this.settings.forPredict();
    if (!token || token.trim() === "") {
      return {
        success: false,
        status: "not_initialized",
        message: "MoveoOne must be initialized with a valid token before using predict method"
      };
    }

    // Ensure session is started
    if (!this.started || !this.sessionId) {
      return {
        success: false,
        status: "no_session",
        message: "Session must be started before making predictions. Call start() method first."
      };
    }
    
    // Record start time for latency calculation
    const startTime = performance.now();
    
    // What this call used, as its latency report records it: text holding a
    // whole number, as the other SDKs send it
    const latencyData = {
      predict_timeout_ms: String(timeoutMs),
      remote_config_version: String(remoteConfigVersion),
    };

    try {
      const response = await axios({
        method: "post",
        url: `${this.environment.dolphinUrl}/api/models/${encodeURIComponent(modelId)}/predict`,
        data: {
          events: this.buffer,
          session_id: this.sessionId
        },
        headers: {
          Authorization: token,
          "Content-Type": "application/json"
        },
        timeout: timeoutMs
      });
      
      const { data, status } = response;
      
      // Calculate execution time
      const endTime = performance.now();
      const totalExecutionTimeMs = Math.round(endTime - startTime);
      
      // Handle 202 responses (pending states)
      if (status === 202) {
        const result = {
          success: false,
          status: "pending",
          message: data.message || "Model is loading"
        };
        
        // Send latency data asynchronously if enabled
        if (this.settings.latencyTrackingEnabled) {
          this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
        }
        
        return result;
      }
      
      // Handle successful prediction (200)
      if (status === 200 && data) {
        const result = {
          success: true,
          status: "success",
          prediction_probability: data.prediction_probability,
          prediction_binary: data.prediction_binary
        };
        
        // Send latency data asynchronously if enabled
        if (this.settings.latencyTrackingEnabled) {
          this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
        }
        
        return result;
      }
      
      // Handle unexpected response format
      const result = {
        success: false,
        status: "server_error",
        message: "Unexpected server response"
      };
      
      // Send latency data asynchronously if enabled
      if (this.settings.latencyTrackingEnabled) {
        this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
      }
      
      return result;

    } catch (error) {
      
      this.log(`predict - error for model "${modelId}": ${failureText(error)}.`);
      
      // Calculate execution time for error cases
      const endTime = performance.now();
      const totalExecutionTimeMs = Math.round(endTime - startTime);
      
      if (error.code === "ECONNABORTED" || error.message.includes("timeout")) {
        const result = {
          success: false,
          status: "timeout",
          message: `Request timed out after ${timeoutMs}ms`
        };
        
        // Send latency data asynchronously if enabled (including timeout)
        if (this.settings.latencyTrackingEnabled) {
          this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
        }
        
        return result;
      }

      if (error.response) {
        const { status, data } = error.response;
        
        let result;
        switch (status) {
          case 401:
            result = {
              success: false,
              status: "unauthorized",
              message: "Authentication token is invalid or expired"
            };
            break;
          case 403:
            result = {
              success: false,
              status: "forbidden",
              message: "Access denied to this model"
            };
            break;
          case 404:
            result = {
              success: false,
              status: "not_found",
              message: "Model not found or not accessible"
            };
            break;
          case 409:
            result = {
              success: false,
              status: "conflict",
              message: "Conditional event not found for prediction"
            };
            break;
          case 422:
            // Check if this is a TargetAlreadyReachedError
            if (data.detail && data.detail.includes("Completion target already reached")) {
              result = {
                success: false,
                status: "target_already_reached",
                message: "Completion target already reached - prediction not applicable"
              };
            } else {
              result = {
                success: false,
                status: "invalid_data",
                message: data.detail || "Invalid prediction data"
              };
            }
            break;
          case 500:
            result = {
              success: false,
              status: "server_error",
              message: "Server error processing prediction request"
            };
            break;
          default:
            result = {
              success: false,
              status: "server_error",
              message: data.detail || `Server error with status ${status}`
            };
        }
        
        // Send latency data asynchronously if enabled
        if (this.settings.latencyTrackingEnabled) {
          this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
        }
        
        return result;
      }

      if (error.request) {
        const result = {
          success: false,
          status: "network_error",
          message: "Network error - please check your connection"
        };
        
        // Send latency data asynchronously if enabled
        if (this.settings.latencyTrackingEnabled) {
          this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
        }
        
        return result;
      }

      const result = {
        success: false,
        status: "unknown_error",
        message: error.message || "An unexpected error occurred"
      };
      
      // Send latency data asynchronously if enabled
      if (this.settings.latencyTrackingEnabled) {
        this.sendLatencyData(token, modelId, totalExecutionTimeMs, latencyData).catch(() => {});
      }
      
      return result;
    }
  }

  generateUUID() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}
