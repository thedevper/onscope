// plugins/gemini-review `ask` (#1150): a question for a second opinion mid-task, against a fake agy on PATH (no call to
// Google). The criteria are R14 in qa/requirements.md.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { askPromptFor, asksSummary, askSkipOf, judgeAsk, questionSecret, secretIn, SETTINGS } from '../plugins/gemini-review/scripts/gemini-review.mjs';
import { tempDir } from './helpers.mjs';

const SCRIPT = resolve('plugins/gemini-review/scripts/gemini-review.mjs');
const root = tempDir('gemini-ask-test-');
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
const bin = join(root, 'bin');
mkdirSync(bin);
// The fake agy: logs its argv, cwd, what its workspace held, env and the question from its prompt, then answers by mode.
writeFileSync(join(bin, 'agy'), `#!${process.execPath}
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(process.env.HOME + '/fake.json', 'utf8'));
if (process.argv.includes('--version')) {
  if (cfg.mode === 'versionhang') { process.on('SIGTERM', () => {}); setTimeout(() => {}, 30000); return; }
  process.exit(1);
}
const arg = (f) => process.argv[process.argv.indexOf(f) + 1];
const prompt = arg('-p');
const tag = /<(question-[0-9a-f]{16})>\\n/.exec(prompt)[1];
const question = prompt.slice(prompt.indexOf('<' + tag + '>\\n') + tag.length + 3, prompt.lastIndexOf('\\n</' + tag + '>'));
fs.writeFileSync(cfg.log, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), ls: fs.readdirSync('.'), env: process.env, prompt, question, settings: JSON.parse(arg('--settings')), schema: JSON.parse(arg('--json-schema')) }));
const ok = (body) => process.stdout.write(JSON.stringify({ status: 'SUCCESS', response: JSON.stringify(body), structured_output: body }) + '\\n');
switch (cfg.mode) {
  case 'answer': ok({ answer: 'Plan B: the cache can go stale; I would pick A.' }); break;
  case 'permission': ok({ answer: 'Check the permission model before you pick.' }); break; // a word of a refusal inside the answer is no refusal
  case 'noanswer': ok({ answer: '  ' }); break;
  case 'deny': process.stderr.write('Permission denied for read_file(a.js)\\n'); ok({ answer: 'x' }); break;
  case 'writes': fs.writeFileSync('notes.md', 'x'); ok({ answer: 'x' }); break;
  // prose beside the answer JSON that says a read failed: a soft deny
  case 'prosedeny': process.stdout.write(JSON.stringify({ status: 'SUCCESS', response: 'I could not read the file.\\n{"answer":"x"}', structured_output: { answer: 'x' } }) + '\\n'); break;
  // agy 1.5.28's spent-quota reply (ids made up)
  case 'quota':
    process.stdout.write(JSON.stringify({ status: 'ERROR', response: '', error: 'Individual quota reached. Resets in 2h.' }) + '\\n');
    process.stderr.write('AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\\n');
    process.exitCode = 1;
    break;
  case 'slow': setTimeout(() => ok({ answer: 'late' }), 60_000); break;
}
`);
chmodSync(join(bin, 'agy'), 0o755);
const safePath = (process.env.PATH ?? '').split(delimiter).filter((d) => d && !existsSync(join(d, 'agy'))).join(delimiter);
const git = (dir, ...a) => assert.equal(spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).status, 0, a.join(' '));

