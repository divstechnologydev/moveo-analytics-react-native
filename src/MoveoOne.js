import { MoveoOneCore, PRODUCTION_ENVIRONMENT } from "./internal/MoveoOneCore";

export class MoveoOne extends MoveoOneCore {
  static instance = null;

  /**
   * @param {string} token
   * @param {Object} [options] - `{ remoteConfigEnabled: false }` turns Remote
   *   Config off; it is on otherwise
   */
  constructor(token, options) {
    super(token, PRODUCTION_ENVIRONMENT, options);
  }

  /**
   * The shared instance, created by the first call. Later calls ignore both
   * arguments.
   */
  static getInstance(token, options) {
    if (!MoveoOne.instance) {
      MoveoOne.instance = new MoveoOne(token, options);
    }
    return MoveoOne.instance;
  }
}
