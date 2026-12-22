// #1201: a handoff note may hold `## ` headings and unindented bullets; --handoff cut it there, and the rest was lost to a
// fresh session. And a worker command under a folder with a space was printed unquoted, so the pasted line failed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { BASE, briefOf, run, setup } from './lib/worker-fixture.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
function view(notes, after = '') {
  const config = tempDir();
  const dir = join(config, 'onscope', 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'big.md'), `---\nid: thread:big\ndomain: shop\nstatus: in-progress\n---\n# big\n\n## Next\nNEXT\n\n## Notes\n${notes}\n${after}`);
  const r = spawnSync(process.execPath, [WORKER, '--handoff', 'thread:big'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('#1201: --handoff keeps a note whole past a heading, a `## Notes` line and unindented bullets in it', () => {
  const out = view(['- 2026-12-01 10:00 s1: handoff: OLD', '- 2026-12-02 10:00 s1: handoff: state', '## Notes', '- first left', '- second left', '## Findings', 'FOUND', '- 2026-12-02 11:00 s1: LAST'].join('\n'), '\n## Decisions\n- DECIDED\n');
  for (const kept of ['handoff: state', '- first left', '- second left', '## Findings\nFOUND', 'LAST', '(1 other notes left out']) assert.ok(out.includes(kept), `${kept}\n${out}`);
  assert.ok(!out.includes('OLD'));
  assert.ok(!out.split('## Notes').at(-1).includes('DECIDED'), 'a section map.mjs writes ends the notes');
  assert.match(out, /\(from "## Decisions" on left out: grep \S+big\.md\)\n$/, 'and the view says so');
});

test('#1201: a note that quotes a section\'s own heading is kept whole', () => {
  // `## Next` stands in the head already; `## Done list` does not, but a later note follows it.
  for (const quoted of ['## Next', '## Done list']) {
    const out = view(['- 2026-12-02 10:00 s1: handoff: state', quoted, 'QUOTED', '- 2026-12-02 11:00 s1: LAST'].join('\n'));
    assert.ok(out.includes(`handoff: state\n${quoted}\nQUOTED\n- 2026-12-02 11:00 s1: LAST\n`), out);
    assert.ok(!out.includes('left out'), out);
  }
  const last = view('- 2026-12-02 10:00 s1: handoff: state\n## Next\nQUOTED');
  assert.ok(last.endsWith('handoff: state\n## Next\nQUOTED\n'), last);
});

test('#1201: every onscope command in a brief is one shell word per path when the config folder has a space', () => {
  const s = setup();
  assert.match(briefOf(s, 'refund'), /node \/\S+\/worker\.mjs --/, 'a plain path stays bare');
  const cfg = join(tempDir(), 'my config');
  cpSync(s.cfg, cfg, { recursive: true });
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run'], { CLAUDE_CONFIG_DIR: cfg });
  assert.equal(res.code, 0, res.stderr);
  const { brief } = JSON.parse(res.stdout);
  const named = [...brief.matchAll(/node ((?:'[^']*'|"[^"]*"|\S+))(?= --| thread)/g)].map((m) => m[1]).filter((w) => /onscope/.test(w) || w.includes('my'));
  assert.ok(named.length > 3, 'the brief names its commands');
  for (const w of new Set(named)) {
    const words = spawnSync('/bin/sh', ['-c', `printf '%s\\n' ${w}`], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.ok(words.length === 1 && /\.mjs$/.test(words[0]), w);
  }
});
