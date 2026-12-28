/**
 * TensorFlow.js's WebGL backend reads `window` in a few places; in a worker the global object is
 * `self`, so point `window` at it. Imported before TensorFlow.js so it is in place first.
 */
const scope = globalThis as unknown as { window?: unknown };
if (typeof scope.window === "undefined") scope.window = globalThis;
export {};
