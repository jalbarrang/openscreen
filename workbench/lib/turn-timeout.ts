// The turn timeout, in a module with no imports.
//
// `vitest.workbench.config.ts` sets `testTimeout` from it, and a config file is bundled by Vite
// before any alias or plugin exists: importing it from `harness.ts` (which reaches the whole
// agent graph, and `@/` through it) failed the config load with `Cannot find package '@/lib'`.
// Keeping the number alone in a leaf module is what lets the config and the harness agree on it
// without the config dragging the app in behind it.
//
// A live turn is cut by whichever deadline fires first, and the config's margin must be the
// LARGER one — see the note beside `testTimeout`.

/** Generous on purpose: a scripted turn issues 19 tool calls in series, each a round trip. */
export const DEFAULT_TURN_TIMEOUT_MS = 300_000;
