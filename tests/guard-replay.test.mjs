// The guard replay (evals/guard-replay/replay.mjs): which commands count as read-only, how the transcripts
// are read, how hook answers are counted, and a CLI run on a small transcript folder that changes nothing.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';
import { collect, folderGone, modCheck, readOnly, reasonKey, summarize, verdict } from '../evals/guard-replay/replay.mjs';

test('read-only: commands that only read', () => {
  for (const c of [
    'ls -la',
    'git status --short',
    'git log --oneline -5 | head -3',
    'git -C /x diff --stat main',
    'git branch --show-current',
    "sed -n 1,40p file.txt && grep -n foo bar.js",
    'cat a.txt 2>/dev/null; echo done',
    "bash -c 'ls; git status'",
    'find . -name "*.jsonl" -mtime -7 | wc -l',
    'gh pr view 12 --json state',
    'gh api repos/o/r/pulls',
    'X=1 ls',
    'cd /tmp && ls',
    // A real line (2026-11-14) the rm-trash guard denied as "a program name built at run time".
    'cd /r && for f in docs/000[1-4]*.md; do case $f in *zh*|*i18n*) ;; *) echo "=== $f"; head -c 2500 $f;; esac; done',
    'for t in a b; do case $t in -i:*) grep -ril "${t#-i:}" . | head;; *) grep -rl "$t" .;; esac; done',
    'git branch --contains main',
    'git config user.name',
    'git config --get remote.origin.url',
    'gh -R o/r pr view 1',
    "gh api graphql -f query='{ viewer { login } }'",
    'sed -n 1,40p a.txt',
    'date -u +%s',
    'git log --format=%H | while read h; do git show $h; done',
    '[[ -f x ]] && cat x',
    'git remote -v',
  ])
    assert.equal(readOnly(c), true, c);
});

test('read-only: commands that may write are not', () => {
  for (const c of [
    'rm -rf dist',
    'git commit -m x',
    'git push origin main',
    'git branch -D old',
    'git config user.name x',
    'echo hi > out.txt',
    'sed -i s/a/b/ f',
    'find . -name x -delete',
    'find . -exec rm {} \\;',
    'gh pr create --fill',
    'gh api -X POST repos/o/r/issues',
    'npm install',
    'node script.mjs',
    '$(echo ls) -la',
    "bash -c 'ls; rm x'",
    'ls; touch y',
    'for f in *.tmp; do rm "$f"; done',
    'case $x in *) touch y;; esac',
    'for f in $(ls); do $f; done',
    'case $x in a) ;; esac; ./*.sh',
    'git diff --output=x.patch',
    'gh api -XPOST repos/o/r/issues',
    'git branch --list -D x',
    'git tag -d v1 -l',
    'git config --get x --unset',
    'git config user.name x',
    "gh api graphql -f query='mutation { x }'",
    'sed "s/a/b/w out" f',
    "sed -n '1w o' f",
    'date -s 12:00',
    'yq -i .a=1 f.yml',
    'uniq a.txt b.txt',
    'tree -o out.txt',
    'fd -x rm',
    'gh api repos/o/r/issues --raw-field=title=x',
    'gh api repos/o/r/issues -ftitle=x',
    'gh constructor',
    'git symbolic-ref -d HEAD',
    'git remote -v add o u',
    'git config edit',
    "sed --expression='1w out' f",
    'sed -f s.sed f',
    'awk -f s.awk f',
    'awk -i inplace 1 f',
    'bash deploy.sh -c ls',
    'cat <<EOF\n$(touch x)\nEOF',
  ])
    assert.equal(readOnly(c), false, c);
});

const line = (o) => JSON.stringify(o);
const bash = (id, command, at, cwd = '/w') => line({ type: 'assistant', timestamp: at, cwd, sessionId: 's', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }, { type: 'tool_use', id: `${id}e`, name: 'Edit', input: {} }] } });

test('collect: Bash calls in the window, once per id, with the mode in force', () => {
  const dir = tempDir('onscope-replay-');
  mkdirSync(join(dir, 'p', 'sub'), { recursive: true });
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  writeFileSync(join(dir, 'p', 'a.jsonl'), [
    bash('old', 'ls old', iso(now - 9 * 86400000)),
    line({ type: 'permission-mode', permissionMode: 'bypassPermissions' }),
    bash('t1', 'git status', iso(now - 1000)),
    'not json',
    bash('t1', 'git status', iso(now - 1000)),
  ].join('\n'));
  writeFileSync(join(dir, 'p', 'sub', 'b.jsonl'), bash('t2', 'rm x', iso(now - 500), '/v'));
  const calls = collect(join(dir, 'p'), now - 7 * 86400000);
  assert.deepEqual(calls.map((c) => [c.id, c.command, c.mode, c.cwd]), [['t1', 'git status', 'bypassPermissions', '/w'], ['t2', 'rm x', 'default', '/v']]);
});

