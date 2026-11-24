import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const pad = (n) => String(n).padStart(2, '0');
// The local date at the time of the call, as journal.mjs dates what it writes: a run that crosses midnight between loading
// this file and running a test must not compare against the day the file loaded (#385).
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function setup() {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  return { home, data, env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') } };
}

function hook(env, input) {
  const res = run('scripts/journal.mjs', { env, input: JSON.stringify(input) });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '', 'the journal hook is silent on stdout');
  return res;
}

const lines = (file) => readFileSync(file, 'utf8').trimEnd().split('\n');

function bindDomain(data, name, folder) {
  mkdirSync(join(data, 'domains', name), { recursive: true });
  writeFileSync(join(data, 'domains', name, 'domain.md'), `---\nname: ${name}\nkind: tech\naliases: []\nfolders:\n  - ${folder}\n---\n# ${name}\n`);
}

test('an unbound folder journals to _unsorted, one file per session', () => {
  const { data, env, home } = setup();
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-a', cwd: home, prompt: 'Add the approve button\nto admin' });
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-b', cwd: home, prompt: 'Other session' });
  const dir = join(data, 'domains', '_unsorted', 'journal');
  assert.deepEqual(readdirSync(dir).sort(), [`${today()}-sess-a.md`, `${today()}-sess-b.md`]);
  const [line] = lines(join(dir, `${today()}-sess-a.md`));
  assert.match(line, /^\d\d:\d\d prompt  Add the approve button ⏎ to admin$/);
});

test('a bound folder journals into its domain: edit, commit, stop, compact, end', () => {
  const { data, env, home } = setup();
  const repo = join(home, 'work', 'shop-demo-api');
  bindDomain(data, 'shop-demo', repo);
  const base = { session_id: 'sess-c', cwd: join(repo, 'web') };
  hook(env, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(repo, 'web/page.tsx') } });
  // Claude Code has no MultiEdit tool any more (#587): a call named so is not journalled.
  hook(env, { ...base, hook_event_name: 'PostToolUse', tool_name: 'MultiEdit', tool_input: { file_path: join(repo, 'web/old.tsx') } });
  hook(env, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m "add approve button"' }, tool_response: { stdout: '[main a1b2c3d] add approve button\n 1 file changed', stderr: '' } });
  hook(env, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls -la' }, tool_response: { stdout: 'x' } });
  hook(env, { ...base, hook_event_name: 'Stop', last_assistant_message: 'x'.repeat(800) });
  hook(env, { ...base, hook_event_name: 'PreCompact' });
  hook(env, { ...base, hook_event_name: 'SessionEnd' });
  const got = lines(join(data, 'domains', 'shop-demo', 'journal', `${today()}-sess-c.md`)).map((l) => l.slice(6));
  assert.equal(got.length, 5, 'ls is not journalled');
  assert.equal(got[0], `edit    ${join(repo, 'web/page.tsx')}`);
  assert.equal(got[1], 'commit  a1b2c3d add approve button');
  assert.equal(got[2], `stop    ${'x'.repeat(500)}`);
  assert.deepEqual(got.slice(3), ['compact', 'end']);
  assert.equal(existsSync(join(data, 'domains', '_unsorted')), false);
});

test('after the session is bound, its journal keeps going to that domain from any folder', () => {
  const { data, env, home } = setup();
  bindDomain(data, 'shop-demo', join(home, 'elsewhere'));
  mkdirSync(join(data, 'domains', 'shop-demo', 'journal'), { recursive: true });
  writeFileSync(join(data, 'domains', 'shop-demo', 'journal', `2026-01-01-sess-d.md`), '09:00 prompt  earlier\n');
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-d', cwd: home, prompt: 'next' });
  assert.match(readFileSync(join(data, 'domains', 'shop-demo', 'journal', `${today()}-sess-d.md`), 'utf8'), /prompt {2}next/);
});

test('credential lines and <private> text are never written', () => {
  const { data, env, home } = setup();
  const prompt = 'deploy it\napi_key = abcdef0123456789xyz\nkeep <private>my secret plan</private>this';
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: home, prompt });
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: home, prompt: 'ghp_' + 'a'.repeat(36) });
  hook(env, { hook_event_name: 'Stop', session_id: 's', cwd: home, last_assistant_message: 'before <private>hidden' });
  const text = readFileSync(join(data, 'domains', '_unsorted', 'journal', `${today()}-s.md`), 'utf8');
  assert.doesNotMatch(text, /abcdef0123456789xyz|my secret plan|ghp_|hidden/);
  const got = text.trimEnd().split('\n').map((l) => l.slice(6));
  assert.deepEqual(got, ['prompt  deploy it ⏎ keep this', 'stop    before']);
});

test('the prompt is cut to 200 chars; bad or empty input exits 0 silently', () => {
  const { data, env, home } = setup();
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: home, prompt: 'p'.repeat(300) });
  const [line] = lines(join(data, 'domains', '_unsorted', 'journal', `${today()}-s.md`));
  assert.equal(line.slice(14).length, 200);
  for (const input of ['', 'not json']) {
    const res = run('scripts/journal.mjs', { env, input });
    assert.deepEqual([res.code, res.stdout, res.stderr], [0, '', '']);
  }
});

