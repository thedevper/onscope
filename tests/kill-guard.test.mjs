// #805: a pkill or killall that would reach a claude process, or a process outside the session's own tree, is refused.
// The guard runs through its real hooks.json entry, as a child of a fake session: a process whose executable is named
// claude (a symlink to node), as Claude Code's own is. Its tree holds one helper; a second fake claude (another
// session) and a plain helper stand outside it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { endChild, ROOT, tempDir } from './helpers.mjs';
import { exeLink, isClaudeExe, killCommands, killPids, outside, pgrepArgs, processTable } from '../scripts/kill-guard.mjs';
import { dataDir } from '../scripts/lib/paths.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith('/kill-guard.mjs')));
const tag = `kg${process.pid % 1e5}x${Date.now() % 1e4}`; // short: Linux keeps 15 characters of a process name
const IN = `${tag}in`; // a process inside the session's tree
const OUT = `${tag}out`; // a process outside it
const PEER = `${tag}peer`; // another claude session
const dir = tempDir();
// Each helper lives until its stdin, a pipe from what started it, closes: as long as the test file or the harness, never
// a fixed time. #835: a harness killed by its timeout under load left its helper running, reparented outside the tree,
// and the next test's kill of the session's own helper was then rightly refused as reaching outside the session; and a
// helper on a 120 s timer could die of age in a slow file, before the check that it is still alive.
const keep = "process.stdin.on('end', () => process.exit()).resume()";
// #938: on Linux, Node (26) renames its main thread, and with it the process name pkill and killall read, to
// node-MainThread; Claude Code's own claude keeps the name claude there (measured on ubuntu-latest). A fake process takes
// back the name it stands for with process.title, which on Linux sets that name and replaces its command line. macOS
// names a process by its executable, so it is left as it is there.
// The hooks this file runs inherit its env and write the guard log (guard-events.jsonl) in their data folder: their own
// temp HOME and config dir keep that out of the run's data folder.
const own = tempDir();
Object.assign(process.env, { HOME: own, CLAUDE_CONFIG_DIR: join(own, 'config') });
const titled = (name) => (process.platform === 'linux' ? `process.title = ${JSON.stringify(name)}; ` : '');
const link = (name) => {
  mkdirSync(join(dir, name), { recursive: true });
  const p = join(dir, name, name.split('/').at(-1));
  symlinkSync(process.execPath, p);
  return p;
};
let outsider, peer;

before(() => {
  outsider = spawn(link(OUT), ['-e', titled(OUT) + keep, OUT], { stdio: ['pipe', 'ignore', 'ignore'] });
  // claude, then its tag, so a pkill -f of the tag still finds it.
  peer = spawn(link('peer/claude'), ['-e', titled(`claude ${PEER}`) + keep, PEER], { stdio: ['pipe', 'ignore', 'ignore'] });
  link(IN);
});
after(async () => {
  await endChild(outsider);
  await endChild(peer);
});

// A hook call has hung when it is past the timeout hooks.json gives it and then CONTROLS runs of a node and a ps, one after
// the other, end before it does: a call starts only a few processes, so on a loaded machine, where both are slow, it ends
// first (#1379). The harness stops at the first call that hangs, and as a whole gets HARNESS_CAP_MS: two lists
// of ~160 calls at 15 s each are past the suite's 3600 s run limit (tests/lib/isolated.mjs), which would cut a hanging file
// naming only the file (#845 item 4). The file's guard() calls together stay under that limit: 2 lists * 600 s + the rest.
const callMs = entry.timeout * 1000;
const HARNESS_CAP_MS = 600_000;
const CONTROLS = 20;

// The harness: from inside the fake session, starts the helper, runs each command through the hook entry and prints
// each hook's { status, stdout, stderr }. args: [entry, inBin, inTag, commands, mode, pluginRoot, callMs].
function harness() {
  const file = join(dir, 'harness.mjs');
  writeFileSync(
    file,
    `${titled('claude')}import { spawn } from 'node:child_process';
import { once } from 'node:events';
const control = () => new Promise((r) => spawn('sh', ['-c', 'node -e 0; ps -A'], { stdio: 'ignore' }).once('error', r).once('close', r));
const call = (input) => new Promise((done) => {
  const p = spawn(h.command, h.args.map((a) => a.replace('\${CLAUDE_PLUGIN_ROOT}', root)));
  let stdout = '', stderr = '', over = false;
  const end = (more) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    done({ status: null, stdout, stderr, timedOut: false, ...more });
  };
  const timer = setTimeout(async () => {
    for (let i = 0; i < ${CONTROLS} && !over; i++) await control();
    if (over) return;
    p.kill('SIGKILL');
    for (const s of p.stdio) s.destroy();
    end({ timedOut: true, error: 'hung' });
  }, callMs);
  p.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
  p.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
  p.on('error', (e) => end({ error: e.message })).on('close', (status) => end({ status }));
  p.stdin.on('error', () => {}).end(input); // a hook may end before it reads
});
const [h, inBin, inTag, cmds, mode, root, callMs] = JSON.parse(process.argv[2]);
const child = spawn(inBin, ['-e', ${JSON.stringify(keep)}, inTag], { stdio: ['pipe', 'ignore', 'ignore'] });
await once(child, 'spawn');
const out = [];
for (const command of cmds) {
  const input = JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: mode, tool_input: { command, description: 'x' } });
  const r = await call(input);
  out.push(r);
  if (r.error) break; // a hook that hangs once fails here, not after every other call has hung too
}
child.kill('SIGKILL');
console.log(JSON.stringify(out));
`,
  );
  return [link(`root${Math.random().toString(36).slice(2, 8)}/claude`), file];
}
const harnessArgs = (commands, mode, h = entry, ms = callMs) => JSON.stringify([h, join(dir, IN, IN), IN, commands, mode, ROOT, ms]);

// Runs each command through the hook entry from inside the fake session and gives each hook's stdout.
function guard(commands, mode = 'default') {
  const [root, file] = harness();
  const r = spawnSync(root, [file, harnessArgs(commands, mode)], { encoding: 'utf8', timeout: HARNESS_CAP_MS });
  assert.equal(r.status, 0, r.error?.code === 'ETIMEDOUT' ? `the harness ran past its ${HARNESS_CAP_MS} ms cap` : r.stderr);
  const out = JSON.parse(r.stdout);
  const bad = out.findIndex((x) => x.error);
  assert.equal(bad, -1, `the hook call failed (${out[bad]?.timedOut ? `hung: past ${callMs} ms, then outlasted ${CONTROLS} runs of a node and a ps` : out[bad]?.error}) on ${JSON.stringify(commands[bad])}`);
  return out;
}
const denied = (res) => res.status === 0 && JSON.parse(res.stdout || '{}').hookSpecificOutput?.permissionDecision === 'deny';

test('hooks.json runs the kill guard on Bash, failing closed', () => {
  assert.ok(entry, 'a PreToolUse entry runs scripts/kill-guard.mjs');
  assert.equal(entry.onFailure, 'block');
  assert.equal(hooks.PreToolUse.find((g) => g.hooks.includes(entry)).matcher, 'Bash|PowerShell');
});

