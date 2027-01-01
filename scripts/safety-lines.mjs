// The safety lines and their values: one list, imported by scripts/safety.mjs, /setup and the secret scan. No imports:
// the mod environment loads this file as it is. The rm-trash line went with its mod (#702): an rm-trash value an older
// safety.json still holds is read by nothing.
export const LINES = ['commit', 'push', 'production', 'secret-scan', 'approvals'];
// judge (its default: a routine request runs, the rest wait) is a value of the approvals line only: on any other line it reads as ask, with the warning below.
// A reader from before it reads "judge" as ask too (not one of its values), so an older broker allows nothing by it.
export const VALUES = ['ask', 'auto', 'off', 'judge'];
// The options every git call of the safety checks starts with (the mod, the secret scan and the
// scopes of scripts/safety.mjs): no fsmonitor program, no hooks, no index lock taken.
export const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-optional-locks'];
// A switch stored in safety.json for one line in one scope, read the one way every reader reads it
// (effective() and set in scripts/safety.mjs, the session-start migration, /setup): undefined when none is
// stored; a known value as is; anything else (a wrong value such as "Ask", "always" or null, or a scope entry
// that is no object, such as "global": "ask") reads as ask, the safe side, with a one-line warning.
export function storedSwitch(switches, scope, line) {
  const entry = switches?.[scope];
  if (entry === undefined) return undefined;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return { value: 'ask', warning: `onscope: "${scope}" in safety.json holds ${JSON.stringify(entry)}, not a set of switches, so every line there reads as ask until it is fixed.` };
  }
  if (!Object.hasOwn(entry, line)) return undefined;
  const value = entry[line];
  if (VALUES.includes(value) && (value !== 'judge' || line === 'approvals')) return { value };
  return { value: 'ask', warning: `onscope: the ${line} switch for ${scope} in safety.json holds ${JSON.stringify(value)}, not ask, auto or off, so it reads as ask until it is fixed.` };
}
