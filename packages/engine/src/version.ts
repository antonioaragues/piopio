/** The engine's version: the bundle sets it (scripts/bundle.mjs); a build from source is "dev". */
declare const PIOPIO_ENGINE_VERSION: string | undefined;
export const ENGINE_VERSION = typeof PIOPIO_ENGINE_VERSION === "string" ? PIOPIO_ENGINE_VERSION : "dev";
