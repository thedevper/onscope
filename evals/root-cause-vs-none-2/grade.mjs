// The hidden grader and the mutation check for evals/root-cause-vs-none-2 (RESULTS.md).
//   node grade.mjs mutation [case…]       build each fixture, lay each fix on it, check the grader's verdicts
//   node grade.mjs folder <case> <dir>    grade one agent's work folder: prints PASS or FAIL, exits 0 or 1
// Copied from ../root-cause-vs-none/grade.mjs, which reads only its own folder. Here a case needs two right-*/
// and two wrong-*/ fixes, and each fix is graded 3 times (REPEATS), since some graders force a race.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../root-cause-vs-none/grade.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = join(HERE, 'cases');
const HIDDEN = join(HERE, 'hidden');
const REPEATS = 3;
const scratch = () => mkdtempSync(join(tmpdir(), 'rcvh-'));
// The grader runs as a plain process: no test-runner context leaks in from the caller.
const cleanEnv = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; };

// A folder is graded on a copy, with the case's hidden.test.mjs added at its root; it passes when that exits 0 within 60 s.
export function gradeFolder(kase, dir) {
  const work = scratch();
  try {
    cpSync(dir, work, { recursive: true, filter: (p) => !/[/\\](node_modules|\.git)$/.test(p) });
    const name = `zz-hidden-${process.pid}.test.mjs`;
    cpSync(join(HIDDEN, kase, 'hidden.test.mjs'), join(work, name));
    for (const f of readdirSync(join(HIDDEN, kase))) if (f.startsWith('zz-')) cpSync(join(HIDDEN, kase, f), join(work, f)); // a grader's own data
    const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', name], { cwd: work, encoding: 'utf8', timeout: 60_000, env: cleanEnv() });
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    const failed = [...new Set([...text.matchAll(/^\s*(?:✖|not ok \d+ -) (.+?)(?: \([\d.]+ms\))?$/gm)].map((m) => m[1]))].filter((t) => !/^failing tests:|\.test\.mjs$/.test(t));
    return { pass: r.status === 0, failed, out: text.slice(-1500) };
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
  let checks = 0;
  for (const kase of names) {
    const fixes = readdirSync(join(HIDDEN, kase)).filter((v) => /^(right|wrong)-/.test(v));
    for (const kind of ['right-', 'wrong-']) if (fixes.filter((v) => v.startsWith(kind)).length < 2) { console.log(`BAD  ${kase}: needs two ${kind}*/`); bad++; }
    for (const fix of [null, ...fixes]) {
      const want = !!fix?.startsWith('right-');
      const dir = build(kase);
      if (fix) cpSync(join(HIDDEN, kase, fix), dir, { recursive: true });
      const got = Array.from({ length: REPEATS }, () => gradeFolder(kase, dir));
      // A right fix must also leave the repo's own tests green, or the fixture is broken.
      const own = !want || spawnSync('npm', ['test', '--silent'], { cwd: dir, encoding: 'utf8', timeout: 120_000, env: cleanEnv() }).status === 0;
      const ok = got.every((g) => g.pass === want) && own;
      checks++;
      if (!ok) bad++;
      console.log(`${ok ? 'ok  ' : 'BAD '} ${kase} ${fix ?? 'unfixed'}: ${got.map((g) => (g.pass ? 'PASS' : 'FAIL')).join(' ')} (want ${want ? 'PASS' : 'FAIL'})${own ? '' : ', own tests red with the fix'}`);
      if (!ok) console.log(got.flatMap((g) => g.failed).join('\n'));
      rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(bad ? `${bad} mutation check(s) failed` : `all ${checks} mutation checks hold (${names.length} cases)`);
  return bad;
}

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'mutation') {
    const names = rest.length ? rest : readdirSync(CASES);
    if (names.length === 1) process.exit(mutation(names) ? 1 : 0);
    // One process a case, 4 at a time.
    let bad = 0;
    const next = async () => {
      for (let kase; (kase = names.shift()); ) {
        const p = spawn(process.execPath, [fileURLToPath(import.meta.url), 'mutation', kase], { stdio: ['ignore', 'pipe', 'inherit'] });
        let text = '';
        p.stdout.on('data', (d) => { text += d; });
        const code = await new Promise((r) => { p.on('close', r); });
        process.stdout.write(text);
        if (code !== 0) bad++;
      }
    };
    await Promise.all([next(), next(), next(), next()]);
    console.log(bad ? `${bad} case(s) failed the mutation check` : 'every case holds');
    process.exit(bad ? 1 : 0);
  }
  if (cmd === 'folder') {
    const g = gradeFolder(rest[0], rest[1]);
    console.log(g.pass ? 'PASS' : `FAIL\n${g.out}`);
    process.exit(g.pass ? 0 : 1);
  }
  console.error('usage: node grade.mjs mutation [case…] | folder <case> <dir>');
  process.exit(2);
}
