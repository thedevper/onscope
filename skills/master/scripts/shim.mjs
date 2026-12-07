// The master's worker.mjs and map.mjs (and the master pane's terminal.mjs), whatever onscope version is installed.
// `worker.mjs --master-settings` and every session start (writeShims) copy this file to <config>/onscope/bin/<name>
// for each TARGETS name, and the
// master settings name the worker.mjs and map.mjs copies, so the file, its allow rules and the commands the master
// was given keep working after a plugin update
// (they named plugins/cache/<marketplace>/onscope/<version>/..., which went stale on every update: a cmux restore or a
// resume ran the old version's copy, still in the cache, or was refused). Each run looks up the installed version in
// Claude Code's own record and runs that version's script, never an older folder still in the cache.
// Standalone: no import from the plugin (whose path is what changes), and nothing from PATH or the cwd. The config
// folder is the one this copy lives in (<config>/onscope/bin/<name>), not an env var.
// Also imported (installedRoot, TARGETS, writeShims) by worker.mjs, restart.mjs and master-start.mjs, so the lookup
// and the writer exist once; any edit here changes the copies too, and the next session start rewrites them.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The scripts a copy may run, by the copy's own name. Any other name runs nothing. terminal.mjs is the master pane's
// (its Terminal window, docs/formats.md), which a plugin update would otherwise leave on the version the pane loaded.
export const TARGETS = { 'worker.mjs': ['skills', 'master', 'scripts', 'worker.mjs'], 'map.mjs': ['skills', 'map', 'scripts', 'map.mjs'], 'terminal.mjs': ['skills', 'master', 'scripts', 'terminal.mjs'], 'push-grant.mjs': ['scripts', 'push-grant.mjs'], 'kill-grant.mjs': ['scripts', 'kill-grant.mjs'] };

const realOr = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return '';
  }
};

// The installed onscope's folder (as recorded, resolved), from <cfg>/plugins/installed_plugins.json: an `onscope@…` entry,
// a user install first (the master starts with user settings only), whose installPath lies inside <cfg>/plugins and
// holds worker.mjs (a record pointing elsewhere is passed over). None, or a record that is not JSON: undefined.
export function installedRoot(cfg) {
  let plugins;
  try {
    plugins = JSON.parse(readFileSync(join(cfg, 'plugins', 'installed_plugins.json'), 'utf8'))?.plugins;
  } catch {}
  // Inside <cfg>/plugins as given or as its real path (a linked install counts, as for the session start's rewrite).
  const dirs = [resolve(cfg, 'plugins'), realOr(join(cfg, 'plugins'))].filter(Boolean).map((d) => d + sep);
  // Every onscope@… key's entries, user installs first across keys (a stable sort keeps the record's order otherwise).
  const entries = Object.entries(plugins && typeof plugins === 'object' ? plugins : {}).flatMap(([key, list]) => (key.startsWith('onscope@') && Array.isArray(list) ? list : []));
  for (const p of entries.sort((a, b) => (b?.scope === 'user') - (a?.scope === 'user'))) {
    if (typeof p?.installPath !== 'string' || !isAbsolute(p.installPath)) continue;
    const root = realOr(p.installPath);
    const given = resolve(p.installPath);
    if (root && [given, root].some((r) => dirs.some((d) => r.startsWith(d))) && existsSync(join(root, ...TARGETS['worker.mjs']))) return given;
  }
  return undefined;
}

// Puts <root>'s shim.mjs at <bin>/<name> for each TARGETS name (temp file, then rename, so a master calling one
// meanwhile never reads half a file) and returns the names written. Without `cfg` (worker.mjs --master-settings, which
// has already refused an older copy) every name is written. With `cfg` (each session start) nothing at all while no
// onscope is installed in cfg (a shim could only fail), else only a name that is missing, or that holds other text
// while <root> is the installed version: an older folder still in the cache, or a dev copy, only fills a gap and never
// writes its shim over the installed version's. A current name is not touched; the install record is read only when
// a name would be written.
export function writeShims(root, bin, { cfg } = {}) {
  const src = join(root, 'skills', 'master', 'scripts', 'shim.mjs');
  let want = Object.keys(TARGETS);
  if (cfg) {
    const text = readFileSync(src, 'utf8');
    const have = (name) => {
      try {
        return readFileSync(join(bin, name), 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') return undefined;
        throw err; // there but unreadable: not a gap to fill
      }
    };
    const missing = [];
    const differ = [];
    for (const name of want) {
      const h = have(name);
      if (h === undefined) missing.push(name);
      else if (h !== text) differ.push(name);
    }
    const r = missing.length || differ.length ? installedRoot(cfg) : undefined;
    if (!r) return [];
    want = realOr(r) === realOr(root) ? [...missing, ...differ] : missing;
  }
  if (want.length) mkdirSync(bin, { recursive: true });
  for (const name of want) {
    const tmp = join(bin, `.${name}.${process.pid}.tmp`);
    try {
      copyFileSync(src, tmp);
      renameSync(tmp, join(bin, name));
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }
  return want;
}

// `invoked`: this copy's path as it was run, <cfg>/onscope/bin/<name> (not its real path: a data folder linked
// elsewhere still names the config folder it sits in). Returns { target, root } to run, or { error }.
export function resolveTarget(invoked) {
  const name = basename(invoked);
  if (!Object.hasOwn(TARGETS, name)) return { error: `${invoked}: onscope runs only ${Object.keys(TARGETS).join(', ')} through this file, not ${name}` };
  const cfg = dirname(dirname(dirname(invoked)));
  const root = installedRoot(cfg);
  // The master pane runs its plugin root's own copy on this line's start (mods/master-pane.tsx NOT_INSTALLED): keep it.
  if (!root) return { error: `onscope is not installed in ${cfg} (no onscope@… entry in ${join(cfg, 'plugins', 'installed_plugins.json')} whose folder holds it). Install or enable the onscope plugin, then open the master again.` };
  const target = join(root, ...TARGETS[name]);
  if (!existsSync(target)) return { error: `the installed onscope (${root}) has no ${TARGETS[name].join('/')}` };
  return { target, root };
}

// Run as a script (not imported): the target runs in this process, as if node had been given it (argv, exit
// status and signals as a direct run, no second node start). CLAUDE_PLUGIN_ROOT wins over a script's own folder
// (scripts/lib/paths.mjs): a stale one would point back at an older version, so it is set to the one found.
if (process.argv[1] && realOr(process.argv[1]) === realOr(fileURLToPath(import.meta.url))) {
  const t = resolveTarget(resolve(process.argv[1]));
  if (t.error) {
    process.stderr.write(`onscope: ${t.error}\n`);
    process.exit(1);
  }
  process.argv = [process.argv[0], t.target, ...process.argv.slice(2)];
  process.env.CLAUDE_PLUGIN_ROOT = t.root;
  await import(pathToFileURL(t.target).href);
}
