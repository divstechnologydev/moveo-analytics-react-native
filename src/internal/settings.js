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
 * The one place an SDK instance holds its settings: the Options an Integrator
 * set in code, and the value in effect for each setting, which is the Option
 * if set and the built-in default otherwise.
 */
export class Settings {
  /**
   * @param {(line: string) => void} log - receives a line whenever a
   *   requested value is not used as given
   */
  constructor(log) {
    this.log = log;
    this.options = {};
  }

  setPredictTimeout(timeoutMs) {
    this.setOption("predictTimeoutMs", timeoutMs, PREDICT_TIMEOUT_MS);
  }

  setMaxBufferSize(size) {
    this.setOption("maxBufferSize", size, MAX_BUFFER_SIZE);
  }

  /** The longest `predict` waits for the prediction request, in milliseconds. */
  get predictTimeoutMs() {
    return this.options.predictTimeoutMs ?? PREDICT_TIMEOUT_MS.default;
  }

  /** The number of buffered events at which a flush is forced. */
  get maxBufferSize() {
    return this.options.maxBufferSize ?? MAX_BUFFER_SIZE.default;
  }

  /**
   * Sets one numeric Option: a whole number is clamped to the range, anything
   * else is ignored and the Option keeps what it had.
   */
  setOption(key, requested, range) {
    const { name, unit } = range;
    if (!Number.isInteger(requested)) {
      this.log(
        `${name} ${asLogged(requested)} is not a whole number; keeping ${this[key]}${unit}.`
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
