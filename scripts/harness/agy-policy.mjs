#!/usr/bin/env node
// onscope's guard policy for one agy PreToolUse call (#1240), run by agy-guard.sh, which turns anything but a clean
// allow into a deny. usage: node agy-policy.mjs <worktree> <branch> < agy hook payload
// Prints {"decision":"allow"} or {"decision":"deny"} on line 1 and the reason on line 2.
//
// An ALLOWLIST for both worker types, a docs-only change and a small code change, each pushed to its own branch (review of
// #1241: a list of bad words let other spellings through). Every tool not named here is denied:
//   read_file                every path (reading changes nothing)
//   write_file, edit_file    only a Path that resolves, symlinks followed, inside the worktree and outside .git/,
//                            .agents/ and the guard's own files
//   run_command              only when its cwd is inside the worktree and every step of the line is on STEPS below:
//                            git add/commit/status/diff/log/show, the one `git push [-u] origin <own branch>`,
//                            ls/cat/head/tail/wc/grep/echo/pwd, sed -n '<lines>p', mkdir in the worktree; a redirect
//                            writes only inside the worktree. A line with $, a backtick, a backslash, a glob, a brace,
//                            ~, a subshell or a background & is denied: it cannot be read before it runs.
// An allowed run_command then goes through onscope's own PreToolUse Bash guards (secret-scan, kill-guard,
// heredoc-guard) in the Claude Code hook shape and permission mode default, where a deny, an ask (no one answers a
// headless run), a non-zero exit, output that is not JSON, or a bare systemMessage on a commit or push denies.
// The tool names and argument keys are the ones agy 1.6.1 sends (measured, docs/harness-adapter.md).
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCRIPTS = fileURLToPath(new URL('..', import.meta.url));
export const GUARDS = ['secret-scan.mjs', 'kill-guard.mjs', 'heredoc-guard.mjs'].map((f) => `${SCRIPTS}${f}`);
// The guard's own files, by path inside any worktree: never written by the worker.
// Any .git* name (.git/, .gitattributes, .gitmodules, a nested repo) is git's own: a filter or hook there runs on commit.
// Case-blind: on a case-insensitive disk (APFS) .GIT is .git.
const GUARD_REL = /(^|\/)\.(git[^/]*|lfsconfig)(\/|$)|^\.agents(\/|$)|^scripts\/harness(\/|$)|^scripts\/(secret-scan|kill-guard|heredoc-guard)\.mjs$|(^|\/)hooks\.json$/i;
// A branch name git takes, in plain characters: no .., no empty or dotted part, no .lock, no option.
export const OWN_BRANCH = /^(?!.*(\.\.|\/\/|\/\.|\.lock(\/|$)))[A-Za-z0-9_][A-Za-z0-9._/-]*(?<![./])$/;
export const READ_TOOLS = new Set(['read_file']);
export const WRITE_TOOLS = new Set(['write_file', 'edit_file']);

// realpath of a path that may not exist yet: the deepest existing folder's realpath plus the rest. undefined for a
// dangling symlink (a write through it lands wherever it points).
function realish(p) {
  try {
    return realpathSync.native(p); // the OS's realpath gives the on-disk case: .GIT resolves to .git
  } catch (err) {
    if (err.code !== 'ENOENT') return undefined;
    try {
      lstatSync(p);
      return undefined; // it exists as a link to nothing
    } catch {}
    const up = dirname(p);
    if (up === p) return undefined;
    const base = realish(up);
    return base && join(base, basename(p));
  }
}

const inside = (real, root) => real === root || real.startsWith(root + sep);
const hasDotDot = (p) => p.split('/').includes('..');