test('verdict: deny and exit 2 block, ask asks, a systemMessage warns', () => {
  const pre = (d) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: `r-${d}` } });
  assert.deepEqual(verdict(0, pre('deny'), ''), { kind: 'block', reason: 'r-deny' });
  assert.deepEqual(verdict(0, pre('ask'), ''), { kind: 'ask', reason: 'r-ask' });
  assert.deepEqual(verdict(2, '', 'could not run\n'), { kind: 'block', reason: 'could not run' });
  assert.equal(verdict(0, JSON.stringify({ systemMessage: 'w' }), '').kind, 'warn');
  assert.equal(verdict(0, '', '').kind, 'none');
  assert.equal(verdict(1, '', 'boom').kind, 'error');
});

test('reasonKey: like denies group, specifics out', () => {
  assert.equal(reasonKey('onscope rm-trash: this delete cannot be moved to the Trash (find -delete), so it did not run. More.'), 'delete that cannot go to the Trash (find -delete)');
  assert.equal(reasonKey('onscope secret scan: git commit at /a/b.txt:12 asks.'), reasonKey('onscope secret scan: git commit at /c/d.txt:99 asks.'));
  assert.equal(reasonKey('would include files it cannot scan: src/a.bin, dist/b.bin'), reasonKey('would include files it cannot scan: lib/c.bin'));
});

test('summarize: a read-only block is a stopper, unless its folder is gone; so is one the other permission mode blocks; a rewrite is no block', () => {
  const r = (command, readOnly, found, cwdGone = false) => ({ call: { command, cwd: '/w', mode: 'default', at: 't' }, readOnly, cwdGone, found });
  const s = summarize([
    r('git status', true, [{ guard: 'secret-scan', kind: 'block', reason: 'x' }]),
    r('git log', true, [{ guard: 'secret-scan', kind: 'block', reason: 'x' }], true),
    r('rm a', false, [{ guard: 'rm-trash', kind: 'rewrite', reason: 'plain rm moved to the Trash' }]),
    r('find . -delete', false, [{ guard: 'rm-trash', kind: 'block', reason: 'y' }]),
    r('ls', true, []),
    r('git diff', true, [{ guard: 'secret-scan', kind: 'warn', reason: 'w', strict: 'default' }]),
    r('git branch', true, [{ guard: 'secret-scan', kind: 'warn', reason: 'w' }]),
    r('git show', true, [{ guard: 'secret-scan', kind: 'none', reason: 'd', strict: 'bypassPermissions' }]),
  ]);
  assert.equal(s.commands, 8);
  assert.deepEqual(s.stoppers.map((b) => b.command), ['git status', 'git diff', 'git show']);
  assert.deepEqual(s.blocked.map((b) => b.command), ['git status', 'git log', 'find . -delete', 'git diff', 'git show']);
  assert.match(s.blocked[4].guards[0], /passes in default mode; blocks in bypassPermissions mode/);
  assert.equal(s.counts['rm-trash\trewrite\tplain rm moved to the Trash'], 1);
});

test('folderGone: the recorded cwd, or a leading cd or git -C target, that no longer exists (#298)', () => {
  const work = tempDir('onscope-replay-gone-');
  mkdirSync(join(work, 'sub'));
  const gone = (command, cwd = work) => folderGone({ command, cwd });
  assert.equal(gone('git status', '/nonexistent/example-app'), true);
  assert.equal(gone('cd /nonexistent/example-app; git merge-base --is-ancestor origin/main abc123'), true);
  assert.equal(gone('cd "/nonexistent/example app" && git log'), true);
  assert.equal(gone('git -C /nonexistent/example-app log --oneline'), true);
  // A cd target that exists is judged as before.
  assert.equal(gone(`cd ${work}; git merge-base --is-ancestor origin/main abc123`), false);
  assert.equal(gone('cd sub && git status'), false);
  assert.equal(gone(`git -C ${work} status`), false);
  // Not a leading cd, or a target only known at run time: as before.
  assert.equal(gone('git status; cd /nonexistent/example-app'), false);
  assert.equal(gone('cd $DIR && git status'), false);
  assert.equal(gone('cd - && ls'), false);
  // Read as the shell reads it: an escape and glued quotes make one word.
  mkdirSync(join(work, 'a b'));
  assert.equal(gone('cd a\\ b && ls'), false);
  assert.equal(gone(`cd 'a'" b" && ls`), false);
  assert.equal(gone('cd /nonexistent/a\\ b && ls'), true);
  // Not the line's first command at top level: as before.
  assert.equal(gone('(cd /nonexistent/example-app && git log)'), false);
  // git -C moves only its own command: another git of the line still runs in the recorded cwd.
  assert.equal(gone('git -C /nonexistent/example-app log | head -3'), true);
  assert.equal(gone('git -C /nonexistent/example-app status; git log -p'), false);
  // Built at run time or another user's home: not judged.
  assert.equal(gone('cd /nonexistent/{a,b} && ls'), false);
  assert.equal(gone('cd ~nobody-example/app && ls'), false);
});