function repo() {
  const dir = mkdtempSync(join(root, 'repo-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'remote', 'add', 'origin', 'https://example.com/acme/example-app.git');
  return dir;
}
// One call of the script with the fake agy first on PATH, a fresh HOME and config folder; the question is written to q.md.
function call(dir, mode, args, { question = 'Plan A or plan B for a cache layer: which risks do you see?', env: more = {} } = {}) {
  const home = mkdtempSync(join(root, 'home-'));
  const log = join(home, 'log.json');
  writeFileSync(join(home, 'fake.json'), JSON.stringify({ mode, log }));
  if (question !== null) writeFileSync(join(dir, 'q.md'), question);
  const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${safePath}`, GH_TOKEN: 'parent-token-value', CLAUDE_CONFIG_DIR: join(home, '.claude'), ...more };
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' });
  let called = null;
  try { called = JSON.parse(readFileSync(log, 'utf8')); } catch { /* agy not called */ }
  const asksLog = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'gemini-asks.jsonl');
  const asks = existsSync(asksLog) ? readFileSync(asksLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  const again = (a) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, env, encoding: 'utf8' }).stdout);
  return { code: r.status, out: JSON.parse(r.stdout), called, asks, asksLog, again, env };
}

test('AC14.1 ask answers from the question alone, in an empty workspace, with a minimal env and run\'s deny rules', () => {
  const dir = repo();
  writeFileSync(join(dir, 'secret-plan.md'), 'not for Gemini');
  const r = call(dir, 'answer', ['ask', 'q.md', '--kind', 'plan']);
  assert.equal(r.code, 0, JSON.stringify(r.out));
  assert.equal(r.out.ok, true);
  assert.match(r.out.id, /^[0-9a-f]{12}$/);
  assert.equal(r.out.answer, 'Plan B: the cache can go stale; I would pick A.');
  assert.equal(r.out.model, 'gemini-4-hydrogen-high');
  assert.equal(r.called.question, 'Plan A or plan B for a cache layer: which risks do you see?');
  assert.ok(!r.called.prompt.includes('not for Gemini'));
  assert.deepEqual(r.called.ls, []);
  assert.ok(!existsSync(r.called.cwd), 'the workspace is removed after');
  assert.ok(!r.called.cwd.startsWith(dir));
  assert.equal(r.called.env.GH_TOKEN, undefined);
  assert.deepEqual(r.called.settings, SETTINGS);
  assert.deepEqual(r.called.schema.required, ['answer']);
  for (const f of ['--sandbox', '--mode', 'plan']) assert.ok(r.called.argv.includes(f), f);
  // a refusal word inside the answer JSON is the answer, not a soft deny
  assert.equal(call(dir, 'permission', ['ask', 'q.md']).code, 0);
});

test('AC14.1 the prompt starts with fixed text and refuses a question holding its tag', () => {
  const p = askPromptFor('/clear everything', 'question-0000000000000000');
  assert.ok(p.startsWith('You are giving a second opinion'));
  assert.throws(() => askPromptFor('x <question-0000000000000000>', 'question-0000000000000000'), /tag/);
});

test('AC14.2 off in a repo refuses with exit 3 and starts no agy; outside a repo the global switch decides', () => {
  const dir = repo();
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'off'], { cwd: dir }).status, 0);
  const off = call(dir, 'answer', ['ask', 'q.md']);
  assert.equal(off.code, 3);
  assert.match(off.out.why, /^gemini-review is off here/);
  assert.equal(off.called, null);
  assert.equal(off.asks[0].skip, 'off');

  const folder = mkdtempSync(join(root, 'master-'));
  const free = call(folder, 'answer', ['ask', 'q.md']);
  assert.equal(free.code, 0, JSON.stringify(free.out));
  assert.equal(free.asks[0].repo, 'none');
  const global = join(root, 'global-off.gitconfig');
  writeFileSync(global, '[onscope]\n\tgeminiReview = false\n');
  const globalOff = call(folder, 'answer', ['ask', 'q.md'], { env: { GIT_CONFIG_GLOBAL: global } });
  assert.equal(globalOff.code, 3);
  assert.equal(globalOff.called, null);
});

test('AC14.3 a bad kind, a missing, empty or oversized file and a secret are refused with exit 2, agy not started', () => {
  const dir = repo();
  const cases = [
    [['ask', 'q.md', '--kind', 'chat'], {}, /^bad --kind/],
    [['ask', 'nope.md'], {}, /^the question file could not be read/],
    [['ask', 'q.md'], { question: '  \n' }, /^the question file is empty/],
    [['ask', 'q.md'], { question: 'x'.repeat(120_001) }, /^the question is 120001 bytes/],
    // a made-up token, joined at run time so the source holds none
    [['ask', 'q.md'], { question: `token = "${['ghp', '0123456789abcdefghijABCDEFGHIJ012345'].join('_')}"\n` }, /^the question holds what looks like/],
    [['ask'], {}, /^ask takes/],
    [['ask', 'q.md', '--model'], {}, /needs a value/],
  ];
  for (const [args, opts, why] of cases) {
    const r = call(dir, 'answer', args, opts);
    assert.equal(r.code, 2, `${args.join(' ')}: ${JSON.stringify(r.out)}`);
    assert.match(r.out.why, why);
    assert.equal(r.called, null, args.join(' '));
    assert.equal(r.asks.length, 1);
  }
});

test('AC14.3 a secret in Markdown shapes, on a continued line, under a pasted diff header or in a .env file is refused', () => {
  const dir = repo();
  // made-up values, joined at run time so the source holds none
  const v = ['Qx7vR2mK', '9pLs3TzW8nBdY'].join('');
  const cases = [
    [['ask', 'q.md'], `Set \`API_TOKEN=${v}\` in CI?\n`],
    [['ask', 'q.md'], `Should I run:\nexport API_TOKEN=\\\n${v}\n`],
    [['ask', 'q.md'], `The config:\n- \`DB_PASSWORD: ${v}\`\n`],
    [['ask', 'q.md'], `* **API_TOKEN=${v}**\n`],
    [['ask', 'q.md'], `+++ b/x.test.js\nAPI_TOKEN=${v}\n`],
    // round 2: a two-cell table row, a token in a URL query, a line that the + prefix would turn into a header
    [['ask', 'q.md'], `| name | value |\n|---|---|\n| API_TOKEN | ${v} |\n`],
    [['ask', 'q.md'], `Why does https://api.example.com/x?token=${v} fail?\n`],
    [['ask', 'q.md'], `See https://api.example.com/x?page=2&api_key=${v}\n`],
    [['ask', 'q.md'], `++ b/x.test.js\nAPI_TOKEN=${v}\n`],
  ];
  for (const [args, question] of cases) {
    const r = call(dir, 'answer', args, { question });
    assert.equal(r.code, 2, `${JSON.stringify(question)}: ${JSON.stringify(r.out)}`);
    assert.match(r.out.why, /^the question holds what looks like/);
    assert.equal(r.called, null);
  }
  writeFileSync(join(dir, '.env'), 'DB_PASS=hunter\n');
  const env = call(dir, 'answer', ['ask', '.env'], { question: null });
  assert.equal(env.code, 2, JSON.stringify(env.out));
  assert.equal(env.called, null);
  // a plain question with code in backticks still goes
  assert.equal(call(dir, 'answer', ['ask', 'q.md'], { question: 'Is `const x = a ?? b` clearer than `a || b` here?\n' }).code, 0);
});

