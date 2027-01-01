// Owner decision (2026-11-02): in bypassPermissions the secret scan never asks; what it would ask
// becomes a warning, except a credential hit, which is denied (F2). Other modes ask as before.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { git, runEntry, sandbox } from './secret-scan-helpers.mjs';

const run = (s, command, cwd, mode) => {
  const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: mode, tool_input: { command } }) });
  return { ...res, out: res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {} };
};

// Owner, 2026-11-19: a git step the line hides runs, and with no repository there is nothing to read, so neither mode
// asks or warns (before: default mode asked, bypassPermissions warned).
test('a read-only git loop outside a repo neither asks nor warns', () => {
  const s = sandbox();
  const outside = tempDir();
  const loop = `for d in ${join(s.home, '*')}/; do git -C "$d" branch --show-current; done`;
  for (const mode of ['default', 'bypassPermissions']) {
    const r = run(s, loop, outside, mode);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), '', mode);
  }
});

// Except a credential hit (F2 of docs/spikes/security-pass.md): nobody sees a warning in a
// background worker, so it is denied with the reason; tests/secret-scan.test.mjs covers it.
test('bypassPermissions: a credential in a commit is denied, not asked', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const bypass = run(s, 'git commit -m x', s.repo, 'bypassPermissions');
  assert.equal(bypass.out.hookSpecificOutput?.permissionDecision, 'deny', bypass.stdout);
  assert.match(bypass.out.hookSpecificOutput.permissionDecisionReason, /credential/);
});

// Owner decision (2026-12-29): the deny says how to write a value made up for a test, and that way passes the scan.
test('bypassPermissions: a denied commit and push say how to write an invented value, print no value, and the example passes', () => {
  const value = `AKIA${'Z'.repeat(16)}`;
  const s = sandbox();
  s.stage('config.js', `const key = "${value}";\n`);
  const reasons = [run(s, 'git commit -m x', s.repo, 'bypassPermissions')];
  assert.doesNotMatch(run(s, 'git commit -m x', s.repo, 'default').stdout, /If you invented this value/);
  git(s.repo, 'commit', '-q', '-m', 'key');
  reasons.push(run(s, 'git push origin main', s.repo, 'bypassPermissions'));
  for (const r of reasons) {
    assert.equal(r.out.hookSpecificOutput?.permissionDecision, 'deny', r.stdout);
    const reason = r.out.hookSpecificOutput.permissionDecisionReason;
    assert.equal(reason.split('If you invented this value for a test, build it from pieces at run time').length, 2, reason);
    assert.match(reason, /never do this with a value that came from anywhere else, that one goes to an environment variable or a secret store\./);
    assert.ok(!(r.stdout + r.stderr).includes(value));
    const example = /at run time, such as (.+?); never/.exec(reason)[1];
    const clean = sandbox();
    clean.stage('config.js', ['key', 'password', 'api_key', 'token'].map((n) => `const ${n} = ${example};\n`).join(''));
    for (const mode of ['default', 'bypassPermissions']) assert.equal(run(clean, 'git commit -m x', clean.repo, mode).stdout.trim(), '', mode);
  }
});