// #298 met this on git merge-base in a gone folder, which secret-scan read as an unknown step and blocked on the
// alias lookup there; since #794 merge-base is a read, so the lines pass. A blocked line in a gone folder is no
// stopper: the summarize test above.
test('the CLI passes a read-only git merge-base whose cd or -C target is gone: no block, no stopper (#298, #794)', () => {
  const dir = tempDir('onscope-replay-cd-');
  const config = join(dir, 'config');
  const work = join(dir, 'work');
  mkdirSync(join(config, 'projects', 'p'), { recursive: true });
  mkdirSync(work);
  writeFileSync(join(config, 'settings.json'), '{}');
  const at = new Date().toISOString();
  writeFileSync(join(config, 'projects', 'p', 's.jsonl'), [
    bash('a', 'cd /nonexistent/example-app; git merge-base --is-ancestor origin/main abc123', at, work),
    bash('b', 'git -C /nonexistent/example-app merge-base --is-ancestor origin/main abc123', at, work),
  ].join('\n'));
  const res = run('evals/guard-replay/replay.mjs', { args: ['--days', '1'], cwd: work, env: { HOME: dir, CLAUDE_CONFIG_DIR: config } });
  assert.equal(res.code, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /2 Bash commands \(2 read-only\)/);
  assert.match(res.stdout, /blocked: 0 /);
  assert.match(res.stdout, /OK: no read-only command blocked/);
});

test("modCheck runs rm-trash as the mod does: each plain rm a rewrite, the switch write a block", () => {
  const kinds = (command) => modCheck({ command, cwd: '/w' }).map((f) => `${f.kind}: ${f.reason}`);
  // Owner 2026-11-27: no $ name reading, temp-path removal or glob deny; a plain rm is moved, whatever its path.
  for (const c of ['S=/w/a; rm -rf $S/x', 'rm -rf "$TMPDIR/x"', 'rm -rf "$TMPDIR/x"; rm a', 'rm -rf $HOME/x', 'rm -rf ~/*']) {
    assert.deepEqual(kinds(c), ['rewrite: plain rm moved to the Trash'], c);
  }
  // Owner 2026-11-19 and 2026-11-26: a delete the mod cannot read runs as written, whatever it names.
  assert.deepEqual(kinds('rm -rf "$TMPDIR/x"; $X -rf /'), ['rewrite: plain rm moved to the Trash']);
  assert.deepEqual(kinds('rm -rf $S/*'), []);
  assert.deepEqual(kinds('ls; echo hi'), []);
  // The rewrite's own refusal (#394) is counted as an rm-trash block (master review of the 2026-11-26 trim).
  const found = modCheck({ command: 'cp /dev/null ~/.claude/onscope/safety.json', cwd: '/w' });
  assert.equal(found.length, 1);
  assert.equal(`${found[0].guard} ${found[0].kind}`, 'rm-trash block');
  assert.match(found[0].reason, /^onscope rm-trash: /);
});

test('the CLI counts real guard answers, exits 0 with no stopper and writes nothing to the config folder', () => {
  const dir = tempDir('onscope-replay-cli-');
  const config = join(dir, 'config');
  const work = join(dir, 'work');
  mkdirSync(join(config, 'projects', 'p'), { recursive: true });
  mkdirSync(work);
  writeFileSync(join(config, 'settings.json'), '{}');
  // A staged credential-shaped value, so the commit line below reaches secret-scan, run as the hook, and is blocked.
  spawnSync('git', ['init', '-q'], { cwd: work });
  writeFileSync(join(work, 'k.txt'), `key = ${'AKIA' + 'Q7EXAMPLEX4MPLE9'}\n`);
  spawnSync('git', ['add', 'k.txt'], { cwd: work });
  const at = new Date().toISOString();
  writeFileSync(join(config, 'projects', 'p', 's.jsonl'), [
    bash('a', 'ls -la', at, work),
    bash('b', 'find . -name x -delete', at, work),
    bash('c', 'rm old.txt', at, work),
    bash('d', 'claude -p hi --dangerously-skip-permissions', at, work),
    bash('e', 'git commit -m x', at, work),
  ].join('\n'));
  const before = readdirSync(config, { recursive: true }).sort();
  const res = run('evals/guard-replay/replay.mjs', { args: ['--days', '1'], cwd: work, env: { HOME: dir, CLAUDE_CONFIG_DIR: config } });
  assert.equal(res.code, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /5 Bash commands/);
  assert.match(res.stdout, /1 +secret-scan +ask +git commit would include what looks like a credential at …/);
  assert.match(res.stdout, /1 +rm-trash +rewrite +plain rm moved to the Trash/);
  assert.match(res.stdout, /1 +safety +block +a nested claude may not skip permissions/);
  assert.match(res.stdout, /blocked: 1 \(read-only and blocked: 0, target 0\)/);
  assert.match(res.stdout, /OK: no read-only command blocked/);
  assert.deepEqual(readdirSync(config, { recursive: true }).sort(), before);
});