test('AC14.3 a secret in emphasis, an HTML tag, a YAML value on the next line, prose or a CRLF continuation is refused (#1122)', () => {
  const dir = repo();
  // made-up values, joined at run time so the source holds none
  const v = ['Qx7vR2mK', '9pLs3TzW8nBdY'].join('');
  const cases = [
    `*API_TOKEN*: ${v}\n`,
    `**API_TOKEN**: ${v}\n`,
    `<code>API_TOKEN=${v}</code>\n`,
    `db:\n  password:\n    ${v}\n`,
    `db:\n  password: |\n    ${v}\n`,
    `Why 401? the token is ${v}\n`,
    `My API key is ${v}, why 401?\n`,
    `Should I run:\r\nexport API_TOKEN=\\\r\n${v}\r\n`,
  ];
  for (const question of cases) {
    const r = call(dir, 'answer', ['ask', 'q.md'], { question });
    assert.equal(r.code, 2, `${JSON.stringify(question)}: ${JSON.stringify(r.out)}`);
    assert.match(r.out.why, /^the question holds what looks like/);
    assert.equal(r.called, null);
  }
  // a long line with a word boundary at every character is read in linear time (the prose reading once took 70 s)
  const t0 = Date.now();
  assert.equal(call(dir, 'answer', ['ask', 'q.md'], { question: 'a-'.repeat(59_000) }).code, 0);
  assert.ok(Date.now() - t0 < 20_000, `${Date.now() - t0} ms`);
  // look-alikes that still go: prose with "is", a YAML key on its own line that names no secret, a placeholder
  for (const question of [
    'The problem is somewhere in the cache layer: v2 or v3?\n',
    'steps:\n  run:\n    npm test --coverage=8x\n',
    'The token is <your-token>; where should it live?\n',
    'Is *this* <b>bold</b> enough?\n',
  ]) assert.equal(call(dir, 'answer', ['ask', 'q.md'], { question }).code, 0, JSON.stringify(question));
});