// Incident 2026-11-13: a worker's map.mjs call whose quoted note named the upload commands was
// read as "a git command it could not read with certainty", the whole repo was scanned and an old
// fake key made it a deny. Only a commit or push read with certainty is denied.
test('bypassPermissions: a line that only mentions git warns even when the repo holds a credential; default mode still asks', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const note = 'node map.mjs thread onscope t --check "squash, git push origin fix/x, then gh pr create"';
  const bypass = run(s, note, s.repo, 'bypassPermissions');
  assert.equal(bypass.code, 0, bypass.stderr);
  assert.equal(bypass.out.hookSpecificOutput, undefined, bypass.stdout);
  assert.match(bypass.out.systemMessage ?? '', /this git command would include what looks like a credential[\s\S]*bypassPermissions: not asked/);
  assert.equal(run(s, note, s.repo, 'default').out.hookSpecificOutput?.permissionDecision, 'ask');
  // The same credential under a commit read with certainty is still denied.
  assert.equal(run(s, 'git commit -m x', s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
  // So is a --continue that commits it with an editor set on the line (#794 review: a program rule once made it unsure).
  for (const cmd of ['GIT_EDITOR=: git rebase --continue', 'git -c core.editor=: merge --continue']) {
    assert.equal(run(s, cmd, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  }
});

// #1487: the guard log tells a credential that was let through, and a scan that is off, from every other allow.
test('bypassPermissions: the guard log has its own word for a credential let through and for a scan that is off', () => {
  const key = `const key = "AKIA${'Z'.repeat(16)}";\n`;
  const last = (s) => {
    const { decision, rule } = JSON.parse(readFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'guard-events.jsonl'), 'utf8').trim().split('\n').pop());
    return `${decision}/${rule}`;
  };
  const s = sandbox();
  run(s, 'git push origin --delete old', s.repo, 'bypassPermissions');
  assert.equal(last(s), 'allow/bypass-not-asked', 'an unasked line with no credential keeps its word');
  s.stage('config.js', key);
  assert.match(run(s, 'node map.mjs --check "squash, git push origin fix/x"', s.repo, 'bypassPermissions').out.systemMessage ?? '', /credential/);
  assert.equal(last(s), 'allow/credential-let-through');
  // The scan only warns (auto), and the line holds another ask too.
  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto', commit: 'ask' } }) });
  auto.stage('config.js', key);
  assert.match(run(auto, 'git commit -m x', auto.repo, 'bypassPermissions').out.systemMessage ?? '', /credential[\s\S]*commit asks first/);
  assert.equal(last(auto), 'allow/credential-let-through');
  // So does a line with a credential and a step in a repository git cannot open, which said error.
  const broken = tempDir();
  writeFileSync(join(broken, '.git'), 'gitdir: nowhere\n');
  assert.match(run(auto, `git commit -m x; git -C "${broken}" commit -m y`, auto.repo, 'bypassPermissions').out.systemMessage ?? '', /credential[\s\S]*could not run/);
  assert.equal(last(auto), 'allow/credential-let-through');
  const off = sandbox({ safety: () => ({ global: { 'secret-scan': 'off' } }) });
  off.stage('config.js', key);
  for (const mode of ['default', 'bypassPermissions']) {
    assert.equal(run(off, 'git commit -m x', off.repo, mode).stdout.trim(), '', mode);
    assert.equal(last(off), 'allow/off', mode);
  }
});

// Card 2026-11-14 (NOW): real upload shapes the scan cannot read in full are still sure uploads.
// A segment that is literally git with commit or push, and a commit or push inside sh -c or
// bash -c, deny on a credential in bypassPermissions; read-only lines keep warning.
test('bypassPermissions: a sure commit or push with arguments it cannot read in full is denied', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const sure = ["sh -c 'git commit -m x'", 'bash -lc "git commit -m x"', 'git commit -m x -- "$F"', 'git commit -m x "$F"', 'GIT_X=1; git commit -m x', 'git --frob commit -m x', 'git -c core.pager=cat --frob commit -m x', 'export PATH="$PATH:/x"; git commit -m x', `bash -c "git commit -m \\"$MSG\\""`];
  for (const cmd of sure) assert.equal(run(s, cmd, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  // A push sends commits, so its credential is committed (not yet on any remote).
  const p = sandbox();
  p.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  git(p.repo, 'commit', '-q', '-m', 'key');
  for (const cmd of ['bash -c "git push origin main"', 'git --frob push origin main', 'git push origin "$B"']) assert.equal(run(p, cmd, p.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  // A flag from an expansion may be -a: the key only in an unstaged tracked change still counts.
  const a = sandbox();
  a.stage('config.js', 'const key = "";\n');
  git(a.repo, 'commit', '-q', '-m', 'clean');
  writeFileSync(join(a.repo, 'config.js'), `const key = "AKIA${'Z'.repeat(16)}";\n`);
  assert.equal(run(a, "sh -c 'git commit -$1 -m x' _ a", a.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
  // Only mentions, read-only steps, or a repo it cannot know: a warning, not a deny.
  const unsure = ["sh -c 'git log'", 'git --frob log', 'git --frob value commit', 'git log --grep push', 'git -C "$D" commit -m x', 'git -c "$X" commit -m x', 'git "$O" commit -m x', 'cd "$D" && git --frob commit -m x', 'echo x | xargs git commit -m', 'eval "git commit -m x"', 'export GIT_DIR=/x; git commit -m x', 'GIT_WORK_TREE=/x; git commit -m x', 'bash -c "git commit $(echo -a)"'];
  for (const cmd of unsure) {
    const r = run(s, cmd, s.repo, 'bypassPermissions');
    assert.equal(r.out.hookSpecificOutput, undefined, `${cmd}: ${r.stdout}`);
  }
});

// Master review of 95fba88: a sure upload denies only on what it could send. A credential on another
// local-only branch is found by the wide push read and warns.
test('bypassPermissions: a sure commit or push does not deny on a credential it would not send', () => {
  const s = sandbox();
  git(s.repo, 'switch', '-q', '-c', 'old');
  s.stage('fixture.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'fixture');
  git(s.repo, 'switch', '-q', 'main');
  writeFileSync(join(s.repo, 'notes.txt'), `AKIA${'Y'.repeat(16)}\n`);
  // A push whose refspec it cannot read also reads the other local branches: their credential warns.
  for (const cmd of ['git --frob push origin main', 'GIT_X=1; git push']) {
    const r = run(s, cmd, s.repo, 'bypassPermissions');
    assert.equal(r.out.hookSpecificOutput, undefined, `${cmd}: ${r.stdout}`);
    assert.match(r.out.systemMessage ?? '', /credential/, cmd);
  }
  // Owner, 2026-11-19: a commit no longer scans other branches or untracked files no add takes (before: it warned).
  for (const cmd of ['git --frob commit -m x', "sh -c 'git commit -m x \"$F\"'"]) {
    const r = run(s, cmd, s.repo, 'bypassPermissions');
    assert.equal(r.stdout.trim(), '', cmd);
  }
  // The untracked file counts once an add on the line takes it, and so does a key in the line itself.
  assert.equal(run(s, 'git add notes.txt && git --frob commit -m x', s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(run(s, `git --frob commit -m AKIA${'X'.repeat(16)}`, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
});

// #395: an ignored file forced in by an alias made on the same line, an abbreviated --force or update-index --add
// is committed by the sure commit after it, so its credential is a deny, not a warning.
test('bypassPermissions: an ignored file forced in by an alias, --forc or update-index --add is denied', () => {
  const s = sandbox();
  writeFileSync(join(s.repo, '.gitignore'), '.env\n');
  git(s.repo, 'add', '.gitignore');
  git(s.repo, 'commit', '-q', '-m', 'ignore');
  writeFileSync(join(s.repo, '.env'), `KEY=AKIA${'Z'.repeat(16)}\n`);
  for (const cmd of ['git config alias.ad "add -f" && git ad .env && git commit -m x', 'git add --forc .env && git commit -m x', 'git update-index --add .env && git commit -m x']) {
    assert.equal(run(s, cmd, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  }
});

// #355: a worker's deny said "the owner can approve this once", and the owner's yes in the worker's pane was read
// by nothing, so the retry was denied again. The owner's allow recorded by the master (approvals.jsonl, by owner)
// for a question naming the deny's scan id lets one retry through; a worker's own text never does.
test('bypassPermissions: the owner\'s allow from the master lets one denied commit through in a worker', () => {
  const s = sandbox();
  const data = join(s.env.CLAUDE_CONFIG_DIR, 'onscope');
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'w1', session: 's-1', kind: 'bg' }, { name: 'w2', session: 's-2', kind: 'bg' }] }));
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const commit = (sid = 's-1') => {
    const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, session_id: sid, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command: 'git commit -m x' } }) });
    return res.stdout.trim() ? JSON.parse(res.stdout) : {};
  };
  const denied = commit();
  assert.equal(denied.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(denied));
  const id = denied.hookSpecificOutput.permissionDecisionReason.match(/\(scan ([0-9a-f]{8})\)/)?.[1];
  assert.ok(id, denied.hookSpecificOutput.permissionDecisionReason);
  assert.equal(commit().hookSpecificOutput.permissionDecisionReason.match(/\(scan ([0-9a-f]{8})\)/)?.[1], id, 'the same content asks the same question');
  const at = new Date().toISOString();
  const q = (scan) => `[อนุมัติ] a test fixture key (scan ${scan}) [อนุมัติ | ไม่อนุมัติ]`;
  const rec = (over) => JSON.stringify({ at, worker: 'w1', id: 'a-1234abcd', kind: 'question', what: q(id), decision: 'allow', by: 'owner', via: 'master', ...over });
  const approvals = join(data, 'approvals.jsonl');
  // None of these approve: the master's deny, a no, an old record, another worker's, another scan's, a non-owner, the
  // scan id inside another question, and the choices turned round so a plain yes picks ไม่อนุมัติ (review).
  for (const over of [{ decision: 'deny', by: 'master' }, { choice: 'ไม่อนุมัติ' }, { at: new Date(Date.now() - 2 * 3600e3).toISOString() }, { worker: 'w2' }, { what: q('0badc0de') }, { by: 'master' },
    { what: `[merge] PR 12 is ready (scan ${id}) [merge | wait]` }, { what: `[merge] PR 12 is ready (scan ${id}) [อนุมัติ | wait]`, choice: 'อนุมัติ' }, { what: `[อนุมัติ] a test fixture key (scan ${id}) [ไม่อนุมัติ | อนุมัติ]` }]) {
    writeFileSync(approvals, `${rec(over)}\n`);
    assert.equal(commit().hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(over));
  }
  writeFileSync(approvals, `${rec({})}\n`);
  assert.equal(commit('s-2').hookSpecificOutput?.permissionDecision, 'deny', 'another worker cannot use it');
  // Another key on the same line is other content: a new scan id, so the approval of the first one does not cover it (review).
  s.stage('config.js', `const key = "AKIA${'Y'.repeat(16)}";\n`);
  const other = commit();
  assert.equal(other.hookSpecificOutput?.permissionDecision, 'deny', 'other content at the same place');
  assert.notEqual(other.hookSpecificOutput.permissionDecisionReason.match(/\(scan ([0-9a-f]{8})\)/)?.[1], id);
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const once = commit();
  assert.equal(once.hookSpecificOutput, undefined, JSON.stringify(once));
  assert.match(once.systemMessage ?? '', /let through once, approved by the owner/);
  assert.equal(commit().hookSpecificOutput?.permissionDecision, 'deny', 'one record lets one command through');
  // The owner's explicit choice is saved without the (แนะนำ) mark the question shows; it is still the first choice.
  writeFileSync(approvals, `${rec({ at: new Date().toISOString(), what: `[อนุมัติ] a test fixture key (scan ${id}) [อนุมัติ (แนะนำ) | ไม่อนุมัติ]`, choice: 'อนุมัติ' })}\n`);
  assert.equal(commit().hookSpecificOutput, undefined, 'an explicit first choice approves');
  // A session that is no worker keeps the old reason: nobody can approve it from there.
  assert.match(commit('s-9').hookSpecificOutput?.permissionDecisionReason ?? '', /Nobody can approve it from here/);
});

// A push inside bash -c is read as a push: the push switch applies to it, and the native ask on
// git push * does not stand in for it, since Claude Code's rule does not match the wrapped form.
test('a push inside bash -c asks under push = ask even when git push * is a native ask', () => {
  const s = sandbox({ safety: () => ({ global: { push: 'ask' } }), settings: { permissions: { ask: ['Bash(git push *)'] } } });
  const r = run(s, 'bash -c "git push origin main"', s.repo, 'default');
  assert.match(r.out.hookSpecificOutput?.permissionDecisionReason ?? '', /git push asks first/, r.stdout);
});

// #426: the owner approved a value at commit (scan id A), and the push of that same commit was denied again with a
// new id B for the same lines. An approval at commit covers pushing the same value at the same file and line.
test('bypassPermissions: the owner\'s allow at commit also lets the push of the same lines through (#426)', () => {
  const s = sandbox();
  const data = join(s.env.CLAUDE_CONFIG_DIR, 'onscope');
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'w1', session: 's-1', kind: 'bg' }, { name: 'w2', session: 's-2', kind: 'bg' }] }));
  const remote = join(s.home, 'remote.git');
  git(s.home, 'init', '-q', '--bare', remote);
  git(s.repo, 'remote', 'add', 'origin', remote);
  git(s.repo, 'push', '-q', 'origin', 'main');
  git(s.repo, 'fetch', '-q', 'origin');
  const hook = (command, sid = 's-1') => {
    const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, session_id: sid, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command } }) });
    assert.equal(res.code, 0, res.stderr);
    return res.stdout.trim() ? JSON.parse(res.stdout) : {};
  };
  const idOf = (out) => out.hookSpecificOutput?.permissionDecisionReason?.match(/\(scan ([0-9a-f]{8})\)/)?.[1];
  const approve = (id) => writeFileSync(join(data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'w1', id: 'a-1234abcd', kind: 'question', what: `[อนุมัติ] a test fixture key (scan ${id}) [อนุมัติ | ไม่อนุมัติ]`, decision: 'allow', by: 'owner', via: 'master' })}\n`);
  const pw = 'pass' + 'word';
  s.stage('api_test.go', `body := \`{"${pw}": "Xk9mQ2vL7pR4zT8w!"}\`\n`);
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const denied = hook('git commit -m x');
  assert.equal(denied.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(denied));
  approve(idOf(denied));
  assert.match(hook('git commit -m x').systemMessage ?? '', /let through once, approved by the owner/);
  git(s.repo, 'commit', '-q', '-m', 'x');
  assert.equal(hook('git push origin main', 's-2').hookSpecificOutput?.permissionDecision, 'deny', 'another worker\'s push is not covered');
  // A later session that took the same worker name is not covered either (code review).
  const workers = readFileSync(join(data, 'workers.json'), 'utf8');
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers: [{ name: 'w1', session: 's-3', kind: 'bg' }] }));
  assert.equal(hook('git push origin main', 's-3').hookSpecificOutput?.permissionDecision, 'deny', 'the same name in another session');
  writeFileSync(join(data, 'workers.json'), workers);
  // Before #426: denied with a new scan id.
  const push = hook('git push origin main');
  assert.equal(push.hookSpecificOutput, undefined, JSON.stringify(push));
  assert.match(push.systemMessage ?? '', /approved by the owner .*at commit/);
  assert.equal(hook('git push origin main').hookSpecificOutput, undefined, 'a retried push of the same commit');
  git(s.repo, 'push', '-q', 'origin', 'main');
  // Another value on the same line is not covered.
  s.stage('config.js', `const key = "AKIA${'Y'.repeat(16)}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'y');
  const other = hook('git push origin main');
  assert.equal(other.hookSpecificOutput?.permissionDecision, 'deny', 'other content at the same place');
  assert.match(other.hookSpecificOutput.permissionDecisionReason, /config\.js:1/);
  // The same line in another file, at another line, is not covered either.
  git(s.repo, 'reset', '-q', '--hard', 'HEAD~1');
  s.stage('keys.js', `// moved\nconst key = "AKIA${'Z'.repeat(16)}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'z');
  assert.equal(hook('git push origin main').hookSpecificOutput?.permissionDecision, 'deny', 'the same value at another line');
});

