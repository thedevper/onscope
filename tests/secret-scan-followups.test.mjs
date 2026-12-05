// #865: follow-ups from the review of the secret-scan sweep (#858). Every repo here is made up, and every credential
// shape is built at run time, so this file itself never holds one.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitActions } from '../scripts/secret-scan.mjs';
import { git, sandbox } from './secret-scan-helpers.mjs';

process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = '2026-01-01T00:00:00Z';

const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();
// A 40-character AWS secret access key value, with a digit and a slash as AWS_SECRET's value rule asks.
const VALUE40 = 'wJalrXUtnFEMI' + '/K7MDENG/bPxRfiCY' + 'zEXAMPLEKY';

const asks = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.equal(res.decision, 'ask', what);
  assert.match(res.reason, /secret scan/, what);
};
const quiet = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.doesNotMatch(res.reason ?? '', /secret scan/, what);
};

// A repo whose main is on a bare origin (its tracking ref fetched), with a key on the unpushed branch fix/example.
function repo() {
  const s = sandbox();
  git(s.home, 'init', '-q', '--bare', join(s.home, 'remote.git'));
  git(s.repo, 'remote', 'add', 'origin', join(s.home, 'remote.git'));
  git(s.repo, 'push', '-q', 'origin', 'main');
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'checkout', '-q', '-b', 'fix/example');
  s.stage('k.txt', `${AWS}\n`);
  git(s.repo, 'commit', '-q', '-m', 'key');
  git(s.repo, 'checkout', '-q', 'main');
  git(s.repo, 'branch', 'other');
  return s;
}

test('#865 1: a function body that only reads is exempt only with no redirect, here-text, other program or expansion', () => {
  const s = repo();
  quiet(s.scan('f() { git status; git log -1; }; f'), 'a body of plain reads');
  for (const cmd of ['f() { git push origin other; }; git branch -f other fix/example; f', 'f() { git status > out.txt; }; f', 'f() { git status <<< x; }; f', 'f() { git status; sh log; }; f', 'f() { git log "$R"; }; f']) asks(s.scan(cmd), cmd);
});

test('#865 2: an AWS secret access key under its other names is found; a key id name is not', () => {
  const s = sandbox();
  for (const [file, text] of [['a.env', `aws_secret_key = ${VALUE40}`], ['b.env', `AWS_SECRET_KEY=${VALUE40}`], ['c.json', `{"SecretAccessKey": "${VALUE40}"}`], ['d.yml', `secret_access_key: ${VALUE40}`], ['e.env', `aws-secret: ${VALUE40}`]]) {
    s.stage(file, `${text}\n`);
    asks(s.scan(`git commit -m ${file}`), text.slice(0, 20));
    git(s.repo, 'rm', '-q', '--cached', file);
  }
  s.stage('f.env', `aws_access_key_id = ${VALUE40}\naws_secret_key = your-secret-key-here\n`);
  quiet(s.scan('git commit -m f'), 'a key id name, a stand-in value');
});

test('#865 4: an option that only turns on what the read runs by default reads as that read; elsewhere it still reads wide', () => {
  const s = sandbox();
  writeFileSync(join(s.repo, 'loose.js'), `export const key = "${AWS}";\n`);
  for (const cmd of ['git diff --textconv', 'git diff --ext-diff', 'git log -p --textconv -1', 'f() { git diff --textconv; }; f']) quiet(s.scan(cmd), cmd);
  for (const cmd of ['git cat-file --textconv HEAD:README.md', 'git log -p --ext-diff -1', 'git show --ext-diff HEAD', 'git show --textconv HEAD:README.md']) asks(s.scan(cmd), cmd);
  // With a program the line sets, on the step or in an earlier one, the option still makes the read a hidden step (security review).
  const P = "'git push origin main #'";
  for (const cmd of [`GIT_EXTERNAL_DIFF=${P} git diff --ext-diff`, `git -c diff.external=${P} diff --ext-diff`, `git -c diff.x.textconv=${P} log -p --textconv -1`,
    `export GIT_EXTERNAL_DIFF=${P}; git diff --ext-diff`, `git config diff.external ${P} && git diff --ext-diff`,
    `echo '* diff=x' > .gitattributes && git config diff.x.textconv ${P} && git log -p --textconv -1`]) asks(s.scan(cmd), cmd);
  // #949 1: each way an earlier step may set the program, alone on its line (a config or env set in an earlier call):
  // an export of a variable set before, a GIT_ variable assigned in the shell, an attributes file the line writes.
  for (const cmd of ['export GIT_EXTERNAL_DIFF; git diff --ext-diff', `GIT_EXTERNAL_DIFF=${P}; git diff --ext-diff`, "echo '* diff=x' >> .gitattributes; git diff --textconv"]) asks(s.scan(cmd), cmd);
});

