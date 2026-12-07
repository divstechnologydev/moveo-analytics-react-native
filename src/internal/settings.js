/**
 * Each numeric setting: its allowed range and built-in default, the key it is
 * held under, and the name of its field in a Remote Config response. This is
 * the only place they are written down; nothing read at run time can widen
 * the ranges.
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

const NUMERIC_SETTINGS = [PREDICT_TIMEOUT_MS, MAX_BUFFER_SIZE];

/**
 * The Remote Config held in a response body of the Event Service, or null
 * when the body is not a JSON object. Each value is clamped to its range; a
 * value of the wrong type is left out, as if it had not been set, and unknown
 * fields are ignored.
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
  return Object.freeze(remoteConfig);
}

/**
 * The one place an SDK instance holds what decides its behaviour: the Token,
 * the Options an Integrator set in code, and the Remote Config fetched for
 * that Token. The value in effect for each setting is the Remote Config value
 * if set, otherwise the Option if set, otherwise the built-in default.
 *
 * The Remote Config is held in memory only, belongs to the Token held with
 * it, and is dropped when the Token changes.
 */
export class Settings {
  /**
   * @param {string} token
   * @param {(line: string) => void} log - receives a line whenever a
   *   requested value is not used as given, and whenever the values in effect
   *   may have changed
   */
  constructor(token, log) {
    this.log = log;
    this.token = token;
    this.options = {};
    this.remoteConfig = null;
  }

  /** Changes the Token; the Remote Config of another Token is dropped. */
  setToken(token) {
    if (token === this.token) {
      return;
    }
    this.token = token;
    if (this.remoteConfig) {
      this.remoteConfig = null;
      this.log("Remote Config dropped: the Token has changed.");
      this.logValuesInEffect();
    }
  }

  /** Whether a Remote Config has been fetched for the current Token. */
  get hasRemoteConfig() {
    return this.remoteConfig !== null;
  }

  /** 0 until a Remote Config has been fetched for the current Token. */
  get remoteConfigVersion() {
    return this.remoteConfig ? this.remoteConfig.version : 0;
  }

  /**
   * Replaces the Remote Config as a whole with one made by
   * `remoteConfigFrom`, fetched with the current Token.
   */
  setRemoteConfig(remoteConfig) {
    this.remoteConfig = remoteConfig;
    this.log(`Remote Config version ${remoteConfig.version} received.`);
    this.logValuesInEffect();
  }

  setPredictTimeout(timeoutMs) {
    this.setOption(PREDICT_TIMEOUT_MS, timeoutMs);
  }

  setMaxBufferSize(size) {
    this.setOption(MAX_BUFFER_SIZE, size);
  }

  /** The longest `predict` waits for the prediction request, in milliseconds. */
  get predictTimeoutMs() {
    return this.inEffect(PREDICT_TIMEOUT_MS).value;
  }

  /** The number of buffered events at which a flush is forced. */
  get maxBufferSize() {
    return this.inEffect(MAX_BUFFER_SIZE).value;
  }

  /** The value in effect for one setting, and where it comes from. */
  inEffect(setting) {
    const { key } = setting;
    if (this.remoteConfig && this.remoteConfig[key] !== undefined) {
      return { value: this.remoteConfig[key], source: "Remote Config" };
    }
    if (this.options[key] !== undefined) {
      return { value: this.options[key], source: "Option" };
    }
    return { value: setting.default, source: "default" };
  }

  /**
   * Sets one numeric Option: a whole number is clamped to the range, anything
   * else is ignored and the Option keeps what it had.
   */
  setOption(setting, requested) {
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
    const values = NUMERIC_SETTINGS.map((setting) => {
      const { value, source } = this.inEffect(setting);
      return `${setting.name}: ${value}${setting.unit} (${source}).`;
    });
    this.log(
      [`Remote Config version ${this.remoteConfigVersion}.`, ...values].join(" ")
    );
  }
}

/** The value itself when it is within the range, otherwise the nearest limit. */
function clamp(value, range) {
  return Math.min(Math.max(value, range.min), range.max);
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
