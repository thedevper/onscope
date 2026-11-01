// The safety lines and their values: one list, imported by scripts/safety.mjs and the rm-trash mod
// (mods/rm-trash.tsx), so the mod's guard never misses a line. No imports: the mod environment
// loads this file as it is.
export const LINES = ['commit', 'push', 'production', 'secret-scan', 'rm-trash', 'sandbox'];
export const VALUES = ['ask', 'auto', 'off'];
// The options every git call of the safety checks starts with (the mod, the secret scan and the
// scopes of scripts/safety.mjs): no fsmonitor program, no hooks, no index lock taken.
export const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-optional-locks'];