test("#865 4: a tag's message file is read only at a push that may send that tag", () => {
  const s = repo();
  writeFileSync(join(s.repo, 'msg.txt'), `notes ${AWS}\n`);
  for (const cmd of ['git tag -a -F msg.txt v1 && git push origin main', 'git tag -a -F msg.txt v1; git push origin HEAD:main', 'git tag -a -F msg.txt v1 && git push origin main:v1']) quiet(s.scan(cmd), cmd);
  for (const cmd of ['git tag -a -F msg.txt v1 && git push origin v1', 'git tag -a -F msg.txt v1 && git push origin refs/tags/v1', 'git tag -a -F msg.txt v1 && git push origin +v1:refs/tags/v1', 'git tag -a -F msg.txt v1 && git push --follow-tags origin main', 'git tag -a -F msg.txt v1 && git push origin --tags', "git tag -a -F msg.txt v1 && git push origin 'refs/tags/*'", 'git tag -a -F msg.txt "$T" && git push origin main']) {
    asks(s.scan(cmd), cmd);
  }
  // A tag the line replaces (-f), pushed by its short tags/ name (Gemini review).
  git(s.repo, 'tag', 'v0');
  asks(s.scan('git tag -f -a -F msg.txt v0 && git push -f origin tags/v0'), 'tags/v0 after a replace');
  // On a case-insensitive disk (macOS) refs/tags/V0 is the tag v0; elsewhere it names nothing and reads wide (master review).
  asks(s.scan('git tag -f -a -F msg.txt v0 && git push -f origin refs/tags/V0'), 'refs/tags/V0 for the tag v0');
  git(s.repo, 'tag', 'v9');
  asks(s.scan('git tag -f -a -F msg.txt V9 && git push -f origin v9'), 'the tag made as V9, pushed as v9');
  // #949 2: a tag step whose name it cannot read (an option it does not know, more names than git takes) may send its
  // message file with any push. A delete push reads no tag, so only the filter's no-name clause reads the file there: it
  // still asks, as it did before #949 (a probe: without the clause it is quiet).
  for (const cmd of ['git tag -a -F msg.txt --trailer k:v v1 && git push origin main', 'git tag -a -F msg.txt v1 v2 v3 && git push origin main',
    'git tag -a -F msg.txt --trailer k:v v1 && git push origin --delete old']) asks(s.scan(cmd), cmd);
  git(s.repo, 'config', 'push.followTags', 'true');
  asks(s.scan('git tag -a -F msg.txt v1 && git push origin main'), 'push.followTags');
});

test('#865 6: a line that defines a function named git holds a hidden step, and its git steps are still read', () => {
  const s = repo();
  quiet(s.scan('git status'), 'plain git status');
  // The body's push of other is read where it is written, before the branch moves; the call after the move sends the key.
  // One hidden step for the line, and each git step still read: a push keeps its own ask and scan.
  for (const cmd of ['git() { :; }; command git push origin main', 'git() { command git "$@"; }; git push origin main']) assert.deepEqual(gitActions(cmd, s.repo).map((a) => a.kind), ['any', 'push'], cmd);
  for (const cmd of ['git() { command git push origin other; }; command git branch -f other fix/example; git status', 'function git { command git push origin other; }\ncommand git branch -f other fix/example\ngit log']) asks(s.scan(cmd), cmd);
});

test('#865 1: after a fetch of every remote, a remotes/ ref of a remote not configured yet asks', () => {
  const s = sandbox();
  git(s.home, 'init', '-q', '--bare', join(s.home, 'remote.git'));
  git(s.repo, 'remote', 'add', 'origin', join(s.home, 'remote.git'));
  git(s.repo, 'push', '-q', 'origin', 'main');
  quiet(s.scan('git fetch -q --all && git push origin main:other'), 'a branch no fetch fills');
  asks(s.scan('git fetch -q --all && git push origin remotes/later/feature:other'), 'a remotes/ ref the fetch may make');
});
