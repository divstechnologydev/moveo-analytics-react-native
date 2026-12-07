import { MoveoOneCore, PRODUCTION_ENVIRONMENT } from "./internal/MoveoOneCore";

export class MoveoOne extends MoveoOneCore {
  static instance = null;

  constructor(token) {
    super(token, PRODUCTION_ENVIRONMENT);
  }

  static getInstance(token) {
    if (!MoveoOne.instance) {
      MoveoOne.instance = new MoveoOne(token);
    }
    return MoveoOne.instance;
  }
}
