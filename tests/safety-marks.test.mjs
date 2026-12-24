// scripts/safety.mjs: the yes marks, the pending requests and their locks.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { node, sh, hookSees, arm, setAs, transcript, say, PUSH_ASK, sandbox, load, confirmedLog, marksFor, esc, lastLine, staleProse } from './lib/safety-helpers.mjs';

test('a marks file that exists but does not parse, or has no marks array, is never overwritten: the yes fails closed with a message', () => {
  const { repo, env, marksFile, safetyFile } = sandbox();
  mkdirSync(join(marksFile, '..'), { recursive: true });
  for (const [junk, why] of [['{"marks": [{"request": "kept", "used": true', /not valid JSON/], ['{"version": 1}', /marks/], ['[]', /marks/]]) {
    rmSync(marksFile, { force: true });
    const session = `test-session-corrupt-${junk.length}`;
    const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
    const pre = arm(env, args, session);
    writeFileSync(marksFile, junk); // the file breaks between the preview and the yes (a preview refuses on it)
    const yes = say(env, session, 'yes', transcript(pre.stdout));
    assert.match(yes.stderr, /safety\.confirmed\.json/);
    assert.match(yes.stderr, why);
    assert.equal(readFileSync(marksFile, 'utf8'), junk, 'the file is left as it was');
    const res = setAs(env, session, args);
    assert.equal(res.code, 2, res.stderr);
    assert.equal(readFileSync(marksFile, 'utf8'), junk);
    assert.equal(existsSync(safetyFile), false, 'nothing was switched');
  }
});

test('a mark whose used flag was lost is still kept while the safety log names its request', () => {
  const { repo, key, marksFile, safetyCli, owner } = sandbox();
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  const marks = load(marksFile).marks;
  assert.equal(marks.length, 1);
  // A lost update reset `used`, and the mark is older than the 15 minute window.
  const [{ used, ...lost }] = marks;
  assert.equal(used, true);
  writeFileSync(marksFile, JSON.stringify({ marks: [{ ...lost, at: '2026-01-01T00:00:00.000Z' }] }));
  assert.equal(owner('push', 'auto', '--scope', 'global').code, 0);
  assert.ok(load(marksFile).marks.some((m) => m.request === lost.request), 'the logged request keeps its mark');
  const show = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  // The mark is kept as evidence, but a mark that lost `used` proves nothing: the switch fails closed.
  assert.deepEqual(show.lines.push, { value: 'auto', scope: 'global' }, 'the repo switch is not confirmed any more; the global one the owner just set is');
});