test('a claude started by its versions path is a claude process, though Linux names it by its version (#938)', async (t) => {
  // Linux reads a process's executable through symlinks, so there it is a real file at that path (named 9.9.9, which Node
  // then renames node-MainThread). macOS names a process by the path it was started by, so a symlink does there; a
  // hard link of node aborts at start on macOS in most runs (measured: 31 of 50, SIGABRT).
  const exe = join(dir, 'share/claude/versions/9.9.9');
  mkdirSync(join(exe, '..'), { recursive: true });
  if (process.platform !== 'linux') symlinkSync(process.execPath, exe);
  else {
    try {
      linkSync(process.execPath, exe);
    } catch {
      copyFileSync(process.execPath, exe); // another disk
    }
  }
  // Read only once it runs its own code: until then ps may show it as it was or as it ends.
  const p = spawn(exe, ['-e', `console.log('up'); ${keep}`], { stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => endChild(p));
  const ended = once(p, 'exit').then(([code, signal]) => assert.fail(`the fake claude ended at start: ${code ?? signal}`));
  await Promise.race([once(p.stdout, 'data'), ended]);
  ended.catch(() => {}); // its end in t.after is no failure
  assert.match(outside(processTable(), p.pid, 0), /is a claude process/);
});

test("on Linux a claude's executable marks it as claude, and its kernel name stays the one kill-all matches (#938)", () => {
  // As Linux shows it: the outsider's kernel name is not its executable's file name.
  for (const exe of ['/home/u/.local/share/claude/versions/9.9.9', '/home/u/.local/share/claude/versions/9.9.9 (deleted)', '/p/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe']) {
    const plain = processTable().get(outsider.pid);
    const t = processTable({ platform: 'linux', exeOf: (pid) => (pid === outsider.pid ? exe : '/usr/bin/node') });
    assert.equal(t.get(outsider.pid).comm, plain.comm, `${exe}: the name a kill-all matches is kept`);
    assert.equal(t.get(outsider.pid).exe, exe);
    assert.match(outside(t, outsider.pid, 0), /is a claude process/, exe);
  }
  // Not a claude's: no exe kept, so no claude.
  const t = processTable({ platform: 'linux', exeOf: () => '/usr/bin/node' });
  assert.equal(t.get(outsider.pid).exe, undefined);
  assert.doesNotMatch(outside(t, outsider.pid, 0), /is a claude process/);
  for (const exe of ['/x/claude/versions/9.9.9/bin', '/x/claude-code/bin/claude.exe.bak', '/x/claude.exe', '']) assert.equal(isClaudeExe(exe), false, exe);
  // macOS reads no executable.
  assert.equal(processTable({ platform: 'darwin', exeOf: () => assert.fail('read on macOS') }).get(outsider.pid).exe, undefined);
  // An executable that cannot be read (a pid gone, another user's, no /proc) reads as none, never a throw (#1033 K4).
  assert.equal(exeLink(spawnSync('true').pid), '');
  assert.equal(exeLink(-1), '');
  if (process.platform === 'linux') assert.notEqual(exeLink(process.pid), '');
});

test('the hook reads a command written with JSON \\u escapes (\\u0070kill)', () => {
  // The sh prefilter sees the raw JSON, where pkill may be spelled \u0070kill; node decodes it.
  const input = `{"tool_name":"Bash","tool_input":{"command":"\\u0070kill -f ${PEER}"}}`;
  const r = spawnSync(entry.command, entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { input, encoding: 'utf8' });
  assert.ok(denied(r), JSON.stringify(r));
});

test('a pkill or killall reaching outside the session is refused, in every mode (#805)', () => {
  const bad = [
    `pkill -f '${OUT}'`,
    `pkill -f 'nothing-${tag}|${OUT}'`, // the incident's shape: an alternation with one broad part
    `pkill -f '${PEER}'`, // another claude session
    `pkill -9 -f ${OUT}`,
    `pkill -KILL -f ${OUT}`,
    `pkill -io -f ${OUT}`,
    `pkill -sigterm -f ${OUT}`,
    `/usr/bin/pkill -f ${OUT}`,
    `PKILL -f ${OUT}`, // macOS finds a program in any case
    `KillAll ${OUT}`,
    `\\pkill -f ${OUT}`,
    `p'k'ill -f ${OUT}`,
    `killall ${OUT}`,
    `killall -9 ${OUT}`,
    `ls; pkill -f ${OUT}`,
    `true && pkill -f ${OUT}`,
    `echo a\npkill -f ${OUT}`,
    `pkill \\\n  -f ${OUT}`,
    `sh -c 'pkill -f ${OUT}'`,
    `bash -c "echo hi; pkill -f ${OUT}"`,
    `timeout 5 pkill -f ${OUT}`,
    `env A=1 pkill -f ${OUT}`,
    `nohup pkill -f ${OUT} &`,
    `eval "pkill -f ${OUT}"`,
    `if true; then pkill -f ${OUT}; fi`,
    `sh <<'EOF'\npkill -f ${OUT}\nEOF`,
    // Forms whose targets the guard cannot read are refused too.
    `pkill -f "$PATTERN"`,
    `pkill -f "$PATTERN$"`,
    `pkill -f "${OUT}$"`, // read, and it reaches another session's process (#1201)
    `pkill -f $(echo ${OUT})`,
    `echo ${OUT} | xargs pkill -f`,
    `echo 'pkill -f ${OUT}' | sh`,
    `$K -f ${OUT}; # pkill`,
    `pkill --no-such-option ${OUT}`,
    // A program that may run its words as a command (#809 review).
    `trap 'pkill -f ${OUT}' EXIT; true`,
    `function stop { pkill -f ${OUT}; }; stop`,
    `find . -maxdepth 0 -exec pkill -f ${OUT} \\;`,
    `awk 'BEGIN { system("pkill -f ${OUT}") }'`,
    `coproc pkill -f ${OUT}`,
    `su -c 'pkill -f ${OUT}'`,
    `stop() { pkill -f ${OUT}; }; stop`,
    `mkdir -p ${dir}/m && pkill -f ${OUT}`,
    // git, rg and man forms that run a command, here-documents a runner reads, and a script from <(…).
    `git rebase -x "npm test; pkill -f ${OUT}" HEAD~3`,
    `git bisect run sh -c "pkill -f ${OUT}"`,
    `sudo -s <<EOF\npkill -f ${OUT}\nEOF`,
    `at now <<EOF\npkill -f ${OUT}\nEOF`,
    `cat <<EOF\n$(pkill -f ${OUT})\nEOF`,
    `bash <(echo pkill -f ${OUT})`,
    `echo 'pkill -f ${OUT}' | source /dev/stdin`,
    // Each clause of #809 review 3, one line only it catches.
    `cat <<EOF\n\`pkill -f ${OUT}\`\nEOF`,
    `echo 'pkill -f ${OUT}' | sudo -s`,
    `sudo -s < <(echo pkill -f ${OUT})`,
    `echo 'pkill -f ${OUT}' | at now`,
    `bash <<< "$(echo pkill -f ${OUT})"`,
    `echo 'pkill -f ${OUT}' | xargs -I{} sh -c {}`,
    `git -c alias.z='!pkill -f ${OUT}' z`,
    `git rebase -x'pkill -f ${OUT}' HEAD~1`,
    `git rebase --exec='pkill -f ${OUT}' HEAD~1`,
    `git difftool --extcmd='pkill -f ${OUT}' HEAD`,
    `git submodule --quiet foreach 'pkill -f ${OUT}'`,
    `git filter-branch --tree-filter 'pkill -f ${OUT}' HEAD`,
    `rg --pre='pkill -f ${OUT}' x`,
    `man -P'pkill -f ${OUT}' ls`,
    // #809 review 5: words the shell expands, delimiters quoted by a backslash or in part, and a known-safe set of
    // readers for any program fed input on a line that names the word.
    `pkill -f ~/${OUT}`,
    `pkill -f {${OUT},zzz}`,
    `pkill -f =${OUT}`,
    `pkill -f ${tag}o[!x]t`, // the glob names the outsider; read as a regex it matches nothing
    `cat <<\\EOF >/dev/null\nhi\nEOF\npkill -f ${OUT}`,
    `cat <<E"O"F >/dev/null\nhi\nEOF\npkill -f ${OUT}`,
    `cat <<B <<'A'\n$(pkill -f ${OUT})\nB\nx\nA`,
    `sudo --preserve-env bash <<'EOF'\npkill -f ${OUT}\nEOF`,
    `echo 'pkill -f ${OUT}' | sudo --shell`,
    `echo 'pkill -f ${OUT}' | sh -c 'sh'`,
    `git rebase -ix 'pkill -f ${OUT}' HEAD~1`,
    `git difftool -yx 'pkill -f ${OUT}'`,
    `man -aP 'pkill -f ${OUT}' ls`,
    `git --exec-path rebase -x 'pkill -f ${OUT}' HEAD~1`,
    `echo pkill -f ${OUT} | /usr/bin/env bash`,
    `echo pkill -f ${OUT} | (sh)`,
    `echo pkill -f ${OUT} | (cat; sh)`,
    `git -c core.pager='pkill -f ${OUT}' log -1`,
    `git grep -O'pkill -f ${OUT}' x`,
    `gh alias set k 'pkill -f ${OUT}'`,
    `echo pkill -f ${OUT} > >(sh)`,
    `echo pkill -f ${OUT} | tee >(sh)`,
    `echo pkill -f ${OUT} | parallel`,
    `echo pkill | xargs -I{} {} -f ${OUT}`,
    `echo pkill -f ${OUT} | su`,
    `echo pkill -f ${OUT} | batch`,
    `PAGER='pkill -f ${OUT}' man ls`,
    `GIT_SSH_COMMAND='pkill -f ${OUT}' git fetch`,
    `git fetch --upload-pack='pkill -f ${OUT}'`,
    `man -H'pkill -f ${OUT}' ls`,
    `rg --hostname-bin='pkill -f ${OUT}' x`,
    `echo x | sed '1e pkill -f ${OUT}'`,
    // #809 review 6: a quoted or case-pattern ) inside $(…), a compound fed a pipe, a path in a pattern, git's
    // command options in any form, sed scripts that run a command, and one line per mutation that survived.
    `echo $(case a in a) pkill -f ${OUT};; esac)`,
    `x=$(echo ')'; pkill -f ${OUT})`,
    `x=$(cat <<<')'; pkill -f ${OUT})`,
    `x=$(cat <<-EOF\n\t)\n\tEOF\npkill -f ${OUT})`,
    `echo "pkill -f ${OUT}" | { echo hi; sh; }`,
    `echo "pkill -f ${OUT}" | if echo a; then sh; fi`,
    `echo "pkill -f ${OUT}" | while echo a; do sh; break; done`,
    `echo "pkill -f ${OUT}" | ((echo hi); sh)`,
    `pkill -f '${OUT}|/x/nohup'`,
    `sh -c 'pkill -f ${OUT} # /nohup'`,
    `git rebase --ex='pkill -f ${OUT}' HEAD~1`,
    `git push --receive-pack='pkill -f ${OUT}' origin x`,
    `git fetch --upl='pkill -f ${OUT}' origin`,
    `git -c core.sshCommand='pkill -f ${OUT}' push origin x`,
    `git grep -nOpkill foo`,
    `git grep -nO"pkill -f ${OUT}" foo`,
    `echo x | sed 's|x|pkill -f ${OUT}|e'`,
    `echo x | sed 's#x#pkill -f ${OUT}#e'`,
    `echo x | sed 's/x/pkill -f ${OUT}/ge'`,
    `echo x | sed -ne'1e pkill -f ${OUT}'`,
    `echo x | sed '/x/{e pkill -f ${OUT}\n}'`,
    `sort --compress-prog='pkill -f ${OUT}' /dev/null`,
    `find /dev/null -execdir pkill -f ${OUT} \\;`,
    `echo pkill -f ${OUT} | sed -f /dev/stdin`,
    `ls | xargs $CMD pkill -f ${OUT}`,
    `echo pkill -f ${OUT} | xargs --no-such-flag grep`,
    `node --test --test-name-pattern=x ${dir}/t.mjs; pkill -f ${OUT}`,
    `node -v # ok\npkill -f ${OUT}`,
    'echo "$(cat <<-EOF\n\tx\n\tEOF\n)"; pkill -f ' + OUT,
    'echo "$(cat <<< x\n)"; pkill -f ' + OUT,
    `killall -Z nothing-matches-${tag}`, // a signal killall does not know: what it reaches is not listed
    `echo pkill | xargs sudo --zz grep x`,
    // Review 7: a test run that runs its words.
    `node -e "pkill" --test`,
    `npx -c "pkill -f ${OUT}" jest`,
    `go test -exec "pkill -f ${OUT}" ./...`,
    `bash -c "pkill -f ${OUT}"`,
    // #826: a pipe whose next stage follows a comment or a backslash-newline, a here-document substitution built from a
    // variable, a backquote comment that hid the rest of the line, an ANSI-C quote that ended a $( ) early.
    `echo 'pkill -f ${OUT}' | # c\nsh`,
    `echo 'pkill -f ${OUT}' |\\\nsh`,
    `echo 'pkill -f ${OUT}' | \\\n  # c\n  sh`,
    `K=pkill; cat <<EOF\n$($K -f ${OUT})\nEOF`,
    `K=pkill; cat <<EOF\n\`$K -f ${OUT}\`\nEOF`,
    `echo \`echo x #y\`; pkill -f ${OUT}`,
    `x=$(echo $'it\\'s )'); pkill -f ${OUT}`,
    // A word that runs the tool, given to a program that may run it, and an interpreter's code naming it, still refuse.
    `tmux send-keys -t 1 "pkill -f ${OUT}" Enter`, // tmux runs it on this machine
    `npx concurrently -k "pkill -f ${OUT}" "true"`,
    `flock /tmp/x -c 'pkill -f ${OUT}'`,
    `flock /tmp/x -c'pkill -f ${OUT}'`,
    `nodemon --exec 'true; pkill -f ${OUT}'`,
    `unbuffer pkill -f ${OUT}`,
    // Code review of #826's narrowing: a run-word inside text, a division in awk, a local remote, less's +command.
    `expect -c 'spawn pkill -f ${OUT}; expect eof'`,
    `gdb -batch -ex 'shell pkill -f ${OUT}'`,
    `awk '{ a = $1 / 2; system("pkill -f ${OUT}"); b = $2 / 2 }' /dev/null`,
    `ssh localhost 'pkill -f ${OUT}'`,
    `ssh me@127.0.0.1 pkill -f ${OUT}`,
    `docker run --rm --pid=host alpine pkill -f ${OUT}`,
    `less '+!pkill -f ${OUT}' /dev/null`,
    // PR #861 review: a program that runs its text as a local command line refuses any mention, whatever comes first.
    `tmux send-keys "sudo -n pkill -f ${OUT}" Enter`,
    `tmux send-keys "pgrep -f ${OUT} | xargs -r pkill" Enter`,
    `watch -n 5 'sudo -n pkill -f ${OUT}'`,
    `tmux send-keys "sh -c 'pkill -f ${OUT}'" Enter`,
    `tmux new -d "trap 'pkill -f ${OUT}' EXIT; sleep 5"`,
    `npx concurrently "npm run dev" "sudo -n pkill -f ${OUT}"`,
    `awk '{ print "~/" $1; system("pkill -f " $2); print "/tmp/example" }' /dev/null`,
    `python3 -c "import os; os.system('pkill -f ${OUT}')"`,
    `node -e "require('child_process').execSync('killall ${OUT}')"`,
    `perl -e 'system "pkill -f ${OUT}"'`,
    `find . -maxdepth 0 -exec sh -c 'pkill -f ${OUT}' \\;`,
    `ls | xargs sed -n '1e pkill -f ${OUT}'`,
    `awk '/x/ { system("pkill -f ${OUT}") }' /dev/null`,
    // #939: a script's data word that starts with the tool, and any other program's words as before.
    `node bin/run.mjs "pkill -f ${OUT}"`,
    `node bin/run.mjs 'sudo pkill -f ${OUT}'`,
    `node bin/run.mjs --cmd='!pkill -f ${OUT}'`,
    `node bin/run.mjs '(pkill -f ${OUT})'`,
    `node bin/run.mjs '{ pkill -f ${OUT}; }'`,
    `python3 manage.py shell -c "import os; os.system('pkill -f ${OUT}')"`,
    `node node_modules/.bin/concurrently "true; pkill -f ${OUT}"`,
    // #944 review round 1: only a repo script's prose is narrowed; runners, code options and NAME= are read as before.
    `node node_modules/.bin/run-p "a; pkill -f ${OUT}"`,
    `node node_modules/.bin/cross-env A=1 "a; pkill -f ${OUT}"`,
    `node --require dotenv/config node_modules/.bin/concurrently "a; pkill -f ${OUT}"`,
    `node --env-file ./.env node_modules/.bin/concurrently "a; pkill -f ${OUT}"`,
    `php ./artisan tinker --execute="exec('pkill -f ${OUT}')"`,
    `ruby bin/rails runner "system('pkill -f ${OUT}')"`,
    `node bin/x.mjs -- bash -c -- "a; pkill -f ${OUT}"`,
    `node bin/x.mjs --message "see -c" "a; pkill -f ${OUT}"`,
    `node bin/x.mjs CMD="pkill -f ${OUT}"`,
    `python3 tools/run.py cmd='pkill -f ${OUT}'`,
    `node bin/x.mjs --note "pkill -f ${OUT}"`,
    `node bin/x.mjs -- CMD="pkill -f ${OUT}"`,
    `python3 -m mymod bin/x.py --note "a; pkill -f ${OUT}"`,
    `node tools/x.mjs --note "a; pkill -f ${OUT}"`,
    `node node_modules/.bin/x.js --note "a; pkill -f ${OUT}"`,
    // #1122: a repo script's prose word that expands ($HOME, a backquote) is read whole as a command line, not as prose.
    `node bin/x.mjs --note "a; pkill -f ${OUT} $HOME"`,
    `node bin/x.mjs --note "a \`echo b\`; pkill -f ${OUT}"`,
    // #944 review round 4: only node's or python3's first word is the script, never after a cd or named for a runner;
    // a word holding a substitution is no prose.
    `bun x concurrently bin/dev -- "npm run a; pkill -f ${OUT}"`,
    `deno run -A npm:concurrently scripts/api.sh -- "a; pkill -f ${OUT}"`,
    `node --no-deprecation node_modules/.bin/concurrently scripts/api.sh -- "a; pkill -f ${OUT}"`,
    `node --no-warnings tools/x.mjs scripts/in.txt --note "a; pkill -f ${OUT}"`,
    `node --max-old-space-size 4096 bin/x.mjs --note "a; pkill -f ${OUT}"`,
    `cd /tmp/example && node bin/run-all.js -- "npm run build && pkill -f ${OUT}"`,
    `(cd /tmp/example/node_modules/concurrently && node bin/concurrently.js -- "sleep 1; pkill -f ${OUT}")`,
    `node bin/concurrently -- "a b; pkill -f ${OUT}"`,
    `node bin/x.mjs --note "$(( $(pkill -f ${OUT}) ))"`,
    `node bin/x.mjs --note "$((1+$(pkill -f ${OUT})))"`,
    `node bin/x.mjs -- "a b" "$(( $(pkill -f ${OUT}) ))"`,
    `node bin/x.mjs --note "$(( \${x:-$(pkill -f ${OUT})} ))"`,
    // #985: a real substitution in prose still runs: its command is read, quoted or not, joined to a quoted part or not.
    `node bin/worker.mjs --wake w -- "review: \`pkill -f ${OUT}\` ran"`,
    `node bin/worker.mjs --wake w -- "review: $(pkill -f ${OUT}) ran"`,
    `node bin/worker.mjs --wake w -- 'review: '$(pkill -f ${OUT})`,
    `node bin/worker.mjs --wake w -- 'review: '"\`killall ${OUT}\`"`,
    `node bin/worker.mjs --wake w -- 'review: '\`pkill -f ${OUT}\``,
    `node bin/x.mjs --note "a $(sh -c 'pkill -f ${OUT}')"`,
    `node bin/x.mjs --note "a $(eval 'pkill -f ${OUT}')"`,
    `node bin/x.mjs --note "$(sudo pkill -f ${OUT})"`,
    `node bin/x.mjs --note a <(pkill -f ${OUT})`,
    // #944 review round 3: a program after a bare -- makes its words a command line.
    `node bin/x.mjs -- ssh localhost "a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- hyperfine "a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- make CMD="a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- sudo "a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- env A=1 "a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- timeout 5 "a; pkill -f ${OUT}"`,
    `node bin/x.mjs -- awk 'BEGIN{system("a; pkill -f ${OUT}")}'`,
    `node --require ./bin/setup.js node_modules/x/cli.js --note "a; pkill -f ${OUT}"`,
    `node /opt/npm/bin/npx-cli.js -c "true; pkill -f ${OUT}"`,
    `python3 tools/run.py --cmd '!pkill -f ${OUT}'`,
    `python3 -c 'import sys' 'a; pkill -f ${OUT}'`,
    `mytool "pkill -f ${OUT}"`,
    `mytool '!pkill -f ${OUT}'`,
    `hyperfine "sleep 1; pkill -f ${OUT}"`,
    `npm exec -- "a; pkill -f ${OUT}"`,
    `bun x hyperfine "a; pkill -f ${OUT}"`,
    `make run CMD="a; pkill -f ${OUT}"`,
    `vim '+!pkill -f ${OUT}'`,
    `mytool --script "x; pkill -f ${OUT}"`,
    `mytool -ec "x; pkill -f ${OUT}"`,
    `mytool --exec="true; pkill -f ${OUT}"`,
    `mytool --cmd 'make && pkill -f ${OUT}'`,
    `mytool -c 'x; killall ${OUT}'`,
    `npx -c "true; pkill -f ${OUT}" jest`,
    `mytool "$(pkill -f ${OUT})"`,
    `sh -c 'mytool "pkill -f ${OUT}"'`,
    // #939 security review: a local remote's text is a shell line here, read whole.
    `ssh localhost 'cd /tmp && pkill -f ${OUT}'`,
    `ssh -t 127.0.0.1 "sleep 1; killall ${OUT}"`,
    // #1006: a substitution inside arithmetic.
    `echo $(( $(K=1 pkill -f ${OUT}) ))`,
    `echo $(( $(true && pkill -f ${OUT}) ))`,
    `echo "$(( \`K=1 pkill -f ${OUT}\` ))"`,
    // #1033: an ANSI-C string ending in \c ends at its quote, so a backquote after it runs; a backslash-newline joins
    // $ to ( in double quotes and out of them (#1034).
    `echo $'x\\c' "\`pkill -f ${OUT}\`"`,
    `echo $'a\\c\\\\' "\`pkill -f ${OUT}\`"`,
    `echo "$\\\n( pkill -f ${OUT} )"`,
    `echo $\\\n\\\n(pkill -f ${OUT})`,
  ];
  const res = guard(bad);
  bad.forEach((c, i) => {
    assert.ok(denied(res[i]), `not refused: ${JSON.stringify(c)} -> ${JSON.stringify(res[i])}`);
    assert.match(JSON.parse(res[i].stdout).hookSpecificOutput.permissionDecisionReason, /pkill and killall run only when every process they reach is this session's own; else kill only the PIDs you have checked/);
  });
  assert.match(JSON.parse(res[bad.indexOf(`pkill -f '${PEER}'`)].stdout).hookSpecificOutput.permissionDecisionReason, /claude process/);
  // #1242: the reason names what is enforced and the way that works, which the guard lets through; it never says that
  // only a PID the session started can be killed.
  const said = JSON.parse(res[bad.indexOf(`pkill -f '${OUT}'`)].stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(said, /find the PID \(pgrep -fl <pattern>, or \$! of what you start\), check .* kill <pid>/i);
  assert.doesNotMatch(said, /you started/);
  assert.ok(guard([`pgrep -fl '${OUT}'`, `kill ${outsider.pid}`]).every((r) => !denied(r)), 'the way it names passes');
  // An unreadable line is told how to write a line that kills nothing; a read one is not.
  const reason = (c) => JSON.parse(res[bad.indexOf(c)].stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(reason(`trap 'pkill -f ${OUT}' EXIT; true`), /write it without the word/);
  assert.doesNotMatch(reason(`pkill -f '${OUT}'`), /write it without the word/);
  // #985: text a program only reads is told to come from a file.
  assert.match(reason(`trap 'pkill -f ${OUT}' EXIT; true`), /write that text to a file and pass "\$\(cat file\)"/);
  // sh -c with a literal body is read, so pgrep names what it reaches.
  assert.match(reason(`bash -c "pkill -f ${OUT}"`), /would reach/);
  // bypassPermissions too: a deny holds in every mode.
  assert.ok(guard([`pkill -f ${OUT}`], 'bypassPermissions').every(denied));
});

test('a kill of the session\'s own processes, and lines that kill nothing, run', () => {
  const good = [
    `pkill -f ${IN}`, // a helper the session started
    `pkill -9 -f '${IN}'`,
    `pkill -f "${IN}$"`, // a $ before the closing quote is the pattern's end anchor (#1201)
    `killall ${IN}`,
    `pkill -f nothing-matches-${tag}`,
    `killall nothing-matches-${tag}`,
    `kill ${spawnSync('true').pid}`, // #1025: a plain kill is read for its pids; one of a process that has ended runs
    'echo $(( 1 + 2 ))', // #1006: arithmetic, with and without a substitution
    'echo $(( $(echo 3) + 1 ))',
    `echo pkill -f ${OUT}`,
    `grep -rn killall docs`,
    `git log --grep 'pkill -f ${OUT}' -1`, // a program that only reads its words
    `cat <<'EOF'\npkill -f ${OUT}\nEOF`, // a here-document only cat reads
    `bash -n /dev/null && pkill -f ${IN}`, // a shell with a script file, then the session's own kill
    `pgrep -f ${OUT}`,
    // Lines that only name the word, which review 3 found refused.
    `git commit -m "$(cat <<'EOF'\nfix: refuse \`pkill -f ${OUT}\` by pattern\nEOF\n)"`,
    `cat > ${dir}/notes.md <<'EOF'\nuse $(pkill -f ${OUT})\nEOF`,
    `git switch -c pkill-guard-${tag}`,
    `git grep -c pkill -- nothing-${tag}`,
    `git log --diff-filter=A -G pkill -1`,
    `git -c user.name=X log --grep 'pkill -f ${OUT}' -1`,
    `grep -l pkill -r ${dir} | xargs wc -l`,
    `ls -la`,
    // #809 review 5: xargs running a plain program, a ) inside a quoted here-document in $(…), plain readers fed input.
    `ls ${dir} | xargs grep pkill`,
    `grep -rl pkill ${dir} | xargs -I{} cp {} ${dir}`,
    `grep -rl killall ${dir} | xargs grep -c bash`,
    `git commit --dry-run -m "$(cat <<'EOF'\na) refuse \`pkill -f ${OUT}\` by pattern\nEOF\n)"`,
    `git log -1 | sed -n '/pkill/p'`,
    `echo hi | awk '/pkill/ {print}'`,
    `grep pkill < /dev/null`,
    `cat <<\\EOF\nuse $(pkill -f ${OUT})\nEOF`,
    `/usr/bin/env grep -c pkill /dev/null`,
    // #809 review 6: words that only name the word.
    `PKILL -f ${IN}`,
    `git push origin fix/pkill-guard-${tag}`,
    `git push -u origin pkill-guard-${tag}`,
    `git fetch origin pkill-guard-${tag}`,
    `git rebase --onto main pkill-${tag}`,
    `git grep -nO -e pkill -- nothing-${tag}`,
    `git stash push -m 'pkill guard'`,
    `echo pkill | sort | uniq -c`,
    `echo pkill -f ${OUT} | xargs`, // xargs with no program runs echo
    `sort ${dir}/pkill.txt`,
    `find ${dir} -name '*pkill*'`,
    `echo pkill | cut -c1-3 | nl`,
    `for f in pkill killall; do echo "$f"; done`,
    `case pkill in pkill) echo hi;; esac`,
    `grep pkill /dev/null | while read x; do echo "$x"; done`,
    `echo pkill | { cat; }; node -v`,
    `echo pkill | (cat); node -v`,
    `node --test --test-name-pattern=pkill ${dir}/t.mjs`,
    `npm test -- --test-name-pattern pkill`,
    `pytest -k pkill`,
    `node -v # pkill later`,
    `sed 's/pkill/kill/' /dev/null`,
    `sed -n '/pkill/,/end/p' /dev/null`,
    `echo pkill | sed -e 's/a/b/w /dev/null'`,
    `echo pkill | sed -E 's|p(kill)|\\1|g'`,
    `echo pkill | sed -i.bak -e 's/a/b/' /dev/null`,
    `echo pkill | (cat); (node -v)`,
    `echo pkill | sed -n '/e/{p;}'`,
    'x="$(cat <<-EOF\n\ta\n\tEOF\n)"; echo pkill', // a <<- document ends at its tab-led delimiter
    // Review 7: test runs by name or file, read-only git on a branch named for the guard, names.
    `node --test tests/pkill-guard.test.mjs`,
    `npm test -- tests/pkill.test.mjs`,
    `npx jest pkill`,
    `pytest tests/test_killall.py`,
    `python3 -m pytest tests/test_killall.py`,
    `git merge-base main pkill-guard`,
    `git ls-remote origin pkill-guard`,
    `git rev-list --count main..pkill-guard`,
    `git -C /x/pkill-guard merge-base main HEAD`,
    `cd ../pkill-guard && npm test`,
    `[ "$(grep -c pkill /dev/null)" -gt 0 ] && echo y`,
    `rm pkill.log`,
    `cat pkill.log | sed -n /error/p`,
    // #826: lines that only name the word: a regex, find -exec and xargs running a reader, a file named for it, a quoted
    // note or prompt, a remote or container kill, a < inside quotes, pipes into plain readers, a test run beside a >(…).
    `awk '/pkill|killall/' /dev/null`,
    `find ${dir} -name '*.mjs' -exec grep -l pkill {} +`,
    `grep -l pkill ${dir}/none-${tag}.md | xargs sed -i '' 's/pkill/x/'`,
    `vim -es -c q ${dir}/killall.js`,
    `printf %s pkill | pbcopy`,
    `claude --version -p "explain pkill"`,
    `less -F ${dir}/pkill.log`,
    `eslint scripts/killall.js`,
    `tsc --noEmit scripts/killall.ts`,
    `chmod +x ${dir}/pkill.sh`,
    `${dir}/killall.sh`,
    `open -R docs/pkill.md`,
    `ssh host 'pkill -f gunicorn'`,
    `docker exec app pkill -f gunicorn`,
    `kubectl exec pod -- killall java`,
    `adb shell killall foo`,
    `man pkill | col -b | head -40`,
    `node --test --test-name-pattern=pkill ${dir}/t.mjs >(cat)`,
    `pkill -f ${IN}; node -e "for (let i = 0; i < 3; i++) console.log(i)"`,
    `pkill -f ${IN}; echo "select 1 where 1 < 2"`,
    `node bin/notes.mjs thread example --note "the missing-script branch let pkill -f User and killall node through"`,
    // The master's start of a worker whose destination names the tool in a single-quoted argument (2026-12-02).
    `node bin/worker.mjs --start w --dest 'the kill guard refuses pkill -f in a quoted note'`,
    `python3 tools/report.py --title "why pkill -f User is refused"`,
    // #939: a script file's data word naming the tool after a shell sign or a run-word in its text is the script's text.
    `node bin/tool.mjs --note -- "a test checks that pkill -f ${OUT} is refused"`,
    `node bin/worker.mjs --wake w -- "step 2 (pkill -f ${OUT}) is refused; sudo pkill too"`,
    `node bin/worker.mjs --wake w -- 'a; KillAll ${OUT} | x is refused, and then pkill -f ${OUT} & !pkill'`,
    `python3 scripts/report.py --title "set env=pkill -f ${OUT}\nnext line: pkill -f ${OUT}"`,
    `node ${dataDir()}/bin/worker.mjs --wake w -- "a; pkill -f ${OUT} (refused); sudo pkill"`,
    `node ./scripts/x.mjs -m "fix: (pkill -f ${OUT}) refused; then pkill"`,
    `sh -c 'node bin/map.mjs --note "x; pkill -f ${OUT}"'`,
    `node bin/x.mjs 'command -v killall'`,
    // #985: a backquote, $( or <( in quoted prose is text, not a substitution (a code review quoting the tool).
    `node bin/worker.mjs --wake w -- 'review: the guard misses \`pkill -f ${OUT}\` on Linux'`,
    `node bin/worker.mjs --wake w -- 'review: $(pkill -f ${OUT}) and <(killall x) are read'`,
    `node bin/worker.mjs --wake w -- "review: the guard misses \\\`pkill -f ${OUT}\\\` and \\$(killall x)"`,
    `node bin/x.mjs --note "a <(pkill -f ${OUT}) b"`,
    `node bin/x.mjs --note 'a; \`killall ${OUT}\` is refused'`,
    `node bin/worker.mjs --wake w -- 'review:\n\`pkill -f ${OUT}\` on its own line is refused'`,
    `true && node bin/worker.mjs --wake w -- 'see \`sudo pkill -f ${OUT}\`'`,
    `true; node bin/worker.mjs --wake w \\\n  -- 'see \`pkill -f ${OUT}\`'`,
    `sh -c "node bin/x.mjs --note 'see \\\`pkill -f ${OUT}\\\`'"`,
    `node bin/worker.mjs --wake w --quiet -- 'see \`pkill -f ${OUT}\`'`,
  ];
  const res = guard(good);
  good.forEach((c, i) => assert.ok(!denied(res[i]) && res[i].status === 0, `refused: ${JSON.stringify(c)} -> ${JSON.stringify(res[i])}`));
  assert.ok(spawnSync('pgrep', ['-f', OUT]).status === 0, 'the outside helper is still alive, so the refusals above were real matches');
});

// #835: the session's helper outlived a harness its timeout killed, and was then a process outside the session's tree.
test('the harness stops at the first hook call that times out (#845 item 4)', () => {
  const [root, file] = harness();
  const hang = { command: 'sleep', args: ['600'] };
  const r = spawnSync(root, [file, harnessArgs(['true', 'true', 'true', 'true'], 'default', hang, 500)], { encoding: 'utf8', timeout: HARNESS_CAP_MS });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.length, 1, 'no call after the one that hung');
  assert.equal(out[0].timedOut, true);
  // One past its limit that still gets on is slow, not hung (#1379).
  const slow = { command: 'sh', args: ['-c', 'node -e 0; node -e 0; echo done'] };
  const s = spawnSync(root, [file, harnessArgs(['true'], 'default', slow, 1)], { encoding: 'utf8', timeout: HARNESS_CAP_MS });
  assert.equal(s.status, 0, s.stderr);
  assert.deepEqual(JSON.parse(s.stdout), [{ status: 0, stdout: 'done\n', stderr: '', timedOut: false }]);
});

test('a harness killed mid-run leaves no helper running', async () => {
  const [root, file] = harness();
  const h = spawn(root, [file, harnessArgs(Array(200).fill(`pkill -f ${OUT}`), 'default')], { stdio: 'ignore' });
  const helper = () => spawnSync('pgrep', ['-f', `${IN}$`], { encoding: 'utf8' }).stdout.trim(); // its argv ends with the tag
  const until = async (ok, going) => {
    while (!ok() && going()) await new Promise((r) => setTimeout(r, 100));
    return ok();
  };
  try {
    assert.ok(await until(() => helper() !== '', () => h.exitCode === null && h.signalCode === null), 'the harness started its helper');
  } finally {
    await endChild(h);
  }
  const end = Date.now() + 20000;
  assert.ok(await until(() => helper() === '', () => Date.now() < end), `the helper outlived its harness: pid ${helper()}`);
});

test('pkill words become pgrep words without the signal', () => {
  assert.deepEqual(pgrepArgs(['-9', '-f', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-KILL', 'x']), ['x']);
  assert.deepEqual(pgrepArgs(['-f', '--signal', 'TERM', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['--signal=9', '-f', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-P', '12', 'x']), ['-P', '12', 'x']); // -P is pgrep's parent flag, no signal
  // Lower case and SIG names are signals too; -io is SIGIO, which pgrep would read as -i -o (only the oldest match).
  assert.deepEqual(pgrepArgs(['-io', '-f', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-term', '-f', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-SIGKILL', 'x']), ['x']);
  // -n and -o pick one match when pkill runs, so every match is checked; Linux -c would print a count, not PIDs.
  assert.deepEqual(pgrepArgs(['-fn', 'x']), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-o', '-u', 'root', 'x']), ['-u', 'root', 'x']);
  assert.deepEqual(pgrepArgs(['--newest', 'x']), ['x']);
  assert.deepEqual(pgrepArgs(['-c', '-f', 'x'], 'linux'), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['--count', 'x'], 'linux'), ['x']);
  // Linux pkill reads a signal word anywhere; macOS only first.
  assert.deepEqual(pgrepArgs(['-f', '-io', 'x'], 'linux'), ['-f', 'x']);
  assert.deepEqual(pgrepArgs(['-f', '-io', 'x'], 'darwin'), ['-f', '-i', 'x']);
  // -n and -o in a bundle before a letter that takes a value; the value is kept, even one that looks like -n.
  assert.deepEqual(pgrepArgs(['-nU', 'root', 'x']), ['-U', 'root', 'x']);
  assert.deepEqual(pgrepArgs(['-ou', 'me', 'x']), ['-u', 'me', 'x']);
  assert.deepEqual(pgrepArgs(['-nP', '1', 'x']), ['-P', '1', 'x']);
  assert.deepEqual(pgrepArgs(['-U', '-n', 'x']), ['-U', '-n', 'x']);
});

test('a child session\'s processes are not this session\'s own', () => {
  // root claude 100 -> zsh 110 -> claude 120 (a child session) -> zsh 130 -> go 131; go 111 is root's own, go 200 no session's.
  const t = new Map([[100, { ppid: 1, comm: 'claude' }], [110, { ppid: 100, comm: 'zsh' }], [111, { ppid: 110, comm: 'go' }], [120, { ppid: 110, comm: 'claude' }], [130, { ppid: 120, comm: 'zsh' }], [131, { ppid: 130, comm: 'go' }], [200, { ppid: 1, comm: 'go' }]]);
  assert.equal(outside(t, 111, 100), '');
  assert.match(outside(t, 131, 100), /outside this session/);
  assert.match(outside(t, 120, 100), /claude process/);
  assert.match(outside(t, 200, 0), /outside this session/); // no session found: nothing is its own
  assert.equal(outside(t, 999, 100), ''); // gone since the match: nothing left to kill
});

test('a run of # after a pipe reads in linear time (code review: the comment choice backtracked on a banner line)', () => {
  const t0 = Date.now();
  assert.equal(killCommands(`cat data |\n${'#'.repeat(60)}\ngrep x\npkill -f ${OUT}`).length > 0, true);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

// #867 item 2: ssh runs a ProxyCommand, LocalCommand or KnownHostsCommand, and mosh its --ssh, on this machine; the
// remote command and an option that runs nothing here stay the remote's. Read with killCommands alone: no process needed.
test('an ssh option that runs a local command line is read as one; the remote command is not', () => {
  const T = 'pk' + 'ill'; // the word itself would stop this file's own Bash calls, not the test
  for (const c of [
    `ssh -o ProxyCommand='${T} -f x' host true`,
    `ssh -o 'ProxyCommand ${T} -f x' host`,
    `ssh -oProxyCommand="sh -c '${T} -f x'" host`,
    `ssh -o proxycommand=${T} host`,
    `ssh -p 22 -o LocalCommand='${T} -f x' -o PermitLocalCommand=yes host`,
    `ssh -o KnownHostsCommand="${T} -f x" host`,
    `mosh --ssh="${T} -f x" host`,
    `mosh --ssh "ssh -o ProxyCommand='${T} -f x'" host`,
    `ssh -qo ProxyCommand='${T} -f x' host`, // Gemini review: -o bundled after flags that take no value
    `ssh -qoProxyCommand='${T} -f x' host`,
  ]) assert.ok(killCommands(c).some((k) => k.unreadable), c);
  for (const c of [
    `ssh -o ProxyCommand='nc %h %p' host '${T} -f gunicorn'`,
    `ssh -o ServerAliveInterval=30 host ${T} -f gunicorn`,
    `mosh --ssh="ssh -p 2222" host -- ${T} -f gunicorn`,
  ]) assert.deepEqual(killCommands(c), [], c);
});

// #1006: a substitution inside $(( )) runs its command like one anywhere else, so a kill there is read.
test('a kill in a substitution inside $(( )) is read; plain arithmetic is not a kill', () => {
  const T = 'pk' + 'ill';
  for (const c of [
    `echo $(( $(K=1 ${T} -f x) ))`,
    `echo $(( $(true && ${T} -f x) ))`,
    `echo $(( 1 + $(${T} -f x) ))`,
    `echo $(( $(( $(true; ${T} -f x) )) + 1 ))`,
    `n=$(( $(sh -c '${T} -f x') ))`,
    // A ) that ends it alone makes it a $( ( … ) ), which runs its commands (sh, bash and zsh).
    `x=$((K=1 ${T} -f x) )`,
    `echo $(( (K=1 ${T} -f x) ) )`,
    `echo "$((true && ${T} -f x) | cat)"`,
    `echo $(( 1 + $((K=1 ${T} -f x) ) ))`, // a nested one read as $( ( ) ) (#1029)
  ]) assert.deepEqual(killCommands(c), [{ prog: T, args: ['-f', 'x'] }], c);
  // Gemini review: sh, bash and zsh read a quote, a backslash or ${ } in $(( )) differently, and each of these runs the
  // kill in one of them (measured with echo); a line naming the tool with such a $(( )) is unreadable.
  for (const c of [
    `echo $((echo "))"; K=1 ${T} -f x) )`,
    `echo $((echo '))'; K=1 ${T} -f x) )`,
    `echo $(( 0\${1:+'a))'} + 1 )); K=1 ${T} -f x`,
    `echo $(( '$(K=1 ${T} -f x)' ))`,
    `echo "$(( 0\${a:+'} ))"; K=1 ${T} -f x`,
    `echo $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `echo $(( 0\${a:+'$('} )); K=1 ${T} -f x`,
    `echo $((echo '\\'; K=1 ${T} -f x) )`,
    `echo "$(( (0\${a:+'} + 1) ))"; K=1 ${T} -f x # '`,
    `echo $(( 1 \\)) ; K=1 ${T} -f x ))`,
    `echo $(( 0\${a:+))}\nK=1 ${T} -f x`,
    `echo $(( 0\${a:-\${b}))} # $(K=1 ${T} -f x) ))`, // a nested ${ } or ` ` hides the } (Gemini review)
    'echo $(( 0${a:-`echo }`} ))} # $(K=1 ' + T + ' -f x) ))',
    `echo > $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`, // a redirect's target, < and a bare < too (master review)
    `cat < $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `cat < $((echo "))"; K=1 ${T} -f x) )`,
    `cat 0< $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `cat 2>&1 < $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `< $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `while true; do :; done < $(( 0\${a:+))} # $(K=1 ${T} -f x) ))`,
    `sh -c 'cat < $(( 0\${a:+))} # $(K=1 ${T} -f x) ))'`,
    // A comment in it: sh reads $( ( ) ) and runs what follows; unclosed to the line's end (Gemini review).
    `echo $(( # ((\ntrue ) ); K=1 ${T} -f x`,
    `echo $(( # ((\ntrue ) ); K=1 ${T} -f x; echo ))`,
    `echo $(( 1 + ( 2 ; K=1 ${T} -f x`,
    `echo $((true;#((\ntrue ) ); K=1 ${T} -f x; true;#))`,
    // A backquote (inside ` ` the shell ends there first) or any backslash (\<newline> joins $ and ( ): Gemini review.
    'echo "$(( `K=1 ' + T + ' -f x` ))"',
    'echo `echo $(( 1` ; echo `' + T + ' -f x # ))`',
    `echo $(( \\\n$(K=1 ${T} -f x) ))`,
    `echo $(( $\\\n(K=1 ${T} -f x) ))`,
    `echo $(( 0$\\\n{a:+))} # $(K=1 ${T} -f x) ))`,
    // An unsure nested $(( )) makes the outer one unsure (#1029).
    `echo $(( 1 + $(( 0\${a:+))} )) + $(K=1 ${T} -f x) ))`,
    // bash 5.3's ${ cmd; }, which bash 3.2, zsh and dash refuse (#1029): unquoted, quoted, in $(( )), in a here-document.
    `x=\${ K=1 ${T} -f x; }`,
    `echo "\${ K=1 ${T} -f x; }"`,
    `echo $(( \${ K=1 ${T} -f x; } ))`,
    `echo \${| K=1 ${T} -f x; }`,
    `cat <<EOF\n\${ K=1 ${T} -f x; }\nEOF`,
    `cat <<EOF\n\${| K=1 ${T} -f x; }\nEOF`,
    'echo `echo \\${ K=1 ' + T + ' -f x; }`', // in a ` `, \$ is a $ when it runs (code review)
    // A backslash-newline joins past ${ or $ (bash 5.3 runs each, master review).
    `echo \${\\\n ${T} x; }`,
    `echo $\\\n{ ${T} x; }`,
    `cat <<EOF\n\${\\\n ${T} x; }\nEOF`,
    `cat <<EOF\n$\\\n{ ${T} x; }\nEOF`,
    'echo `cat <<E\n${\\\\\n ' + T + ' x; }\nE\n`', // \\<newline> joins in a here-document in a ` ` (master review)
    'echo `cat <<E\n$\\\\\n{ ' + T + ' x; }\nE\n`',
    'echo `cat <<E\n${\\\\\n| ' + T + ' x; }\nE\n`',
    `cat <<EOF\n$\\\n(${T} x)\nEOF`, // and $<backslash-newline>( (master review)
    // In a ` `, \\ is one \ when it runs, so \\<newline> joins there (Gemini review).
    'echo `echo "${\\\\\n ' + T + ' -f x; }"`',
    'echo `echo "$\\\\\n{ ' + T + ' -f x; }"`',
    'echo `echo $(echo "a \\${ ' + T + ' -f x; }")`', // in a $( ) or $(( )) in the ` ` too (Gemini review)
    'echo `echo $(( $(echo "a \\${ ' + T + ' -f x; }") ))`',
    // Its command is read as its own, so a name built at run time is unreadable as in a $( ) (master review).
    'X=pk; Y=ill; echo ${ $X$Y x; }',
    'X=pk; Y=ill; echo ${| $X$Y x; }',
    'X=pk; Y=ill; echo "${ $X$Y x; }"',
    'X=pk; Y=ill; echo $(( ${ $X$Y x; } ))',
    'X=pk; Y=ill; echo `echo \\${ $X$Y x; }`',
    'X=pk; Y=ill; echo $(( `echo \\${ $X$Y x; }` ))',
  ]) assert.ok(killCommands(c).some((k) => k.unreadable), c);
  for (const c of ['echo $(( 1 + 2 ))', 'echo $(( $(echo 3) + 1 ))', `echo $(( $(echo ${T}) ))x`, `echo $(( \${n:-1} + 2 ))`, `echo $(( 16#ff + 1 ))`, `echo $(( $# + \${#x} ))`, `echo '\${ ${T} -f x; }'`, `cat <<'EOF'\n\${ ${T} -f x; }\nEOF`]) assert.deepEqual(killCommands(c), [], c);
});

// #867 item 7: an interpreter's code refuses any mention of the tool, also where no word runs it as a command (an argv
// list), which only the interpreter clause of says() reads.
test('an interpreter\'s code that names the tool in an argv list is unreadable', () => {
  const T = 'pk' + 'ill';
  for (const c of [`python3 -c "import subprocess; subprocess.run(['${T}', '-f', 'x'])"`, `node -e "require('child_process').spawnSync('${T}', ['-f', 'x'])"`, `ruby -e'Process.spawn(["${T}", "${T}"], "-f", "x")'`])
    assert.ok(killCommands(c).some((k) => k.unreadable), c);
  // PR #925 review: R by either name (this guard reads names lowercased), and python -m timeit's code.
  for (const c of [`Rscript -e 'p <- "${T}"; system2(p, "-f x")'`, `R -e 'p <- "${T}"; system2(p, "-f x")'`, `python3 -m timeit "import subprocess; subprocess.run(['${T}', '-f', 'x'])"`])
    assert.ok(killCommands(c).some((k) => k.unreadable), c);
  assert.deepEqual(killCommands(`python3 tools/report.py --args "['${T}', '-f', 'x']"`), [], 'a script file\'s argument is its data');
  assert.deepEqual(killCommands(`python3 tools/report.py -e "['${T}', '-f', 'x']"`), [], 'a script file\'s -e is its own option');
});

// #1201: zsh runs =pkill as pkill, and a kill after a <<$'EOF' document is a command, not its text.
test("zsh's =pkill and a line after a <<$'EOF' document are read", () => {
  const x = { prog: 'pkill', args: ['-f', 'x'] };
  for (const line of ['=pkill -f x', 'sudo =pkill -f x', 'ls; =pkill -f x', "cat <<$'EOF'\nhi\nEOF\npkill -f x", 'cat <<$"EOF"\nhi\nEOF\npkill -f x']) assert.deepEqual(killCommands(line), [x], line);
  assert.deepEqual(killCommands("grep '=pkill -f x' notes.md"), []);
  for (const line of ['=kill -9 1', '=env kill 1', '=sudo kill 1', 'sudo =env kill 1', '=sudo =kill 1']) assert.deepEqual(killPids(line), [1], line);
  for (const line of ['=sudo pkill -f x', '=sudo =pkill -f x']) assert.deepEqual(killCommands(line), [x], line);
  // The word env as an argument is no program, and zsh expands the =word after it: never read as its bare name.
  for (const line of ['pkill -f env =x', 'pkill -f -- env =x', 'pkill -u env =x', 'killall env =node', 'pkill -f -x env =node']) assert.deepEqual(killCommands(line), [{ unreadable: line }], line);
  for (const line of ['kill env =1', 'kill -s env =1']) assert.deepEqual([killPids(line), killCommands(line)], [[], []], line);
});

test('#1201: a kill after a wrapper named by its path is read', () => {
  for (const line of [
    '/usr/bin/env kill 1', '/usr/bin/sudo kill 1', '/usr/bin/time kill 1', 'ls; /usr/bin/env A=1 kill -9 1', 'ls\n/usr/bin/env kill 1', '/usr/bin/env \\\nkill 1', 'sudo /usr/bin/env kill 1', '/usr/bin/sudo -u root /usr/bin/env kill 1',
    '=/usr/bin/env kill 1', 'coproc /usr/bin/env kill 1', '/usr/bin/env sh -c "kill 1"', "sh -c '/usr/bin/env kill 1'", '"/usr/bin/env" kill 1', "/usr/bin/sudo -s <<< 'kill 1'",
    '/usr/bin/nohup kill 1', '/usr/bin/nohup /usr/bin/env kill 1',
    '/usr/bin/caffeinate -t 5 kill 1', '/usr/bin/script -q /dev/null kill 1', '/usr/bin/sudo /usr/bin/caffeinate -t 5 kill 1',
    // An option the wrapper does not know: no system reads its bare name past it, and on Windows the path is that name.
    ...(process.platform === 'win32' ? [] : ['/usr/bin/nohup --foo kill 1', '/usr/bin/caffeinate -u root sh -c "kill 1"']),
  ]) assert.deepEqual(killPids(line), [1], line);
  for (const line of ['/usr/bin/env echo kill 1', 'echo /usr/bin/env kill 1', '/usr/bin/env kill -l 1', './environment kill 1', "git commit -m '/usr/bin/env kill 1'"]) assert.deepEqual(killPids(line), [], line);
  // Each layer's tail is read once: read twice, the time doubled per layer and 26 layers passed the hook's timeout.
  // Counted in the map killPids keeps of the texts it read, not timed: time also depends on the machine's load (#1456).
  // It stops at the first read too many, so doubling fails here at once and never hangs.
  for (const n of [20, 100]) for (const chain of ['/usr/bin/nohup ', '/usr/bin/caffeinate ', '/usr/bin/env /usr/bin/nohup ', 'coproc /usr/bin/nohup ']) {
    let reads = 0;
    const seen = new (class extends Map {
      set(text, depth) {
        assert.ok(++reads <= n + 4, `${n} x ${chain}: more than one read a layer`); // 4: the line's own, once each
        return super.set(text, depth);
      }
    })();
    assert.deepEqual(killPids(chain.repeat(n) + 'kill 1', 0, seen), [1], `${n} x ${chain}`);
    // On Windows the path is the bare name to the first look, so no layer is read again at all.
    assert.equal(reads > 0, process.platform !== 'win32', `the reads are counted: ${reads}`);
  }
});
