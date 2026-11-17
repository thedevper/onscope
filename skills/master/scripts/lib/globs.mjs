// The --owns and --shares glob rule, one copy for worker.mjs (the start's checks) and mods/lib/scope.ts (the pane's
// ON SCOPE strip), so the two never judge a file differently.

// owns as workers.json holds it may mix globs with prose: "/abs/shop/** (new repo only)", "blog repo". Only a token with
// a slash, a wildcard or a file extension names files; prose is skipped (owner 2026-11-02: the strip read every worker
// as outside).
export const pathy = (t) => (/[/*?]/.test(t) || /\.[A-Za-z0-9]+$/.test(t)) && !/^\(|\)$/.test(t);

// **/ any folders or none, ** anything, * a name part, ? one character; comma or space separated.
const GLOB = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
export function ownsMatcher(owns) {
  const res = owns
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => GLOB[m] ?? m)}$`));
  return (f) => res.some((re) => re.test(f));
}

// The tokens of an owns or shares text that name files, as one glob list for ownsMatcher.
export const globsOf = (text) => (text ?? '').split(/[\s,]+/).filter(pathy).join(' ');

// The globs a worker entry is checked against: what it owns and what it shares (--shares, 2026-11-17). An owns that names
// no files (none, the whole clone, or prose) leaves the worker unjudged: shares only adds to owned files.
export const scopeGlobs = (w) => {
  const owns = globsOf(w.owns);
  return owns ? [owns, globsOf(w.shares)].filter(Boolean).join(' ') : '';
};