// Probe 2026-11-09: with the marks not JSON, this set exited 0, dropped the domain's confirmed push prose
// and added a global git push ask rule.
test('set refuses while the marks file cannot be read or parsed, and keeps the confirmed prose; a readable file still works', (t) => {
  const { safetyFile, marksFile, settingsFile, safetyCli, kept, stale, prose } = staleProse();
  const state = readFileSync(safetyFile, 'utf8');
  const settings = readFileSync(settingsFile, 'utf8');
  const good = readFileSync(marksFile, 'utf8');
  const unreadable = [['{"marks": [', /not valid JSON/], ['{"version": 1}', /no "marks" array/]];
  if (process.getuid?.() !== 0) unreadable.push([good, /could not be read \(EACCES\)/, 0o000]);
  else t.diagnostic('root ignores modes: the EACCES case is skipped');
  for (const [text, why, mode] of unreadable) {
    writeFileSync(marksFile, text);
    if (mode !== undefined) chmodSync(marksFile, mode);
    try {
      const res = safetyCli('set', 'push', 'ask', '--scope', 'global', '--yes');
      assert.equal(res.code, 2, res.stdout);
      assert.match(res.stderr, new RegExp(`refused: .*${esc(marksFile)}`));
      assert.match(res.stderr, why);
      assert.equal(readFileSync(safetyFile, 'utf8'), state, 'safety.json is left as it was');
      assert.equal(readFileSync(settingsFile, 'utf8'), settings, 'settings are left as they were');
      // A preview stops as well: its diff would show the loss, and the yes it asks for could not be recorded.
      const pre = safetyCli('preview', 'push', 'auto', '--scope', 'global');
      assert.equal(pre.code, 2, pre.stdout);
      assert.doesNotMatch(pre.stdout, /confirm push auto|Apply it with/);
      assert.equal(lastLine(pre.stderr), `cannot apply: the owner's yes marks cannot be read (${marksFile})`);
      assert.equal(existsSync(join(marksFile, '..', 'safety.pending.json')), false, 'no yes is asked for');
    } finally {
      chmodSync(marksFile, 0o600);
    }
    assert.equal(readFileSync(marksFile, 'utf8'), text, 'the marks file is left as it was');
  }
  writeFileSync(marksFile, good);
  const res = safetyCli('set', 'push', 'ask', '--scope', 'global', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(prose(), [kept], 'the confirmed switch keeps its prose; only the unconfirmed one goes');
  assert.ok(!prose().includes(stale));
  assert.equal(load(safetyFile).switches.global.push, 'ask');
});

test('the marks file is written under a lock: a held lock stops a yes from being recorded', () => {
  const { repo, env, marksFile } = sandbox();
  mkdirSync(join(marksFile, '..'), { recursive: true });
  writeFileSync(`${marksFile}.lock`, `${process.pid} held-by-the-test`);
  const lockedEnv = { ...env, ONSCOPE_LOCK_WAIT_MS: '300' };
  const session = 'test-session-locked';
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const pre = arm(lockedEnv, args, session);
  say(lockedEnv, session, 'yes', transcript(pre.stdout));
  assert.equal(existsSync(marksFile), false, 'no mark was written while the lock was held');
});
test('an unused mark plus a hand-appended log entry does not confirm a switch', () => {
  const { repo, key, safetyFile, marksFile, safetyCli } = sandbox();
  const switches = { [key]: { push: 'auto' } };
  const [entry] = confirmedLog(switches);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log: [entry] }));
  writeFileSync(marksFile, JSON.stringify({ marks: [{ at: entry.at, scope: entry.scope, line: entry.line, to: entry.to, request: entry.request, session: 's' }] })); // never used
  const show = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  assert.deepEqual(show.lines.push, { value: 'auto', scope: 'default' });
});

test('a used mark cannot be replayed: not by a later copy of its log entry, and not by an entry older than the mark', () => {
  const { repo, key, safetyFile, marksFile, safetyCli, owner } = sandbox();
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  assert.equal(safetyCli('set', 'push', 'ask', '--scope', 'repo', '--cwd', repo, '--yes').code, 0);
  let s = load(safetyFile);
  const first = s.log[0];
  assert.equal(s.log.length, 2);
  // Replay: the same request appended again after the owner set the line back to ask.
  writeFileSync(safetyFile, JSON.stringify({ ...s, switches: { [key]: { push: 'auto' } }, log: [...s.log, { ...first, at: '2099-01-01T00:00:00+00:00' }] }));
  let show = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  assert.deepEqual(show.lines.push, { value: 'auto', scope: 'default' }, 'a request counts for its first entry only');
  // Backdated: a first entry that predates the mark it claims.
  s = load(safetyFile);
  writeFileSync(safetyFile, JSON.stringify({ ...s, log: [{ ...first, at: '2020-01-01T00:00:00+00:00' }] }));
  show = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout);
  assert.deepEqual(show.lines.push, { value: 'auto', scope: 'default' }, 'an entry earlier than the mark does not count');
  assert.ok(load(marksFile).marks.some((m) => m.used));
});


test('every read-modify-write of safety.pending.json runs under its lock', () => {
  const { repo, env, home } = sandbox();
  const pendingFile = join(home, 'config', 'onscope', 'safety.pending.json');
  const lock = `${pendingFile}.lock`;
  const held = { ...env, ONSCOPE_LOCK_WAIT_MS: '300' };
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  // note and propose: with the lock held, the hook records nothing and preview proposes nothing.
  mkdirSync(join(pendingFile, '..'), { recursive: true });
  writeFileSync(lock, `${process.pid} held-by-the-test`);
  hookSees(held, 'test-session-lock', `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'preview', ...args])}`);
  assert.equal(existsSync(pendingFile), false, 'note wrote while the lock was held');
  assert.equal(node('safety.mjs', held, ['preview', ...args]).code, 2);
  rmSync(lock);
  // confirmPrompt and takeMark: with the lock held, the entry and the token stay where they are.
  const pre = arm(env, args, 'test-session-lock');
  assert.equal(pre.code, 0, pre.stderr);
  hookSees(env, 'test-session-lock', `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'])}`);
  const before = readFileSync(pendingFile, 'utf8');
  writeFileSync(lock, `${process.pid} held-by-the-test`);
  say(held, 'test-session-lock', 'yes', transcript(pre.stdout));
  assert.equal(readFileSync(pendingFile, 'utf8'), before, 'confirmPrompt changed it while the lock was held');
  assert.notEqual(node('safety.mjs', held, ['set', ...args, '--yes']).code, 0);
  assert.equal(readFileSync(pendingFile, 'utf8'), before, 'takeMark changed it while the lock was held');
});

