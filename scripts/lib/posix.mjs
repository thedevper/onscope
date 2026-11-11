// POSIX path helpers with no imports, for code the master pane's engine loads (it loads no node modules) and node
// scripts alike: mods/lib/paths.ts and scripts/lib/live.mjs.

// An absolute path with `.`, `..` and repeated or trailing slashes resolved, or undefined: absDir() in
// scripts/lib/paths.mjs. The root is refused unless `root` (a home may be `/`, a config dir may not).
// shortcut: POSIX paths only, upgrade if onscope mods must run on Windows.
export function absDir(value, root = false) {
  if (typeof value !== 'string' || !value.startsWith('/')) return undefined;
  const parts = [];
  for (const part of value.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  const dir = `/${parts.join('/')}`;
  return !root && dir === '/' ? undefined : dir;
}
