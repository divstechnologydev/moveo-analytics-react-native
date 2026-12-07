/**
 * The allowed range and the built-in default of each numeric setting. This is
 * the only place they are written down; nothing read at run time can widen
 * them.
 */
export const PREDICT_TIMEOUT_MS = Object.freeze({
  name: "Predict timeout",
  unit: "ms",
  min: 100,
  max: 5000,
  default: 500,
});

export const MAX_BUFFER_SIZE = Object.freeze({
  name: "Max buffer size",
  unit: " events",
  min: 10,
  max: 5000,
  default: 500,
});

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
  for (const { key, field, range } of REMOTE_FIELDS) {
    if (Number.isInteger(body[field])) {
      remoteConfig[key] = clamp(body[field], range);
    }
  }
  return Object.freeze(remoteConfig);
}

const REMOTE_FIELDS = [
  { key: "predictTimeoutMs", field: "predict_timeout_ms", range: PREDICT_TIMEOUT_MS },
  { key: "maxBufferSize", field: "max_buffer_size", range: MAX_BUFFER_SIZE },
];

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
    this.setOption("predictTimeoutMs", timeoutMs, PREDICT_TIMEOUT_MS);
  }

  setMaxBufferSize(size) {
    this.setOption("maxBufferSize", size, MAX_BUFFER_SIZE);
  }

  /** The longest `predict` waits for the prediction request, in milliseconds. */
  get predictTimeoutMs() {
    return this.inEffect("predictTimeoutMs", PREDICT_TIMEOUT_MS).value;
  }

  /** The number of buffered events at which a flush is forced. */
  get maxBufferSize() {
    return this.inEffect("maxBufferSize", MAX_BUFFER_SIZE).value;
  }

  /** The value in effect for one setting, and where it comes from. */
  inEffect(key, range) {
    if (this.remoteConfig && this.remoteConfig[key] !== undefined) {
      return { value: this.remoteConfig[key], source: "Remote Config" };
    }
    if (this.options[key] !== undefined) {
      return { value: this.options[key], source: "Option" };
    }
    return { value: range.default, source: "default" };
  }

  /**
   * Sets one numeric Option: a whole number is clamped to the range, anything
   * else is ignored and the Option keeps what it had.
   */
  setOption(key, requested, range) {
    const { name, unit } = range;
    if (!Number.isInteger(requested)) {
      const kept = this.options[key] ?? range.default;
      this.log(
        `${name} ${asLogged(requested)} is not a whole number; keeping ${kept}${unit}.`
      );
      return;
    }
    const applied = clamp(requested, range);
    if (applied !== requested) {
      this.log(
        `${name} ${requested}${unit} is outside ${range.min} to ${range.max}${unit}; ` +
          `using ${applied}${unit}.`
      );
    }
    this.options[key] = applied;
    this.logValuesInEffect();
  }

  logValuesInEffect() {
    const values = [
      ["predictTimeoutMs", PREDICT_TIMEOUT_MS],
      ["maxBufferSize", MAX_BUFFER_SIZE],
    ].map(([key, range]) => {
      const { value, source } = this.inEffect(key, range);
      return `${range.name}: ${value}${range.unit} (${source}).`;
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