// Each case starts the yes once set is seen polling (its one-shot set token is gone from the pending file), never
// after a fixed sleep from the spawn: under load, set's own start used up a fixed 1500 ms and the yes landed after
// its 3 s poll ended (#721). `later` waits further, until the clock's second moves on, so the mark lands in a
// later second than set started.
for (const [when, later] of [['as soon as set polls', false], ['in a later second than set started', true]]) test(`takeMark waiting for a yes gets the mark the prompt hook writes while it waits (${when})`, async () => {
  const { repo, key, env, safetyFile, safetyCli } = sandbox();
  const session = 'test-session-race';
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const pre = arm(env, args, session);
  hookSees(env, session, `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'])}`);
  let closed = false;
  const setting = new Promise((resolve) => {
    let err = '';
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'], { env: { PATH: process.env.PATH, ...env } });
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => {
      closed = true;
      resolve({ code, err });
    });
  });
  const pendingFile = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.pending.json');
  const tokens = () => {
    try {
      return Object.keys(load(pendingFile).sets ?? {}).length;
    } catch {
      return 0; // gone: set took the last entry
    }
  };
  const tick = () => new Promise((r) => setTimeout(r, 20));
  while (tokens() && !closed) await tick(); // a set that ended without polling fails below
  const started = Math.floor(Date.now() / 1000);
  while (later && Math.floor(Date.now() / 1000) === started && !closed) await tick();
  assert.equal(say(env, session, 'yes', transcript(pre.stdout)).code, 0);
  const res = await setting;
  assert.equal(res.code, 0, res.err);
  assert.equal(load(safetyFile).switches[key].push, 'auto');
  // The yes is used up and the switch counts, even when the mark landed in a later second than set started.
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: key });
});

test('an unreadable safety.json (EACCES) is reported by show and refused by set, never read as empty', (t) => {
  const { repo, safetyFile, safetyCli } = sandbox();
  if (userInfo().uid === 0) return t.skip('root ignores file modes');
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  const text = JSON.stringify({ version: 1, switches: {}, log: [] });
  writeFileSync(safetyFile, text);
  chmodSync(safetyFile, 0o000);
  try {
    const show = safetyCli('show', '--cwd', repo);
    assert.notEqual(show.code, 0);
    assert.match(show.stderr, /safety\.json could not be read \(EACCES\)/);
    const set = safetyCli('set', 'push', 'ask', '--scope', 'global', '--yes');
    assert.equal(set.code, 2, set.stderr);
    assert.match(set.stderr, /could not be read \(EACCES\)/);
  } finally {
    chmodSync(safetyFile, 0o600);
  }
  assert.equal(readFileSync(safetyFile, 'utf8'), text);
});

test('preview says a settings.json that is not JSON is not valid JSON, not an error code', () => {
  const { settingsFile, safetyCli } = sandbox({ settings: { model: 'opus' } });
  writeFileSync(settingsFile, '{"model": ');
  const res = safetyCli('preview', 'push', 'auto', '--scope', 'global');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /settings diff could not be shown: .*settings\.json is not valid JSON/);
  assert.doesNotMatch(res.stdout, /EPARSE/);
});

