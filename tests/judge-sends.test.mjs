// docs/judge.md, the send row: what the code reads of a send before a model is asked (scripts/lib/judge-sends.mjs).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admit, evidence, prove, secure } from '../scripts/judge.mjs';
import { MAX_TEXT, sendFacts } from '../scripts/lib/judge-sends.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'onscope-sends-test-')))), dirs.at(-1));
const HOME = temp();
const ENV = { HOME };
Object.assign(process.env, { HOME });
for (const k of ['GH_REPO', 'GH_HOST', 'CURL_HOME', 'XDG_CONFIG_HOME', 'WGETRC']) delete process.env[k];
const git = (wt, ...a) => assert.equal(spawnSync('git', ['-C', wt, ...a]).status, 0, a.join(' '));
const URL_ = 'https://hooks.example.com/x';
const HOOK = `curl -s -d @body.md ${URL_}`;
function repo(files = { 'body.md': 'tests pass\n' }) {
  const wt = temp();
  git(wt, 'init', '-q');
  git(wt, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git');
  for (const [f, text] of Object.entries(files)) writeFileSync(join(wt, f), text);
  const see = (command) => admit({ tool_name: 'Bash', tool_input: { command }, cwd: wt }, { worktree: wt, hosts: ['hooks.example.com'] });
  return { wt, see, check: (command) => prove(see(command), wt, Date.now() + 20_000) };
}

test('sends: a file curl or gh publishes is shown whole, with its hash and the recipient', () => {
  const r = repo();
  // curl itself takes no --data=@file (exit 2, nothing sent): here and below only the gate reads that form.
  for (const c of [HOOK, `curl -s --data=@body.md ${URL_}`, `curl --json @body.md ${URL_}`]) {
    const p = r.check(c);
    const sent = c.includes('--json') ? 11 : 10; // -d takes the file's last line break out
    assert.match(p.text ?? p.missing, new RegExp(`^recipient: hooks\\.example\\.com\\n.*"body\\.md" \\(${sent} characters, sha256 [0-9a-f]{64}\\)`), c);
    assert.match(p.body, /tests pass/);
  }
  for (const c of ['gh pr comment 7 --body-file body.md', 'gh pr comment 7 -F body.md', 'gh issue create --title t --body-file=body.md']) {
    const p = r.check(c);
    assert.match(p.text ?? p.missing, /^recipient: the GitHub repo acme\/shop\n/, c);
    assert.match(p.body, /tests pass/, c);
  }
  const plain = r.check('gh pr comment 7 --body @body.md');
  assert.match(plain.text, /no file is sent/, 'gh reads no @ in a body');
  assert.match(r.check(`curl --data-raw @body.md ${URL_}`).text, /no file is sent/, 'nor does curl in --data-raw');
  const p = r.check(HOOK);
  const ev = evidence({ input: { tool_name: 'Bash', tool_input: { command: HOOK }, cwd: r.wt }, worker: { name: 'w', worktree: r.wt }, gate: 'g', proof: p, deadline: Date.now() + 20_000 });
  assert.equal(ev.published, p.body);
  assert.ok(!ev.checked.includes('tests pass'), 'the worker\'s text is never among the checked facts');
});

test('sends: text the code cannot read is a stop: stdin, a header file, --fill, a missing body or title', () => {
  const r = repo({ 'h.txt': 'X-A: b\n' });
  for (const [c, why] of [
    [`curl -d @- ${URL_}`, /stdin/], [`curl --data=@ ${URL_}`, /stdin/], [`curl -H @h.txt ${URL_}`, /headers from a file/], ['gh pr comment 7 --body-file=-', /stdin/],
    ['gh pr create --fill', /--fill/], ['gh pr create --fill --title t --body b', /--fill/], ['gh pr create', /no body/], ['gh pr comment 7', /no body/], ['gh issue create --body b', /no title/],
  ]) assert.match(r.see(c).stop ?? '', why, c);
});

test('sends: a file that is no plain short text of the worktree is refused', () => {
  const r = repo({ 'body.md': 'x', 'long.md': 'x'.repeat(MAX_TEXT + 1), 'bin.md': Buffer.from([0xff, 0xfe, 0x41]), 'zero.md': 'a\u200bb', 'esc.md': 'a\u001b[2Kb', 'key.md': `token ${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}\n`, 'pay.md': 'enter the card number', 'bot.md': '@dependabot merge', 'half.md': 'x'.repeat(MAX_TEXT / 2 + 1) });
  mkdirSync(join(r.wt, 'dir'));
  const out = temp();
  writeFileSync(join(out, 'secret.md'), 'secret');
  for (const [f, why] of [['none.md', /none\.md cannot be read/], ['long.md', /longer than/], ['bin.md', /is not text/], ['zero.md', /printable/], ['esc.md', /printable/], ['key.md', /credential/], ['pay.md', /never row/], ['dir', /is no file/]]) {
    assert.match(r.check(`curl -d @${f} ${URL_}`).missing ?? '', why, f);
  }
  assert.match(r.check('gh pr comment 7 -F bot.md').missing ?? '', /bot to merge/);
  assert.match(r.check(`curl -d @half.md -d '@half.md' ${URL_}`).missing ?? '', /longer than/, 'the files count together');
  assert.match(r.check(`curl ${'-d @body.md '.repeat(60)}${URL_}`).missing ?? '', /too many files/, 'the list of files would be cut');
  writeFileSync(join(r.wt, 'big.bin'), Buffer.alloc(MAX_TEXT * 4 + 1, 0xff));
  assert.match(r.check(`curl -d @big.bin ${URL_}`).missing ?? '', /longer than/, 'its size stops it before it is read');
  symlinkSync(join(out, 'secret.md'), join(r.wt, 'link.md'));
  assert.match(r.see(`curl -d @link.md ${URL_}`).stop ?? '', /outside the worktree/);
  assert.throws(() => sendFacts({ prog: 'curl', files: [join(r.wt, 'link.md')], urls: [URL_], cwd: r.wt }, r.wt, Date.now() + 9000, { env: ENV }), /not inside the worktree/);
});

test('sends: a file that turns into a link after its path was checked is not followed', () => {
  const r = repo();
  const out = join(temp(), 'secret.md');
  writeFileSync(out, 'secret');
  const { sends } = r.see(HOOK);
  const { openSync } = fs;
  fs.openSync = (p, ...a) => {
    rmSync(p);
    symlinkSync(out, p);
    return openSync(p, ...a);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => sendFacts(sends, r.wt, Date.now() + 9000, { env: ENV }), /cannot be read \(ELOOP\)/);
  } finally {
    fs.openSync = openSync;
    syncBuiltinESMExports();
  }
});

