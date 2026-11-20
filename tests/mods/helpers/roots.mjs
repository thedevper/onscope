// Runs the mod tests (`claude plugin test`), each test file in a plugin root that loads only the mod it tests (#383).
//
// The kit loads the plugin under test again in every test, on the test's first call on `$`, and the engine reads and
// checks the whole hooks module graph each time: measured 2026-11-20 with 12 empty tests per root, about 0.65 ms of CPU
// per KB of source per test (band's graph 17 KB: 40 ms; rm-trash's 121 KB: 115 ms; master-pane's 445 KB: 290 ms; the
// whole plugin: 295 ms). That cost is most of a short test, and a saturated machine (load 150-250 on 8 cores)
// multiplies it, so a band test that checks in 10 ms took 1.2-5.7 s and failed the kit's limit (#383). Loaded alone, a
// mod's tests pay for its own graph only.
//
// The kit refuses a module outside the folder it tests (a symlink too: path-traversal), so each root is a copy of the
// repo holding only its own test files, with hooks/hooks.json naming that one mod. A test file no root claims runs
// against the plugin as it ships (plugin.test.ts checks that it loads); the pure-function files never call `$` and
// load nothing.
//
//   node tests/mods/helpers/roots.mjs   (npm run test:mods; npm test runs it after the node suite)
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');

// Which mod a test file loads, by its name; the first match wins.
const ROOTS = [
  { name: 'band', module: '../mods/band.tsx', claims: /^tests\/mods\/band\.test\.tsx$/ },
  { name: 'rm-trash', module: '../mods/rm-trash.tsx', claims: /^tests\/mods\/rm-trash\.test\.tsx$/ },
  { name: 'master-pane', module: '../mods/master-pane.tsx', claims: /^tests\/mods\/master-pane-\d+\.test\.tsx$/ },
];
const SKIP = new Set(['.git', '.claude', 'node_modules']);
const isTest = (rel) => /\.test\.tsx?$/.test(rel);

// Every *.test.ts(x) the kit would find in the repo, as repo-relative paths.
export function testFiles(root = ROOT) {
  return readdirSync(root, { recursive: true })
    .map((f) => String(f).split('\\').join('/'))
    .filter((f) => isTest(f) && !SKIP.has(f.split('/')[0]))
    .sort();
}

// The roots to run: each with the test files it claims, then the whole plugin with the rest. A root with no files is left out.
export function plan(files) {
  const left = new Set(files);
  const out = ROOTS.map((r) => {
    const mine = files.filter((f) => left.has(f) && r.claims.test(f));
    mine.forEach((f) => left.delete(f));
    return { ...r, files: mine };
  });
  out.push({ name: 'plugin', module: null, claims: null, files: [...left] });
  return out.filter((r) => r.files.length);
}

// A copy of the repo holding only `files` of its tests, its hooks module the given one (null: as it ships).
export function build(dir, { module, files }) {
  const keep = new Set(files);
  cpSync(ROOT, dir, {
    recursive: true,
    filter: (src) => {
      const rel = relative(ROOT, src).split('\\').join('/');
      if (SKIP.has(rel.split('/')[0])) return false;
      return !isTest(rel) || keep.has(rel);
    },
  });
  if (module) {
    const hooks = join(dir, 'hooks', 'hooks.json');
    writeFileSync(hooks, JSON.stringify({ ...JSON.parse(readFileSync(hooks, 'utf8')), modules: [module] }, null, 2));
  }
}

function main() {
  const base = mkdtempSync(join(tmpdir(), 'onscope-mod-roots-'));
  let code = 0;
  try {
    for (const root of plan(testFiles())) {
      const dir = join(base, root.name);
      build(dir, root);
      // writeSync: on macOS a write to a pipe is async, and the child's output, sharing fd 1, could land before it.
      writeSync(1, `\n== mod tests, plugin root "${root.name}" (${root.module ?? 'hooks/hooks.json as it ships'}): ${root.files.join(', ')}\n`);
      const r = spawnSync('claude', ['plugin', 'test', dir], { stdio: 'inherit' });
      if (r.error) process.stderr.write(`claude: ${r.error.message}\n`);
      if ((r.status ?? 1) !== 0) code = 1;
    }
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  }
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
