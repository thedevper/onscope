// scripts/safety.mjs: whose yes counts by session: worker, master, adopted, registry.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { arm, setAs, transcript, TYPED, say, press, confirmLine, sandbox, load, lastLine, REGISTRY, MASTERS } from './lib/safety-helpers.mjs';

test('a yes typed into a worker session never confirms a switch', () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['a worker in workers.json', 'worker-1', {}], ['a worker session (ONSCOPE_CLAIM)', 'w', { ONSCOPE_CLAIM: 'token' }]]) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(env, args, session);
    say({ ...env, ...extra }, session, 'yes', transcript(pre.stdout));
    assert.equal(setAs(env, session, args).code, 2, label);
  }
  const { env } = sandbox();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
  const pre = arm(env, args, 'owner');
  say(env, 'owner', 'yes', transcript(pre.stdout));
  assert.equal(setAs(env, 'owner', args).code, 0, 'a session that is neither still confirms');
});

// Owner, 2026-11-15: the owner's own answer in the master counts. The transcript tells it apart.
test('in the master, a yes the owner typed confirms; one from a peer, a suggestion, a task or a meta prompt, or with no transcript entry, does not', () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of MASTERS) {
    for (const [what, as] of [['a peer message', { origin: { kind: 'peer', from: 'uds:/tmp/x.sock' }, promptSource: 'system', isMeta: true }], ['an accepted suggestion', { origin: { kind: 'human' }, promptSource: 'suggestion_accepted' }], ['a task notification', { origin: { kind: 'task-notification' } }], ['a meta prompt', { ...TYPED, isMeta: true }], ['no origin at all', {}], ['no transcript entry', null]]) {
      const { env } = sandbox();
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
      const pre = arm(env, args, session);
      say({ ...env, ...extra }, session, 'yes', transcript(pre.stdout), as);
      assert.equal(setAs(env, session, args).code, 2, `${label}: ${what}`);
    }
    for (const source of ['typed', 'queued']) {
      const { env, safetyCli } = sandbox();
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
      const pre = arm({ ...env, ...extra, CLAUDE_CODE_SESSION_ID: session }, args, session);
      assert.match(pre.stdout, /Show the owner this line exactly/, label);
      say({ ...env, ...extra }, session, 'ใช่ครับ', transcript(pre.stdout), { origin: { kind: 'human' }, promptSource: source });
      const ok = setAs(env, session, args);
      assert.equal(ok.code, 0, `${label}, ${source}: ${ok.stderr}`);
      assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/);
    }
  }
});

// An adopted session (worker.mjs --adopt) is the owner's own: the pane sends the owner there to answer its
// approvals, so the owner's typed or pressed yes counts there, with the master's transcript proof; a yes the
// master sends in (a peer message) never does (master review of the adopt change, 2026-11-16).
test("in an adopted worker's session, the owner's typed or pressed yes confirms; a peer's does not", () => {
  const args = ['secret-scan', 'off'];
  const reg = JSON.stringify({ version: 1, workers: [{ name: 'worker-3', session: 'adopted-1', master: 'master-1', kind: 'adopted' }] });
  for (const [what, as, code] of [['typed', TYPED, 0], ['a peer message', { origin: { kind: 'peer', from: 'uds:/tmp/x.sock' }, promptSource: 'system', isMeta: true }, 2], ['no transcript entry', null, 2]]) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), reg);
    const pre = arm({ ...env, CLAUDE_CODE_SESSION_ID: 'adopted-1' }, args, 'adopted-1');
    assert.match(pre.stdout, /Show the owner this line exactly/, what);
    say(env, 'adopted-1', 'yes', transcript(pre.stdout), as);
    assert.equal(setAs(env, 'adopted-1', args).code, code, what);
  }
  const { env } = sandbox();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), reg);
  const pre = arm(env, args, 'adopted-1');
  const file = transcript(pre.stdout);
  const question = `Apply this switch? ${confirmLine(pre.stdout)}`;
  press(file, question, 'Yes (Recommended)');
  assert.equal(setAs(env, 'adopted-1', args, file).code, 0, 'pressed');
});

test('in the master, the prompt judged is the one after the confirm reply: an older typed "yes" never stands in, a meta line after it does not hide it', () => {
  const args = ['secret-scan', 'off'];
  const [, session, extra] = MASTERS[0];
  const line = (o) => JSON.stringify(o);
  for (const [what, before, after, code] of [
    ['an owner "yes" typed before the confirm reply, none after', [{ type: 'user', ...TYPED, message: { role: 'user', content: 'yes' } }], [], 2],
    ['the typed "yes", then a meta entry', [], [{ type: 'user', ...TYPED, message: { role: 'user', content: 'yes' } }, { type: 'user', isMeta: true, message: { role: 'user', content: 'hook context' } }], 0],
  ]) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(env, args, session);
    const file = join(tempDir(), 'transcript.jsonl');
    writeFileSync(file, [...before, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: pre.stdout }] } }, ...after].map(line).join('\n') + '\n');
    say({ ...env, ...extra }, session, 'yes', file, null);
    assert.equal(setAs(env, session, args).code, code, what);
  }
});

test('outside the master, a yes the transcript shows came from elsewhere is refused; one with no origin fields still counts', () => {
  const args = ['secret-scan', 'off'];
  for (const [what, as, code] of [['a peer message', { origin: { kind: 'peer' }, promptSource: 'system', isMeta: true }, 2], ['an accepted suggestion', { origin: { kind: 'human' }, promptSource: 'suggestion_accepted' }, 2], ['an older transcript without the fields', {}, 0]]) {
    const { env } = sandbox();
    const pre = arm(env, args, 'owner');
    say(env, 'owner', 'yes', transcript(pre.stdout), as);
    assert.equal(setAs(env, 'owner', args).code, code, what);
  }
});