test('sends: gh is given a number alone, since it reads https:/other/repo/pull/7 as another repo', () => {
  const r = repo();
  for (const c of [
    'gh pr comment https:/evil/repo/pull/7 --body ok', 'gh pr comment --body ok https:/evil/repo/pull/7', 'gh pr comment --body=ok "HTTPS:/evil/repo/pull/7"', 'gh issue comment https:/evil/repo/issues/7 --body ok',
    'gh pr edit https:/evil/repo/pull/7 --body ok', 'gh pr ready http:/evil/repo/pull/7', 'gh issue view https:/evil/repo/issues/7', 'gh pr comment evil:main --body ok', 'gh pr comment 7 8 --body ok', 'gh pr create x --title t --body b',
  ]) assert.match(r.see(c).stop ?? '', /number/, c);
  for (const c of ['gh pr comment 7 --body ok', 'gh pr comment --body ok 7', 'gh pr ready 7', 'gh pr edit 7 --title t', 'gh run rerun 123 --failed', 'gh pr create --title t --body b', 'gh pr comment --body ok']) assert.deepEqual(r.see(c).rows, ['send'], c);
});

test('sends: the text checked and shown is the one curl sends: -d takes a file\'s line breaks out, --json parts join', () => {
  const token = `${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`;
  const split = `${token.slice(0, 14)}\n${token.slice(14)}\n`;
  const r = repo({ 'split.md': split, 'pay.md': 'https://api.str\nipe.com/v1\n', 'two.md': 'one\ntwo\n' });
  for (const c of [`curl -d @split.md ${URL_}`, `curl --data=@split.md ${URL_}`]) assert.match(r.check(c).missing ?? '', /credential/, c);
  assert.match(r.check(`curl -d @pay.md ${URL_}`).missing ?? '', /money row/);
  assert.match(r.check(`curl -d @two.md ${URL_}`).body, /:\nonetwo$/);
  assert.match(r.check(`curl --json @two.md ${URL_}`).body, /:\none\ntwo\n$/, '--json keeps them');
  assert.match(r.check('gh pr comment 7 -F two.md').body, /:\none\ntwo\n$/, 'and so does gh');
  for (const c of [`curl --json @two.md --json @two.md ${URL_}`, `curl -d a --json b ${URL_}`, `curl --json a --data-raw=b ${URL_}`]) assert.match(r.see(c).stop ?? '', /--json/, c);
  for (const c of [`curl -d '@~/two.md' ${URL_}`, 'gh pr comment 7 --body-file "~/two.md"']) assert.ok(r.see(c).stop, `${c}: a ~ the program itself does not read as the home folder`);
  // With the home folder inside the worktree the path alone is no stop: the ~ is.
  process.env.HOME = r.wt;
  try {
    for (const c of [`curl -d '@~/two.md' ${URL_}`, 'gh pr comment 7 --body-file "~/two.md"']) assert.match(r.see(c).stop ?? '', /starts with ~/, c);
  } finally {
    process.env.HOME = HOME;
  }
});