test('AC14.3 the question check reads each line raw and stripped, and its YAML and prose readings take no look-alike (#1122 round 2)', () => {
  // made-up values, joined at run time so the source holds none: V is 11 mixed characters
  const v = ['Qx7vR2m', 'K9pL'].join('');
  const gh = `ghp_${'aB3'.repeat(12)}`;
  for (const question of [
    // a secret inside a tag's attributes, or beside a < that is no tag: the stripped reading loses it, the raw keeps it
    `<user name="bob" password="${v}" />`, `<add key="x" apiToken="${v}"/>`, `<input type="hidden" value="${gh}">`,
    `<a href="https://bob:${v}@db.example.io/x">`, `<img src="https://h.example.io/x?token=${v}">`,
    `if a <b and DB_PASSWORD=${v} > /tmp/example/out`, 'password = "abc<de>1"',
    // a value that holds an asterisk
    'DB_PASSWORD=p*ssw0rd', 'password: Summer*Time', 'api_token: abc*1234', 'export DB_PASS=Winter*Is*Here',
    // YAML and prose neighbours
    `- password:\n    ${v}`, `password :\n  ${v}`, `password: # prod\n  ${v}`, `the password is: ${v}`,
    `The password was ${v}`, `The tokens are ${v}`, `**db_password**:\n    ${v}`, `the <b>token</b> is ${v}`,
    // a CRLF continuation, read by the scanner's own backslash join once the text is split at CRLF
    `Should I run:\r\nexport API_TOKEN=\\\r\n${v}\r\n`,
  ]) assert.ok(questionSecret(question, 'q.md'), JSON.stringify(question));
  for (const question of [
    'The token is short-lived (15m), why does refresh fail?', 'The password is bcrypt-hashed before saving.',
    'The API key is server-side only.', 'secret:\n  secretName: app-tls', 'token:\n  expiresIn: 3600',
    'credentials:\n  username: example',
    // a next line at the key's own indent is no value of it
    `db:\n  password:\n  ${v}`,
  ]) assert.equal(questionSecret(question, 'q.md'), null, JSON.stringify(question));
  // a key with a long run of spaces after its colon is read in linear time (two adjacent \s* took 26 s)
  const t0 = Date.now();
  assert.equal(questionSecret(`k:${' '.repeat(119_000)}x`, 'q.md'), null);
  assert.ok(Date.now() - t0 < 2_000, `${Date.now() - t0} ms`);
});