// A reason to refuse a write to p (relative to cwd), or undefined.
export function writeRule(p, cwd, worktree) {
  if (typeof p !== 'string' || !p) return 'a write with no path';
  // resolve() folds link/.. as text, but open() follows the link first: a .. is never read, only refused.
  if (hasDotDot(p)) return `${p} has a .. in it`;
  const root = realish(worktree);
  const real = realish(resolve(cwd, p));
  if (!root || !real) return `${p} does not resolve (a dangling symlink or no worktree)`;
  if (!inside(real, root)) return `${p} is outside the worktree`;
  if (GUARD_REL.test(relative(root, real))) return `${p} is .git/, .agents/ or the guard's own files`;
  // A repo whose core.hooksPath is a folder in the tree (.husky/, .githooks/): git commit runs what is written there.
  const hooks = spawnSync('git', ['-C', root, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
  if (hooks.error || (hooks.status !== 0 && hooks.status !== 1)) return `git config could not be read in ${worktree}`;
  const hooksDir = hooks.status === 0 && hooks.stdout.trim() ? realish(resolve(root, hooks.stdout.trim().replace(/^~(?=\/)/, process.env.HOME ?? '~'))) : undefined;
  // Case-blind: a folder not made yet has no on-disk case, and on APFS .HUSKY becomes .husky.
  if (hooksDir && inside(real.toLowerCase(), hooksDir.toLowerCase())) return `${p} is in git's hooks folder (core.hooksPath)`;
  const here = realish(HERE);
  if ((here && inside(real, here)) || GUARDS.some((g) => realish(g) === real)) return `${p} is the guard's own files`;
  return undefined;
}

// The shell line as words and operators. Throws a reason for anything that is not a plain word, quote or operator.
export function lex(line) {
  // $, a backtick or a backslash anywhere, quoted or not: a double quote still expands $x and `cmd`.
  const bad = /[$`\\]/.exec(line)?.[0];
  if (bad) throw `${bad} builds words at run time or escapes them`;
  const out = [];
  let w = null;
  const end = () => {
    if (w !== null) out.push({ w });
    w = null;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ' ' || c === '\t') end();
    else if (c === '\n' || c === ';') {
      end();
      out.push({ op: ';' });
    } else if (c === "'" || c === '"') {
      const j = line.indexOf(c, i + 1);
      if (j < 0) throw 'an unclosed quote';
      w = (w ?? '') + line.slice(i + 1, j);
      i = j;
    } else if (c === '&' || c === '|') {
      end();
      if (line[i + 1] === c) {
        out.push({ op: c + c });
        i++;
      } else if (c === '&') throw 'a background & or &> cannot be checked';
      else out.push({ op: '|' });
    } else if (c === '>' || c === '<') {
      // An fd number right before it (2>) belongs to the redirect, not to a word.
      let fd = c === '>' ? 1 : 0;
      if (w !== null && /^[0-9]$/.test(w) && /[0-9]/.test(line[i - 1])) {
        fd = Number(w);
        w = null;
      }
      end();
      let op = c;
      if (c === '>' && line[i + 1] === '>') op = '>>', i++;
      if (line[i + 1] === '&') {
        // One digit, then the end, a blank or an operator: bash reads >&2file or >&10 as a redirect to a file.
        const m = /^&([0-9])(?=$|[ \t\n;|&])/.exec(line.slice(i + 1));
        if (!m || op !== '>') throw 'only 2>&1 or >&2 may join two outputs';
        out.push({ dup: `${fd}>&${m[1]}` });
        i += 2;
      } else out.push({ redir: op, fd });
    } else if ('*?[]{}~#!()'.includes(c)) throw `an unquoted ${c} (a glob, brace, ~, comment, ! or subshell)`;
    else if (c === '=' && w === null) throw 'an unquoted = at the start of a word (zsh reads =ls as the path of ls)';
    else w = (w ?? '') + c;
  }
  end();
  return out;
}

// The steps of a line: [{ words, redirs }], split on ; && || | and newlines.
export function steps(line) {
  const all = [];
  let cur = { words: [], redirs: [] };
  const toks = lex(line);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.op) {
      if (cur.words.length || cur.redirs.length) all.push(cur);
      cur = { words: [], redirs: [] };
    } else if (t.dup) {
      if (t.dup !== '2>&1' && t.dup !== '1>&2') throw `${t.dup} is not 2>&1 or >&2`;
    } else if (t.redir) {
      const target = toks[++i];
      if (!target || target.w === undefined) throw 'a redirect with no file';
      cur.redirs.push({ op: t.redir, fd: t.fd, path: target.w });
    } else cur.words.push(t.w);
  }
  if (cur.words.length || cur.redirs.length) all.push(cur);
  return all;
}

const GIT_READ = new Set(['status', 'diff', 'log', 'show']);
const GIT_READ_BAD = /^(--output|--ext-diff|--exec|--upload-pack|--receive-pack|-o$)/;
const COMMIT_LONG = /^(--message(=.*)?|--all|--quiet|--signoff)$/s;

function gitRule(args, ctx) {
  const [sub, ...rest] = args;
  if (sub === 'push') {
    // Word by word, never the words joined: git push 'origin docs/x' is one word to git, a local repo path the worker
    // can plant (security review of round 2).
    const words = rest[0] === '-u' || rest[0] === '--set-upstream' ? rest.slice(1) : rest;
    if (words.length !== 2 || words[0] !== 'origin' || !OWN_BRANCH.test(words[1])) return 'a push runs only as git push [-u] origin <own branch>';
    if (words[1] !== ctx.branch) return `a worker pushes only its own branch ${ctx.branch}, never ${words[1]}`;
    // A worker branch is <type>/<name> (onscope's git standard), so main, master and develop are none, nor is a ref
    // git would read as one (refs/heads/main, heads/main); the remote's own default (origin/HEAD) is refused by name.
    if (!ctx.branch.includes('/') || /^(refs|heads|tags|remotes)\//i.test(ctx.branch)) return `${ctx.branch} is not a worker branch (<type>/<name>): no push`;
    const head = spawnSync('git', ['-C', ctx.worktree, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { encoding: 'utf8' });
    if (head.error || (head.status !== 0 && head.status !== 1)) return 'origin/HEAD could not be read';
    if (head.status === 0 && head.stdout.trim() === `origin/${ctx.branch}`) return `${ctx.branch} is origin's default branch: no push`;
    // With no remote named origin, git would take origin as a path: a folder the worker planted.
    const url = spawnSync('git', ['-C', ctx.worktree, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
    if (url.error || url.status !== 0) return 'the repo has no remote named origin: no push';
    return undefined;
  }
  if (GIT_READ.has(sub)) return rest.find((a) => GIT_READ_BAD.test(a)) && `git ${sub} ${rest.find((a) => GIT_READ_BAD.test(a))} is refused`;
  if (sub === 'add') {
    let opts = true;
    for (const a of rest) {
      if (opts && a === '--') opts = false;
      else if (opts && a.startsWith('-')) {
        if (!['-A', '--all', '-u', '--update'].includes(a)) return `git add ${a} is refused`;
      } else {
        const why = writeRule(a, ctx.cwd, ctx.worktree);
        if (why) return `git add: ${why}`;
      }
    }
    return undefined;
  }
  if (sub === 'commit') {
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (/^-[a-zA-Z]+$/.test(a)) {
        // A short cluster: a, q, s and an m that takes the next word as the message (-n is --no-verify).
        if (!/^-[aqs]*m?$/.test(a)) return `git commit ${a} is refused (only -a, -q, -s, -m <message>)`;
        if (a.endsWith('m')) i++;
      } else if (a === '--message') i++;
      else if (!COMMIT_LONG.test(a)) return `git commit ${a} is refused (only -a, -q, -s, -m <message>)`;
    }
    return undefined;
  }
  return `git ${sub} is not on the docs worker's list (add, commit, status, diff, log, show, push)`;
}

// A reason to refuse one step, or undefined.
function stepRule(step, ctx) {
  for (const r of step.redirs) {
    if (r.op === '<') continue;
    const why = writeRule(r.path, ctx.cwd, ctx.worktree);
    if (why) return `a redirect: ${why}`;
  }
  const [cmd, ...args] = step.words;
  if (cmd === undefined) return 'a redirect with no command';
  if (['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'echo', 'pwd'].includes(cmd)) return undefined;
  // sed: exactly -n, a line spec, then files; any later option (-i, -e, -f) could write or run a script.
  if (cmd === 'sed') return args[0] === '-n' && /^[0-9]+(,[0-9]+)?p$/.test(args[1] ?? '') && !args.slice(2).some((a) => a.startsWith('-')) ? undefined : "sed runs only as sed -n '<line>[,<line>]p' <file>…";
  if (cmd === 'mkdir') {
    for (const a of args) {
      if (a === '-p') continue;
      const why = a.startsWith('-') ? `mkdir ${a} is refused` : writeRule(a, ctx.cwd, ctx.worktree);
      if (why) return `mkdir: ${why}`;
    }
    return undefined;
  }
  // git only from the worktree's top: from a folder below it, git would find a repo the worker planted there (a bare
  // repo is just HEAD, objects/, refs/ and a config whose diff.external or core.fsmonitor git runs).
  if (cmd === 'git') return ctx.cwd === ctx.worktree ? gitRule(args, ctx) : 'git runs only from the top of the worktree';
  return `${cmd} is not on the docs worker's command list`;
}

// The worker rules for one command line: a reason to deny, or undefined. ctx = { branch, cwd, worktree }.
export function commandRule(command, ctx) {
  let all;
  try {
    all = steps(command);
  } catch (why) {
    return typeof why === 'string' ? why : 'the line could not be read';
  }
  if (!all.length) return 'an empty command';
  for (const s of all) {
    const why = stepRule(s, ctx);
    if (why) return why;
  }
  return undefined;
}

// One onscope guard on a Claude Code shaped input: a reason to deny, or undefined. gitWrite: the line commits or
// pushes, where a systemMessage with no decision means the guard warned or could not run.
export function runGuard(file, command, cwd, run = spawnSync, gitWrite = false) {
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, permission_mode: 'default' };
  const r = run(process.execPath, [file], { input: JSON.stringify(input), encoding: 'utf8', timeout: 15000, cwd });
  const name = file.split('/').pop();
  if (r.error || r.status !== 0) return `${name} exited ${r.status ?? r.signal ?? r.error?.code}: ${String(r.stderr ?? '').trim().slice(0, 200)}`;
  const out = String(r.stdout ?? '').trim();
  if (!out) return undefined;
  let o;
  try {
    o = JSON.parse(out.split('\n').pop());
  } catch {
    return `${name} printed output that is not JSON`;
  }
  const d = o?.hookSpecificOutput;
  const decision = d?.permissionDecision;
  if (decision === 'deny' || decision === 'ask') return `${name} ${decision}: ${String(d.permissionDecisionReason ?? '').slice(0, 300)}`;
  if (!decision && gitWrite && o?.systemMessage) return `${name} warned on a commit or push: ${String(o.systemMessage).slice(0, 300)}`;
  return undefined;
}

export function decide(payload, worktree, branch, run = spawnSync) {
  const tool = payload?.toolCall;
  if (!tool || typeof tool.name !== 'string') return 'the hook input has no toolCall';
  const args = tool.args && typeof tool.args === 'object' ? tool.args : {};
  if (READ_TOOLS.has(tool.name)) return undefined;
  // A relative Path is checked from the worktree and from the agent's own cwd: which one agy uses is not documented.
  if (WRITE_TOOLS.has(tool.name)) return writeRule(args.Path, worktree, worktree) ?? writeRule(args.Path, resolve(worktree, typeof payload.cwd === 'string' ? payload.cwd : '.'), worktree);
  if (tool.name !== 'run_command') return `${tool.name} is not on the docs worker's tool list`;
  const command = args.CommandLine;
  if (typeof command !== 'string') return 'run_command has no CommandLine';
  const cwd = typeof args.Cwd === 'string' ? args.Cwd : typeof payload.cwd === 'string' ? payload.cwd : worktree;
  if (hasDotDot(cwd)) return `run_command in ${cwd}: a cwd with a .. is refused`;
  const root = realish(worktree);
  const realCwd = realish(resolve(worktree, cwd));
  if (!root || !realCwd || !inside(realCwd, root)) return `run_command in ${cwd}, outside the worktree`;
  if (GUARD_REL.test(relative(root, realCwd))) return `run_command in ${cwd}: .git/, .agents/ or the guard's own folder`;
  const ctx = { branch, cwd: realCwd, worktree: root };
  const why = commandRule(command, ctx);
  if (why) return why;
  const gitWrite = steps(command).some((s) => s.words[0] === 'git' && ['commit', 'push'].includes(s.words[1]));
  return GUARDS.map((g) => runGuard(g, command, realCwd, run, gitWrite)).find(Boolean);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [worktree, branch] = process.argv.slice(2);
  if (!worktree || !branch) process.exit(2);
  const why = decide(JSON.parse(readFileSync(0, 'utf8')), worktree, branch);
  process.stdout.write(why ? `{"decision":"deny"}\n${why.replace(/\n/g, ' ')}\n` : '{"decision":"allow"}\n');
}