test('a failed set gives its yes back: the mark is unused again and no log entry exists', () => {
  const { repo, env, marksFile, safetyFile } = sandbox();
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const session = 'test-session-failset';
  const pre = arm(env, args, session);
  say(env, session, 'yes', transcript(pre.stdout));
  const failing = { ...env, NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'fail-safety-rename.mjs')}` }; // the safety.json write fails
  const res = setAs(failing, session, args);
  assert.notEqual(res.code, 0);
  assert.equal(existsSync(safetyFile), false, 'nothing was logged');
  const [mark] = load(marksFile).marks;
  assert.equal(mark.used, undefined, 'the yes is not used up');
  assert.equal(mark.usedAt, undefined);
});

test('a switch that is set but unconfirmed can be confirmed again: no "already" short-circuit', () => {
  const { repo, key, env, safetyFile, safetyCli, owner } = sandbox();
  const switches = { [key]: { push: 'auto' } };
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log: confirmedLog(switches) })); // no marks: unconfirmed
  const res = arm(env, ['push', 'auto', '--scope', 'repo', '--cwd', repo], 'test-session-reconfirm');
  assert.doesNotMatch(res.stdout, /already auto/);
  assert.match(res.stdout, /confirm push auto /);
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: key });
  // Set and confirmed: still the short-circuit.
  assert.match(safetyCli('preview', 'push', 'auto', '--scope', 'repo', '--cwd', repo).stdout, /already auto/);
});

test('set still gets its yes while the prompt hook is slow between clearing the request and writing the mark', async () => {
  const { repo, key, env, safetyCli } = sandbox();
  const session = 'test-session-slowmark';
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const pre = arm(env, args, session);
  hookSees(env, session, `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'])}`);
  const setting = new Promise((resolve) => {
    let err = '';
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'], { env: { PATH: process.env.PATH, ...env } });
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => resolve({ code, err }));
  });
  await new Promise((r) => setTimeout(r, 300)); // set is polling
  const slow = { ...env, NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'slow-transcript-read.mjs')}` };
  assert.equal(say(slow, session, 'yes', transcript(pre.stdout)).code, 0);
  const res = await setting;
  assert.equal(res.code, 0, res.err);
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: key });
});

test('the prompt hook swallows only fs errors; any other failure leaves one stderr line and still exits 0', () => {
  const { repo, env, marksFile } = sandbox();
  mkdirSync(join(marksFile, '..'), { recursive: true });
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const pre = arm(env, args, 'test-session-hookerr');
  writeFileSync(`${marksFile}.lock`, `${process.pid} held-by-the-test`); // a lock timeout is not an fs error
  const res = say({ ...env, ONSCOPE_LOCK_WAIT_MS: '300' }, 'test-session-hookerr', 'yes', transcript(pre.stdout));
  assert.equal(res.code, 0);
  const lines = res.stderr.trim().split('\n');
  assert.equal(lines.length, 1, res.stderr);
  assert.match(lines[0], /^onscope: confirming the safety request failed: .*locked/);
});

test('show reads the marks file once, however many lines and scopes it checks', () => {
  const { repo, key, env, safetyFile, marksFile } = sandbox();
  const switches = { global: { push: 'auto', commit: 'auto' }, [key]: { production: 'auto', 'secret-scan': 'off' } };
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log: confirmedLog(switches) }));
  writeFileSync(marksFile, marksFor(confirmedLog(switches)));
  const res = node('safety.mjs', { ...env, COUNT_READS: 'safety.confirmed.json', NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'count-reads.mjs')}` }, ['show', '--json', '--cwd', repo]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stderr, /reads=1\n/);
});

test('pending entries nothing will consume expire: armed previews and set tokens after 60 s, a proposed request after the 15 minute window', () => {
  const { env, home } = sandbox();
  const pendingFile = join(home, 'config', 'onscope', 'safety.pending.json');
  const now = Date.now();
  const req = { request: 'r', scope: 'global', line: 'push', to: 'auto' };
  writeFileSync(pendingFile, JSON.stringify({
    sessions: {
      oldArmed: { armed: now - 5 * 60_000, args: '[]' },
      freshArmed: { armed: now - 5_000, args: '[]' },
      oldProposed: { armed: now - 20 * 60_000, args: '[]', ...req, request: req, at: now - 20 * 60_000 },
      liveProposed: { armed: now - 5 * 60_000, args: '[]', request: req, at: now - 5 * 60_000 },
    },
    sets: { '["old"]': { session: 'x', at: now - 5 * 60_000 }, '["fresh"]': { session: 'x', at: now - 5_000 } },
  }));
  hookSees(env, 'trigger', `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'preview', 'push', 'ask'])}`); // any note rewrites the file
  const p = load(pendingFile);
  assert.deepEqual(Object.keys(p.sessions).sort(), ['freshArmed', 'liveProposed', 'trigger']);
  assert.deepEqual(Object.keys(p.sets), ['["fresh"]']);
});