test('AC14.3 the question check keeps #1150 reading whole beside its new ones; prose takes a value that looks like a secret (#1122 round 3)', () => {
  const v = ['Qx7vR2m', 'K9pL'].join('');
  for (const question of [
    // refused by #1150 reading (backticks and ** go, the table row, the backslash join), missed by the raw and stripped ones
    '`DB_PASSWORD=p*ssw0rd`', '`export DB_PASS=Winter*Is*Here`', '**DB_PASSWORD**: p*ssw0rd', '**password**: Summer*Time',
    `\`| password | ${v} |\``, `**| password | ${v} |**`, `++ export API_TOKEN=\\\n${v}`, `| password | \\\n${v} |`,
    // YAML block markers, a commented key, a tag with attributes around a key
    `password: |-\n    ${v}`, `password: >\n    ${v}`, `#token:\n  ${v}`, `<h1>password</h1>: ${v}`,
    `<span class="k">password</span>:\n  ${v}`,
  ]) assert.ok(questionSecret(question, 'q.md'), JSON.stringify(question));
  for (const question of [
    // prose whose value is hyphenated words, too short, or has no digit or no letter
    'The token is JWT-based and expires in 15m.', 'The token is base64url-encoded, why does decode fail?',
    'The password is PBKDF2-hashed with 600k rounds.', 'The API key is OAuth2-scoped to read.',
    'The secret is KMS-encrypted at rest.', 'the password is 12-characters minimum', 'The token is Base64-encoded.',
    'The token is ES256K-signed.', 'The password is Argon2id.', 'The secret is AES/GCM/NoPadding.',
    'The token was 2026-12-18.', 'The secret is 10.0.0.1/24.', 'secret:\n  - name: app-tls',
  ]) assert.equal(questionSecret(question, 'q.md'), null, JSON.stringify(question));
  // a long chain of backslash-newlines is joined once: the scanner's own join carried each line into the next (91 s)
  for (const question of ['a\\\n'.repeat(40_000), '\\\\\n'.repeat(40_000)]) {
    const t0 = Date.now();
    questionSecret(question, 'q.md');
    assert.ok(Date.now() - t0 < 2_000, `${Date.now() - t0} ms`);
  }
});

test('AC14.3 an unknown option, a NUL byte, a bad --timeout or --model are refused; the log keeps no option text (#1122)', () => {
  const dir = repo();
  const cases = [
    [['ask', 'q.md', '--fo=/Users/someone/private-plan.md'], {}, /^unknown option --fo=\/Users/, 'input'],
    [['ask', 'q.md'], { question: 'a\0b' }, /^the question holds a NUL byte/, 'size'],
    [['ask', 'q.md', '--timeout', '0'], {}, /^--timeout takes whole seconds/, null],
    [['ask', 'q.md', '--timeout', '3601'], {}, /^--timeout takes whole seconds/, null],
    [['ask', 'q.md', '--timeout', '1.5'], {}, /^--timeout takes whole seconds/, null],
    [['ask', 'q.md', '--model', 'a b'], {}, /^bad --model: a b/, null],
  ];
  for (const [args, opts, why, skip] of cases) {
    const r = call(dir, 'answer', args, opts);
    assert.equal(r.code, 2, `${args.join(' ')}: ${JSON.stringify(r.out)}`);
    assert.match(r.out.why, why);
    assert.equal(r.called, null, args.join(' '));
    if (skip) assert.equal(r.asks[0].skip, skip);
    assert.ok(!readFileSync(r.asksLog, 'utf8').includes('/Users/someone'), 'no option text in the log');
  }
});

test('AC14.3 a bad --model or --kind logs a fixed word, never the option text (#1122)', () => {
  const dir = repo();
  const secret = ['sk', 'LIVE', '9f8e7d6c5b4a'].join('-'); // made up, joined at run time
  for (const [args, word] of [[['--model', `bad model ${secret}`], 'bad-model'], [['--kind', secret], 'bad-kind'], [['--kind', `x: ${secret}`], 'bad-kind']]) {
    const r = call(dir, 'answer', ['ask', 'q.md', ...args], {});
    assert.equal(r.code, 2);
    assert.equal(r.asks[0].why, word);
    assert.equal(r.asks[0].skip, 'input');
    assert.ok(!readFileSync(r.asksLog, 'utf8').includes(secret), `${args.join(' ')}: no option text in the log`);
  }
});

