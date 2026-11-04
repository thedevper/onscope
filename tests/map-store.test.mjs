import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// Runs a snippet with store.mjs imported as S, in a clean environment.
function store(code, env) {
  const script = `import * as S from ${JSON.stringify(join(ROOT, 'skills/map/scripts/store.mjs'))};\nprocess.stdout.write(String(${code}));`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

test('S.real gives the on-disk case for a missing child of a case-swapped parent', (t) => {
  const base = tempDir();
  mkdirSync(join(base, 'Proj'));
  if (!existsSync(join(base, 'PROJ'))) return t.skip('the temp volume is case-sensitive');
  assert.equal(store(`S.real(${JSON.stringify(join(base, 'PROJ', 'missing'))})`, { HOME: base }), join(realpathSync.native(base), 'Proj', 'missing'));
});

test('S.real on a deleted cwd keeps its name on the real parent', () => {
  const base = tempDir();
  const gone = join(base, 'gone');
  mkdirSync(gone);
  rmSync(gone, { recursive: true });
  assert.equal(store(`S.real(${JSON.stringify(gone)})`, { HOME: base }), join(realpathSync.native(base), 'gone'));
});

test('store expands ~ with home(), so an empty or relative HOME falls back to the account home', () => {
  const want = realpathSync.native(userInfo().homedir);
  for (const HOME of ['', 'relative/home']) assert.equal(store(`S.expand('~')`, { HOME, CLAUDE_CONFIG_DIR: tempDir() }), want, JSON.stringify(HOME));
});

test('cut() returns "" when there is no room for even the ellipsis, and never exceeds n units (third re-review LOW)', () => {
  const out = JSON.parse(store(`JSON.stringify([S.cut('abcdef', 1), S.cut('abcdef', 0), S.cut('abcdef', -5), S.cut('abcdef', 2), S.cut('ที่ที่ที่', 5), S.units(S.cut('ที่ที่ที่', 5)), S.cut('abc', 3)])`, { HOME: tempDir() }));
  assert.deepEqual(out, ['', '', '', '…', '…', 2, 'abc']);
});

test('the memory block is dropped when its frame alone reaches the cap (third re-review LOW)', () => {
  const out = JSON.parse(store(`JSON.stringify([S.memoryBlock('t'.repeat(10), 'body text', 'e'.repeat(10), 20), S.memoryBlock('t'.repeat(10), 'body', 'e'.repeat(5), 20), S.units(S.memoryBlock('top\\n', 'x'.repeat(50), '\\nend', 30))])`, { HOME: tempDir() }));
  assert.deepEqual(out, ['', 'ttttttttttbodyeeeee', 30]);
});

test('one real() and one atOrAboveHome(): store uses the ones in scripts/lib/paths.mjs (third re-review LOW)', () => {
  const code = `(await import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((P) => P.real === S.real && P.atOrAboveHome === S.atOrAboveHome))`;
  assert.equal(store(code, { HOME: tempDir() }), 'true');
});

test('paths.real keeps a missing tail on the real parent, as projectRoot callers now get', () => {
  const base = tempDir();
  const code = `(await import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))})).real(${JSON.stringify(join(base, 'missing', 'child'))})`;
  assert.equal(store(code, { HOME: base }), join(realpathSync.native(base), 'missing', 'child'));
});

test('mergeJournal puts the source back and rethrows when the append fails', (t) => {
  const base = tempDir();
  const env = { HOME: base };
  mkdirSync(join(base, 'a'));
  mkdirSync(join(base, 'b'));
  const from = join(base, 'a', 'x.md');
  const to = join(base, 'b', 'x.md');
  writeFileSync(from, 'line\n');
  writeFileSync(to, 'dest\n');
  chmodSync(to, 0o444); // the destination refuses the append
  t.after(() => {
    try {
      chmodSync(to, 0o644);
    } catch {} // the temp dir may be gone already
  });
  if (userInfo().uid === 0) return t.skip('root ignores file modes');
  const out = store(`(() => { try { S.mergeJournal(${JSON.stringify(from)}, ${JSON.stringify(to)}); return 'ok'; } catch { return 'threw'; } })()`, env);
  assert.equal(out, 'threw');
  assert.equal(readFileSync(from, 'utf8'), 'line\n', 'the source is back under its own name');
  assert.deepEqual(readdirSync(join(base, 'a')), ['x.md'], 'no .moving file is orphaned');
});

test('a .moving file left by a crashed mover is listed under its name and finished by the next merge', () => {
  const base = tempDir();
  const env = { HOME: base, CLAUDE_CONFIG_DIR: join(base, 'config') };
  const dir = join(base, 'config', 'onscope', 'domains', 'd', 'journal');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, 'b'));
  const to = join(base, 'b', '2026-11-01-s.md');
  writeFileSync(join(dir, '2026-11-01-s.md.99999999.0123abcd-0123-0123-0123-0123456789ab.moving'), 'old\n'); // its mover's pid is gone
  assert.deepEqual(JSON.parse(store(`JSON.stringify(S.journalFiles('d'))`, env)), ['2026-11-01-s.md']);
  writeFileSync(join(dir, '2026-11-01-s.md'), 'new\n');
  store(`S.mergeJournal(${JSON.stringify(join(dir, '2026-11-01-s.md'))}, ${JSON.stringify(to)})`, env);
  assert.equal(readFileSync(to, 'utf8'), 'old\nnew\n');
  assert.deepEqual(readdirSync(dir), [], 'nothing is left behind');
  // Only the leftover, no current file: still finished.
  writeFileSync(join(dir, '2026-11-01-s.md.99999999.0123abcd-0123-0123-0123-0123456789ac.moving'), 'more\n');
  store(`S.mergeJournal(${JSON.stringify(join(dir, '2026-11-01-s.md'))}, ${JSON.stringify(to)})`, env);
  assert.equal(readFileSync(to, 'utf8'), 'old\nnew\nmore\n');
});

