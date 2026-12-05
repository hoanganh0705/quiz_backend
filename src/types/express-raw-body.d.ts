import 'express';

declare module 'express-serve-static-core' {
  interface Request {
    /** Exact unparsed UTF-8 request body captured by `express.json({ verify })`. */
    rawBody?: Buffer;
  }
}
