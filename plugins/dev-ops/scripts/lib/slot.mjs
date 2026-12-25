// A heavy-check slot for this role's check (onscope #481): at most a few full test suites or builds run at once on
// the machine; the rest wait in one queue and say so. The role plugin installs on its own, so it borrows onscope's
// slot library (one file and lock format for every taker): the onscope clone's copy when this plugin runs from one,
// else the installed onscope's. Without either the check runs without a slot and says so.
// The dev, dev-ops and qa plugins carry this file byte for byte (tests/heavy-slot-roles.test.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LIB = ['scripts', 'lib', 'heavy-slot.mjs'];

function library() {
  const clone = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', ...LIB);
  if (existsSync(clone)) return clone;
  // A short form of onscope's configDir() (paths.mjs) and installedRoot() (shim.mjs): any onscope install with the
  // library will do, since every version shares one slot file and lock.
  try {
    const cfg = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
    const plugins = JSON.parse(readFileSync(join(cfg, 'plugins', 'installed_plugins.json'), 'utf8')).plugins ?? {};
    for (const [key, list] of Object.entries(plugins)) {
      if (!key.startsWith('onscope@') || !Array.isArray(list)) continue;
      for (const p of list) {
        const lib = typeof p?.installPath === 'string' && join(p.installPath, ...LIB);
        if (lib && existsSync(lib)) return lib;
      }
    }
  } catch {}
  return null;
}

// Waits for a slot and holds it until this process ends. A library that fails (a bad ONSCOPE_HEAVY_SLOTS, an install
// that does not load) never costs the check its result: it runs without a slot and says why. The one
// exception: with almost no free memory left the library ends this process (exit 75, one line), and the check never runs.
export async function takeSlot(label, cwd) {
  const without = (why) => process.stderr.write(`${label}: runs without a heavy-check slot (${why})\n`);
  const lib = library();
  if (!lib) return without("onscope's slot library is not installed");
  try {
    process.on('exit', await (await import(pathToFileURL(lib).href)).takeSlot({ label, cwd }));
  } catch (e) {
    without(e.message);
  }
}