// #600: a worker put the deny's question on a second thread it had opened, with more words inside the parentheses
// ("(scan <id>, replaces <old id>)"), so worker.mjs --pending never listed it and the owner's yes counted for nothing.
// The deny names the thread the worker is registered on and the exact ending the approval needs.
test('bypassPermissions: a worker\'s deny names its registered thread and the exact (scan <id>) ending (#600)', () => {
  const s = sandbox();
  const data = join(s.env.CLAUDE_CONFIG_DIR, 'onscope');
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const reason = (workers) => {
    writeFileSync(join(data, 'workers.json'), JSON.stringify({ workers }));
    const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, session_id: 's-1', tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command: 'git commit -m x' } }) });
    return JSON.parse(res.stdout).hookSpecificOutput?.permissionDecisionReason ?? '';
  };
  const named = reason([{ name: 'w1', session: 's-1', kind: 'bg', thread: 'thread:example-a' }, { name: 'w2', session: 's-2', kind: 'bg', thread: 'thread:example-b' }]);
  const id = named.match(/\(scan ([0-9a-f]{8})\)/)?.[1];
  assert.ok(id, named);
  assert.match(named, /waiting_on_owner of thread example-a \(map\.mjs thread <domain> example-a --waiting\), the one worker\.mjs --pending reads/);
  assert.doesNotMatch(named, /example-b/, 'another worker\'s thread is not named');
  assert.ok(named.includes(`It must end exactly "(scan ${id}) [อนุมัติ | ไม่อนุมัติ]", with no other words inside those parentheses, no [ or ] in your own words`), named);
  // A registry entry without a usable thread still says which thread, in words, and the exact ending.
  for (const thread of [undefined, 'thread:../x', 42]) {
    const text = reason([{ name: 'w1', session: 's-1', kind: 'bg', thread }]);
    assert.match(text, /waiting_on_owner of the thread you are registered on/, String(thread));
    assert.match(text, /It must end exactly "\(scan [0-9a-f]{8}\) \[อนุมัติ \| ไม่อนุมัติ\]"/);
  }
});

