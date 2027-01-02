import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, ROOT, tempDir } from './helpers.mjs';

// A fresh restart (restart.mjs --self) starts the master under a new id: its SessionStart records the id, moves the
// workers the last master started to it, and tells it in one line where its handoff note is.
const OLD = '6f1c2d3e-0000-4000-8000-0000000000aa';
const NEW = '6f1c2d3e-0000-4000-8000-0000000000bb';
const START = join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs');
// Run under a "claude" whose command line is `argv`, as tests/lib/worker-fixture.mjs does: ps shows argv0 and the flags.
const RELAY = `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;
const MASTER = ['--settings', '/x/master-settings.json', '--name', 'onscope-master'];

function setup() {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  const threads = join(data, 'domains', 'work', 'threads');
  mkdirSync(threads, { recursive: true });
  writeFileSync(join(threads, 'main.md'), `---\nid: thread:main\nowner: ${OLD}\n---\n# main\n`);
  writeFileSync(join(home, 'relay.cjs'), RELAY);
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: OLD, at: '2026-11-13T00:00:00.000Z' }));
  const workers = [
    { name: 'a', kind: 'bg', session: 'aaaa0000-0000-4000-8000-00000000000a', master: OLD, thread: 'thread:a' },
    { name: 'b', kind: 'bg', session: 'aaaa0000-0000-4000-8000-00000000000b', master: 'cccc0000-another-master', thread: 'thread:b' },
  ];
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers }));
  const s = { home, data, handoff: join(data, 'master-handoff.json'), note: join(threads, 'main.md') };
  s.record = (h = {}) => writeFileSync(s.handoff, JSON.stringify({ from: OLD, domain: 'work', thread: 'thread:main', at: new Date().toISOString(), ...h }));
  s.start = (sid, argv = MASTER) => {
    const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data };
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: sid, cwd: home, source: 'startup' });
    const r = spawnSync(process.execPath, [join(home, 'relay.cjs'), ...argv, '--', START], { argv0: '/opt/fake/bin/claude', input, env, cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return contextOf(r.stdout);
  };
  s.recorded = () => JSON.parse(readFileSync(join(data, 'master-session.json'), 'utf8')).sessionId;
  s.masters = () => JSON.parse(readFileSync(join(data, 'workers.json'), 'utf8')).workers.map((w) => w.master);
  return s;
}

test('a fresh master records its new id, takes over the last master\'s workers and is told where its handoff is', () => {
  const s = setup();
  s.record();
  const ctx = s.start(NEW);
  assert.equal(s.recorded(), NEW, 'the new id is recorded');
  assert.deepEqual(s.masters(), [NEW, 'cccc0000-another-master'], 'only the last master\'s workers move');
  const line = ctx.split('\n').find((l) => l.startsWith('This master was restarted fresh'));
  assert.ok(line, ctx);
  assert.ok(line.includes(`a new session (${NEW}); the last one (${OLD}) has ended`));
  // The real handoff thread was 217 KB: the line names the command that cuts it to size, and it reads this very thread.
  const [, shim, thread] = /run `node (\S+) --handoff (\S+)` now/.exec(line);
  assert.equal(shim.replaceAll("'", ''), join(s.data, 'bin', 'worker.mjs'));
  assert.ok(line.includes(`The whole thread is ${s.note}: read more of it only by grep or a line range`));
  const old = Array.from({ length: 400 }, (_, i) => `- 2026-11-${String(1 + (i % 9)).padStart(2, '0')} 10:00 ${OLD}: ${'x'.repeat(500)}`).join('\n');
  writeFileSync(s.note, `---\nid: thread:main\nowner: ${OLD}\n---\n# main\n\n## Next\nDO THIS, then read plans/full.md\n\n## Notes\n- 2026-11-13 09:00 ${OLD}: handoff: NEWEST\n${old}\n`);
  // The same name in another domain, first by its name: the line names the domain, so this thread is read.
  mkdirSync(join(s.data, 'domains', 'a', 'threads'), { recursive: true });
  writeFileSync(join(s.data, 'domains', 'a', 'threads', 'main.md'), '---\nid: thread:main\n---\n# main\n\n## Next\nOTHER\n');
  const view = spawnSync(process.execPath, [join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'), '--handoff', thread], { env: { PATH: process.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: join(s.home, 'config') }, encoding: 'utf8' });
  assert.equal(view.status, 0, view.stderr);
  assert.match(view.stdout, /DO THIS, then read plans\/full\.md[^]*handoff: NEWEST\n$/);
  assert.ok(view.stdout.length < 1000, `${view.stdout.length} characters of a 200 KB thread`);
  assert.ok(line.includes(`thread work main --session ${NEW} --take`));
  assert.match(line, /go on from its Next without waiting for "ต่อ"/);
  assert.ok(!existsSync(s.handoff), 'read once');
  // Its next start (a resume, same id): no line, nothing moved.
  assert.doesNotMatch(s.start(NEW), /restarted fresh/);
  assert.deepEqual(s.masters(), [NEW, 'cccc0000-another-master']);
});

test('a handoff record that is stale, its own, broken or about a missing thread gives no line and is removed', () => {
  for (const h of [{ at: new Date(Date.now() - 11 * 60 * 1000).toISOString() }, { from: NEW }, { thread: 'thread:../x' }, { domain: '../d' }, { thread: 'thread:gone' }, { from: 'x' }]) {
    const s = setup();
    s.record(h);
    assert.doesNotMatch(s.start(NEW), /restarted fresh/, JSON.stringify(h));
    assert.ok(!existsSync(s.handoff), JSON.stringify(h));
    assert.equal(s.recorded(), NEW);
  }
  const s = setup();
  writeFileSync(s.handoff, 'not json');
  assert.doesNotMatch(s.start(NEW), /restarted fresh/);
});

test('a background session the master starts records nothing, moves no worker and leaves the handoff', () => {
  const s = setup();
  s.record();
  assert.doesNotMatch(s.start(NEW, ['bg-spare', '--bg-spare', '/tmp/x.sock', '--name', 'onscope-master']), /restarted fresh/);
  assert.equal(s.recorded(), OLD);
  assert.deepEqual(s.masters(), [OLD, 'cccc0000-another-master']);
  assert.ok(existsSync(s.handoff));
});
