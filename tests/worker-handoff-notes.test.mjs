// #1201: a handoff note may hold `## ` headings and unindented bullets; --handoff cut it there, and the rest was lost to a
// fresh session. And a worker command under a folder with a space was printed unquoted, so the pasted line failed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { BASE, briefOf, run, setup } from './lib/worker-fixture.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
function view(notes, after = '', head = '') {
  const config = tempDir();
  const dir = join(config, 'onscope', 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'big.md'), `---\nid: thread:big\ndomain: shop\nstatus: in-progress\n---\n# big\n\n${head}## Next\nNEXT\n\n## Notes\n${notes}\n${after}`);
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

// The real master thread (217 KB, 2027-01-02) held notes of December below the newest one and dated `## Handoff` sections
// before and among its notes: by place in the file the view showed two old notes as what followed the newest handoff.
test('--handoff takes the newest handoff and notes by their own date, not by their place in the file', () => {
  const out = view(['- 2027-01-02 07:05 s2: handoff: NEWEST', '- 2026-12-20 08:40 s1: STALE-A', '- 2027-01-02 07:30 s2: AFTER', '- 2026-12-19 08:40 s1: STALE-B', '## Handoff 2026-12-22 (restart)', 'STALE-SECTION', '- 2026-12-01 08:00 s1: handoff: OLD'].join('\n'));
  assert.match(out, /## Notes\n\(4 other notes left out: grep \S+big\.md\)\n- 2027-01-02 07:05 s2: handoff: NEWEST\n- 2027-01-02 07:30 s2: AFTER\n$/);
  // A dated section newer than every handoff note is the newest handoff, and a section of its note's own day stays with it.
  const section = view(['- 2026-12-20 07:05 s2: handoff: OLD', '- 2026-12-21 08:40 s1: NOTE', '## Handoff 2026-12-22 19:45 (restart)', 'NEW-SECTION'].join('\n'));
  assert.match(section, /left out: grep \S+big\.md\)\n## Handoff 2026-12-22 19:45 \(restart\)\nNEW-SECTION\n$/);
  const own = view(['- 2026-12-22 07:05 s2: handoff: state', '## Handoff 2026-12-22', 'OWN'].join('\n'));
  assert.ok(own.endsWith('handoff: state\n## Handoff 2026-12-22\nOWN\n'), own);
});

test('--handoff counts a note that holds a dated section of its own day as a handoff', () => {
  const out = view(['- 2026-12-31 08:00 aaaa: handoff: OLD', '- 2027-01-01 09:00 bbbb: worked on it', '## Handoff 2027-01-01 12:00', 'NEWEST', '- 2027-01-01 10:00 bbbb: handoff: EARLIER', '- 2027-01-01 13:00 cccc: P1', '- 2027-01-01 14:00 cccc: P2', '- 2027-01-01 15:00 cccc: P3'].join('\n'));
  // As new as its section (12:00), so above the 10:00 handoff though its note began at 09:00.
  assert.match(out, /## Notes\n\(3 other notes left out: [^\n]*\n- 2027-01-01 09:00 bbbb: worked on it\n## Handoff 2027-01-01 12:00\nNEWEST\n- 2027-01-01 14:00 cccc: P2\n- 2027-01-01 15:00 cccc: P3\n$/);
});

test('--handoff reads a dated section before the Notes as one of them, by the time its heading gives', () => {
  const section = (title, text) => `## Handoff ${title}\n${text}\n\n`;
  const note = '- 2026-12-22 18:00 s1: handoff: NOTE';
  // An old one leaves the head and is counted as left out; a newer one is the newest handoff.
  const old = view(note, '', section('2026-12-19 (context 355k)', 'OLD-SECTION'));
  assert.ok(!old.includes('OLD-SECTION'), old);
  assert.ok(old.includes('(1 other notes left out'), old);
  for (const title of ['2026-12-22 19:45', '2026-12-22 ~19:45', '2026-12-22T19:45', '2026-12-22_19:45', '2026-12-22 (+07:00) 19:45', '2026-12-22 (restart, Bangkok) at 19:45 (+07)']) {
    const out = view(note, '', section(title, 'NEW-SECTION'));
    assert.ok(out.includes('NEW-SECTION') && !out.includes('NOTE\n'), `${title}\n${out}`);
  }
  const before = view(note, '', section('2026-12-22 at 17:00', 'EARLIER-SECTION'));
  assert.ok(before.includes('handoff: NOTE') && !before.includes('EARLIER-SECTION'), before);
  // No time: nothing says which of the two is newer, so both are shown.
  const both = view(note, '', section('2026-12-22 (restart)', 'UNTIMED'));
  assert.ok(both.includes('UNTIMED') && both.includes('handoff: NOTE') && !both.includes('left out'), both);
  // The same inside a plain note of that day, and the last two at most: the one before them is counted as left out.
  const inside = view(['- 2026-12-22 07:05 aaaa: plain', '## Handoff 2026-12-22 (evening)', 'INSIDE', '- 2026-12-22 10:00 bbbb: handoff: X'].join('\n'));
  assert.ok(inside.includes('INSIDE') && inside.includes('handoff: X'), inside);
  const three = view(note, '', ['ONE', 'TWO', 'THREE'].map((w) => section(`2026-12-22 (${w})`, `${w}-TEXT`)).join(''));
  assert.ok(three.includes('TWO-TEXT') && three.includes('THREE-TEXT') && !three.includes('ONE-TEXT') && three.includes('(1 other notes left out'), three);
});

test('--handoff takes <domain>/<name>, and refuses a bare name that stands in two domains', () => {
  const config = tempDir();
  for (const d of ['alpha', 'beta']) {
    mkdirSync(join(config, 'onscope', 'domains', d, 'threads'), { recursive: true });
    writeFileSync(join(config, 'onscope', 'domains', d, 'threads', 'queue.md'), `---\nid: thread:queue\n---\n# queue\n\n## Next\nNEXT-${d}\n`);
  }
  const ask = (thread) => spawnSync(process.execPath, [WORKER, '--handoff', thread], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  const bare = ask('thread:queue');
  assert.equal(bare.status, 1);
  assert.equal(bare.stdout, '');
  assert.match(bare.stderr, /stands in 2 domains: run --handoff alpha\/queue or --handoff beta\/queue/);
  assert.match(ask('beta/queue').stdout, /NEXT-beta/);
  assert.match(ask('alpha/queue').stdout, /NEXT-alpha/);
  assert.match(ask('gamma/queue').stderr, /no thread gamma\/queue in domain gamma/);
  assert.match(ask('../alpha/queue').stderr, /no thread/);
  // A file whose front matter has another id is not that thread: alone it is none, beside the real one it is no second.
  writeFileSync(join(config, 'onscope', 'domains', 'alpha', 'threads', 'queue.md'), '---\nid: thread:other\n---\n# other\n');
  assert.match(ask('alpha/queue').stderr, /no thread alpha\/queue/);
  assert.match(ask('thread:queue').stdout, /NEXT-beta/);
});

test("a worker's brief, and its rebrief, give --handoff with the domain, so a name that stands in two domains is read", () => {
  const s = setup();
  const command = /Read it first with `node (\S+) --handoff (\S+)`/;
  const first = command.exec(briefOf(s, 'refund'));
  assert.equal(first[2], 'shop-demo/refund-flow');
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund', ...BASE]).code, 0);
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
  assert.equal(command.exec(readFileSync(join(s.data, 'briefs', 'refund.md'), 'utf8'))[2], 'shop-demo/refund-flow');
  // A thread given bare or as thread:<name> gets the same form.
  // The usual start: no --thread, so the thread is thread:<name>, and the registry holds it in that form.
  const plain = BASE.filter((a, n) => a !== '--thread' && BASE[n - 1] !== '--thread');
  const started = run(s, ['--repo', s.repo, '--name', 'plain', ...plain, '--owns', 'api/plain/**', '--dry-run']);
  assert.equal(started.code, 0, started.stderr);
  assert.equal(command.exec(JSON.parse(started.stdout).brief)[2], 'shop-demo/plain');
  // An old brief with no Domain line: no domain is known, so the rebrief gives the bare form, which --handoff takes too.
  assert.equal(run(s, ['--repo', s.repo, '--name', 'plain', ...plain, '--owns', 'api/plain/**']).code, 0);
  const brief = join(s.data, 'briefs', 'plain.md');
  writeFileSync(brief, readFileSync(brief, 'utf8').replace(/^\*\*Domain:\*\* .*\n/m, ''));
  assert.equal(run(s, ['--rebrief', 'plain']).code, 0);
  assert.equal(command.exec(readFileSync(brief, 'utf8'))[2], 'thread:plain');
  const other = join(s.data, 'domains', 'aaa', 'threads');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'refund-flow.md'), '---\nid: thread:refund-flow\n---\n# refund\n\n## Next\nOTHER\n');
  const mine = join(s.data, 'domains', 'shop-demo', 'threads');
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, 'refund-flow.md'), '---\nid: thread:refund-flow\n---\n# refund\n\n## Next\nMINE\n');
  assert.equal(run(s, ['--handoff', 'thread:refund-flow']).code, 1);
  const read = run(s, ['--handoff', first[2]]);
  assert.equal(read.code, 0, read.stderr);
  assert.match(read.stdout, /MINE/);
});

test('--handoff says a thread it cannot read and exits non-zero', { skip: process.getuid?.() === 0 }, () => {
  const config = tempDir();
  const dir = join(config, 'onscope', 'domains', 'shop', 'threads');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'big.md'), '---\nid: thread:big\n---\n');
  chmodSync(join(dir, 'big.md'), 0o000);
  const r = spawnSync(process.execPath, [WORKER, '--handoff', 'thread:big'], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /thread thread:big could not be read \(EACCES.*\): nothing of it is shown/);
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
