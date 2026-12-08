/**
 * Each setting: its built-in default, the key it is held under, the name of
 * its field in a Remote Config response and, for a number, the range a value
 * is clamped to. This is the only place they are written down; nothing read
 * at run time can widen the ranges.
 */
export const PREDICT_TIMEOUT_MS = Object.freeze({
  key: "predictTimeoutMs",
  remoteField: "predict_timeout_ms",
  name: "Predict timeout",
  unit: "ms",
  min: 100,
  max: 5000,
  default: 500,
});

export const MAX_BUFFER_SIZE = Object.freeze({
  key: "maxBufferSize",
  remoteField: "max_buffer_size",
  name: "Max buffer size",
  unit: " events",
  min: 10,
  max: 5000,
  default: 500,
});

/**
 * The range is the one a received value is clamped to. `setFlushInterval`
 * predates Remote Config and keeps its own, narrower one, below.
 */
export const FLUSH_INTERVAL_MS = Object.freeze({
  key: "flushIntervalMs",
  remoteField: "flush_interval_ms",
  name: "Flush interval",
  unit: "ms",
  min: 1000,
  max: 300000,
  default: 10 * 1000,
});

const FLUSH_INTERVAL_OPTION_MS = Object.freeze({ min: 5000, max: 60000 });

export const LOGGING_ENABLED = Object.freeze({
  key: "loggingEnabled",
  remoteField: "logging_enabled",
  name: "Logging",
  default: false,
});

export const LATENCY_TRACKING_ENABLED = Object.freeze({
  key: "latencyTrackingEnabled",
  remoteField: "latency_tracking_enabled",
  name: "Latency tracking",
  default: true,
});

const NUMERIC_SETTINGS = [PREDICT_TIMEOUT_MS, MAX_BUFFER_SIZE, FLUSH_INTERVAL_MS];
const BOOLEAN_SETTINGS = [LOGGING_ENABLED, LATENCY_TRACKING_ENABLED];
const SETTINGS = [...NUMERIC_SETTINGS, ...BOOLEAN_SETTINGS];

/**
 * The Remote Config held in a response body of the Event Service, or null
 * when the body is not a JSON object. Each number is clamped to its range; a
 * value of the wrong type (a number that is not whole, anything but true or
 * false for an on/off setting) is left out, as if it had not been set, and
 * unknown fields are ignored.
 */
export function remoteConfigFrom(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const remoteConfig = {
    version: Number.isInteger(body.version) && body.version > 0 ? body.version : 0,
  };
  for (const setting of NUMERIC_SETTINGS) {
    const received = body[setting.remoteField];
    if (Number.isInteger(received)) {
      remoteConfig[setting.key] = clamp(received, setting);
    }
  }
  for (const setting of BOOLEAN_SETTINGS) {
    const received = body[setting.remoteField];
    if (typeof received === "boolean") {
      remoteConfig[setting.key] = received;
    }
  }
  return Object.freeze(remoteConfig);
}

/**
 * Whether the optional second argument of `getInstance`, the constructor and
 * `initialize` leaves Remote Config on. Only `{ remoteConfigEnabled: false }`
 * turns it off: a missing argument, one that is not an object, a missing key
 * and any value but the boolean false all mean on, and other keys are
 * ignored.
 */
export function remoteConfigEnabledIn(options) {
  return options?.remoteConfigEnabled !== false;
}

/**
 * The one place an SDK instance holds what decides its behaviour: the Token,
 * whether Remote Config is on, the Options an Integrator set in code, and the
 * Remote Config fetched for that Token. The value in effect for each setting is the Remote Config value
 * if set, otherwise the Option if set, otherwise the built-in default.
 *
 * The Remote Config is held in memory only, belongs to the Token held with
 * it, and is dropped when the Token changes or Remote Config is turned off.
 * While Remote Config is off none is held, so only Options and defaults
 * apply and the version reads 0.
 */
export class Settings {
  /**
   * @param {string} token
   * @param {(line: string) => void} log - receives a line whenever a
   *   requested value is not used as given, and whenever the values in effect
   *   may have changed
   * @param {boolean} remoteConfigEnabled - false when the Integrator turned
   *   Remote Config off; none is then fetched or held
   */
  constructor(token, log, remoteConfigEnabled) {
    this.log = log;
    this.token = token;
    this.remoteConfigEnabled = remoteConfigEnabled;
    this.options = {};
    this.remoteConfig = null;
  }

  /**
   * Takes what one `initialize` call states: the Token, and whether Remote
   * Config is on. A Remote Config held for another Token, or held as Remote
   * Config is turned off, is dropped in the same step.
   */
  initialize(token, remoteConfigEnabled) {
    const tokenChanged = token !== this.token;
    this.token = token;
    this.remoteConfigEnabled = remoteConfigEnabled;
    if (this.remoteConfig && (tokenChanged || !remoteConfigEnabled)) {
      this.remoteConfig = null;
      this.log(
        remoteConfigEnabled
          ? "Remote Config dropped: the Token has changed."
          : "Remote Config dropped: it has been turned off."
      );
      this.logValuesInEffect();
    }
  }

  /** Whether a Remote Config has been fetched for the current Token. */
  get hasRemoteConfig() {
    return this.remoteConfig !== null;
  }

  /**
   * 0 until a Remote Config has been fetched for the current Token, and
   * always while Remote Config is off.
   */
  get remoteConfigVersion() {
    return this.remoteConfig ? this.remoteConfig.version : 0;
  }