test('an unwritable data dir still exits 0 with no output', () => {
  const home = tempDir();
  writeFileSync(join(home, 'file'), 'x');
  const res = run('scripts/journal.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'file', 'config') }, input: JSON.stringify({ hook_event_name: 'Stop', session_id: 's', last_assistant_message: 'done' }) });
  assert.deepEqual([res.code, res.stdout, res.stderr], [0, '', '']);
});

test('env-style secrets, Bearer headers and a pasted PEM key body never reach the journal (review HIGH)', () => {
  const { data, env, home } = setup();
  const v = 'Q'.repeat(20);
  const pem = ['-----BEGIN ' + 'RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA' + 'k'.repeat(40), 'm'.repeat(60), '-----END ' + 'RSA PRIVATE KEY-----'].join('\n');
  const prompt = ['set these', 'DATABASE_PASS' + 'WORD=hunter2hunter', 'PGPASS' + 'WORD=Sup3rS3cretPw', 'AWS_SECRET_ACCESS_KEY=' + v, 'GITHUB_' + 'TOKEN=' + v, 'Authorization: Bear' + 'er ' + v, pem, 'then deploy'].join('\n');
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: home, prompt });
  const text = readFileSync(join(data, 'domains', '_unsorted', 'journal', `${today()}-s.md`), 'utf8');
  assert.doesNotMatch(text, /hunter2|Sup3r|QQQQ|MIIE|kkkk|mmmm|PRIVATE KEY/);
  assert.match(text, /prompt {2}set these ⏎ then deploy\n$/);
});

test('a stray _unsorted journal left by a bind race is merged into the bound domain on the next event (review LOW)', () => {
  const { data, env, home } = setup();
  bindDomain(data, 'shop-demo', join(home, 'elsewhere'));
  const dj = join(data, 'domains', 'shop-demo', 'journal');
  const uj = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(dj, { recursive: true });
  mkdirSync(uj, { recursive: true });
  writeFileSync(join(dj, `${today()}-sess-r.md`), '09:00 prompt  moved by bind\n');
  writeFileSync(join(uj, `${today()}-sess-r.md`), '09:01 edit    landed after the move\n');
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-r', cwd: home, prompt: 'next' });
  assert.equal(existsSync(join(uj, `${today()}-sess-r.md`)), false);
  assert.deepEqual(lines(join(dj, `${today()}-sess-r.md`)).map((l) => l.slice(6)), ['prompt  moved by bind', 'edit    landed after the move', 'prompt  next']);
});

test('a YAML key with its value on the next line is not journalled (M5 sweep)', () => {
  const { data, env, home } = setup();
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: home, prompt: 'config:\ntoken:\n  abcdef1234567890\nend' });
  const text = readFileSync(join(data, 'domains', '_unsorted', 'journal', `${today()}-s.md`), 'utf8');
  assert.doesNotMatch(text, /abcdef1234567890/);
  assert.match(text, /prompt {2}config: ⏎ end\n$/);
});

test('session "a" is not confused with session "b-a": domain lookup and stray merge match the whole slug (M3 sweep)', () => {
  const { data, env, home } = setup();
  bindDomain(data, 'shop-demo', join(home, 'elsewhere'));
  const dj = join(data, 'domains', 'shop-demo', 'journal');
  const uj = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(dj, { recursive: true });
  mkdirSync(uj, { recursive: true });
  writeFileSync(join(dj, `${today()}-b-a.md`), '09:00 prompt  session b-a\n');
  writeFileSync(join(uj, `${today()}-a.md`), '09:00 prompt  session a so far\n');
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: home, prompt: 'from a' });
  assert.deepEqual(lines(join(uj, `${today()}-a.md`)).map((l) => l.slice(6)), ['prompt  session a so far', 'prompt  from a'], 'a stays unsorted');
  assert.equal(readFileSync(join(dj, `${today()}-b-a.md`), 'utf8'), '09:00 prompt  session b-a\n');
  writeFileSync(join(uj, `${today()}-a.md`), '09:00 prompt  a\n');
  hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'b-a', cwd: home, prompt: 'from b-a' });
  assert.ok(existsSync(join(uj, `${today()}-a.md`)), 'b-a does not merge a\'s stray');
});

test('a stray merge that fails never drops the current line', () => {
  const { data, env, home } = setup();
  bindDomain(data, 'shop-demo', join(home, 'elsewhere'));
  const dj = join(data, 'domains', 'shop-demo', 'journal');
  const uj = join(data, 'domains', '_unsorted', 'journal');
  mkdirSync(dj, { recursive: true });
  mkdirSync(uj, { recursive: true });
  writeFileSync(join(dj, '2020-01-01-sess-f.md'), 'old\n');
  chmodSync(join(dj, '2020-01-01-sess-f.md'), 0o444); // the stray's destination refuses the append
  writeFileSync(join(uj, '2020-01-01-sess-f.md'), 'stray\n');
  try {
    if (userInfo().uid === 0) return;
    hook(env, { hook_event_name: 'UserPromptSubmit', session_id: 'sess-f', cwd: home, prompt: 'still here' });
    assert.match(readFileSync(join(dj, `${today()}-sess-f.md`), 'utf8'), /prompt {2}still here\n$/);
    assert.equal(readFileSync(join(uj, '2020-01-01-sess-f.md'), 'utf8'), 'stray\n', 'the stray is put back for the next try');
  } finally {
    chmodSync(join(dj, '2020-01-01-sess-f.md'), 0o644);
  }
});
