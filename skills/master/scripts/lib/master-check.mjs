// An adopted worker's own sender check (it has no peer-guard hook: the owner's settings are never changed).
// worker.mjs --adopt copies this file and scripts/peer-guard.mjs into D side by side; the brief runs
//   node <D>/master-check.mjs '<from>'
// with the envelope's from="uds:…" value. It prints exactly MASTER, and exits 0, only when that socket belongs to the
// live session whose id the master recorded (peer-guard's fromMaster, the hook's own check). Anything else (no
// output, another line, a non-zero exit, no node, no file) means not the master: it fails closed. The value is
// refused before any lookup unless it is a plain socket path with no quote, backslash or space in it.
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FROM_RE = /^uds:\/[^'"\\\s]+\.sock$/;

export async function check(from, dir = dirname(fileURLToPath(import.meta.url))) {
  if (typeof from !== 'string' || !FROM_RE.test(from)) return { ok: false, why: 'not a plain local socket address (uds:/…/<pid>.sock)' };
  try {
    const { fromMaster } = await import(pathToFileURL(join(dir, 'peer-guard.mjs')).href);
    const v = fromMaster(from);
    return { ok: v?.ok === true, why: String(v?.why ?? '') };
  } catch (err) {
    return { ok: false, why: `the check could not run (${String(err?.message ?? err).slice(0, 200)})` };
  }
}

const self = (() => {
  try {
    return realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return '';
  }
})();
const argv1 = (() => {
  try {
    return realpathSync.native(process.argv[1] ?? '');
  } catch {
    return '';
  }
})();
if (self && argv1 === self) {
  const args = process.argv.slice(2);
  const v = args.length === 1 ? await check(args[0]) : { ok: false, why: 'give exactly one from value' };
  process.stdout.write(v.ok ? 'MASTER\n' : `NOT MASTER: ${v.why}\n`);
  process.exit(v.ok ? 0 : 1);
}