// A set that fails after it took its yes: the yes comes back, and the error the owner sees is the first one.
for (const [fixture, expected, label] of [['fail-second-safety-read.mjs', /EIO/, 'reading the file it is about to replace fails'], ['fail-safety-write-and-rollback.mjs', /EIO/, 'the write fails and so does its rollback']]) {
  test(`a set whose step after the yes throws gives the yes back: ${label}`, () => {
    const { repo, env, marksFile, safetyFile } = sandbox();
    mkdirSync(join(safetyFile, '..'), { recursive: true });
    const existing = JSON.stringify({ version: 1, switches: {}, log: [] });
    writeFileSync(safetyFile, existing);
    const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
    const session = `test-session-${fixture}`;
    const pre = arm(env, args, session);
    say(env, session, 'yes', transcript(pre.stdout));
    const res = setAs({ ...env, NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', fixture)}` }, session, args);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, expected);
    assert.doesNotMatch(res.stderr, /EROFS/, 'the original error, not the rollback\'s');
    const [mark] = load(marksFile).marks;
    assert.equal(mark.used, undefined, 'the yes is not used up');
    assert.equal(readFileSync(safetyFile, 'utf8'), existing, 'safety.json is as it was');
  });
}

test('two yes prompts racing for one request make one mark', async () => {
  const { repo, env, marksFile } = sandbox();
  const session = 'test-session-double';
  const args = ['push', 'auto', '--scope', 'repo', '--cwd', repo];
  const pre = arm(env, args, session);
  const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: env.HOME, prompt: 'yes', transcript_path: transcript(pre.stdout) });
  const slow = { PATH: process.env.PATH, ...env, NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'slow-transcript-read.mjs')}` }; // both read the pending entry before either clears it
  const hook = () => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'journal.mjs')], { env: slow });
    p.on('close', resolve);
    p.stdin.end(input);
  });
  assert.deepEqual(await Promise.all([hook(), hook()]), [0, 0]);
  assert.equal(load(marksFile).marks.length, 1);
});

test('set writes settings.json under the settings lock that setup and compose share', () => {
  const { env, home, settingsFile, safetyFile, marksFile } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  const before = readFileSync(settingsFile, 'utf8');
  const args = ['push', 'auto', '--scope', 'global'];
  const session = 'test-session-settingslock';
  const pre = arm(env, args, session);
  say(env, session, 'yes', transcript(pre.stdout));
  writeFileSync(`${settingsFile}.lock`, `${process.pid} held-by-the-test`);
  const res = setAs({ ...env, ONSCOPE_LOCK_WAIT_MS: '300' }, session, args);
  assert.notEqual(res.code, 0, res.stdout);
  assert.match(res.stderr, /locked/);
  assert.equal(readFileSync(settingsFile, 'utf8'), before, 'settings.json untouched while the lock was held');
  assert.equal(existsSync(safetyFile), false, 'safety.json rolled back');
  assert.equal(load(marksFile).marks[0].used, undefined, 'the yes came back');
  void home;
});

test('a copy of the entry one second after usedAt is ignored: only the exact entry the mark was bound to counts', () => {
  const { repo, key, safetyFile, marksFile, safetyCli, owner } = sandbox();
  assert.equal(owner('push', 'auto', '--scope', 'repo', '--cwd', repo).code, 0);
  const s = load(safetyFile);
  const [mark] = load(marksFile).marks;
  const [entry] = s.log;
  assert.equal(mark.usedAt, entry.at, 'set bound the mark to the entry it wrote');
  const m = /^(.*)([+-])(\d\d):(\d\d)$/.exec(entry.at);
  const offset = (m[2] === '-' ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4]));
  const later = `${new Date(Date.parse(entry.at) + 1000 + offset * 60000).toISOString().slice(0, 19)}${m[2]}${m[3]}:${m[4]}`;
  assert.notEqual(later, entry.at);
  writeFileSync(safetyFile, JSON.stringify({ ...s, log: [{ ...entry, at: later }] })); // the real entry removed, a copy one second later
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: 'default' });
  writeFileSync(safetyFile, JSON.stringify(s)); // the real entry back
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.push, { value: 'auto', scope: key });
});