// #794: read-only plumbing such as git merge-base is a read like git log: no wide scan, no warning over a credential
// on an unpushed branch. git -C ~/folder expands the tilde as the shell does, so a step there is scanned like -C /abs.
test('git merge-base and other read-only plumbing are reads; git -C ~/folder is read as the folder (#794)', () => {
  const s = sandbox();
  git(s.repo, 'switch', '-q', '-c', 'old');
  s.stage('fixture.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'fixture');
  git(s.repo, 'switch', '-q', 'main');
  const outside = tempDir();
  const quiet = ['git merge-base main old', 'git merge-base --is-ancestor main old', 'git merge-base --fork-point main old', 'git show-branch main old',
    'git whatchanged -1', 'git verify-commit HEAD', 'git verify-tag v1', 'git diff-tree -r HEAD', 'git log --oneline -3'];
  for (const cmd of [...quiet, ...quiet.map((c) => `cd ${s.repo} && ${c}`), `git -C ~/${s.repo.split('/').at(-1)} merge-base main old`]) {
    const r = run(s, cmd, cmd.startsWith('git -C') || cmd.startsWith('cd') ? outside : s.repo, 'bypassPermissions');
    assert.equal(r.code, 0, `${cmd}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '', `${cmd}: ${r.stdout}`);
  }
  // A step git cannot read as a read still scans wide and warns; merge-tree --write-tree writes objects.
  for (const cmd of ['git merge-tree --write-tree main old', 'git --frob merge-base main old']) {
    assert.match(run(s, cmd, s.repo, 'bypassPermissions').out.systemMessage ?? '', /credential/, cmd);
  }
  // -C ~/folder, bare: the push there is read from that repo, as with the absolute path, not failed as missing.
  const name = s.repo.split('/').at(-1);
  for (const dir of [`~/${name}`, s.repo]) {
    const r = run(s, `git -C ${dir} --frob push origin main`, outside, 'bypassPermissions');
    assert.doesNotMatch(r.stdout, /could not run|ENOENT/, dir);
    assert.match(r.out.systemMessage ?? '', /credential/, dir);
  }
  // Quoted, the shell keeps ~ as a word: git looks for a folder named ~, which is not there.
  const quoted = run(s, `git -C "~/${name}" --frob push origin main`, outside, 'bypassPermissions');
  assert.equal(quoted.code, 0, quoted.stderr);
  assert.doesNotMatch(quoted.out.systemMessage ?? '', /credential/);
});
