// One word, single-quoted for any shell (sh, bash, zsh, fish), so a $, quote or space stays literal: the one
// quote() that scripts/lib/master.mjs, scripts/install-command.mjs and the safety-guard mod's tests use. No imports, so
// each of them (the secret-scan hook's load chain, the mod environment) loads it as it is.
export const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
