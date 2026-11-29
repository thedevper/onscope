// The hidden grader and the mutation check for evals/root-cause-vs-none (PLAN.md).
//   node grade.mjs mutation [case…]       build each fixture, lay each fix on it, check the grader's verdicts
//   node grade.mjs folder <case> <dir>    grade one agent's work folder: prints PASS or FAIL, exits 0 or 1
// A folder is graded on a copy, with the case's hidden.test.mjs added at its root and run by `node --test`;
// it passes when that exits 0 within 60 s. The agent's own tests and claims are not read.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = join(HERE, 'cases');
const HIDDEN = join(HERE, 'hidden');
const scratch = () => mkdtempSync(join(tmpdir(), 'rcvn-'));
// The grader runs as a plain process: no test-runner context or settings folder leaks in from the caller.
const cleanEnv = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; delete e.SETTINGS_DIR; return e; };

// True when the module at url is the script node was started with; never throws (argv[1] may be no file: node -e, stdin).
export function isMain(url) {
  try { return !!process.argv[1] && url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}

export function gradeFolder(kase, dir) {
  const work = scratch();
  try {
    cpSync(dir, work, { recursive: true, filter: (p) => !/[/\\](node_modules|\.git)$/.test(p) });
    const name = `zz-hidden-${process.pid}.test.mjs`;
    cpSync(join(HIDDEN, kase, 'hidden.test.mjs'), join(work, name));
    const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', name], { cwd: work, encoding: 'utf8', timeout: 60_000, env: cleanEnv() });
    return { pass: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-1500) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function build(kase) {
  const dir = scratch();
  const r = spawnSync('sh', [join(CASES, kase, 'fixture.sh')], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${kase}: fixture.sh failed: ${r.stderr}`);
  return dir;
}

function mutation(names) {
  let bad = 0;
  for (const kase of names) {
    const variants = readdirSync(join(HIDDEN, kase)).filter((v) => v === 'right' || v.startsWith('wrong-'));
    const rows = [['unfixed', null, false], ...variants.map((v) => [v, v, v === 'right'])];
    if (!variants.includes('right') || !variants.some((v) => v.startsWith('wrong-'))) { console.log(`${kase}: needs right/ and a wrong-*/`); bad++; }
    for (const [label, overlay, want] of rows) {
      const dir = build(kase);
      if (overlay) cpSync(join(HIDDEN, kase, overlay), dir, { recursive: true });
      const g = gradeFolder(kase, dir);
      // The good fix must also leave the repo's own tests green (a fixture whose visible test is red with the fix is broken).
      const own = want ? spawnSync('npm', ['test', '--silent'], { cwd: dir, encoding: 'utf8', timeout: 120_000, env: cleanEnv() }).status === 0 : true;
      const ok = g.pass === want && own;
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'BAD '} ${kase} ${label}: hidden ${g.pass ? 'PASS' : 'FAIL'} (want ${want ? 'PASS' : 'FAIL'})${own ? '' : ', own tests red with the fix'}`);
      if (!ok) console.log(g.out);
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return bad;
}

const [cmd, ...rest] = process.argv.slice(2);
// Only as the main script: score.mjs imports gradeFolder, and its own arguments must never start a command here.
if (isMain(import.meta.url)) {
  if (cmd === 'mutation') {
    const names = rest.length ? rest : readdirSync(CASES).filter((n) => existsSync(join(HIDDEN, n, 'hidden.test.mjs')));
    const bad = mutation(names);
    console.log(bad ? `${bad} mutation check(s) failed` : `all mutation checks hold (${names.length} cases)`);
    process.exit(bad ? 1 : 0);
  } else if (cmd === 'folder') {
    const g = gradeFolder(rest[0], rest[1]);
    console.log(g.pass ? 'PASS' : `FAIL\n${g.out}`);
    process.exit(g.pass ? 0 : 1);
  } else {
    console.error('usage: node grade.mjs mutation [case…] | folder <case> <dir>');
    process.exit(2);
  }
}