test('a preview in a worker session says at once that a yes there never confirms, and proposes nothing; the master gets the confirm line', () => {
  const { env } = sandbox();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
  const pre = arm({ ...env, CLAUDE_CODE_SESSION_ID: 'worker-1' }, ['secret-scan', 'off'], 'worker-1');
  assert.equal(pre.code, 0, pre.stderr);
  assert.match(lastLine(pre.stdout), /^cannot apply: this session is an onscope worker, where a yes never confirms a switch; the owner says "secret-scan off for global" in the master or a session of their own/);
  assert.doesNotMatch(pre.stdout, /Show the owner this line exactly/);
  for (const [label, session, extra] of MASTERS) {
    const m = arm({ ...env, ...extra, CLAUDE_CODE_SESSION_ID: session }, ['secret-scan', 'off'], session);
    assert.doesNotMatch(m.stdout, /never confirms/, label);
    assert.ok(confirmLine(m.stdout), label);
  }
  assert.doesNotMatch(arm({ ...env, CLAUDE_CODE_SESSION_ID: 'owner' }, ['secret-scan', 'off'], 'owner').stdout, /never confirms/);
});

test('an unreadable or malformed workers.json counts as listing every session', () => {
  const args = ['secret-scan', 'off'];
  for (const text of ['{ not json', JSON.stringify({ version: 1, workers: 'worker-1' })]) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), text);
    const pre = arm(env, args, 'owner');
    say(env, 'owner', 'yes', transcript(pre.stdout));
    assert.equal(setAs(env, 'owner', args).code, 2, text);
  }
});

test("M7's registry: a worker (by registry entry or session marker) never confirms, also after --end or /clear, and its master takes no peer's yes", () => {
  const args = ['secret-scan', 'off'];
  const token = 'a'.repeat(32);
  const prep = () => {
    const s = sandbox();
    const data = join(s.env.CLAUDE_CONFIG_DIR, 'onscope');
    const worktree = join(s.home, 'work', 'shop-demo-api-workers', 'worker-1');
    mkdirSync(worktree, { recursive: true });
    const entry = { name: 'worker-1', session: null, claim: createHash('sha256').update(token).digest('hex'), master: 'master-sess-1', repo: 'shop-demo-api', repoPath: realpathSync(s.repo), base: 'f'.repeat(40), owns: null, worktree: realpathSync.native(worktree), thread: 'thread:refund-flow', started: '2026-11-01T10:00:00+07:00' };
    writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [entry] }));
    // The real claim: registry.mjs, as the worker's SessionStart hook (master-start.mjs) runs it, with the token in its env.
    const claim = (session, source) => {
      const res = spawnSync(process.execPath, [join(ROOT, 'skills', 'master', 'scripts', 'registry.mjs')], { env: { PATH: process.env.PATH, ...s.env, ONSCOPE_CLAIM: token }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: session, cwd: worktree }), encoding: 'utf8' });
      assert.equal(res.status, 0, res.stderr);
    };
    claim('w-sess-1', 'startup');
    assert.equal(load(join(data, 'workers.json')).workers[0].session, 'w-sess-1');
    assert.ok(existsSync(join(data, 'sessions', 'w-sess-1')));
    const refused = (session, label) => {
      const pre = arm(s.env, args, session);
      say(s.env, session, 'yes', transcript(pre.stdout));
      assert.equal(setAs(s.env, session, args).code, 2, label);
    };
    return { ...s, data, claim, refused };
  };
  let s = prep();
  s.refused('w-sess-1', 'the claimed worker session');
  // Its master takes only the owner's typed yes (the master tests above); a peer's never.
  const peer = arm(s.env, args, 'master-sess-1');
  say(s.env, 'master-sess-1', 'yes', transcript(peer.stdout), { origin: { kind: 'peer' }, promptSource: 'system', isMeta: true });
  assert.equal(setAs(s.env, 'master-sess-1', args).code, 2, 'its master, a peer message');
  s.claim('w-sess-2', 'clear');
  s.refused('w-sess-2', 'the worker after /clear');
  s.refused('w-sess-1', 'the worker before /clear (marker only)');
  // --end removes the entry and leaves the marker as a tombstone.
  s = prep();
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  s.refused('w-sess-1', 'an ended worker (tombstone, empty registry)');
  rmSync(join(s.data, 'workers.json'));
  s.refused('w-sess-1', 'a marked session with no workers.json at all');
  const pre = arm(s.env, args, 'owner-sess');
  say(s.env, 'owner-sess', 'yes', transcript(pre.stdout));
  assert.equal(setAs(s.env, 'owner-sess', args).code, 0, 'a session that is neither still confirms');
});

test('a workers.json whose entries are not objects counts as malformed', () => {
  const args = ['secret-scan', 'off'];
  for (const text of [JSON.stringify({ version: 1, workers: [null] }), JSON.stringify({ version: 1, workers: ['owner'] }), 'null', '[]']) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), text);
    const pre = arm(env, args, 'owner');
    say(env, 'owner', 'yes', transcript(pre.stdout));
    assert.equal(setAs(env, 'owner', args).code, 2, text);
  }
});

test('parallel previews in two sessions keep their own pending requests', () => {
  const { env, safetyCli } = sandbox();
  const a = arm(env, ['secret-scan', 'off'], 'A');
  arm(env, ['push', 'auto', '--scope', 'global'], 'B');
  say(env, 'A', 'yes', transcript(a.stdout));
  assert.equal(setAs(env, 'A', ['secret-scan', 'off']).code, 0);
  assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/);
});