test('an old-format .moving leftover (no pid in its name) is recovered as a gone mover', () => {
  const base = tempDir();
  const env = { HOME: base, CLAUDE_CONFIG_DIR: join(base, 'config') };
  const dir = join(base, 'config', 'onscope', 'domains', 'd', 'journal');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(base, 'b'));
  const to = join(base, 'b', '2026-11-01-s.md');
  writeFileSync(join(dir, '2026-11-01-s.md.0123abcd-0123-0123-0123-0123456789ab.moving'), 'legacy\n');
  assert.deepEqual(JSON.parse(store(`JSON.stringify(S.journalFiles('d'))`, env)), ['2026-11-01-s.md']);
  store(`S.mergeJournal(${JSON.stringify(join(dir, '2026-11-01-s.md'))}, ${JSON.stringify(to)})`, env);
  assert.equal(readFileSync(to, 'utf8'), 'legacy\n');
  assert.deepEqual(readdirSync(dir), []);
});

test('rewriting the inbox keeps text the owner wrote outside the item blocks', () => {
  const base = tempDir();
  const env = { HOME: base, CLAUDE_CONFIG_DIR: join(base, 'config') };
  const dir = join(base, 'config', 'onscope', 'domains', 'd');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'inbox.md'), '# My own heading\nremember to ask Anna\n- id: 2026-11-01-1\n  asked: 0\n  kind: fact\n  node: module:x\n  text: keep me\n');
  store(`S.withLock(S.inboxFile('d'), () => S.writeInbox('d', S.readInbox('d').concat([{ id: '2026-11-01-2', asked: 0, kind: 'fact', node: 'module:y', text: 'second' }])))`, env);
  const text = readFileSync(join(dir, 'inbox.md'), 'utf8');
  assert.match(text, /# My own heading\n/);
  assert.match(text, /remember to ask Anna\n/);
  assert.match(text, /- id: 2026-11-01-2\n/);
  assert.equal(text.split('# My own heading').length, 2);
  // A second rewrite changes nothing more.
  store(`S.writeInbox('d', S.readInbox('d'))`, env);
  assert.equal(readFileSync(join(dir, 'inbox.md'), 'utf8'), text);
  assert.equal(store(`JSON.stringify(S.readInbox('d').map((i) => i.id))`, env), '["2026-11-01-1","2026-11-01-2"]');
});

test('setFrontmatter leaves a text without a closing --- unchanged and replaces a whole block list', () => {
  const env = { HOME: tempDir() };
  const run = (text, key, value) => JSON.parse(store(`JSON.stringify(S.setFrontmatter(${JSON.stringify(text)}, ${JSON.stringify(key)}, ${JSON.stringify(value)}))`, env));
  const open = '---\nid: module:x\nsource: scan@abc\n# no closing marker\n';
  assert.equal(run(open, 'stale', '2026-11-01'), open);
  const block = '---\nid: module:x\nnodes:\n  - a\n  - b\nupdated: 1\n---\n# x\n';
  assert.equal(run(block, 'nodes', '[c]'), '---\nid: module:x\nnodes: [c]\nupdated: 1\n---\n# x\n');
  assert.equal(run('---\nid: module:x\n---\n# x\n', 'stale', '2026-11-01'), '---\nid: module:x\nstale: 2026-11-01\n---\n# x\n');
});

test('S.expiringFacts reads only the domains it is given; listFiles gives a fixed order', () => {
  const home = tempDir();
  for (const d of ['here', 'elsewhere']) {
    const dir = join(home, '.claude', 'onscope', 'domains', d, 'nodes');
    mkdirSync(dir, { recursive: true });
    for (const n of ['b', 'a']) writeFileSync(join(dir, `${n}.md`), `---\nid: thing:${n}\n---\n# ${n}\n\n## Facts\n- [2026-11-01 → 2026-11-06] ${d} fact ${n}\n`);
  }
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') };
  // One tick per domain read: a list of one reads one domain, not every domain.
  const facts = (list) => JSON.parse(store(`(() => { let ticks = 0; const f = S.expiringFacts(7, '2026-11-04', () => ticks++${list}); return JSON.stringify({ ticks, domains: [...new Set(f.map((x) => x.domain))].sort() }); })()`, env));
  assert.deepEqual(facts(", ['here']"), { ticks: 1, domains: ['here'] });
  assert.deepEqual(facts(', []'), { ticks: 0, domains: [] });
  assert.deepEqual(facts(''), { ticks: 2, domains: ['elsewhere', 'here'] });
  assert.equal(store(`S.listFiles(${JSON.stringify(join(home, '.claude', 'onscope', 'domains', 'here', 'nodes'))}).join(',')`, env), 'a.md,b.md');
});