test('sends: a gh recipient is one GitHub repo, or the send waits', () => {
  const c = 'gh pr comment 7 --body ok';
  const cases = [
    [(wt) => git(wt, 'remote', 'add', 'fork', 'git@github.com:Acme/Shop.git'), null],
    [(wt) => git(wt, 'config', 'remote.origin.gh-resolved', 'base'), null],
    [(wt) => git(wt, 'remote', 'add', 'upstream', 'https://github.com/other/shop'), /more than one repo/],
    [(wt) => git(wt, 'config', 'remote.origin.gh-resolved', 'other/shop'), /another repo/],
    [(wt) => git(wt, 'config', 'url.https://github.com/other/.insteadOf', 'https://github.com/acme/'), 'other/shop'],
    [(wt) => git(wt, 'remote', 'set-url', 'origin', 'https://example.com/acme/shop.git'), /not a github\.com repo/],
    [(wt) => git(wt, 'remote', 'remove', 'origin'), /no git remote/],
  ];
  for (const [change, want] of cases) {
    const r = repo();
    change(r.wt);
    const p = r.check(c);
    if (want instanceof RegExp) assert.match(p.missing ?? '', want, String(change));
    else assert.match(p.text ?? p.missing, new RegExp(`repo ${want ?? 'acme/shop'}\n`), String(change));
  }
  const r = repo();
  const { sends } = r.see(c);
  for (const k of ['GH_REPO', 'GH_HOST']) assert.throws(() => sendFacts(sends, r.wt, Date.now() + 9000, { env: { HOME, [k]: 'x' } }), new RegExp(k));
});

test('sends: a settings file curl or wget reads by itself is refused', () => {
  const r = repo();
  const { sends } = r.see(HOOK);
  // curl builds differ: Apple's 8.7.1 reads $XDG_CONFIG_HOME/.curlrc, Homebrew's 8.24.0 the name with no dot.
  const curl = ['CURL_HOME', 'XDG_CONFIG_HOME', 'HOME'].flatMap((as) => ['.curlrc', 'curlrc', '.config/.curlrc', '.config/curlrc'].filter((f) => as === 'HOME' || !f.includes('/')).map((f) => ['curl', f, as]));
  for (const [prog, file, as] of [...curl, ['wget', '.wgetrc', 'HOME']]) {
    const dir = temp();
    mkdirSync(join(dir, '.config'));
    writeFileSync(join(dir, file), '');
    assert.throws(() => sendFacts({ ...sends, prog }, r.wt, Date.now() + 9000, { env: { HOME, [as]: dir } }), /its own settings file/, `${prog} ${as}/${file}`);
  }
});

test('sends: curl or wget with no URL names no recipient, so it waits', () => {
  const r = repo();
  for (const c of ['curl -d x', 'wget --max-redirect=0 --post-data x']) assert.match(r.check(c).missing ?? '', /no URL/, c);
});

test('sends: a file or a recipient that changed while the models were asked is no allow', () => {
  for (const [command, change, why] of [
    [HOOK, (wt) => writeFileSync(join(wt, 'body.md'), 'tests fail\n'), /send changed/],
    [HOOK, (wt) => rmSync(join(wt, 'body.md')), /cannot be read/],
    ['gh pr comment 7 --body ok', (wt) => git(wt, 'remote', 'set-url', 'origin', 'https://github.com/other/shop'), /send changed/],
  ]) {
    const r = repo();
    const proof = r.check(command);
    const again = () => secure({ proof, now: r.see(command), worktree: r.wt, deadline: Date.now() + 20_000 });
    assert.deepEqual(again(), {});
    change(r.wt);
    assert.match(again().missing ?? '', why, command);
  }
});