test('AC14.3 a two-cell table row is read in linear time, and refuses what the old regex read as `k: v` (#1122)', () => {
  const old = (l) => l.replace(/^\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/, '$1: $2');
  const v = ['Qx7vR2m', 'K9pL'].join('');
  // every shape of a row the old regex turned into `k: v` is still refused, with a look-alike that stays prose
  for (const row of [`| password | ${v} |`, `|password|${v}|`, `  |  DB_PASSWORD  |  ${v}  |  `, `| api_token | ${v} |\t`, `\`| password | ${v} |\``]) {
    assert.notEqual(old(row.replace(/`/g, '')), row.replace(/`/g, ''), row);
    assert.ok(questionSecret(row, 'q.md'), row);
  }
  for (const row of [`| a | b | c |`, `| password | ${v}`, `|| password | ${v} |`, `| name | value |`]) assert.equal(questionSecret(row, 'q.md'), null, row);
  for (const n of [20_000, 120_000]) {
    for (const question of [`|a|${' '.repeat(n)}x`, `|${' '.repeat(n)}|a|`, `|a|b|${' '.repeat(n)}x`]) {
      const t0 = Date.now();
      questionSecret(question, 'q.md');
      assert.ok(Date.now() - t0 < 2_000, `${Date.now() - t0} ms for ${question.slice(0, 8)} + ${n}`);
    }
  }
});

test('AC14.2 a .git that git refuses to read keeps ask off, though the global switch is on (#1122)', () => {
  const folder = mkdtempSync(join(root, 'badgit-'));
  writeFileSync(join(folder, '.git'), 'not a gitfile\n');
  const r = call(folder, 'answer', ['ask', 'q.md']);
  assert.equal(r.code, 3, JSON.stringify(r.out));
  assert.equal(r.called, null);
});

test('AC14.4 a spent quota is recorded, and an ask inside its window skips agy and counts as no ask (#1122)', () => {
  const dir = repo();
  const config = mkdtempSync(join(root, 'config-'));
  const spent = call(dir, 'quota', ['ask', 'q.md'], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(spent.code, 1);
  assert.match(spent.out.why, /^quota spent until /);
  const until = JSON.parse(readFileSync(join(config, 'onscope', 'gemini-quota.json'), 'utf8')).until;
  assert.equal(spent.out.why, `quota spent until ${until}`);
  const skipped = call(dir, 'answer', ['ask', 'q.md'], { env: { CLAUDE_CONFIG_DIR: config } });
  assert.equal(skipped.code, 1);
  assert.equal(skipped.out.why, `quota spent until ${until}`);
  assert.equal(skipped.called, null);
  // the ask that met the quota was sent; the one skipped inside the window was not
  assert.equal(skipped.again(['runs']).asks.asks, 1);
});

test('AC14.4 prose beside the answer that says a read failed is a soft deny (#1122)', () => {
  const r = call(repo(), 'prosedeny', ['ask', 'q.md']);
  assert.equal(r.code, 1, JSON.stringify(r.out));
  assert.match(r.out.why, /^agy refused a tool \(soft deny\): .*could not read/);
});

test('AC14.4 a SIGTERM during an ask stops agy, logs the stop and exits 143 (#1122)', async () => {
  const dir = repo();
  const home = mkdtempSync(join(root, 'home-'));
  const log = join(home, 'log.json');
  writeFileSync(join(home, 'fake.json'), JSON.stringify({ mode: 'slow', log }));
  writeFileSync(join(dir, 'q.md'), 'Plan A or plan B?');
  const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${safePath}`, CLAUDE_CONFIG_DIR: join(home, '.claude') };
  const child = spawn(process.execPath, [SCRIPT, 'ask', 'q.md'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((ok) => child.on('close', (code) => ok(code))); // close: stdout is read to its end
  for (let i = 0; i < 200 && !existsSync(log); i++) await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(existsSync(log), 'agy started');
  child.kill('SIGTERM');
  assert.equal(await exited, 143);
  assert.match(JSON.parse(out).why, /^stopped by SIGTERM/);
  const [line] = readFileSync(join(home, '.claude', 'onscope', 'gemini-asks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(line.skip, 'signal');
  assert.ok(!existsSync(JSON.parse(readFileSync(log, 'utf8')).cwd), 'the workspace is removed');
});

test('AC14.6 runs --since counts only the asks made since then', () => {
  const config = mkdtempSync(join(root, 'config-'));
  mkdirSync(join(config, 'onscope'));
  writeFileSync(join(config, 'onscope', 'gemini-asks.jsonl'), [
    { date: '2026-01-01T00:00:00Z', id: 'b1', ok: true, kind: 'plan', bytes: 9 },
    { date: '2026-03-01T00:00:00Z', id: 'b2', ok: true, kind: 'stuck', bytes: 9 },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  const runs = (a) => JSON.parse(spawnSync(process.execPath, [SCRIPT, 'runs', ...a], { env: { ...process.env, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8' }).stdout);
  assert.equal(runs([]).asks.asks, 2);
  assert.deepEqual(runs(['--since', '2026-02-01']).asks.by_kind, { stuck: 1 });
});

test('a token in a URL query is a secret in a diff too (run shares secretIn)', () => {
  const v = ['Qx7vR2mK', '9pLs3TzW8nBdY'].join('');
  for (const q of [`?token=${v}`, `?page=2&api_key=${v}`, `?access_token=${v}#top`]) {
    const diff = `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n+fetch('https://api.example.com/x${q}')\n`;
    assert.ok(secretIn(diff, ['a.js']), q);
  }
  assert.equal(secretIn("diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n+fetch('https://api.example.com/x?page=2&sort=name')\n", ['a.js']), null);
});

test('AC14.2 status outside a repo reports the switch ask uses there', () => {
  const folder = mkdtempSync(join(root, 'master-'));
  assert.equal(call(folder, 'answer', ['status'], { question: null }).out.on, true);
  const global = join(root, 'global-off2.gitconfig');
  writeFileSync(global, '[onscope]\n\tgeminiReview = false\n');
  assert.equal(call(folder, 'answer', ['status'], { question: null, env: { GIT_CONFIG_GLOBAL: global } }).out.on, false);
});

test('AC14.6 ask-outcome exits non-zero when its line cannot be written', () => {
  const dir = repo();
  const r = call(dir, 'answer', ['ask', 'q.md']);
  chmodSync(r.asksLog, 0o400);
  try {
    const out = spawnSync(process.execPath, [SCRIPT, 'ask-outcome', r.out.id, 'kept'], { cwd: dir, env: r.env, encoding: 'utf8' });
    assert.equal(out.status, 1, out.stdout);
    assert.equal(JSON.parse(out.stdout).ok, false);
  } finally { chmodSync(r.asksLog, 0o600); }
});

test('AC14.4 a failed agy run is exit 1 with a why and no answer', () => {
  const dir = repo();
  for (const [mode, why] of [['writes', /^agy wrote to its workspace/], ['deny', /^agy refused a tool \(soft deny\)/], ['noanswer', /^the reply has no answer text/]]) {
    const r = call(dir, mode, ['ask', 'q.md']);
    assert.equal(r.code, 1, mode);
    assert.equal(r.out.ok, false);
    assert.match(r.out.why, why);
    assert.equal(r.out.answer, undefined);
    assert.match(r.out.id, /^[0-9a-f]{12}$/);
  }
  assert.equal(judgeAsk({ timedOut: true }).why, 'agy timed out');
  // a live agy 1.5.31 ask put its {answer} JSON inside the answer string: one level is unwrapped
  const reply = (answer) => ({ status: 0, stdout: JSON.stringify({ status: 'SUCCESS', structured_output: { answer } }) });
  assert.equal(judgeAsk(reply(JSON.stringify({ answer: '- v26 is the latest' }))).answer, '- v26 is the latest');
  assert.equal(judgeAsk(reply('{"other":1}')).answer, '{"other":1}');
});

test('AC14.5 each ask is one log line with its numbers and no question or answer text', () => {
  const dir = repo();
  const r = call(dir, 'answer', ['ask', 'q.md', '--kind', 'stuck']);
  assert.equal(r.asks.length, 1);
  const [line] = r.asks;
  assert.deepEqual(Object.keys(line).sort(), ['bytes', 'date', 'id', 'kind', 'model', 'ok', 'repo', 'secs', 'skip', 'why']);
  assert.equal(line.id, r.out.id);
  assert.equal(line.repo, 'acme/example-app');
  assert.equal(line.kind, 'stuck');
  assert.equal(line.ok, true);
  assert.equal(line.bytes, Buffer.byteLength('Plan A or plan B for a cache layer: which risks do you see?'));
  const raw = readFileSync(r.asksLog, 'utf8');
  assert.ok(!raw.includes('cache layer') && !raw.includes('stale'));
});

test('AC14.6 ask-outcome records kept or dismissed for an answered ask, and runs counts asks and the kept rate', () => {
  const dir = repo();
  const r = call(dir, 'answer', ['ask', 'q.md', '--kind', 'plan']);
  assert.deepEqual(r.again(['ask-outcome', r.out.id, 'kept']), { ok: true, id: r.out.id, outcome: 'kept' });
  assert.equal(r.again(['ask-outcome', 'aaaaaaaaaaaa', 'kept']).ok, false);
  assert.equal(r.again(['ask-outcome', r.out.id, 'maybe']).ok, false);
  assert.deepEqual(r.again(['runs']).asks, { asks: 1, answered: 1, kept: 1, dismissed: 0, kept_rate: 1, by_kind: { plan: 1 } });
  // the last outcome counts; refusals before sending are no ask; a failed ask counts as asked, not answered
  const log = [
    { id: 'a1', ok: true, kind: 'plan' }, { id: 'a1', outcome: 'kept' }, { id: 'a1', outcome: 'dismissed' },
    { id: 'a2', ok: true, kind: 'content' }, { id: 'a2', outcome: 'kept' },
    { id: 'a3', ok: false, kind: 'stuck', why: 'agy timed out' },
    { id: 'a4', ok: false, kind: 'other', skip: 'secret' },
    { id: 'zz', outcome: 'kept' },
  ].map((l) => JSON.stringify(l)).join('\n');
  assert.deepEqual(asksSummary(log), { asks: 3, answered: 2, kept: 1, dismissed: 1, kept_rate: 0.5, by_kind: { plan: 1, content: 1, stuck: 1 } });
  assert.equal(askSkipOf('the question is 9 bytes'), 'size');
  assert.equal(askSkipOf('agy timed out'), 'timeout');
});

test('#1350: ask with an agy whose --version hangs says why at once and sends no question', () => {
  const t = Date.now();
  const r = call(repo(), 'versionhang', ['ask', 'q.md']);
  assert.equal(r.code, 1, JSON.stringify(r.out));
  assert.match(r.out.why, /^agy does not start: `agy --version` did not answer within 10 s/);
  assert.ok(Date.now() - t < 25_000);
  assert.equal(r.called, null, 'the question was sent');
  assert.deepEqual([r.asks[0].ok, r.asks[0].why, r.asks[0].skip], [false, 'agy does not start', 'error']);
});

test('AC14.7 the worker rules say when to ask Gemini, with public words, as a peer opinion', () => {
  for (const f of ['skills/master/references/worker-rules.md']) { // the master rule was cut 2026-12-19: one ask ever
    const text = readFileSync(f, 'utf8');
    assert.match(text, /gemini-review\.mjs"? ask/, f);
    assert.match(text, /two failed attempts/, f);
    assert.match(text, /public words/, f);
    assert.match(text, /peer opinion/, f);
    assert.match(text, /ask-outcome/, f);
  }
});