  /**
   * Replaces the Remote Config as a whole with one made by
   * `remoteConfigFrom`, fetched with the current Token. Only for while
   * Remote Config is on.
   */
  setRemoteConfig(remoteConfig) {
    this.remoteConfig = remoteConfig;
    this.log(`Remote Config version ${remoteConfig.version} received.`);
    this.logValuesInEffect();
  }

  setPredictTimeout(timeoutMs) {
    this.setClampedOption(PREDICT_TIMEOUT_MS, timeoutMs);
  }

  setMaxBufferSize(size) {
    this.setClampedOption(MAX_BUFFER_SIZE, size);
  }

  /**
   * Sets the flush interval Option as `setFlushInterval` always has: a value
   * outside 5000 to 60000 ms is refused, not clamped, and nothing is logged
   * for one that is accepted.
   */
  setFlushInterval(intervalMs) {
    const { min, max } = FLUSH_INTERVAL_OPTION_MS;
    if (intervalMs < min || intervalMs > max) {
      this.log(`Flush interval must be between ${min}ms and ${max}ms.`);
    } else {
      this.options[FLUSH_INTERVAL_MS.key] = intervalMs;
    }
  }

  /** Sets the logging Option as `setLogging` always has. */
  setLogging(enabled) {
    this.setOnOffOption(LOGGING_ENABLED, enabled);
  }

  /** Sets the latency tracking Option as `calculateLatency` always has. */
  setLatencyTracking(enabled) {
    this.setOnOffOption(LATENCY_TRACKING_ENABLED, enabled);
  }

  /** The longest `predict` waits for the prediction request, in milliseconds. */
  get predictTimeoutMs() {
    return this.inEffect(PREDICT_TIMEOUT_MS).value;
  }

  /** The number of buffered events at which a flush is forced. */
  get maxBufferSize() {
    return this.inEffect(MAX_BUFFER_SIZE).value;
  }

  /** How long the flush timer waits when it is next scheduled, in milliseconds. */
  get flushIntervalMs() {
    return this.inEffect(FLUSH_INTERVAL_MS).value;
  }

  /** Whether the SDK logs. */
  get loggingEnabled() {
    return this.inEffect(LOGGING_ENABLED).value;
  }

  /** Whether a prediction latency report is sent after `predict`. */
  get latencyTrackingEnabled() {
    return this.inEffect(LATENCY_TRACKING_ENABLED).value;
  }

  /**
   * What one `predict` call uses, as it stands at this moment: the Token, the
   * timeout in effect, and the version of the Remote Config that timeout was
   * decided under. `predict` takes it once, when the call starts, and keeps
   * it, so that a Remote Config arriving during the call cannot leave the
   * timeout of one version beside the number of another.
   */
  forPredict() {
    return {
      token: this.token,
      predictTimeoutMs: this.predictTimeoutMs,
      remoteConfigVersion: this.remoteConfigVersion,
    };
  }

  /** The value in effect for one setting, and where it comes from. */
  inEffect(setting) {
    const { key } = setting;
    if (this.remoteConfig && this.remoteConfig[key] !== undefined) {
      return { value: this.remoteConfig[key], source: "Remote Config" };
    }
    // `in`, not a comparison with undefined: setFlushInterval has always
    // stored whatever passes its check, and that includes undefined.
    if (key in this.options) {
      return { value: this.options[key], source: "Option" };
    }
    return { value: setting.default, source: "default" };
  }

  /**
   * Sets one on/off Option to whether `enabled` is truthy, which is how the
   * setters that predate Remote Config have always read their argument.
   * Nothing is logged, as nothing was.
   */
  setOnOffOption(setting, enabled) {
    this.options[setting.key] = Boolean(enabled);
  }

  /**
   * Sets a numeric Option that is clamped: a whole number is clamped to the
   * range, anything else is ignored and the Option keeps what it had.
   */
  setClampedOption(setting, requested) {
    const { key, name, unit } = setting;
    if (!Number.isInteger(requested)) {
      const kept = this.options[key] ?? setting.default;
      this.log(
        `${name} ${asLogged(requested)} is not a whole number; keeping ${kept}${unit}.`
      );
      return;
    }
    const applied = clamp(requested, setting);
    if (applied !== requested) {
      this.log(
        `${name} ${requested}${unit} is outside ${setting.min} to ${setting.max}${unit}; ` +
          `using ${applied}${unit}.`
      );
    }
    this.options[key] = applied;
    this.logValuesInEffect();
  }

  logValuesInEffect() {
    const values = SETTINGS.map((setting) => {
      const { value, source } = this.inEffect(setting);
      return `${setting.name}: ${withUnit(value, setting)} (${source}).`;
    });
    const heading = this.remoteConfigEnabled
      ? `Remote Config version ${this.remoteConfigVersion}.`
      : "Remote Config is off.";
    this.log([heading, ...values].join(" "));
  }
}

/** The value itself when it is within the range, otherwise the nearest limit. */
function clamp(value, range) {
  return Math.min(Math.max(value, range.min), range.max);
}

/** A value in effect as it appears in a log line: `500ms`, `on`. */
function withUnit(value, setting) {
  if (typeof value === "boolean") {
    return value ? "on" : "off";
  }
  return `${value}${setting.unit}`;
}

/**
 * A rejected value as it appears in a log line: text in quotes, other simple
 * values as written, and anything else by its type only, so that `[250]` is
 * not printed as the number it is not.
 */
function asLogged(value) {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (value == null || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return `of type ${typeof value}`;
}
