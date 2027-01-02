// PermissionRequest hook for onscope workers. It queues the request as queue/<id>.json in the data dir
// and waits for queue/<id>.decision, which only the master writes on the owner's yes; one unanswered when the wait ends
// is denied. Its allows of its own: a worker's push of its own branch, plain or with --force-with-lease (ownPush,
// whatever the push switch says, owner 2026-11-27), in bypassPermissions a push line whose every push the push switch
// lets run at its folder (#561, pushRunsBySwitch), and on the master's recorded go the fast-forward <branch>:main push
// (#573, goPush), a push to a branch the owner granted the worker (#737, grantPush), the push of the one tag at the one commit the owner said yes to (#1264, tagPush), and, while the owner's approvals switch is auto, a request scripts/gate.mjs reads as one of its listed
// routine shapes inside the worker's worktree (#766, approvalsAuto; an allowlist, anything else waits; a push is never one),
// and the worker's re-run of a call denied unanswered that the owner then allowed on the pane's re-offer row, that
// exact call, once, within 30 minutes (#823, reoffered).
// A call it cannot read or split, with no step that reads as a gate, is denied at once and never queued (unreadText).
// - Only sessions in workers.json are handled; every other session gets no output (its native dialog).
// - The decision must read exactly `allow <nonce>` with the request's random nonce; anything else denies.
//   The nonce is a layer against stale or guessed decisions, not a security boundary.
// - Config comes from broker.json, never env (env does not reach hooks in --bg sessions).
// - A bg worker has no one at its native dialog (spike S-b2: no output or exit 1 hangs it), so a session
//   onscope started (its registry entry, or its D/sessions/<id> marker written by the claim) gets a deny
//   on every failure. Other sessions get no output. Never allow on a failure, never exit 2.
// - A master file (tests/core-imports.test.mjs), yet wired for every session while onscope is one plugin: a
//   plugin has one hooks.json and no switch for one hook. With no master or worker it exits at once: measured
//   2026-11-06 (node 22, median of 30 runs) 30 ms per permission dialog against 23 ms for bare node, no
//   output. It moves to the master plugin's hooks.json in card D2 step 2.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readJson, readStdin, writeJsonAtomic } from './lib/io.mjs';
import { LEASE_FLAG, leaseNames } from './lib/lease.mjs';
import { BRANCH, RESERVED } from './lib/merge-push.mjs';
import { homedir, tmpdir } from 'node:os';
import { configDir, dataDir, settingsPath } from './lib/paths.mjs';
import { quote } from './lib/quote.mjs';
import { isoLocal } from './lib/time.mjs';

let cleanup = () => {};

// The answer is written synchronously before anything is removed, so a cleanup error cannot lose it.
function answer(behavior, message) {
  const decision = behavior === 'allow' ? { behavior } : { behavior: 'deny', message };
  writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
  try {
    cleanup();
  } catch {}
  process.exit(0);
}

const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
};

const TMP_AGE_MS = 60_000; // a temp file younger than this may be a write in progress (a broker's request, a pane's decision)
// A removal that fails (a folder of that name, a permission) is logged and skipped: a sweep never
// stops a request from being queued.
const swept = (queue, f, why) => {
  try {
    rmSync(join(queue, f), { force: true });
    process.stderr.write(`onscope broker: swept ${f} (${why})\n`);
  } catch (err) {
    process.stderr.write(`onscope broker: could not sweep ${f} (${err.code ?? err.message})\n`);
  }
};

// Run at each request. Removes: a request whose expiry is past by both its recorded time and the file's
// own age (so a clock jump cannot sweep a live one), or that cannot be parsed, or whose expires is not a
// valid time, each with its decision; a decision whose request is gone; a temp file whose request is gone,
// once it is older than TMP_AGE_MS. A valid pending request and its decision are never removed.
function sweep(queue, now) {
  const names = readdirSync(queue);
  const requests = new Set(names.filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => n.slice(0, -5)));
  const age = (f) => {
    try {
      return now - statSync(join(queue, f)).mtimeMs;
    } catch {
      return -1;
    }
  };
  for (const stem of [...requests]) {
    let text;
    try {
      text = readText(join(queue, `${stem}.json`));
    } catch {
      continue; // not a readable file (a folder): left alone, the pane shows it as an error card
    }
    if (!text && !existsSync(join(queue, `${stem}.json`))) continue; // answered and removed meanwhile
    let expires, deferred;
    try {
      const r = JSON.parse(text);
      deferred = r?.deferred;
      expires = Date.parse(r.expires);
    } catch {}
    let why;
    // A request deferred before 2026-11-27 (#571, removed) has no broker waiting on it: a press on it would reach nobody.
    if (deferred !== undefined) why = 'deferred requests are gone';
    else if (!Number.isFinite(expires)) why = expires === undefined ? 'cannot be parsed' : 'expires is not a valid time';
    else if (expires < now && now - age(`${stem}.json`) < expires) why = 'expired';
    if (!why) continue;
    requests.delete(stem);
    for (const f of [`${stem}.json`, `${stem}.decision`]) if (names.includes(f)) swept(queue, f, why);
  }
  for (const f of names) {
    const stem = f.endsWith('.decision') ? f.slice(0, -9) : /^\.(\d+-\d+)\..*\.tmp$/.exec(f)?.[1];
    if (stem === undefined || requests.has(stem) || !existsSync(join(queue, f))) continue;
    if (f.endsWith('.decision')) swept(queue, f, 'its request is gone');
    else if (age(f) > TMP_AGE_MS) swept(queue, f, 'its request is gone');
  }
}

// A worker's AskUserQuestion reached the pane as a raw JSON approval card the owner could not read or
// answer (owner 2026-11-03). Questions belong in the thread, where the master reads each with its choices.
export const ASK_IN_THREAD = 'Do not use AskUserQuestion as an onscope worker: the owner answers at the master, which is shown only your thread\'s questions. Put every question there now, one --waiting each, with the choices at the end in brackets, each a whole sentence (your recommended one first, ending in (แนะนำ)), and its description folded into the sentence: map.mjs thread <domain> <thread> --waiting "<question> [<choice 1 (แนะนำ)> | <choice 2>]" --status waiting. Then wait for the answer typed in your session.';

// A worker's own push (ownPush) is one plain push of a branch to itself (no flag but -u or -q, no force, never main,
// master or a tag), and only in bypassPermissions: there the secret scan never asks (it warns, or denies a
// credential), so the prompt is the push rule worker.mjs writes; in any other mode it may be the scan's ask about a
// credential, which only the owner's own answer to it passes.
// #529: as workers really push (20 days of worker transcripts): mostly with the output cut (`2>&1 | tail -3`), some
// quiet (-q), some from `cd <worktree> &&` or as `git -C <worktree> push`. Those pass too; a folder is one word with no
// expansion ($, `, ~, globs), and nothing else may follow or precede (another pipe, a redirect to a file, a second ; or &&).
// #671: `cd <dir>; git push …` reads the same as with &&: the folder must exist by its real path (inside() reads it).
// A cd that fails anyway leaves a `;` push in the starting folder, so pushOf returns that folder as `start` and
// pushedBranch wants it inside the worktree too.
const DIR = String.raw`("[^-"$\x60\\][^"$\x60\\]*"|'[^-'][^']*'|[^-\s"'$\x60\\;&|<>()~*?[\]{}#=][^\s"'$\x60\\;&|<>()~*?[\]{}]*)`;
const CD = new RegExp(String.raw`^cd ${DIR}( &&|;) (.*)$`);
// #738: the own branch also as git names it by hand: HEAD, HEAD:<b>, HEAD:refs/heads/<b> or <b>:refs/heads/<b> (pushOf
// reads which branch; HEAD must be that branch, ownLease).
const OWN = String.raw`origin (?:(?<b>(?!-|HEAD(?![\w./-]))[\w./-]+)(?::(?:refs\/heads\/)?\k<b>)?|(?<head>HEAD)(?::(?:refs\/heads\/)?(?<to>(?!-)[\w./-]+))?)`;
// #962: the output cut every push pattern takes (PUSH, LEASE, MERGE, GRANT), and the `| head -N` cut none takes, which
// ownPush reads in its place for each to say why (HEAD_CUT).
const CUT = String.raw`(?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?$`;
const HEAD_PIPE = / \| head -(?:n )?\d{1,4}$/;
const PUSH = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-u|--set-upstream|-q|--quiet))* ${OWN}${CUT}`);
const unquote = (w) => (/^["']/.test(w) ? w.slice(1, -1) : w);
// Folder `at` is the worktree or inside it, by real paths: bash's cd and git -C follow a link, so
// <worktree>/link-to-another-repo is not inside it.
const real = (d) => { try { return realpathSync.native(d); } catch { return undefined; } };
function inside(at, worktree) {
  const wt = typeof worktree === 'string' && worktree ? real(resolve(worktree)) : undefined;
  const a = at ? real(at) : undefined;
  return Boolean(wt && a && (a === wt || a.startsWith(`${wt}${sep}`)));
}
// The branch HEAD names at `dir`, or undefined (detached, unreadable).
const headBranch = (dir) => {
  const r = spawnSync('git', ['-C', dir, 'symbolic-ref', '--quiet', '--short', 'HEAD'], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.trim() || undefined : undefined;
};
// The branch a plain push sends and the folder it runs in, from `cwd`, or undefined. Words split by one ASCII space
// only: bash keeps a tab, two spaces or a non-ASCII space (U+00A0) inside a quoted folder and does not split on a
// non-ASCII one, so the command is read as bash reads it, never collapsed (a line break runs two commands).
export function pushOf(command, cwd = '', re = PUSH) {
  let c = command.replace(/^ +| +$/g, '');
  if (/[^\S ]| {2}/.test(c)) return undefined;
  let at = resolve(cwd);
  const cd = CD.exec(c);
  if (cd && !isAbsolute(unquote(cd[1]))) return undefined; // bash looks a relative cd up in CDPATH first
  const start = cd?.[2] === ';' ? at : undefined;
  if (cd) [at, c] = [resolve(at, unquote(cd[1])), cd[3]];
  const m = re.exec(c);
  // A .. after a link climbs from the link's target, not from where resolve() puts it.
  if ([cd?.[1], m?.[1]].some((d) => d !== undefined && /(?:^|\/)\.\.(?:\/|$)/.test(unquote(d)))) return undefined;
  if (!m) return undefined;
  const dir = m[1] ? resolve(at, unquote(m[1])) : at;
  // HEAD with no destination pushes the branch checked out at `dir` to its own name.
  const branch = m.groups.b ?? m.groups.to ?? (m.groups.head && headBranch(dir));
  // #914: an explicit lease (LEASE's `lr`, no other pattern has it) must name the branch pushed, never another ref.
  if (!leaseNames(m.groups.lr, branch)) return undefined;
  return branch ? { branch, cwd: dir, start } : undefined;
}
// #561: a worker's settings ask before every git push (worker.mjs PUSH_ASKS), since in bypassPermissions the secret
// scan never asks and the owner's settings may hold no Bash(git push *) rule (push is auto by default, and mirror()
// drops it once a narrower push switch is set, #404): a worker's push in a repo whose switch asks ran unasked. So the
// request reaches here for every push, and a line whose
// pushes the switch all lets run (push = auto in each one's folder, read as the secret scan reads the line and the
// switch) is allowed at once, as before. Its allow answers the whole call, so under the owner's confirmed auto every
// step of the line must be one of the plain shapes a push line takes (cd; git add, commit, push, status, fetch, pull,
// rebase, reset, switch, merge, log, diff, rev-parse or branch with no option that runs a program or writes a file;
// tail), with no expansion, glob, brace or redirect: anything else (a `claude plugin install` or `git clone` another
// ask rule guards, sh -c), a git step the scan cannot read, and a switch or line that cannot be read go to the pane.
// git takes a short option with its value stuck on, in a cluster (-xcmd, -ixcmd, -pofile), and any unique prefix of a
// long one (--exe, --upload-pa=), so a short cluster holding x, or o on diff or log, and a long option that begins one
// of the names that run a program or write a file, is no plain step.
const RUNS = ['exec', 'receive-pack', 'upload-pack', 'output'].flatMap((n) => [...n].map((_, i) => n.slice(0, i + 1))).join('|');
const NO_RUN = String.raw`(?!.* -[^-\s=]*x)(?!.* --(?:${RUNS})(?:[= ]|$))`;
const STEP = new RegExp(String.raw`^(?:cd \S+|git (?:-C \S+ )?(?:add|commit|push|status|fetch|pull|rebase|reset|switch|merge|log|diff|rev-parse|branch)${NO_RUN}(?!(?<=diff|log)(?: .*)? -[^-\s=]*o)(?: .*)?|tail -(?:n )?\d{1,4})$`, 's');
// Owner 2026-11-25, master review 4 of #653: under the default push auto (not confirmed by the owner) a worker's own
// push runs unasked only as a line that is that one command: PUSH's shapes (git [-C <dir>] push [-u|-q] origin <b>
// [:<b>], output cut by `2>&1 | tail -N`), at most after `cd <absolute dir inside its worktree> &&` or `;` (#671), no
// chain, redirect or second command (but plain reads after it, #782 below), of the branch checked out in the worker's worktree, from its own repo
// (ownLease, ownRepoPush). Any other line goes to the pane: a chain's other steps can push or change what the push
// sends, and no allowlist of them held. Owner 2026-11-26: the same push with --force-with-lease (LEASE's shapes: bare
// or =<b>:<object id> for its own branch, #914; no +, no :<other>) runs too; its proof word is own-lease. Owner 2026-11-27: both run whatever the
// push switch says (serve).
// #782: workers chain reads after the push (`… | tail -1; git rev-parse --short origin/<b>`), so the same push followed
// only by READ steps, after `;` or `&&` (pipes between reads), runs too: ownPush judges the push part alone. Steps after the push cannot
// change what it sent; a READ step only reads (no option that runs a program or writes a file, as STEP), so any other
// step (rm, curl, node, echo, another push) still goes to the pane. Steps before the push still do (see above), but the
// strict git add and git commit -m steps commitless (#876) takes off first.
const HEAD_CUT = 'the output is cut by | head -N, which ends git push with SIGPIPE once it has its lines, which can stop the push mid-way while the line still reads as done: cut the output with | tail -N instead, and run the same push again';
async function ownPush(input, worker, why = {}) {
  if (!worker?.worktree) return false;
  const own = (inp) => (ownLease(inp, worker, PUSH, false, why) ? 'push-auto' : ownLease(inp, worker, LEASE, false, why) ? 'own-lease' : false);
  const whole = own(input);
  if (whole || input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return whole;
  const raw = String(input.tool_input?.command ?? '');
  // #914: `| head -N` never runs: an own push cut by it is refused at once (unreadText), a merge or granted one waits. Measured 2026-12-04: against a remote whose pre-receive hook prints, `git push
  // origin <b> 2>&1 | head -3` ended git with SIGPIPE (141) mid-push while the line read 0, the remote ref moved and the
  // local origin/<b> did not. The own push, the merge push and the granted push cut by head say so, so the worker runs
  // it again with tail (which the go or grant then judges); another branch's push cut by head carries the own-branch
  // checks' reason, as with tail.
  const cut = HEAD_PIPE.exec(raw);
  const tailed = cut && `${raw.slice(0, cut.index)} | tail -1`;
  if (cut && (own({ ...input, tool_input: { ...input.tool_input, command: tailed } }) || pushOf(tailed, String(input.cwd ?? ''), MERGE) || pushOf(tailed, String(input.cwd ?? ''), GRANT))) {
    [why.text, why.other] = [HEAD_CUT, false];
    return false;
  }
  const command = commitless(raw, String(input.cwd ?? ''), worker.worktree);
  const plain = command !== raw && own({ ...input, tool_input: { ...input.tool_input, command } });
  if (plain) return plain;
  let head;
  try {
    head = await pushHead(command, String(input.cwd ?? ''));
    if (head) return own({ ...input, tool_input: { ...input.tool_input, command: head } });
    return await joinedPush(input, worker, own, why);
  } catch {
    return false; // a parser that fails sends the line to the pane, never a deny (no known input reaches here, #862)
  }
}
// #1255: a line whose every part passes by the rule it already has: one own push (`own`, as above, or a bare `git push` that
// git itself resolves to it, bareOwn), after at most one leading cd, joined by ;, && or a new line with
//   - git add of named files, git commit -m and git fetch origin, in commitless's shapes;
//   - a line gate.mjs reads as one that only reads (readsOnly);
//   - echo of plain words, `$?` among them;
//   - the done-check (isCheck), its output to a file in the worktree or in $CLAUDE_JOB_DIR/tmp;
// each with at most a cut by | tail or | head after it. Every folder a part may run in is inside the worktree and in its own
// repo. An allow answers the whole call, so a line with a part another ask rule names (the owner's settings, a declared
// deploy or spend) waits. What waits leaves its part in `why.joined`, for the request's line.
const CUT_STEP = /^(?:tail|head) -(?:n )?\d{1,4}$/;
const ECHO = /^echo(?: (?:(?!=)(?:[\w./:=,+%@-]|\$\?)+|"(?:[^"$\x60\\!]|\$\?)*"|'[^']*'))*(?: 2>&1)?$/;
const BARE = /^git push(?: (?:-q|--quiet))*( --force-with-lease)?(?: (?:-q|--quiet))*((?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?)$/;
// A read part in words the shell and the reader split alike: no glob, brace, redirect (2>&1 aside), backslash or expansion,
// each of which can add an option or a file the reader did not see.
const plainPart = (text) => !/[<>\\*?{}[\]$\x60!()#&]/.test(text.replace(/ 2>&1(?= |$)/g, '').replace(/'[^']*'|"[^"$\x60\\!]*"/g, '_'));
// #1201: a read that names no file (cat, grep x, wc -l) reads the call's own stdin, and tail -f never ends: the push would hang.
const follows = ([prog, ...a]) => prog === 'tail' && a.some((x) => /^-[a-zA-Z0-9]*[fF]|^--(?:follow|retry)/.test(x));
function neverEnds([prog, ...a]) {
  if (!/^(?:cat|head|tail|wc|grep|rg)$/.test(prog)) return false;
  if (follows([prog, ...a])) return true;
  const search = /^(?:grep|rg)$/.test(prog);
  const valued = search ? /^(?:-[a-zA-Z]*[ABCmef]|--(?:regexp|file|max-count|context))$/ : /^(?:-[a-zA-Z]*[nc]|--(?:lines|bytes))$/;
  let pattern = search; // the first plain word is the pattern, unless -e or -f gives it
  let files = 0;
  for (let i = 0; i < a.length; i++) {
    if (search && /^(?:-[a-zA-Z]*[ef]$|--(?:regexp|file)\b)/.test(a[i])) pattern = false;
    if (prog === 'grep' && /^(?:-[a-zA-Z]*[rR]|--(?:dereference-)?recursive$)/.test(a[i])) return false; // reads the folder
    if (prog !== 'wc' && prog !== 'cat' && valued.test(a[i])) i++;
    else if (!a[i].startsWith('-')) files++;
  }
  return files < (pattern ? 2 : 1);
}
async function joinedPush(input, worker, own, why) {
  const command = String(input.tool_input?.command ?? '').trim();
  if (/[^\S \n]|[\x00-\x09\x0b-\x1f\x7f]/.test(command)) return false; // a blank the shell keeps inside a word
  const { shellWords } = await import('./shell-words.mjs');
  const steps = shellWords(command);
  const words = (s) => s.w.map((x) => x.t);
  const isPush = (s) => s.w[0]?.t === 'git' && (s.w[1]?.t === 'push' || (s.w[1]?.t === '-C' && s.w[3]?.t === 'push'));
  if (!steps.some(isPush)) return false;
  // Parts: a step with what its output is piped into.
  const parts = [];
  for (const [i, s] of steps.entries()) {
    const sep = i ? command.slice(steps[i - 1].end, s.start) : '';
    if (sep.trim() === '|') parts.at(-1).steps.push(s);
    else if (!i || /^ *(?:(?:;|&&)[ \n]*|\n[ \n]*)$/.test(sep)) parts.push({ steps: [s], and: sep.trim() === '&&' });
    else return no(sep.trim());
  }
  function no(what) {
    if (steps.length > 1) why.joined = `"${String(what).replace(/\s+/g, ' ').trim().slice(0, 60)}" is no part a push line takes unasked (one push of your own branch, with git add <files>, git commit -m, git fetch origin, plain reads, echo or the done-check): send the push as its own call`;
    return false;
  }
  if (!/^[ \n;]*$/.test(command.slice(steps.at(-1).end))) return no(command.slice(steps.at(-1).end));
  for (const p of parts) p.text = command.slice(p.steps[0].start, p.steps.at(-1).end).trim();
  const cwd = resolve(String(input.cwd || '.'));
  let folders = [cwd];
  if (words(parts[0].steps[0])[0] === 'cd') {
    const cd = parts[0].steps.length === 1 && CD_AND.exec(`${parts[0].text} && `);
    const dir = cd && cd[0] === `${parts[0].text} && ` ? unquote(cd[1]) : '';
    if (!isAbsolute(dir) || /(?:^|\/)\.\.(?:\/|$)/.test(dir)) return no(parts[0].text);
    // A cd that fails leaves what a ; or a new line joins in the starting folder.
    folders = parts.slice(1).every((p) => p.and) ? [dir] : [dir, cwd];
    parts.shift();
  }
  const wt = gitDirOf(worker.worktree);
  if (!wt || folders.some((d) => !inside(d, worker.worktree) || gitDirOf(d) !== wt)) return no('a folder outside your worktree');
  const { insideTree, readsOnly } = await import('./gate.mjs');
  const exact = (re, text) => {
    const m = re.exec(`${text} && `);
    return m?.[0] === `${text} && ` ? m : null;
  };
  let push;
  let moved = false; // a fetch or a check before the push: it may refresh origin/<b>, which a bare lease compares against
  let checked = false; // a check before the push: a bare push, or one of HEAD, then waits, since its branch is read before the line runs
  for (const p of parts) {
    const [s, ...pipes] = p.steps;
    if (isPush(s)) {
      if (push) return no(p.text);
      push = p.text;
      continue;
    }
    // A NAME=value before the program hides it (CI=1 cd <a nested clone>) from the checks below, and from an ask rule's words.
    if (p.steps.some((x) => x.w[0]?.assign)) return no(p.text);
    if (pipes.some((x) => !CUT_STEP.test(command.slice(x.start, x.end).trim()))) return no(p.text);
    const add = exact(ADD, p.text);
    const fetch = exact(FETCH, p.text);
    if (add ? !add[1].trim().split(' ').some(badPath) : fetch || exact(COMMIT, p.text) || ECHO.test(p.text)) {
      if (fetch && !push) moved = true;
    } else if (p.steps.some((x) => words(x)[0] === 'cd')) {
      return no(p.text); // a second cd: the parts after it run in a folder not read here
    } else if (neverEnds(words(s))) {
      return no(p.text);
    } else if (!plainPart(p.text) || !folders.every((d) => readsOnly(p.text, { cwd: d, root: worker.worktree }))) {
      const line = command.slice(s.start, s.end).trim();
      if (!isCheck(line, words(s), s.out, folders, (path) => folders.every((d) => insideTree(path, d, worker.worktree)))) return no(p.text);
      if (!push) moved = checked = true;
    }
  }
  if (moved && /--force-with-lease(?!=)/.test(push)) return no('a fetch or a check before a bare --force-with-lease');
  const bare = BARE.exec(push);
  if (checked && (bare || /[ :]HEAD(?![\w./-])/.test(push))) return no('a check before a push that names no branch');
  if (parts.length > 1) {
    if (await ofDeclared(input, dataDir())) return no('a deploy or a spend the owner declared');
    const asked = askedBySettings(worker.worktree, parts.filter((p) => p.text !== push).flatMap((p) => p.steps.map((s) => command.slice(s.start, s.end).trim())));
    if (asked) return no(asked);
  }
  let proof = false;
  for (const d of folders) {
    const to = bare && bareOwn(worker.worktree);
    proof = (!bare || to) && own({ ...input, cwd: d, tool_input: { ...input.tool_input, command: bare ? `git push${bare[1] ?? ''} origin ${to}${bare[2]}` : push } });
    if (!proof) {
      why.pushPart = true; // the push itself is what waits: the default's own reason says more than its name (pushRunsBySwitch)
      return no(push);
    }
  }
  return proof;
}
// #1445: a push into a scratch repo on this disk (a script's test) waited 600 s for the owner, and one of main was read as a
// merge. localPushes(command, cwd, worktree) tells of each step whether it is a push that surely stays on this disk: git
// [-C <dir>] push [-q|--all|--tags] <path> [<ref>[:<ref>]…], every word literal; the path with a slash and no colon (else it
// may be a remote's name or a URL) and no .. part, by its links inside the worktree or the temp folder, in no .git folder,
// and there a repo of its own, never this clone or one of its remotes, or one an earlier git init of the line makes; no url.*.insteadOf or
// pushInsteadOf that begins it, no remote of that name, and no submodule recursion, each as git reads its config where the
// push runs. `folders`: what git init steps make, by real path. Anything else is not local. As ownRepoPush, it trusts the
// repos' hooks: the guard is against a worker's own wrong push, not a steered one.
const LOCAL_WORD = /^(?![-=])[\w./@+,%=-]+$/;
const LOCAL_REF = /^(?!-)[\w./@^~-]+(?::(?!-)[\w./-]+)?$/;
const REROUTES = /insteadof|\bremote\s+(?:add|set-url|rename)\b|\bconfig\b.*\bremote\./i; // a step that may change where the path leads
const literal = (s) => !s.depth && !s.here && !/[<]/.test(s.raw) && s.w.every((x) => !(x.dyn || x.sub || x.glob || x.br || x.assign));
// The common git folder of the repo at `dir` (what a clone and its worktrees share), by real path; undefined for none.
const commonDirOf = (dir) => {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? real(resolve(dir, r.stdout.trim())) : undefined;
};
// The common git folders that are never a scratch repo: this clone's, and each its remotes name on this disk, where a push of
// main is the merge itself. undefined when one cannot be told: a remote that looks local and is not found, or one git cannot
// name. git gives each URL with its rewrites (insteadOf) done, and reads a file: URL with its host dropped and its %xx decoded.
function ownRepos(worktree) {
  const run = (...a) => spawnSync('git', ['-C', worktree, ...a], { encoding: 'utf8', timeout: 5000 });
  const clone = commonDirOf(worktree);
  const remotes = run('remote');
  if (!clone || remotes.status !== 0) return undefined;
  const own = new Set([clone]);
  const names = remotes.stdout.split('\n').filter(Boolean);
  const urls = [];
  const read = (...args) => {
    const r = run(...args);
    if (r.status === 0) urls.push(...r.stdout.split('\n').filter(Boolean));
    return r.status === 0;
  };
  for (const name of names) for (const side of [[], ['--push']]) if (!read('remote', 'get-url', ...side, '--all', name)) return undefined;
  // A branch's remote or push remote, and the default one, may be a path or URL itself (git push -u <path> writes one).
  const set = run('config', '-z', '--get-regexp', '^(remote\\.pushdefault|branch\\..*\\.(remote|pushremote))$');
  if (![0, 1].includes(set.status)) return undefined; // 1: none
  for (const value of new Set(set.stdout.split('\0').filter(Boolean).map((l) => l.slice(l.indexOf('\n') + 1)))) {
    if (value === '.' || names.includes(value) || (!value.includes('/') && !existsSync(resolve(worktree, value)))) continue; // this clone, a remote read above, or one since removed
    if (!read('ls-remote', '--get-url', value)) return undefined; // its rewrites done; nothing is asked of it
  }
  for (const url of urls) {
    const file = /^file:\/\/[^/]*(\/.*)$/is.exec(url);
    if (!file && /^(?!file:)[^/]*:/i.test(url)) continue; // another scheme or host:path
    let at;
    try {
      at = file ? decodeURIComponent(file[1]) : url;
    } catch {}
    if (!at || /^~|^file:/i.test(at)) return undefined;
    const found = [at, `${at}.git`].map((p) => resolve(worktree, p)).filter((p) => existsSync(p)).map(commonDirOf);
    if (!found.length || found.includes(undefined)) return undefined;
    for (const g of found) own.add(g);
  }
  return own;
}
// How step `s`, run in folder `from`, moves to another folder or repo (#1491), or undefined. { to }: a cd or pushd of the line,
// to that path, null when the text does not tell it (a variable, cd -, popd, the word behind another one). { line }: eval,
// source or export, which may move every step after it. { step }: GIT_DIR, env -C or sudo -D, for what it runs itself.
// `front`: the assignments and wrappers cut from before the program; not given, env -C is looked for in all the words.
function folderMoves(s, from, front) {
  const words = s.w.map((x) => x.t);
  const step = front ? front.some((x) => /^(?:-\w*[CD]|--c|GIT_(?:DIR|WORK_TREE)\+?=)/.test(x)) : words.includes('env') && words.some((x) => /^(?:-C|--chdir)/.test(x));
  if (!/^(?:git|echo|grep)$/.test(words[0]) && words.some((x) => /^(?:cd|chdir|pushd|popd)$/.test(x))) {
    const told = /^(?:cd|chdir|pushd)$/.test(words[0]) && words.length === 2 && !/^[-+]/.test(words[1]) && !(s.w[1].dyn || s.w[1].sub || s.w[1].glob || s.w[1].br);
    const to = told ? words[1].replace(/^~(?=\/|$)/, homedir()) : '';
    return { to: to && (from || isAbsolute(to)) ? resolve(from ?? '/', to) : null, step };
  }
  if (/^(?:eval|source|\.|export)$/.test(words[0] ?? '')) return { line: true };
  return step ? { step: true } : undefined;
}
// The least ( ) depth the line came back to between step `prev` and the next one, `s`; undefined when the text between them
// does not tell it (a quote or here-document left open in it, brackets that do not add up to s.depth).
function closedTo(prev, s, command) {
  const gap = command.slice(prev.end, s.start).replace(/\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"|(?<![^\s;&|()])#.*/g, ' ');
  if (!gap.includes(')')) return Math.min(prev.depth, s.depth);
  let depth = prev.depth;
  let least = depth;
  for (const c of gap) least = Math.min(least, (depth += c === '(' ? 1 : c === ')' ? -1 : 0));
  return depth === s.depth && !prev.here && !/["']/.test(gap) ? Math.max(0, least) : undefined;
}
async function localPushes(command, cwd, worktree) {
  const [{ shellWords }, { realPath }] = await Promise.all([import('./shell-words.mjs'), import('./gate.mjs')]);
  const roots = [worktree, tmpdir()].map((d) => (typeof d === 'string' && isAbsolute(d) ? real(d) : undefined)).filter((d) => d && d !== sep && !inside(homedir(), d)); // the home folder, or one above it, bounds nothing
  const own = ownRepos(worktree);
  // The real path of a word from the call's folder, strictly inside a root and in no .git folder, or undefined.
  const place = (word) => {
    if (!LOCAL_WORD.test(word) || word.split('/').includes('..')) return undefined;
    const r = realPath(resolve(cwd, word));
    const root = roots.find((d) => r === d || r.startsWith(`${d}${sep}`));
    return root && !/(?:^|\/)\.git(?:\/|$)/i.test(r.slice(root.length)) ? r : undefined;
  };
  const folders = new Set();
  const steps = shellWords(command);
  let moved = !own || !roots.some((d) => inside(cwd, d)) || REROUTES.test(command);
  const configSends = (dir, target, fresh) => {
    const r = spawnSync('git', ['-C', dir, 'config', '--list', '-z'], { encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0) return true;
    return r.stdout.split('\0').filter(Boolean).some((l) => {
      const [key, ...value] = l.split('\n');
      if (/^url\..*\.(?:push)?insteadof$/s.test(key)) return target.startsWith(value.join('\n'));
      // A repo the line makes has no config yet, but an includeIf may name its folder.
      return key.startsWith(`remote.${target}.`) || /^(?:push\.recursesubmodules|submodule\.recurse)$/.test(key) || (fresh && key.startsWith('includeif.'));
    });
  };
  return {
    steps, folders, place,
    local(s) {
      const words = s.w.map((x) => x.t);
      const at = words[1] === '-C' ? words[2] ?? '' : '.';
      const rest = words.slice(words[1] === '-C' ? 3 : 1);
      if (words[0] !== 'git' || rest.shift() !== 'push' || moved || !literal(s) || s.out.some((x) => x.src !== '/dev/null')) return false;
      while (/^(?:-q|--quiet|--all|--tags)$/.test(rest[0] ?? '')) rest.shift();
      const [target = '', ...refs] = rest;
      const [dir, to] = [place(at), target.includes('/') ? place(target) : undefined];
      if (!dir || !to || !refs.every((x) => LOCAL_REF.test(x))) return false;
      // git reads a relative path from the top of the repo it runs in, not from the call's folder.
      if (target[0] !== '/' && (at !== '.' || real(cwd) !== real(worktree))) return false;
      const there = existsSync(to);
      const repo = there ? gitDirOf(to) : undefined;
      const shared = there ? commonDirOf(to) : undefined; // none (git failed, or ran out of its time): not local
      if (there ? !repo || !shared || own.has(shared) || ![to, join(to, '.git')].includes(repo) : !folders.has(to)) return false;
      const fresh = !existsSync(dir);
      if (fresh && !folders.has(dir)) return false;
      return !configSends(fresh ? cwd : dir, target, fresh);
    },
    // Each step but a push, in order: what it does to the pushes after it.
    pass(s) {
      const words = s.w.map((x) => x.t);
      const move = folderMoves(s, cwd);
      if (move && !(move.to && words[0] === 'cd' && isAbsolute(words[1]) && real(move.to) === real(cwd))) moved = true;
      if (words[0] !== 'git' || words[1] !== 'init' || !literal(s) || s.out.length) return false;
      const rest = words.slice(2);
      while (/^(?:-q|--quiet|--bare|-b|--initial-branch=[\w./-]+)$/.test(rest[0] ?? '')) if (rest.shift() === '-b' && !/^\w[\w./-]*$/.test(rest.shift() ?? '')) return false;
      const made = rest.length === 1 ? place(rest[0]) : undefined;
      if (made) folders.add(made);
      return Boolean(made);
    },
  };
}
const isPushStep = (s) => s.w[0]?.t === 'git' && (s.w[1]?.t === 'push' || (s.w[1]?.t === '-C' && s.w[3]?.t === 'push'));
// Whether a whole line runs unasked for its local pushes: each push local, and each other step one of git init of a folder
// there, git add of named files and git commit -m (git -C <dir> too), a line gate.mjs reads as one that only reads, echo,
// exit, true and a cd to the call's own folder, joined by ;, &&, || or a new line, its output at most cut by | tail or
// | head. An allow answers the whole call, so a part an ask rule or a declared command names waits, as in joinedPush.
async function localPush(input, worker) {
  try {
    const command = String(input.tool_input?.command ?? '').trim();
    if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions' || !worker?.worktree || !/\bpush\b/.test(command)) return false;
    if (/[^\S \n]|[\x00-\x09\x0b-\x1f\x7f]/.test(command)) return false; // as joinedPush
    const cwd = resolve(String(input.cwd || '.'));
    const line = await localPushes(command, cwd, worker.worktree);
    const { readsOnly } = await import('./gate.mjs');
    const { steps } = line;
    if (!steps.some(isPushStep) || !/^[ \n;]*$/.test(command.slice(steps.at(-1).end))) return false;
    const others = [];
    for (const [i, s] of steps.entries()) {
      const join = i ? command.slice(steps[i - 1].end, s.start).trim() : '';
      const text = command.slice(s.start, s.end).trim();
      if (i && !/^(?:;|&&|\|\||\|)?$/.test(join)) return false;
      if (join === '|') {
        if (!CUT_STEP.test(text)) return false;
        continue;
      }
      if (isPushStep(s)) {
        if (!line.local(s)) return false;
        continue;
      }
      others.push(text);
      if (line.pass(s)) continue;
      if (ECHO.test(text) || /^(?:exit(?: \d{1,3})?|true)$/.test(text)) continue;
      if (!literal(s)) return false;
      const words = s.w.map((x) => x.t);
      if (words[0] === 'cd') {
        if (words.length === 2 && !s.out.length && isAbsolute(words[1]) && real(words[1]) === real(cwd)) continue;
        return false;
      }
      const at = /^git -C (\S+) /.exec(text);
      const plain = at && line.place(unquote(at[1])) ? `git ${text.slice(at[0].length)}` : text;
      const add = ADD.exec(`${plain} && `);
      if (add?.[0] === `${plain} && ` ? !add[1].trim().split(' ').some(badPath) : COMMIT.exec(`${plain} && `)?.[0] === `${plain} && `) continue;
      if (neverEnds(words) || !plainPart(text) || !readsOnly(text, { cwd, root: worker.worktree })) return false;
    }
    return !askedBySettings(worker.worktree, others) && !(await ofDeclared(input, dataDir()));
  } catch {
    return false; // as before there was this rule: the line goes on to the other rules and the owner
  }
}
// The branch a bare `git push` in the worktree sends, when git's own reading of the config (push.default, the branch's
// upstream and pushRemote, a push mapping) sends that one branch to its own name on origin, else undefined. push.default
// matching and a mirror remote send more than one.
function bareOwn(worktree) {
  const run = (...a) => spawnSync('git', ['-C', worktree, ...a], { encoding: 'utf8', timeout: 5000 });
  const branch = headBranch(worktree);
  if (!branch || run('config', '--get', 'remote.origin.mirror').status !== 1) return undefined;
  const def = run('config', '--get', 'push.default');
  if (!(def.status === 1 || (def.status === 0 && /^(?:simple|current|upstream|tracking)$/.test(def.stdout.trim())))) return undefined;
  const to = run('for-each-ref', '--format=%(push:remotename) %(push)', `refs/heads/${branch}`);
  return to.status === 0 && to.stdout.trim() === `origin refs/remotes/origin/${branch}` ? branch : undefined;
}
// The done-check: npm test (or npm run test, lint or build), node --test on plain words, a role's scripts/check.mjs, or one of
// them run by onscope's done-check.mjs and heavy-slot.mjs, each script a real file of the worktree, of this onscope or of an
// installed plugin. Whatever command stands after their `--` must be one of these too, so neither carries another. `mutant`: also
// done-check.mjs --mutant <label>, answered 'mutant' (needsNobody; no line with one runs unasked).
const CHECK_WORDS = /^((?:[\w./:@%+,~-][\w./:@%+,~=-]*|"[^"$\x60\\!]*"|'[^']*')(?: (?:[\w./:@%+,~-][\w./:@%+,~=-]*|"[^"$\x60\\!]*"|'[^']*'))*)(?: >>? ?(?:(?<q>"?)\$CLAUDE_JOB_DIR\/tmp\/[\w-][\w.-]*\k<q>|(?<to>[\w./-]+)))?(?: 2>&1)?$/;
function isCheck(line, words, out, folders, within, mutant = false) {
  const m = CHECK_WORDS.exec(line);
  if (!m || out.length > 1 || (m.groups.to && m.groups.to !== '/dev/null' && !within(m.groups.to))) return false;
  const plugins = join(configDir(), 'plugins');
  const script = (w, name) => {
    const p = w.replace(/^~(?=\/)/, () => homedir());
    // A word that starts with - is node's own option, whatever it ends with (--eval=<code> //scripts/check.mjs).
    if (p.startsWith('-') || !`/${p}`.endsWith(`/${name}`) || p.split('/').includes('..')) return false;
    if (!folders.every((d) => statSync(resolve(d, p), { throwIfNoEntry: false })?.isFile())) return false;
    if (!isAbsolute(p)) return within(p);
    const r = real(p);
    return Boolean(r) && (within(p) || [plugins, fileURLToPath(new URL('..', import.meta.url))].some((d) => inside(r, d)));
  };
  let probe = false; // --mutant is done-check.mjs's own option here, not a word of another check
  const check = (w, wrap) => {
    if (w[0] === 'npm') return /^npm (?:test|run (?:test|lint|build))$/.test(w.join(' '));
    if (w[0] !== 'node' || !w[1]) return false;
    if (w[1] === '--test') return w.slice(2).every((x) => /^[\w./][\w./-]*$/.test(x) && within(x));
    if (script(w[1], 'scripts/check.mjs')) return w.slice(2).every((x) => /^[\w./=-]+$/.test(x));
    if (wrap < 1 && script(w[1], 'scripts/done-check.mjs')) {
      probe = mutant && w[2] === '--mutant' && Boolean(w[3]);
      const rest = w.slice(probe ? 4 : 2);
      return !rest.length || (rest[0] === '--' && check(rest.slice(1), 1));
    }
    if (wrap < 0 && script(w[1], 'scripts/lib/heavy-slot.mjs') && w[2] === 'run') {
      const rest = w.slice(w[3] === '--label' ? 5 : 3);
      return rest[0] === '--' && check(rest.slice(1), 0);
    }
    return false;
  };
  return check(words, -1) && (probe ? 'mutant' : true);
}
// The first of `texts` an ask rule of the owner's settings (user, then the worktree's project files) may name: a Bash rule is
// read by its words before the first *, so a wide rule only sends more lines to the owner. A file that cannot be read throws.
function askedBySettings(worktree, texts) {
  const files = [settingsPath(), ...['settings.json', 'settings.local.json'].map((n) => join(worktree, '.claude', n))];
  const rules = files.flatMap((file) => readJson(file)?.permissions?.ask ?? []).filter((r) => typeof r === 'string' && /^Bash(?:\(|$)/.test(r));
  const heads = rules.map((r) => r.replace(/^Bash\(?/, '').replace(/\)$/, '').split(/:?\*/)[0].trimEnd());
  return texts.find((x) => heads.some((h) => x.startsWith(h)));
}
// #876: workers stage and commit on the line that pushes (`git add <files> && git commit -q -m "..." && git push origin
// <own branch>`), and the push ask rule sent each such line to the pane. The line without its add and commit steps, when
// each is one of these strict shapes joined by && (after at most the line's one `cd <dir> &&` or `cd <dir>;`), else the line as it is
// (ownPush then judges what is left as before). git add takes only plain relative paths, never an option, `.`, a `..`
// part or a .git part; git commit takes only -q and one or more -m with a quoted message (double quotes with no $,
// backtick, backslash or !; or single quotes; -a or --all may join -q, chained-push): no --amend, -F, --no-verify, -c or -C. Plain git reads (READ, with
// words of plain letters only, an output cut by | tail or | head -N) and git fetch [-q] origin may sit between them and the push, joined by &&
// or ; (the timed-out lines had `git log --oneline -1 &&` there; master review of #908), but after `cd <dir> &&` a read
// joined by ; is refused (a failed cd would leave what follows in the starting folder). Neither step changes which
// branch HEAD names or the push config, so ownLease's checks of the push hold, but the commit's hooks run before the
// push and are trusted, as ownRepoPush trusts the clone's config (core.hooksPath): the guard is against a worker's own
// wrong-ref push, not a steered one. The add and commit run in a folder inside the worktree and in its own repo, where
// the push runs too (no second cd after them). The secret scan reads add, commit and push on one line already.
const MSG = String.raw`(?:"[^"$\x60\\!]*"|'[^']*')`;
const ADD = /^git add((?: [\w./@+,%-]+)+) && /;
// -a and --all (the files git already tracks, inside the worktree) join -q: -qam, -aqm, -am, -a -q -m (chained-push).
const COMMIT_OPT = String.raw`(?: -[aq]+| --quiet| --all)`;
const COMMIT = new RegExp(String.raw`^git commit${COMMIT_OPT}*(?: -[aq]*m ${MSG}${COMMIT_OPT}*)+ && `);
// git fetch of origin (named, never a bare fetch, which takes the branch's upstream remote) writes refs/remotes/origin/*
// under the default refspec, never the worktree or HEAD; a changed remote.origin.fetch is clone config, trusted as the push's is.
const FETCH = /^git fetch(?: -q| --quiet)* origin(?: &&|;) /;
const PRE_READ = /^(git (?:status|log|rev-parse|diff|show)(?: [\w./:@^~%=,+-]+)*)(?: \| (?:tail|head) -(?:n )?\d{1,4})?(?: &&|;) /;
const CD_AND = new RegExp(String.raw`^cd ${DIR}(?: &&|;) `);
// The git dir (by real path) is what a push reads, so it alone names the repo: a nested repo, a submodule and a repo
// elsewhere whose core.worktree names the worktree (its top folder is the worktree too) each have their own.
const gitDirOf = (d) => {
  const r = spawnSync('git', ['-C', d, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? real(r.stdout.trim()) : undefined;
};
// A path names files, never the folder itself (., ./, a/..) or a .git part; an empty part (a/ or a//b) waits too.
const badPath = (p) => /^[-/]/.test(p) || p.split('/').some((x) => x === '' || x === '.' || x === '..' || /^\.git$/i.test(x));
function commitless(command, cwd, worktree) {
  // One cd joined by && or by ; (then the steps run in the starting folder too when the cd fails); pushOf reads the cd
  // again on what is left and refuses a relative folder (CDPATH) or a .. part. Not CD itself: its (.*)$ stops at a
  // message's line break.
  const cd = CD_AND.exec(command);
  const pre = cd?.[0] ?? '';
  let rest = command.slice(pre.length);
  let fetched = false; // a fetch refreshes origin/<b>, which a bare --force-with-lease compares against: after one it is a plain force
  let stepped = false; // an add, commit or fetch step: reads alone before the push still go to the owner
  for (;;) {
    const a = ADD.exec(rest);
    const c = !a && COMMIT.exec(rest);
    const f = !a && !c && FETCH.exec(rest);
    const r = !a && !c && !f && PRE_READ.exec(rest);
    if (!(a || c || f || r)) break;
    if ((a && a[1].trim().split(' ').some(badPath)) || (r && !READ.test(r[1]))) return command;
    // After `cd <dir> &&`, a `;` would run the steps after it in the starting folder when the cd fails, unchecked.
    if ((r || f) && cd && !pre.endsWith('; ') && (r || f)[0].endsWith('; ')) return command;
    stepped ||= Boolean(a || c || f);
    fetched ||= Boolean(f);
    rest = rest.slice((a || c || f || r)[0].length);
  }
  // Each folder the add and commit may run in (the cd's, and the starting one when there is no cd or the cd may fail)
  // is inside the worktree and in its own repo (a clone or submodule made inside is another; a folder outside whose
  // .git names the worktree's git dir is outside): the push may name another folder (git -C <worktree> push), and
  // pushedBranch and ownRepoPush read only the push's own. No cd after them.
  const dirs = cd ? [unquote(cd[1]), ...(pre.endsWith('; ') ? [resolve(cwd || '.')] : [])] : [resolve(cwd || '.')];
  const wt = gitDirOf(worktree);
  if ((fetched && /--force-with-lease(?!=)/.test(rest)) || !stepped || /^cd\b/.test(rest) || !wt || dirs.some((d) => !inside(d, worktree) || gitDirOf(d) !== wt)) return command;
  return pre + rest;
}
const READ = new RegExp(String.raw`^(?:git (?:-C \S+ )?(?:status|log|rev-parse|diff|show)${NO_RUN}(?!.* -[^-\s=]*o)(?: .*)?|(?:tail|head) -(?:n )?\d{1,4})$`, 's');
// A READ step after `join`; tail or head reads only a pipe (alone it would wait on the call's own stdin).
function readStep(words, join) {
  return /^(?:;|&&|\|)$/.test(join) && READ.test(words.join(' ')) && (words[0] === 'git' || join === '|');
}
// The push part of `command` when every step after it is a READ step (readStep), else undefined. The push part is
// the line's first steps (cd …, the push, | tail -N), which PUSH or LEASE must still read as a whole.
// The rest of the line may hold only TAIL_CHARS (after its ` 2>&1`s): shellWords and the shell part ways on quotes,
// escapes, redirects and blanks (a quoted -C "a status", a quoted "1" before <, >&2file, NBSP: master reviews of #793),
// so no quote, backslash, < > $ ` ( ) { } * ? [ ] ! #, or blank but a space reaches READ; an assignment fails READ.
const TAIL_CHARS = /^[\w ./:@^~%=,+;&|-]*$/;
async function pushHead(command, cwd = '') {
  const { shellWords } = await import('./shell-words.mjs');
  const steps = shellWords(command);
  if (command.slice(steps.at(-1)?.end ?? 0).trim()) return undefined; // a trailing &
  const joins = steps.slice(1).map((st, j) => command.slice(steps[j].end, st.start).trim());
  for (let k = 0; k < steps.length - 1; k++) {
    const head = command.slice(0, steps[k].end).trimEnd();
    if (!/^(?:;|&&)$/.test(joins[k]) || (!pushOf(head, cwd, PUSH) && !pushOf(head, cwd, LEASE))) continue;
    if (!TAIL_CHARS.test(command.slice(head.length).replace(/ 2>&1(?= |\||;|$)/g, ''))) return undefined;
    return steps.slice(k + 1).every((st, i) => readStep(st.w.map((w) => w.t), joins[k + i])) ? head : undefined;
  }
  return undefined;
}
const DEFAULT_AUTO = 'push auto here is the default, which runs unasked only a plain or --force-with-lease push of your own branch as its own call (git push origin <your branch>, or HEAD, with at most one cd, then git add <files>, git commit [-a] -m "<message>", git fetch origin and plain git read steps joined by && before it, and plain reads after it); this line is not that, so the owner answers it (push it as its own call; for another branch, an explicit push auto for the repo or a push grant lets it run)';
// #679: a push the switch would let run but ownPush refused (serve ran it first, its reason in `refused.text`) leaves
// that reason in `why.text`.
export async function pushRunsBySwitch(input, worker, why = {}, refused = {}) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return false;
  try {
    const command = String(input.tool_input?.command ?? '');
    const { shellWords } = await import('./shell-words.mjs');
    const steps = shellWords(command);
    if (!steps.length || steps.some((s) => s.depth || s.here || s.out?.length || s.w.some((w) => w.dyn || w.glob || w.br) || !STEP.test(s.w.map((w) => w.t).join(' ')))) return false;
    const { gitActions } = await import('./secret-scan.mjs');
    const { defaults, effective, readSafety, scopesFor } = await import('./safety.mjs');
    const actions = gitActions(command, String(input.cwd || process.cwd()));
    const pushes = actions.filter((a) => a.kind === 'push');
    if (!pushes.length || actions.some((a) => a.kind === 'any' || a.blind || a.gone)) return false;
    const state = readSafety();
    const defs = defaults(readJson(settingsPath()) ?? {});
    const eff = pushes.map((a) => effective(state, 'push', scopesFor(a.ctx.dir, a.ctx.env, state), defs));
    // #717: under push ask too, the reason ownPush refused the worker's own push (it runs whatever the switch says).
    if (eff.some((e) => e.value === 'ask')) return false;
    // A push auto the owner did not confirm (the default) lets only ownPush's lines run, which serve tried first; a
    // bare --force, a + refspec, main, a tag or another branch still asks. #738: the reason says so, as `safety show`
    // does on the default push line.
    if (!eff.some((e) => e.scope === 'default')) return 'push-auto';
    // #1255: a joined line whose other part is what waits says which part, not what the default runs.
    if (!refused.text && refused.joined && !refused.pushPart) [why.text, why.other, why.by] = [refused.joined, true, 'line'];
    else [why.text, why.other] = !refused.text ? [DEFAULT_AUTO, true] : refused.other ? [`${refused.text}, and ${DEFAULT_AUTO}`, true] : [refused.text, false];
    return false;
  } catch {
    return false;
  }
}
// The branch a plain push in the worker's own worktree sends, or undefined: never main, master, HEAD or a ref path
// (heads/main is main), and git must know it as a local branch there and not as a tag (v1.2.3 pushes a tag), so the
// name pushes only that branch.
export function pushedBranch(input, worktree, re = PUSH) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return undefined;
  const { cwd, branch, start } = pushOf(String(input.tool_input?.command ?? ''), String(input.cwd ?? ''), re) ?? {};
  if (!branch || RESERVED.test(branch)) return undefined;
  if (!inside(cwd, worktree) || (start !== undefined && !inside(start, worktree))) return undefined;
  const has = (ref) => spawnSync('git', ['-C', cwd, 'show-ref', '--verify', '--quiet', ref], { stdio: 'ignore', timeout: 5000 }).status === 0;
  return has(`refs/heads/${branch}`) && !has(`refs/tags/${branch}`) ? branch : undefined;
}
const DENIED = 'Denied by the owner at the onscope master. Do not retry; record it in your thread and carry on.';
// #679: `asks`, the broker's pushAsks, leads the answer, so the worker can fix its own push (git branch --unset-upstream).
const unanswered = (secs, asks) => `${asks ? `push auto asks: ${asks}. ` : ''}No answer from the owner within ${secs} s, so this call did not run. Do not run it again unasked: ask the master in your thread (waiting_on_owner) and carry on with other work.${asks ? ' If you fix the push as the reason says, run the same call again.' : ''}`;
// #724: a go or grant reason (`by`) leads with its own words (approve.mjs asksLead), and only the push switch's reasons
// are the worker's to fix.
const unansweredBy = (secs, asks, by, lead) => (!asks || !by ? unanswered(secs, asks) : `${lead(by)}: ${asks}. ${unanswered(secs)}${RERUN(by)}`);
// #1255: a joined line's reason is the worker's own to fix, never the master's.
const RERUN = (by) => (by && by !== 'line' ? ' Once the master has done what the reason asks, run the same call again.' : '');
// #1011: a line that joins the worker's own push with other steps (a commit, a sed, a check) waits, though the push
// alone runs unasked (ownPush) and the other steps raise no request without it (measured: the push ask rule raised all
// three incident lines). So the deny says to split it, instead of sending the worker to the master.
const SPLIT = 'This line joins your own push with other steps, so as one line it needs the owner; your own push as its own call runs unasked. Run the push alone (`git push <its words> 2>&1 | tail -N`) and each other step (a commit, an edit, a check) as its own call now, with no `;`, `&&` or pipe joining them, instead of waiting or sending this line again. A step that still waits as its own call goes to the master in your thread.';
// #1074: the deny names the push call to send, word for word, so the worker resends it alone instead of rebuilding it.
const unansweredSplit = (secs, alone) => `No answer from the owner within ${secs} s, so this call did not run. ${splitText(alone)}`;
const splitText = (alone) => `${SPLIT} Run each step that came before the push first, then send the push as its own Bash call, word for word: ${alone.map((c) => `\`${c} 2>&1 | tail -3\``).join(', then ')}.`;
// The pushes of `input`, each as its own call (output cut taken off), when it is a line of more than one step whose
// every git push, taken as its own call, ownPush runs, else false: as many
// pushes as gitActions finds (a push in a form the word match reads past, such as git -c or GIT_DIR=… git, gives no
// hint), none hidden ('any', as after export GIT_DIR), each in the call's own folder (one cut from a cd or pushd would be
// judged in another).
async function splitPush(input, worker) {
  try {
    const command = String(input.tool_input?.command ?? '');
    if (input.tool_name !== 'Bash' || !/\bpush\b/.test(command)) return false;
    const { shellWords } = await import('./shell-words.mjs');
    const { gitActions } = await import('./secret-scan.mjs');
    const steps = shellWords(command);
    const pushes = steps.filter(({ w }) => w[0]?.t === 'git' && (w[1]?.t === 'push' || (w[1]?.t === '-C' && w[3]?.t === 'push')));
    if (steps.length < 2 || !pushes.length) return false;
    const cwd = resolve(String(input.cwd || process.cwd()));
    const actions = gitActions(command, cwd);
    const found = actions.filter((a) => a.kind === 'push');
    if (actions.some((a) => a.kind === 'any') || found.length !== pushes.length || found.some((a) => resolve(a.ctx.dir) !== cwd)) return false;
    const alone = pushes.map((st) => command.slice(st.start, st.end).trim());
    for (const c of alone) if (!(await ownPush({ ...input, tool_input: { ...input.tool_input, command: c } }, worker))) return false;
    return alone.map((c) => c.replace(/ 2>&1$/, ''));
  } catch {
    return false;
  }
}
// #1201: whether every step of a line splitPush would split, but its pushes, is known to need nobody, so the split is the whole
// answer and the owner is never asked. An allowlist: a step not on it (a delete, a send, a deploy, a script, an ask rule's or a
// declared command, anything unread) keeps the line waiting. It allows nothing: the line is denied either way.
const FILTER = /^(?:grep|head|tail|wc|cut)$/;
const PUT_BACK = /^git checkout(?: -q)? --((?: [\w./@+,%-]+)+)$/;
async function needsNobody(input, worker) {
  try {
    const command = String(input.tool_input?.command ?? '');
    const { shellWords } = await import('./shell-words.mjs');
    const { gateOf, insideTree } = await import('./gate.mjs');
    const steps = shellWords(command);
    const cwd = resolve(String(input.cwd || '.'));
    const others = [];
    let moved = false; // as in joinedPush: a fetch or a check before the push may refresh what a bare lease compares against
    let mutant = false; // a mutant probe came first: the worktree's only change is the mutant, so putting its file back loses no work
    for (const [i, s] of steps.entries()) {
      const sep = i ? command.slice(steps[i - 1].end, s.start).trim() : '';
      if (s.depth || s.here || !/^(?:;|&&|\|)?$/.test(sep)) return false;
      const words = s.w.map((x) => x.t);
      const text = command.slice(s.start, s.end).trim();
      if (words[0] === 'git' && (words[1] === 'push' || (words[1] === '-C' && words[3] === 'push'))) { // splitPush read it
        if (moved && /--force-with-lease(?!=)/.test(text)) return false; // it would be a plain force: never advised
        continue;
      }
      others.push(text);
      if (s.w.some((x) => x.assign)) return false;
      const plain = !s.w.some((x) => x.dyn || x.sub || x.glob || x.br) && s.out.every((o) => o.t === '/dev/null') && !/<|>&(?!\d)/.test(s.raw);
      if (sep === '|' ? follows(words) : neverEnds(words)) return false; // alone it would still hang: the wait names it
      if (sep === '|' && plain && FILTER.test(words[0])) continue;
      if (/^git fetch(?: -q| --quiet)* origin$/.test(text)) {
        moved = true;
        continue;
      }
      if (ECHO.test(text) || /^sleep \d+$/.test(text)) continue;
      // A git add is not passed over here: gateOf reads it below, and one it lets through is told to split, on purpose (#1342).
      if (COMMIT.exec(`${text} && `)?.[0] === `${text} && `) continue;
      // Each step is read in the call's own folder, so a cd may only go there.
      if (words[0] === 'cd') {
        if (plain && words.length === 2 && isAbsolute(words[1]) && real(words[1]) === real(cwd)) continue;
        return false;
      }
      const checks = isCheck(text, words, s.out, [cwd], (p) => insideTree(p, cwd, worker.worktree), true);
      if (checks) {
        moved = true;
        mutant ||= checks === 'mutant';
        continue;
      }
      // Named files only: a folder, or a path that is no regular file, may hold more than the mutant.
      const back = mutant && PUT_BACK.exec(text);
      if (back && back[1].trim().split(' ').every((p) => !badPath(p) && lstatSync(resolve(cwd, p), { throwIfNoEntry: false })?.isFile())) continue;
      if (words[0] === 'node' || gateOf({ tool_name: 'Bash', tool_input: { command: text }, cwd, root: worker.worktree })) return false;
      if (/^p?npm$/.test(words[0])) moved = true;
    }
    if (!/^[\s;]*$/.test(command.slice(steps.at(-1).end))) return false;
    return !askedBySettings(worker.worktree, others) && !(await ofDeclared(input, dataDir()));
  } catch {
    return false;
  }
}
// Owner 2027-01-01: a call that waits only because the broker cannot read or split it is denied at once, with how to write
// it, and never queued. unreadText gives that text for a Bash line of several steps, with a here-document, a zsh ${(…)…} flag or
// a push in a form not read here, when no step of it reads as a gate; else '' and the call waits as before. It allows nothing: a
// gate hidden in a variable, a script or a folder the text does not tell is denied too, and each part is judged again when
// the worker sends it alone. A gate: a label of gate.mjs, a push git can be read to send anywhere but to the own branch, a
// publish or deploy by name (launchFile too), a file that loosens onscope (GUARDED), an ask rule's or a declared command.
const LAUNCH = /^(?:.*:)?(?:publish|deploy|release|destroy)(?::.*)?$/i;
const LAUNCH_FILE = /^(?:.*[/._-])?(?:publish|deploy|release|destroy)(?:[._-][\w.-]*)?$/i;
// The words that name the script or task a command runs (./deploy.sh, node scripts/release.mjs, make deploy-prod), never its
// arguments, nor the files of node --test. An interpreter's words count up to its script file, as an option may take a value.
function launchFile(words, sh) {
  const [prog, ...rest] = [String(words[0] ?? '').split('/').at(-1), ...words.slice(1)];
  if (prog === 'npx') return rest.length > 0 && launchFile(rest.slice(Math.max(0, rest.findIndex((x) => !x.startsWith('-')))), sh);
  if (prog === 'uv' && rest[0] === 'run') return launchFile(rest.slice(1), sh);
  if (prog === 'make') return rest.some((x) => LAUNCH_FILE.test(x));
  if (prog === 'npm') return rest[0] === 'run' && LAUNCH_FILE.test(rest.slice(1).find((x) => !x.startsWith('-')) ?? '');
  if (!/^(?:\.|source|tsx)$/.test(prog) && !sh.SHELLS.test(prog) && !sh.INTERP.test(prog)) return LAUNCH_FILE.test(words[0] ?? '');
  const file = rest.findIndex((x) => /\.(?:sh|bash|zsh|[cm]?js|tsx?|py|rb|pl|php|lua)$/.test(x));
  return !rest.includes('--test') && rest.slice(0, file < 0 ? undefined : file + 1).some((x) => LAUNCH_FILE.test(x));
}
const WORD = /^[\w./:=@%+,-]+$/;
const FORCES = /^(?:-[a-zA-Z]*[fd][a-zA-Z]*|--(?:force|delete|tags|mirror|all|branches|prune|follow-tags)|\+.*|v\d[\w.]*|(?:.*:)?\+?(?:refs\/heads\/)?(?:main|master)|(?:.*:)?refs\/tags\/.*|:.+)$/;
async function unreadText(input, worker) {
  try {
    if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions' || !worker?.worktree) return '';
    const command = String(input.tool_input?.command ?? '');
    const { bare, readings } = await import('./delete-match.mjs');
    const { gateOf, GUARDED } = await import('./gate.mjs');
    const sh = await import('./shell-words.mjs');
    const ghOf = await asGh(dataDir());
    const steps = sh.shellWords(command);
    const cut = (s, i) => command.slice(steps[i].end, s.start).trim() === '|' && CUT_STEP.test(command.slice(s.start, s.end).trim());
    const joined = steps.some((s) => s.here) || /\$\{\(/.test(command) || !steps.slice(1).every(cut);
    let unread = joined;
    let form = ''; // a push in a form or a folder not read here: 'lease' or 'plain'
    let late = false; // a bare lease push with a step before it
    const makes = steps.some(({ w }) => w[0]?.t === 'git' && w.some((x) => /^(?:init|clone)$/.test(x.t)));
    let removes = false;
    const own = []; // each own push as the call to send
    for (const all of readings(command)) {
      let at = resolve(String(input.cwd || '.')); // the folder a step runs in, null once the text does not tell it
      for (const s of all) {
        const { w } = bare(s.w);
        const words = ghOf(w.map((x) => x.t));
        const prog = String(words[0] ?? '').split('/').at(-1);
        const move = folderMoves({ ...s, w }, at ?? undefined, s.w.slice(0, s.w.length - w.length).map((x) => x.t));
        if (move) at = move.to && at !== null && gitDirOf(move.to) ? move.to : null;
        if (prog === 'git') {
          const dir = words[1] === '-C' ? words[2] ?? '' : undefined;
          const args = words.slice(dir === undefined ? 1 : 3);
          const behind = /^-/.test(args[0] ?? '') ? args.indexOf('push') : -1; // git's other options before the push
          if (args[0] === 'push' || behind > 0) {
            const from = at && (dir === undefined || WORD.test(dir)) ? resolve(at, dir ?? '') : null;
            const told = from && gitDirOf(from) && behind < 0;
            if (!told || w.some((x) => x.dyn || x.sub || x.glob || x.br)) {
              // What the words say outright (main, a tag, a force) is a gate all the same, but in a folder the text does not
              // tell on a line that makes a repo: that is most likely the scratch repo.
              if (args.slice(Math.max(behind, 0) + 1).some((x) => FORCES.test(x)) && (told || !makes)) return '';
              unread = true;
              form = args.some((x) => x.startsWith('--force-with-lease')) ? 'lease' : 'plain';
              continue;
            }
            const call = await ownCall(input, worker, from, args.slice(1));
            if (!call) return '';
            own.push(call);
            late ||= / --force-with-lease /.test(call) && s !== all[0];
            continue;
          }
        }
        const plain = (prog === 'git' ? ['git', ...words.slice(words[1] === '-C' ? 3 : 1)] : [prog, ...words.slice(1)]).filter((x) => WORD.test(x));
        const label = plain.length ? gateOf({ tool_name: 'Bash', tool_input: { command: plain.join(' ') }, cwd: worker.worktree, root: worker.worktree }) : '';
        // A removal whose target the shell fills in ($T/x): Claude Code's own check asks about it, and no one can read what it
        // would remove.
        if (/^(?:rm|rmdir|unlink|shred)$/.test(prog) && w.slice(1).some((x) => x.dyn || x.sub)) {
          unread = removes = true;
          continue;
        }
        if (label && !label.startsWith('cannot tell')) return '';
        if (launchFile(words, sh) || words.some((x) => LAUNCH.test(x) || /(?:^|\/)safety\.mjs$/.test(x)) || [...words, ...s.out.map((o) => o.t)].some((x) => GUARDED.test(x))) return '';
        if (prog === 'find' && words.some((x) => /^-delete$|^(?:.*\/)?(?:rm|rmdir|unlink|shred)$/.test(x))) return '';
        if (askedBySettings(worker.worktree, [s.raw.trim(), words.join(' ')])) return '';
      }
    }
    // One push of the own branch, in a form ownPush does not read, is its own reason.
    if (!unread && !own.length) return '';
    if (await ofDeclared(input, dataDir())) return '';
    const calls = [...new Set(own)];
    const branch = headBranch(worker.worktree);
    const leased = `git push --force-with-lease=${branch}:<the commit you last saw on origin> origin ${branch}`;
    if (form && !joined && !own.length) {
      const call = branch && (await ownCall(input, worker, worker.worktree, ['origin', branch]));
      const send = !call ? 'git push origin <your branch>' : form === 'lease' ? leased : call;
      return `${UNREAD}: a push is read only when it runs from your own worktree, every word written out${form === 'lease' ? ', the commit of the lease too' : ''}, with no \`git -c\`, no \`-C\` or \`env\` to another folder and no variable. If you mean your own branch, send \`${send} 2>&1 | tail -3\`; a push of another branch goes to the owner first. ${NO_YES}`;
    }
    // A bare lease compares against origin/<b>, which a step before it may have refreshed: after one it would be a plain force.
    const push = !calls.length ? '' : late
      ? ` Your own push here has a bare --force-with-lease, and a step before it may have refreshed what it compares against: send it alone as \`${leased} 2>&1 | tail -3\`.`
      : ` Send your own push as its own Bash call, word for word: ${calls.map((c) => `\`${c} 2>&1 | tail -3\``).join(', then ')}.`;
    return `${UNREAD}${REWRITE}${removes ? ' Remove files with `trash <path>`, or name the path itself, never a variable.' : ''} ${NO_YES}${push}`;
  } catch {
    return ''; // as before there was this rule: the call waits for the owner
  }
}
const UNREAD = 'This call did not run, and the owner was not asked. The guard cannot read it as written';
const REWRITE = ', so write it again: one command per Bash call, with no pipe (but `| tail -N` at its end), `;`, `&&`, new line, here-document, `$(…)` or `${(…)…}` joining or hiding steps; a script or a text goes into a file in your worktree with the Write tool, and its run is a call of its own; write a folder and a branch out in full, never in a variable.';
// Alone, a step that gate.mjs cannot tell may raise no request at all in bypassPermissions.
const NO_YES = 'This refusal is no yes, and splitting a line is no way past a gate: a step that deletes for good, spends money, touches production or sends something to others is not run, alone either; put it to the owner first, as an [อนุมัติ] question in your thread.';
// The own push with these words (after `git push`, run in folder `from`) as the plain call ownPush runs, or undefined.
async function ownCall(input, worker, from, words) {
  const rest = words.filter((x) => !/^(?:-v|--verbose|--progress|--no-progress|--porcelain)$/.test(x));
  const flags = rest.filter((x) => x.startsWith('-'));
  const refs = rest.filter((x) => !x.startsWith('-'));
  if (!refs.length) {
    const to = gitDirOf(from) === gitDirOf(worker.worktree) ? bareOwn(worker.worktree) ?? sendsNone(worker.worktree) : undefined;
    if (!to) return undefined;
    refs.push('origin', to);
  }
  const call = ['git', 'push', ...flags, ...refs].join(' ');
  return (await ownPush({ ...input, cwd: from, tool_input: { command: call } }, worker)) ? call : undefined;
}
// The branch checked out, when git refuses a bare push of it since its config names no one place to send it (measured: exit 128
// under simple or nothing with no upstream, or one of another name): no gate, as nothing would be sent.
function sendsNone(worktree) {
  const run = (...a) => spawnSync('git', ['-C', worktree, ...a], { encoding: 'utf8', timeout: 5000 });
  const branch = headBranch(worktree);
  const def = run('config', '--get', 'push.default');
  if (!branch || !(def.status === 1 || (def.status === 0 && /^(?:simple|nothing)\n$/.test(def.stdout)))) return undefined;
  if (run('config', '--get-regexp', '^remote\\..*\\.(push|mirror)$').status !== 1) return undefined;
  const to = run('for-each-ref', '--format=%(push:remotename) %(push)', `refs/heads/${branch}`);
  return to.status === 0 && /^(?:origin)?$/.test(to.stdout.trim()) ? branch : undefined; // another remote's name: it may send there
}
// A worker's `git push --force-with-lease origin <its branch>`: the same shapes as PUSH, no +, no :<other>. #914: also
// with the lease written out, `--force-with-lease=<its branch>:<object id>` (or refs/heads/<its branch>), the ref named
// (`lr`) checked by pushOf to be the branch pushed, the value 7 to 64 hex digits (SHA-1 or SHA-256); an empty value (must not exist) or a ref as the value still asks.
const LEASE = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-u|--set-upstream|-q|--quiet))* ${LEASE_FLAG}(?: (?:-u|--set-upstream|-q|--quiet))* ${OWN}${CUT}`);
// #756: the fix for a clone with no origin/HEAD (cloned with --no-checkout of a bare, --single-branch of another branch).
// The fix works in a clone made with --single-branch of another branch too, where set-head alone fails (no
// origin/<default> to point at): the default is added to the fetched branches first (master review of #851).
const SET_HEAD = 'run git remote set-branches --add origin <default> && git fetch origin && git remote set-head origin <default> in your clone, with <default> the default branch, such as main';
// The clone's default branch: origin/HEAD, else the base worker.mjs branched the worker's branch from (git records it
// as the branch's first reflog line, `branch: Created from origin/main`). undefined when neither can be read.
function defaultOf(run, worktree, branch) {
  const def = run(worktree, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
  if (def.status === 0) return /^origin\/./.test(def.stdout.trim()) ? def.stdout.trim().slice(7) : '';
  const log = run(worktree, 'reflog', 'show', '--format=%gs', `refs/heads/${branch}`);
  const m = log.status === 0 && /^branch: Created from (?:refs\/remotes\/|remotes\/)?(?:origin\/)?((?!HEAD$)[\w./-]+)$/.exec(log.stdout.trimEnd().split('\n').at(-1));
  return m && !/^(?:refs\/|[0-9a-f]{7,40}$)/.test(m[1]) ? m[1] : undefined;
}
// A push of `branch` from folder `dir` sends only the worker's own branch: `dir` is in the worktree's own repo (not one
// made inside it, git init sub, nor a submodule), no push mapping, upstream of another name or push.followTags sends it
// elsewhere or sends more, and it is not the clone's default branch. Other config written earlier (pushurl,
// pushInsteadOf, submodule recursion, sshCommand, hooksPath, receivepack, mirror) is trusted: the guard is against a
// worker's own wrong-ref push, not a steered one. A default that cannot be read refuses the push, except the merge push
// (`merge` true): that one goes to main itself, so whether the branch is the default does not matter.
// #679: each refusal also leaves a short reason in plain words in `why.text`, which the queued request carries.
function ownRepoPush(dir, worktree, branch, merge = false, why = {}) {
  const run = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', timeout: 5000 });
  const no = (text) => ((why.text = text), false);
  const gd = gitDirOf(dir);
  if (!gd || gd !== gitDirOf(worktree)) return no(gd && gitDirOf(worktree) ? `the push runs in another repo (${dir}), not your worktree's` : `the repo of ${dir} or of your worktree cannot be read`);
  if (run(worktree, 'config', '--get-all', 'remote.origin.push').status !== 1) return no('the clone sets remote.origin.push, a push mapping that can send it to another ref');
  // push.default upstream (in any scope) sends `git push origin <b>` to the branch's upstream, so an upstream set to
  // origin/main pushes it to main. Only none, or its own name, keeps the destination <b> whatever push.default says.
  const up = run(worktree, 'config', '--get-all', `branch.${branch}.merge`);
  // Measured with git 2.98: any other push.default sends it to <b>, so an upstream of another name (a branch made from
  // origin/main) holds the push only under upstream or tracking, or a value not known here. The merge push is as before.
  const plain = () => {
    const def = run(dir, 'config', '--get', 'push.default');
    return !merge && (def.status === 1 || (def.status === 0 && /^(?:simple|current|nothing|matching)\n$/.test(def.stdout)));
  };
  if (!(up.status === 1 || (up.status === 0 && (up.stdout === `refs/heads/${branch}\n` || plain())))) {
    // A failed spawn leaves stdout null: the reason then says the upstream cannot be read, and the push still queues.
    if (up.status !== 0) return no(`the upstream of branch ${branch} cannot be read`);
    const remote = String(run(worktree, 'config', '--get', `branch.${branch}.remote`).stdout ?? '').trim();
    const other = up.stdout.split('\n').find((l) => l && l !== `refs/heads/${branch}`)?.replace(/^refs\/heads\//, '');
    // The fix in the state found: git branch --unset-upstream exits 128 with no branch.<b>.remote, and with the key in
    // global config, so each key is unset in each scope that sets it.
    const fix = ['merge', 'remote'].flatMap((k) => {
      const r = run(worktree, 'config', '--show-scope', '--get-all', `branch.${branch}.${k}`);
      const scopes = r.status === 0 ? [...new Set(String(r.stdout ?? '').split('\n').filter(Boolean).map((l) => l.split('\t')[0]))] : [];
      return scopes.map((sc) => (/^(?:local|global|system|worktree)$/.test(sc) ? `git config ${sc === 'local' ? '' : `--${sc} `}--unset-all branch.${branch}.${k}` : `unset branch.${branch}.${k} where ${sc} config sets it`));
    }).join(' && ');
    return no(`${other ? `branch ${branch} tracks ${remote && remote !== '.' ? `${remote}/` : ''}${other} (upstream of another name)` : `branch ${branch} sets its own name as its upstream more than once`}: run ${fix || 'git branch --unset-upstream'}`);
  }
  // push.followTags in any scope also sends the annotated tags the commits reach.
  if (run(worktree, 'config', '--bool', 'push.followTags').stdout.trim() === 'true') return no('push.followTags is true, so the push sends tags too');
  const def = defaultOf(run, worktree, branch);
  if (def === undefined) return merge || no(`the clone's default branch cannot be read (origin/HEAD and the branch's reflog name none): ${SET_HEAD}`);
  return def === '' ? no('the clone\'s origin/HEAD names no branch of origin') : def === branch ? no(`${branch} is the clone's default branch`) : true;
}
// #1134: a worker moved to a second branch of its own (git switch -c) and every push of it went to the owner. A branch
// counts as made by the worker when git's oldest reflog line for it is its creation (`branch: Created from …`), dated at
// or after the worker's start (to the second, as git dates it), and it is none of: main, master, the clone's default
// branch, a branch another registered worker was started on, or one whose origin/<branch> ref was there before the
// worker started (an existing remote branch checked out anew). A reflog that cannot be read counts as not made here.
let registry = []; // the other workers in workers.json, set before serve
function madeSince(worker, branch) {
  const since = startedMs(worker);
  if (!Number.isFinite(since) || /^(?:main|master)$/.test(branch)) return false;
  if (registry.some((w) => w !== worker && w?.branch === branch)) return false;
  const run = (...a) => spawnSync('git', ['-C', worker.worktree, ...a], { encoding: 'utf8', timeout: 5000 });
  const def = defaultOf((_, ...a) => run(...a), worker.worktree, branch);
  if (!def || def === branch) return false;
  // The oldest line of a ref's reflog: { at: epoch ms, what }, or undefined.
  const first = (ref) => {
    const r = run('reflog', 'show', '--date=unix', '--format=%gd%x09%gs', ref);
    const m = r.status === 0 && /@\{(\d+)\}\t(.*)$/.exec(r.stdout.trimEnd().split('\n').at(-1) ?? '');
    return m ? { at: Number(m[1]) * 1000, what: m[2] } : undefined;
  };
  const start = Math.floor(since / 1000) * 1000;
  const made = first(`refs/heads/${branch}`);
  if (!made || !/^branch: Created from /.test(made.what) || made.at < start) return false;
  const remote = run('show-ref', '--verify', '--quiet', `refs/remotes/origin/${branch}`);
  if (remote.status === 0) {
    const seen = first(`refs/remotes/origin/${branch}`);
    if (!seen || seen.at < start) return false;
  } else if (remote.status !== 1) return false;
  return true;
}
// The worker's own branch a lease push (or with `re` MERGE, a merge push) sends, or undefined: the branch checked out in its worktree (worktrees share
// one clone's refs, so another worker's branch is a local branch here too), pushed from the worktree's own repo (not
// one made inside it, git init sub) to itself (a remote.origin.push mapping would send it to another ref, main, with no
// :<dst> on the line), and never the clone's default branch.
// Only the merge push (`merge` true, goPush) passes a clone's default branch it cannot read.
function ownLease(input, worker, re, merge = false, why = {}, goBranch = undefined) {
  const branch = pushedBranch(input, worker.worktree, re);
  if (!branch) return undefined;
  if (headBranch(worker.worktree) !== branch) return (why.text = `${branch} is not the branch checked out in your worktree`), (why.other = true), undefined;
  // #846 item 4: own is the branch the worker was started on (workers.json branch), not one it switched to later (a
  // shared branch); a record from before 0.4.23 has none, and then HEAD's branch stands in. #1134: also a branch it
  // made in its worktree since it started (madeSince), and for the merge push the branch the master's go names.
  if (typeof worker.branch === 'string' && worker.branch !== branch && !(merge && goBranch === branch) && !madeSince(worker, branch)) return (why.text = `${branch} is not the branch you were started on (${worker.branch})`), (why.other = true), (why.started = true), undefined;
  return ownRepoPush(pushOf(String(input.tool_input.command), String(input.cwd ?? ''), re).cwd, worker.worktree, branch, merge, why) ? branch : undefined;
}
// The worker's latest go, recorded since it started and spent by no merge yet (a go-merge record carrying its id), or
// null with the reason given to `no`. Read under the approvals lock by goPush and goMerge, which spend it.
function unspentGo(lib, D, worker, no) {
  const all = lib.entries(join(D, lib.APPROVALS_FILE));
  const recs = all.filter((r) => r?.worker === worker.name);
  // Only a go recorded since this worker started: a name is used again after --end, and an old unspent go
  // (its merge landed another way) must not carry a new worker's push.
  // #717: a `started` missing or not the ISO time worker.mjs writes (a hand-edited entry; Date.parse reads '2026' as
  // a date) refuses, never reads as 0, the dawn of time.
  const since = startedMs(worker);
  if (!Number.isFinite(since)) return no('your started in workers.json is not an ISO time, so no go can be dated after it: ask the master, never edit workers.json'), null;
  const go = recs.findLast((r) => r.kind === lib.GO && Date.parse(r.at) >= since);
  if (!go || typeof go.id !== 'string') return no('no go from the master since you started: ask the master for --go'), null;
  if (go.deploys === lib.JUDGED) return no(`the go ${go.id} is from the approvals judge, which is taken out, so it is no yes: ask the master for a new --go on the owner's yes`), null;
  // #717: the go is spent when the merge is let through, so a merge the remote refused needs a new --go.
  if (recs.some((r) => r.carried === go.id && r.proof === 'go-merge')) return no(`the go ${go.id} was spent on an earlier merge push: ask the master for a new --go`), null;
  // #1327: a hold since the go, or a ship go past its hour.
  const gone = lib.goVoid(go, all);
  if (gone) return no(`${gone}: ask the master for a new --go`), null;
  return go;
}
const spend = (lib, D, input, worker, go) => lib.record(D, {
  at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: lib.requestLine({ tool: input.tool_name, input: input.tool_input }),
  decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: go.id, session: input.session_id,
});

// #1201: GitHub's own merge goes into the base the PR has now, and its pin is the head alone, so any go that names the PR's base is
// held to it: one read, on a merge call alone. A push to main names its base itself and reads nothing.
// Read before the approvals lock (it asks the remote); the function returned says why the go read under the lock does not
// carry the merge, or ''.
async function baseStop(lib, D, worker, sent) {
  const go = unspentGo(lib, D, worker, () => {});
  let why = '';
  if (go && go.pr !== undefined && sent.pr === go.pr && go.into !== undefined && go.github) {
    try {
      const into = await lib.baseNow(go);
      if (into !== go.into) why = `PR #${go.pr} goes into ${into} now, not ${go.into}, which the go ${go.id} is for: ask the master for a new --go`;
    } catch (err) {
      why = `the base of PR #${go.pr} could not be read (${String(err?.message ?? err).split('\n')[0].slice(0, 200)}): run the merge again`;
    }
  }
  return (now) => (now.id === go?.id ? why : `the go changed to ${now.id} meanwhile: run the merge again`);
}

// #995: a GitHub-side merge by a worker (gh pr merge, gh api …/pulls/<n>/merge, raised by the worker settings' ask
// rules) runs on the master's go as the merge push does, and spends it: one gh call of plain words (no shell operator,
// quote or expansion, no --admin) that pins the go's reviewed head (gh pr merge --match-head-commit <sha>, or the merge
// endpoint's sha field), so GitHub itself refuses the merge when the PR's head is not that commit. Any other form,
// an unpinned merge included, waits for the owner, where no yes runs it (#1132, mergeCall).
const GH_MERGE = /^gh (?:pr merge|api)(?: [\w./:#=@-]+)*$/;
async function goMerge(input, worker, D, why = {}) {
  if (input.tool_name !== 'Bash') return false;
  const command = String(input.tool_input?.command ?? '').trim();
  if (!GH_MERGE.test(command)) return false;
  const words = command.split(' ');
  const api = words[1] === 'api';
  // gh api calls that name no merge path are not this rule's (the ask rules raise only merge paths).
  if (api && !words.some((w) => /pulls\/.*\/merge/.test(w))) return false;
  const no = (text) => ((why.text = text), (why.by = 'go'), false);
  // #1201: the shell drops it and all after it, the pin too, and gh then merges the current branch's PR.
  if (words.some((w) => w.startsWith('#'))) return no('a word that starts with # is a comment to the shell: name the PR by its number alone. It is no go merge, and no press in the pane runs it');
  // Read as gh reads it, on an allowlist (master review of #1005): each option a go merge takes, with its value when
  // it takes one, written `--name value` or `--name=value`, so a merge path or the pin flag given as another option's
  // value is neither. Any other option (--auto, --bogus, --help, -H, --input …) or a short option with its value in
  // one word (-Fsha=…, -XDELETE) waits for the owner, so no go is spent on a call that merges nothing or merges later.
  const VALUED = api ? /^(?:-X|--method|-f|-F|--field|--raw-field)$/ : /^(?:--match-head-commit|-R|--repo|-t|--subject|-b|--body|-F|--body-file)$/;
  const FLAGS = api ? /^$/ : /^(?:-s|--squash|-m|--merge|-r|--rebase|-d|--delete-branch)$/;
  const WHY = { '--admin': 'a merge with --admin skips the repo\'s rules', '--auto': 'an auto-merge lands later, on whatever head the branch has then', '--disable-auto': '--disable-auto is no merge, so it spends no go', '--input': 'a merge with --input sends a body the broker cannot read' };
  const opts = [];
  const positional = [];
  for (let i = api ? 2 : 3; i < words.length; i++) {
    const w = words[i];
    const [n, v] = /^--[\w-]+=/.test(w) ? [w.slice(0, w.indexOf('=')), w.slice(w.indexOf('=') + 1)] : [w, undefined];
    if (!n.startsWith('-')) positional.push(w);
    else if (VALUED.test(n)) opts.push([n, v ?? words[++i]]);
    else if (FLAGS.test(n) && v === undefined) opts.push([n]);
    else return no(`${WHY[n] ?? `${n.slice(0, 40)} is no option a go merge takes${/^-[^-]./.test(n) ? ' (write a short option and its value apart)' : ''}`}: it is no go merge, and no press in the pane runs it`);
  }
  if (positional.length !== 1 || (api && !/^\/?repos\/[\w.-]+\/[\w.-]+\/pulls\/\d+\/merge$/.test(positional[0]))) return no(api ? 'a go merge names the endpoint once, as repos/<owner>/<repo>/pulls/<n>/merge: it is no go merge, and no press in the pane runs it' : 'a go merge names one PR: it is no go merge, and no press in the pane runs it');
  const named = (re) => opts.filter(([n]) => re.test(n));
  // gh takes the last of several, so a go checked against the first would merge in another repo.
  if (named(/^(?:-R|--repo)$/).length > 1) return no('the merge names more than one repo: it is no go merge, and no press in the pane runs it');
  // The merge endpoint takes PUT alone, named once: gh sends POST without -X, which the endpoint refuses (a 404), and
  // a go spent on that call would be lost.
  const method = named(/^(?:-X|--method)$/);
  if (api && !(method.length === 1 && method[0][1] === 'PUT')) return no('a merge call goes through only with -X PUT, named once: add it, since no press in the pane runs it');
  // The endpoint's fields: sha, merge_method, commit_title and commit_message, nothing else.
  const fields = named(/^(?:-f|-F|--field|--raw-field)$/).map(([, v]) => v ?? '');
  const odd = fields.find((v) => !/^(?:sha|merge_method|commit_title|commit_message)=/.test(v));
  if (odd !== undefined) return no(`the field ${odd.split('=')[0].slice(0, 40) || '(empty)'} is none a go merge takes: it is no go merge, and no press in the pane runs it`);
  // The pinned sha: --match-head-commit <sha>; on the endpoint, the one field named sha.
  const pinned = api ? fields.filter((v) => /^sha=/.test(v)).map((v) => v.slice(4)) : named(/^--match-head-commit$/).map(([, v]) => v ?? '');
  if (pinned.length !== 1 || !/^[0-9a-f]{40}$/.test(pinned[0])) return no(`the merge names no head: run it with ${api ? '-X PUT … -f sha=<the reviewed head, 40 hex>' : '--match-head-commit <the reviewed head, 40 hex>'}, the head the master's go names, since no press in the pane runs it`);
  try {
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { withLock } = await import('./lib/lock.mjs');
    // The PR the call names, by number or by its address; a branch name tells none (NaN), so a go for a PR does not carry it.
    const at = (api ? /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/(\d+)\/merge$/ : /^(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/)?(\d+)$/).exec(positional[0]);
    const sent = { pr: Number(at?.[2]), repo: at?.[1] ?? named(/^(?:-R|--repo)$/)[0]?.[1]?.replace(/^(?:https:\/\/)?github\.com\//, '').replace(/\.git$/, '') }; // as gh reads it: [HOST/]OWNER/REPO or its URL
    const stop = await baseStop(lib, D, worker, sent);
    return withLock(join(D, lib.APPROVALS_FILE), () => {
      const go = unspentGo(lib, D, worker, no);
      if (!go) return false;
      const moved = stop(go);
      if (moved) return no(moved);
      // #1201: two PRs can stand at one head, so the pin alone does not say which one the go is for. An older go names no PR.
      if (go.pr !== undefined && (sent.pr !== go.pr || (sent.repo && go.github && sent.repo.toLowerCase() !== go.github.toLowerCase()))) return no(`the go ${go.id} is for PR #${go.pr}${go.github ? ` of ${go.github}` : ''}: name that PR by its number, or ask the master for a go for this one`);
      if (go.head !== pinned[0]) return no(`the go ${go.id} is for ${String(go.head ?? 'no head').slice(0, 12)}, not ${pinned[0].slice(0, 12)}: ask the master for a go at the PR's head`);
      spend(lib, D, input, worker, go);
      return true;
    });
  } catch {
    return false; // a library or the lock that fails: the request is queued, as any other
  }
}

// #1132: a worker's merge ran 13 s after the owner pressed merge on its [อนุมัติ] question, with no go recorded: a go-held
// merge waited in the pane like any request, and an allow there (the owner's press, or the master's --approve) let it
// run. The owner's press is the deploy yes, not the go, so a merge call never runs on a press, --approve or re-offer:
// only goPush or goMerge let one through. A merge call is a simple command of the line that is a GitHub-side merge (gh
// pr merge, gh api naming pulls/<n>/merge, mergePullRequest or PullRequestAutoMerge, as the worker settings' ask rules
// raise them) or a git push that writes main, master or the clone's default branch (a refspec's destination, HEAD or a
// bare push while that branch is checked out, --all, --mirror). A line the parser fails on holds nothing (it waits as
// before). Gives a short reason, or ''.
// #1491: in a folder the line moved to (folderMoves) the branch is not read, so a push that does not write it out is held as
// one of main. A cd that stays in the worker's own worktree, or in the call's folder, is no such move; a repo nested there is one.
const AWAY = 'a push with no branch written out, in another folder than the call\'s, is read as a push of main (if it is another branch, write it out: git push origin <branch>): it';
// #1253: a step that runs the owner's pinned gh wrapper is read as gh (`ghOf`, asGh), wherever it stands on the line.
async function mergeCall(input, worker, ghOf) {
  if (input.tool_name !== 'Bash') return '';
  try {
    const [{ shellWords }, { bare }] = await Promise.all([import('./shell-words.mjs'), import('./delete-match.mjs')]);
    const cwd = String(input.cwd || worker.worktree || process.cwd());
    const run = (...a) => spawnSync('git', ['-C', worker.worktree, ...a], { encoding: 'utf8', timeout: 5000 });
    let defaults;
    const isDefault = (b) => {
      const name = b.replace(/^\+/, '').replace(/^(?:refs\/)?heads\//, '');
      if (/^(?:main|master)$/.test(name)) return true;
      defaults ??= (worker.worktree && defaultOf((_, ...a) => run(...a), worker.worktree, headBranch(worker.worktree) ?? '')) || '';
      return Boolean(defaults) && name === defaults;
    };
    // #1445: a push that surely stays on this disk is no merge, whatever branch it names.
    const command = String(input.tool_input?.command ?? '');
    const near = /\bpush\b/.test(command) && worker.worktree ? await localPushes(command, resolve(cwd), worker.worktree) : undefined;
    const own = (d) => real(d) === real(cwd) || (inside(d, worker.worktree) && gitDirOf(d) === gitDirOf(worker.worktree));
    // A move ends with its ( ): by depth, the folder a cd left each one in (null: not told), and the least depth of an eval, source or export.
    const at = [];
    let lineAt = Infinity;
    let prev;
    for (const s of near?.steps ?? shellWords(command)) {
      // #1474: read without the keywords, assignments and wrappers before it (then, env -C <dir>, timeout 60).
      const step = { ...s, w: bare(s.w.filter((x, i) => !(x.assign && s.w.slice(0, i).every((y) => y.assign)))).w };
      const front = s.w.slice(0, s.w.length - step.w.length).map((x) => x.t);
      const back = prev ? closedTo(prev, s, command) : 0;
      if (back === undefined) at.forEach((d, k) => k && (at[k] = null)); // not told: as after a move
      else {
        at.length = Math.min(at.length, back + 1);
        if (lineAt > back) lineAt = Infinity;
      }
      prev = s;
      const here = at.findLast((d) => d !== undefined);
      const move = folderMoves(step, here === undefined ? cwd : here, front);
      if (move?.to !== undefined) at[s.depth] = move.to;
      if (move?.line) lineAt = Math.min(lineAt, s.depth);
      const moved = Boolean(move?.step) || s.depth >= lineAt;
      if (near && isPushStep(step) && !moved && !front.some((x) => /^\w+\+?=/.test(x)) ? near.local(step) : near?.pass(s)) continue;
      const words = ghOf(step.w.map((x) => x.t));
      const prog = String(words[0] ?? '').split('/').at(-1);
      if (prog === 'gh') {
        // gh takes -R/--repo <repo> before the subcommand too (gh pr -R acme/app merge 7, measured for #1005).
        const args = words.slice(1).filter((x, k, a) => !x.startsWith('-') && !/^(?:-R|--repo)$/.test(a[k - 1] ?? ''));
        if (args[0] === 'pr' && args[1] === 'merge') return 'gh pr merge';
        if (words[1] === 'api' && words.some((x) => /pulls\/[^/\s]+\/merge\b|mergePullRequest|PullRequestAutoMerge/i.test(x))) return 'a merge through gh api';
        continue;
      }
      if (prog !== 'git') continue;
      // git's own options before the subcommand: -C <dir>, -c <k=v>, --git-dir <p> and the others that take a value
      // as the next word (master review of #1142), or written --name=value.
      let i = 1;
      let dir = here ?? cwd;
      let away = here === null || (here !== undefined && !own(here));
      while (i < words.length && words[i].startsWith('-')) {
        if (words[i] === '-C') {
          dir = resolve(dir, words[++i] ?? '');
          if (isAbsolute(words[i] ?? '')) away = false; // wherever the line stands
        } else if (/^(?:-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--list-cmds)$/.test(words[i])) i++;
        i++;
      }
      const shortName = (spec) => {
        const dst = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec;
        return dst.replace(/^\+/, '').replace(/^(?:refs\/)?heads\//, '');
      };
      if (words[i] !== 'push') {
        // A git line read past (an option this list lacks): fail closed when a later push word names the default.
        const j = words.indexOf('push', i);
        const hit = j > 0 && words.slice(j + 1).find((x) => !x.startsWith('-') && isDefault(shortName(x)));
        if (hit) return `a push to ${shortName(hit)}`;
        continue;
      }
      const rest = words.slice(i + 1);
      if (rest.some((x) => /^--(?:all|mirror|branches)$/.test(x))) return 'a push of every branch';
      const VALUED = /^(?:--repo|--receive-pack|--exec|-o|--push-option)$/;
      const pos = rest.filter((x, k) => !x.startsWith('-') && !VALUED.test(rest[k - 1] ?? ''));
      // With --repo <remote> (or --repo=<remote>) the remote is that option's, so every positional is a refspec.
      const specs = rest.some((x) => x === '--repo' || x.startsWith('--repo=')) ? pos : pos.slice(1);
      const head = () => headBranch(dir) ?? '';
      // Words the shell fills in are no branch written out, but for a plain destination ("$B:fix/x").
      const filled = new Set(step.w.filter((x) => x.sub || (x.dyn && !/:[^$`]+$/.test(x.t))).map((x) => x.t));
      if ((moved || away) && (!specs.length || specs.some((x) => filled.has(x) || /(?:^|:)\+?(?:HEAD|@)$/.test(x)))) return AWAY;
      if (!specs.length && isDefault(head())) return `a push of ${head()}`;
      for (const spec of specs) {
        const dst = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec;
        const name = /^\+?(?:HEAD|@)$/.test(dst) ? head() : dst;
        if (name && isDefault(name)) return `a push to ${name.replace(/^\+/, '').replace(/^(?:refs\/)?heads\//, '')}`;
      }
    }
  } catch {}
  return '';
}
const SCRATCH = " If this push goes into a scratch repo on this machine, write the folder's path out in full (no variable, inside your worktree or the temp folder), and it needs no question.";
const HELD = (what) => `${what} is a merge, and a merge runs only on the master's recorded go (worker.mjs --go), never on a press in the pane or a master --approve: the owner's press is the deploy yes, not the go (#1132). Nothing ran. Report the merge as ready to the master, and run it again as the go line names it once the go is recorded.${what.startsWith('a push') ? SCRATCH : ''}`;

// #625: the merge rule's last push, `git push origin <branch>:main` after the squash, runs on the master's go
// (worker.mjs --go, a `go` line in approvals.jsonl): a plain push (no force, no +) of the worker's own branch to main,
// when the worker's latest go has carried no merge push yet and the push is a fast-forward of the clone's origin/main
// (what stops a stale main being overwritten). Owner 2026-11-27: no nonce, no hour, no tree match against the
// reviewed head.
const MERGE = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-q|--quiet))* origin (?<b>${BRANCH}):main${CUT}`);
async function goPush(input, worker, D, why = {}) {
  const no = (text) => ((why.text = text), (why.by = 'go'), false);
  // #942: the reason ownLease refused the branch (not the one checked out, not the one started on, the clone's config)
  // is the worker's own to fix, as on its own push, so it carries no `by`: only the go rule's own reasons below lead
  // with the go.
  const refused = {};
  let lib;
  try {
    lib = await import('../skills/master/scripts/lib/approve.mjs');
  } catch {
    return false; // a library that fails: the request is queued, as any other
  }
  // #1134: the branch the latest go names (worker.mjs --go records it when the worktree is on another branch than the
  // registry's) counts as the worker's own for this push; read again under the lock below, where it must still match.
  const named = (go) => (typeof go?.branch === 'string' && go.branch ? go.branch : undefined);
  let goBranch;
  try {
    goBranch = named(unspentGo(lib, D, worker, () => {}));
  } catch {}
  const branch = ownLease(input, worker, MERGE, true, refused, goBranch);
  if (!branch) {
    if (refused.text) [why.text, why.other, why.by] = [refused.text, refused.other, undefined];
    return false;
  }
  try {
    const { withLock } = await import('./lib/lock.mjs');
    return withLock(join(D, lib.APPROVALS_FILE), () => {
      const go = unspentGo(lib, D, worker, no);
      if (!go) return false;
      if (named(go) && named(go) !== branch) return no(`the go ${go.id} is for branch ${named(go)}, not ${branch}: push that branch, or ask the master for a go naming ${branch}`);
      // #1322: a go says the base it merges into, and `push: false` where main is not GitHub's default branch, so its line
      // names no push; one from before that has no such field. The tip is not compared: a squash or rebase after the go
      // rightly pushes another commit than the reviewed head.
      if (go.push === false || (go.into !== undefined && go.into !== 'main')) return no(`the go ${go.id} ${go.push === false ? 'carries no push, only its PR\'s merge' : go.into ? `merges into ${go.into}, not main` : 'names no base'}: run gh pr merge ${Number(go.pr) || '<n>'} --match-head-commit ${go.head}, or ask the master for a new --go`);
      // #1122: the own-branch check again with this go: one recorded with no branch since the read above never carries
      // the branch only the earlier go named.
      // Its own reason when it has one (HEAD moved, a git read that failed), as the read above says it (#942: no `by`).
      const again = {};
      if (named(go) !== branch && goBranch === branch && !ownLease(input, worker, MERGE, true, again)) {
        if (!again.text || again.started) return no(`the go ${go.id} names no branch, and ${branch} is not the branch you were started on (${worker.branch}): ask the master for a go naming ${branch}`);
        [why.text, why.other, why.by] = [again.text, again.other, undefined];
        return false;
      }
      if (spawnSync('git', ['-C', worker.worktree, 'merge-base', '--is-ancestor', 'refs/remotes/origin/main', `refs/heads/${branch}`], { stdio: 'ignore', timeout: 5000 }).status !== 0) return no(`${branch} is not a fast-forward of origin/main in your clone: git fetch origin, rebase onto origin/main, run the check, and ask the master for a new --go`);
      spend(lib, D, input, worker, go);
      return true;
    });
  } catch {
    return false; // a library or the lock that fails: the request is queued, as any other
  }
}

// #737: a push the owner granted (scripts/push-grant.mjs --grant, D/push-grants.jsonl): `git [-C <dir>] push [-q]
// origin HEAD:<branch>` (or HEAD:refs/heads/<branch>; no force, no lease, no +, no -u, which would make <branch> the
// upstream of the worker's own; the source is HEAD alone, since a tag as the source, v1:<branch>, makes a tag named
// <branch> on origin, and an empty one deletes), the same cd and tail forms as the own push, run inside
// the worker's own repo, where <branch> is exactly a name in a live grant of this worker (its name and started), never
// main, master, HEAD, the clone's default branch or a tag there, and push.followTags is not true. A bare
// `git push origin <branch>` asks: with push.default upstream it may go elsewhere.
const GRANT = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-q|--quiet))* origin HEAD:(?<b>(?![-+:])[\w./-]+)${CUT}`);
async function grantPush(input, worker, D, why = {}) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions' || !worker.worktree) return false;
  try {
    // The command first: only a push line reads the grants (every Bash request of a worker reaches here).
    const command = String(input.tool_input?.command ?? '');
    const p = pushOf(command, String(input.cwd ?? ''), GRANT);
    const bare = p ? undefined : pushOf(command, String(input.cwd ?? ''));
    if (!p && !bare) return false;
    const lib = await import('./lib/push-grant.mjs');
    const live = lib.liveGrants(lib.grantsOf(D), worker);
    if (!p) {
      if (live.some((g) => g.branches.includes(bare.branch)) && (!why.text || why.other)) [why.text, why.by] = [`a granted branch passes only as git push origin HEAD:${bare.branch} from your worktree`, 'grant'];
      return false;
    }
    if (!live.length) return false;
    const branch = p.branch.replace(/^refs\/heads\//, '');
    // An earlier step's own-push fix (an upstream, followTags) stays: it is the one that applies. A reason that only says
    // the branch is not the worker's own (why.other) gives way to the grant's (#724).
    const g = live.find((x) => x.branches.includes(branch));
    const no = (text) => ((!why.text || why.other) && ((why.text = text), (why.by = 'grant')), false);
    // #756: a grant line written by hand may name what --ask refuses (main, a ref path). #862 item 3: main is checked
    // with no grant for it too, so the reason never reads as if a grant could carry it.
    const bad = lib.branchWhy(branch);
    if (bad) return no(`${bad}, so no grant passes it`);
    if (!g) return no(`${branch} is in no push grant of yours (granted: ${[...new Set(live.flatMap((x) => x.branches))].join(', ')})`);
    if (!inside(p.cwd, worker.worktree) || (p.start !== undefined && !inside(p.start, worker.worktree))) return no('a granted push runs from your worktree');
    const run = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', timeout: 5000 });
    const gd = gitDirOf(p.cwd);
    if (!gd || gd !== gitDirOf(worker.worktree)) return no(`the push runs in another repo (${p.cwd}), not your worktree's`);
    if (run(worker.worktree, 'config', '--bool', 'push.followTags').stdout.trim() === 'true') return no('push.followTags is true, so the push sends tags too');
    if (run(worker.worktree, 'show-ref', '--verify', '--quiet', `refs/tags/${branch}`).status !== 1) return no(`${branch} is a tag in your clone (or cannot be read)`);
    // HEAD is the source, so it must be a branch: a HEAD file written to name refs/tags/<t> pushes a tag.
    const own = run(worker.worktree, 'symbolic-ref', '--quiet', 'HEAD');
    const head = own.status === 0 ? own.stdout.trim() : '';
    if (!head.startsWith('refs/heads/')) return no('HEAD is not a branch, so a granted push cannot be told apart from a tag push');
    const def = defaultOf(run, worker.worktree, head.slice('refs/heads/'.length));
    if (!def) return no(`the clone's default branch cannot be read, so a granted push cannot be told apart from it: ${SET_HEAD}`);
    if (def === branch) return no(`${branch} is the clone's default branch`);
    await recordAllow(input, worker, D, { by: 'owner', proof: 'push-grant', carried: g.id });
    return true;
  } catch {
    return false; // a library, a git call or the record that fails: the request is queued, as any other
  }
}

// #1264: the push of one tag the owner said yes to: `git [-C <dir>] push [-q] origin refs/tags/<t>` (or to the same
// refs/tags/<t>; no force, no +, no second ref, no --tags), the same cd and tail forms as the own push, from the worker's own
// repo. The yes is the newest of: the owner's answer to an [อนุมัติ] question that asks for `push tag <t> at <commit>`
// (approve.mjs tagYes; good for as long as --approved takes it, yesEnds), and the master's tag go (worker.mjs --go
// <worker> <commit> --tag <t>, on the owner's own release order; an hour). The tag must be at that commit now, and the commit
// on origin's default branch. The push spends nothing, so one a pre-push hook refuses runs again on the same yes; once origin
// has the tag the yes is used up.
const TAG_PUSH = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-q|--quiet))* origin refs\/tags\/(?<b>(?![-.])[\w./-]+)(?::refs\/tags\/\k<b>)?${CUT}`);
async function tagPush(input, worker, D, why = {}) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions' || !worker.worktree) return false;
  const no = (text) => ([why.text, why.other, why.by] = [text, false, 'tag'], false);
  try {
    const p = pushOf(String(input.tool_input?.command ?? ''), String(input.cwd ?? ''), TAG_PUSH);
    if (!p) return false;
    const tag = p.branch;
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    if (!lib.TAG.test(tag)) return no('the tag\'s name is not one a yes can name');
    if (!inside(p.cwd, worker.worktree) || (p.start !== undefined && !inside(p.start, worker.worktree))) return no('a tag push runs from your worktree');
    const run = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', timeout: 5000 });
    const wt = worker.worktree;
    const gd = gitDirOf(p.cwd);
    if (!gd || gd !== gitDirOf(wt)) return no(`the push runs in another repo (${p.cwd}), not your worktree's`);
    if (run(wt, 'config', '--get-all', 'remote.origin.push').status !== 1) return no('the clone sets remote.origin.push, a push mapping that can send it to another ref');
    if (run(wt, 'config', '--bool', 'push.followTags').stdout.trim() === 'true') return no('push.followTags is true, so the push sends other tags too');
    const commitOf = (rev) => run(wt, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`).stdout.trim();
    const at = commitOf(`refs/tags/${tag}`);
    // On a disk blind to case, refs/tags/V1.2.3 resolves to the tag v1.2.3, and the push would make another name on origin (#1201).
    if (!at || !run(wt, 'for-each-ref', '--format=%(refname)', `refs/tags/${tag}`).stdout.split('\n').includes(`refs/tags/${tag}`)) return no(`${tag} is no tag of a commit in your clone`);
    const ask = `ask \`[อนุมัติ] push tag ${tag} at ${at.slice(0, 12)} and publish the release? [push and publish | not yet]\`, run --approved on the answer, then run this same push`;
    const since = startedMs(worker);
    if (!Number.isFinite(since)) return no('your started in workers.json is not an ISO time, so no yes can be dated after it: ask the master, never edit workers.json');
    const file = join(D, lib.APPROVALS_FILE);
    const when = (r) => Date.parse(r.via === 'pane' && r.promptAt ? r.promptAt : r.at);
    // Whoever recorded it (a no by the master's --approve is `by: master`) and in whatever words it was asked: the newest answer
    // to a question that names this tag counts, and so does a denied request that names it, so whatever is no plain yes to the
    // push ends every yes before it. A tag go stands where the owner typed its order, not where the master recorded it.
    const names = new RegExp(`(?<![\\w.-])${tag.replace(/[.]/g, '\\.')}(?![\\w-]|\\.\\w)`);
    const said = (r) => (r.kind === lib.TAG_GO ? r.tag === tag : (r.kind === 'question' || (r.kind === 'request' && r.decision === 'deny' && r.by !== 'judge')) && names.test(r.what));
    const order = (r) => (r.kind === lib.TAG_GO && r.promptAt ? Date.parse(r.promptAt) : when(r));
    const yes = lib.entries(file).filter((r) => r?.worker === worker.name && when(r) >= since && said(r))
      .reduce(lib.laterTagAnswer(order), undefined);
    if (!yes) return no(`no yes names tag ${tag}: ${ask}`);
    const asked = lib.tagYes(yes);
    if (yes.kind !== lib.TAG_GO) {
      if (!asked) return no(`the last answer on tag ${tag} (${yes.id}) is no plain yes of the owner's to its push: ${ask}`);
      const asks = join(D, 'asks.jsonl'); // asked again since: that yes was for the earlier ask (as quietYes reads it)
      const again = existsSync(asks) ? readFileSync(asks, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
      if (again.some((r) => r?.worker === worker.name && r.id === yes.id && Date.parse(r.at) > when(yes))) return no(`${yes.id} was asked again after its last answer: wait for the new one`);
    }
    // #1327: a hold after the owner gave it, as for a merge go.
    if (lib.goVoid({ ...yes, at: new Date(order(yes)).toISOString() }, lib.entries(file))) return no(`the worker was put on hold after the yes for tag ${tag} (${yes.id}): ${ask}`);
    const now = Date.now();
    if (!(now < (yes.kind === 'question' ? lib.yesEnds(yes) : when(yes) + lib.RELAY_MS)) || when(yes) > now + 5000) return no(`the yes for tag ${tag} (${yes.id}) has ended: ${ask}`);
    const named = asked ? asked.commit : String(yes.commit ?? '');
    // The id as text, never resolved: git reads a short one as a tag or branch of that name first.
    if (!/^[0-9a-f]{7,40}$/.test(named) || !at.startsWith(named)) return no(`tag ${tag} is at ${at.slice(0, 12)}, not ${named.slice(0, 12)}, the commit the yes names: ${ask}`);
    const def = defaultOf(run, wt, headBranch(wt) ?? '');
    if (!def) return no(`the clone's default branch cannot be read: ${SET_HEAD}`);
    if (run(wt, 'merge-base', '--is-ancestor', at, `refs/remotes/origin/${def}`).status !== 0) return no(`${at.slice(0, 12)} is not on origin/${def} in your clone: git fetch origin, and tag a commit of ${def}`);
    const there = spawnSync('git', ['-C', wt, 'ls-remote', 'origin', `refs/tags/${tag}`], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    if (there.status !== 0) return no('origin could not be read, so whether it has the tag is not known');
    if (there.stdout.trim()) return no(`origin has tag ${tag} already, so its yes is used up`);
    await recordAllow(input, worker, D, { by: 'owner', proof: 'tag-yes', carried: yes.id });
    return true;
  } catch {
    return false; // a library, a git call or the record that fails: the request is queued, as any other
  }
}

// #1255: why a call that names no push asks, when the broker can tell: a line of onscope's own ask rules is the push, merge
// and judge forms alone, so any other Bash request of a worker is Claude Code's or the owner's settings'. Measured 2026-12-22
// (Claude Code 2.1.355): a zsh ${(…)…} flag raises one whatever the ask rules say, since its value can run code.
function outsideWhy(input, worker) {
  const command = String(input.tool_input?.command ?? '');
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return undefined;
  if (/\$\{\(/.test(command)) return 'Claude Code itself asks about zsh\'s ${(…)…} flags, no onscope rule: write the line without them, such as with a while read loop';
  return worker.judgeForms?.length || /\b(?:push|merge|mergePullRequest)\b/i.test(command) ? undefined : 'no onscope rule asks about this line: Claude Code\'s own check or an ask rule in the settings does';
}

// One approvals line for an allow the broker gives itself, under the approvals lock; throws when it cannot write.
async function recordAllow(input, worker, D, fields) {
  const lib = await import('../skills/master/scripts/lib/approve.mjs');
  const { withLock } = await import('./lib/lock.mjs');
  withLock(join(D, lib.APPROVALS_FILE), () => lib.record(D, allowLine(lib, input, worker, fields)));
}
const allowLine = (lib, input, worker, fields) => ({
  at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: lib.requestLine({ tool: input.tool_name, input: input.tool_input }),
  decision: 'allow', via: 'broker', session: input.session_id, ...fields,
});

// #766: true when the approvals switch is auto (confirmed by the owner, not ended) at the worker's folder, the request
// hits no gate, and its allow was recorded. Any failure reads as false: the request waits for the owner.
// The value judge, the default (#1302), allows the same but a call that names a deploy or a spend the owner declared, and
// nothing while that declaration is not valid (lib/declared.mjs).
async function approvalsAuto(input, worker, D) {
  try {
    const a = await approvalsHere(input, worker);
    if (!a || a.gate || (a.value !== 'auto' && a.value !== 'judge')) return false;
    if (a.value === 'judge' && (await ofDeclared(input, D))) return false;
    await recordAllow(input, worker, D, { by: 'switch', proof: 'approvals-auto' });
    return true;
  } catch (err) {
    process.stderr.write(`onscope broker: approvals auto did not apply (${String(err?.message ?? err).split('\n')[0]})\n`);
    return false;
  }
}
// broker.json: undefined with no file, a throw when it is there and does not parse to an object, since what it
// declares is not known.
function brokerCfg(D) {
  const cfg = readJson(join(D, 'broker.json'));
  if (cfg !== undefined && (!cfg || typeof cfg !== 'object' || Array.isArray(cfg))) throw new Error('broker.json must be an object');
  return cfg;
}
async function ofDeclared(input, D) {
  const { declaredOf, namesDeclared } = await import('./lib/declared.mjs');
  return namesDeclared(input, declaredOf(brokerCfg(D)));
}
// The approvals switch in force at the worker's worktree (#1302: judge, scope "default", with none stored) and the gate
// the request hits there, or undefined when it is ask or the worker has no worktree.
async function approvalsHere(input, worker) {
  // The worktree is what the gate reads as inside; without one there is nothing to read the request against.
  if (typeof worker.worktree !== 'string' || !worker.worktree) return undefined;
  const { defaults, effective, readSafety, scopesFor } = await import('./safety.mjs');
  const state = readSafety();
  const { value, scope } = effective(state, 'approvals', scopesFor(worker.worktree, {}, state), defaults());
  if (value === 'ask') return undefined;
  const { gateOf } = await import('./gate.mjs');
  return { state, gate: gateOf({ ...input, root: worker.worktree }), value, scope };
}

// A worker's start (workers.json started), epoch ms; NaN when missing or malformed, which offers and closes nothing.
const startedMs = (worker) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(worker.started ?? '') ? Date.parse(worker.started) : NaN);
// #823: true when the owner's re-offer allow for this worker's exact call (tool, input and folder) was used now, its
// allow recorded (by owner, proof re-offer) before it was marked used. Only a miss since this worker started: a name
// is used again after --end. Any failure reads as false: the call goes on to the switches and the queue.
async function reoffered(input, worker, D) {
  try {
    const since = startedMs(worker);
    if (!Number.isFinite(since)) return false;
    const { reofferAllow } = await import('./missed.mjs');
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { withLock } = await import('./lib/lock.mjs');
    const record = (hit) => withLock(join(D, lib.APPROVALS_FILE), () => lib.record(D, allowLine(lib, input, worker, { by: 'owner', proof: 're-offer', carried: hit.id })));
    return Boolean(reofferAllow(D, worker.name, { tool: input.tool_name, input: input.tool_input, cwd: input.cwd }, since, record));
  } catch (err) {
    process.stderr.write(`onscope broker: the re-offer allow did not apply (${String(err?.message ?? err).split('\n')[0]})\n`);
    return false;
  }
}

// #823: the worker asked a call again whose re-offer row is open: the row closes (missed.mjs markReasked), as whatever
// answers this call (a switch, a live card) answers it. A failure only leaves the row; the call goes on as usual.
async function reasked(input, worker, D) {
  try {
    const since = startedMs(worker);
    if (!Number.isFinite(since)) return;
    const { markReasked } = await import('./missed.mjs');
    const { requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
    const call = { tool: input.tool_name, input: input.tool_input, cwd: input.cwd };
    markReasked(D, worker.name, call, requestLine(call), since);
  } catch (err) {
    process.stderr.write(`onscope broker: the re-offer row was not closed (${String(err?.message ?? err).split('\n')[0]})\n`);
  }
}

// #1181: the call's whole key (missed.mjs callKey: tool, folder and every input field) and its short ref for the
// question (quiet-hours.mjs callRef), or undefined when they cannot be made: the call is then held without one, as before.
async function heldRef(input) {
  try {
    const { callKey } = await import('./missed.mjs');
    const { callRef } = await import('./lib/quiet-hours.mjs');
    const key = callKey(input.tool_name, input.tool_input, input.cwd);
    return { key, ref: callRef(key) };
  } catch (err) {
    process.stderr.write(`onscope broker: the call's ref was not made (${String(err?.message ?? err).split('\n')[0]})\n`);
    return undefined;
  }
}

// #1181: true when the owner's yes lets this held call through once: approvals.jsonl holds an allow by the owner (a pane
// press read with --approved, or the master's --approve on the owner's words) on a question of this worker's whose text
// names `(call <ref>)` with its first choice; it is the last decision on that question, made after this worker's quiet-hours row with the same
// ref and within the hour, and not used yet. Its use is recorded under the approvals lock (by owner, proof quiet-yes),
// so a second run needs a new yes. Any failure reads as false: the call is held as before.
// The hold is matched on the whole key, never the ref alone: a worker could grind a second call whose 48-bit ref
// collides with an approved one's (security review of PR #1188); it never has a held row with that call's key.
async function quietYes(input, worker, D, { key, ref }) {
  try {
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { QUIET_FILE, appendLine } = await import('./lib/quiet-hours.mjs');
    const file = join(D, lib.APPROVALS_FILE);
    if (!existsSync(file)) return false;
    const since = startedMs(worker); // a name is used again after --end; a missing start allows none, as reoffered
    if (!Number.isFinite(since)) return false;
    const rows = lib.entries(join(D, QUIET_FILE)).filter((r) => r?.worker === worker.name && r.ref === ref && Number.isFinite(Date.parse(r.at)) && Date.parse(r.at) >= since);
    // Two held calls under one ref (a collision, or a ground one): the question cannot say which, so neither runs.
    if (new Set(rows.map((r) => r.key)).size !== 1) return false;
    const holds = rows.filter((r) => r.key === key).map((r) => Date.parse(r.at));
    if (!holds.length) return false;
    const heldAt = Math.min(...holds);
    const tag = `(call ${ref})`;
    const { withLock } = await import('./lib/lock.mjs');
    return withLock(file, () => {
      const all = lib.entries(file);
      const now = Date.now();
      const mine = all.filter((r) => r?.worker === worker.name);
      const used = new Set(mine.filter((r) => r.proof === 'quiet-yes').map((r) => `${r.carried}@${r.carriedAt}`));
      const last = (id) => mine.filter((r) => r.id === id && r.kind !== lib.WAKE_FAILED && r.kind !== lib.GO && r.by !== 'switch' && r.via !== 'broker').at(-1);
      const yes = mine.findLast((r) => {
        if (!(r.kind === 'question' && r.by === 'owner' && (r.via === 'pane' || r.via === 'master') && r.decision === 'allow' && typeof r.what === 'string' && (r.choice === undefined || lib.choiceLabel(r.choice) === lib.choicesOf(r.what)[0]) && r.what.includes(tag) && r.what.split('(call q-').length === 2)) return false; // one ref: one yes, one call
        const t = Date.parse(r.via === 'pane' && r.promptAt ? r.promptAt : r.at);
        return t > heldAt && now - t < lib.RELAY_MS && t <= now + 5000 && last(r.id) === r && !used.has(`${r.id}@${r.at}`);
      });
      if (!yes) return false;
      // The master asked the question again after this yes: the yes answered the earlier ask, so the new one waits
      // for its own answer (as worker.mjs --approved says NOT APPROVED). asks.jsonl is worker.mjs ASKS_FILE.
      const yesAt = Date.parse(yes.via === 'pane' && yes.promptAt ? yes.promptAt : yes.at);
      // #1122: an asks.jsonl that exists but cannot be read may hold that re-ask, so the read throws (the catch below
      // holds the call) rather than reading as no ask, as lib.entries would.
      const asks = join(D, 'asks.jsonl');
      const asked = existsSync(asks) ? readFileSync(asks, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
      if (asked.some((r) => r?.worker === worker.name && r.id === yes.id && Date.parse(r.at) > yesAt)) return false;
      // #1316: the owner typed something in this session since that takes the yes back: held, and --approved then says
      // DENIED with their words. No transcript named, or one that cannot be read, throws, so the call is held.
      readFileSync(input.transcript_path);
      if (lib.stopAfter(lib.entries(input.transcript_path), yes.what, new Date(yesAt).toISOString(), [], lib.answersOf(D, worker.name))) return false;
      appendLine(file, allowLine(lib, input, worker, { by: 'owner', proof: 'quiet-yes', carried: yes.id, carriedAt: yes.at, ref }));
      return true;
    });
  } catch (err) {
    process.stderr.write(`onscope broker: the owner's yes for the held call was not read (${String(err?.message ?? err).split('\n')[0]})\n`);
    return false;
  }
}

// #1253: reads a step's words with the owner's declared gh wrapper as gh, so a merge through it is held as gh's own is; the
// words as they are when none is declared or broker.json cannot be read.
async function asGh(D) {
  try {
    if (!brokerCfg(D)?.judge?.ghWrapper) return (words) => words;
    const { declaredOf, ghWords } = await import('./lib/declared.mjs');
    const { ghWrapper } = declaredOf(brokerCfg(D));
    return (words) => ghWords(words, ghWrapper);
  } catch {
    return (words) => words;
  }
}

// Whether Claude Code has answered this call itself while its request waits here. Measured 2027-01-01: its removal check denied
// a call after 120 s, sent this hook no signal, and the card stood until the 600 s ran out. The transcript shows it: every
// same call made since just before the request has its result. What cannot be read, or is not found, still waits.
function answeredElsewhere(input, since) {
  let from;
  let seen;
  return () => {
    try {
      const { size } = statSync(input.transcript_path);
      if (size === seen) return false;
      seen = size;
      from ??= Math.max(0, size - 1_000_000);
      const text = readFileSync(input.transcript_path).toString('utf8', from);
      const uses = new Set();
      const ended = new Map();
      for (const l of text.split('\n')) {
        if (!l.includes('"tool_')) continue;
        let e;
        try {
          e = JSON.parse(l);
        } catch {
          continue; // cut by the start, or still being written
        }
        for (const c of Array.isArray(e?.message?.content) ? e.message.content : []) {
          if (c?.type === 'tool_use' && c.name === input.tool_name && Date.parse(e.timestamp) > since - 60_000 && isDeepStrictEqual(c.input, input.tool_input)) uses.add(c.id); // the two order the keys differently
          // A line with no time may repeat an old result (api-request-blob): the first one with a time counts.
          if (c?.type === 'tool_result' && Date.parse(e.timestamp) && !ended.has(c.tool_use_id)) ended.set(c.tool_use_id, Date.parse(e.timestamp));
        }
      }
      const live = [...uses].filter((id) => !(ended.get(id) <= since)); // one that ended before this request is another call
      return live.length > 0 && live.every((id) => ended.has(id));
    } catch {
      return false;
    }
  };
}

async function serve(input, worker, D) {
  if (input.tool_name === 'AskUserQuestion') answer('deny', ASK_IN_THREAD);
  await reasked(input, worker, D);
  // #823: the owner pressed อนุมัติ on this exact call's re-offer row in the pane after its wait ran out: it runs once.
  // Before the switches, so a re-run a switch would allow too still uses the owner's allow, never leaving it unused to
  // show its row again after the call ran (PR #982 code-review).
  // #1132: a merge call runs only on the go (goPush, goMerge below), never on a re-offer or an allow in the queue.
  const held = await mergeCall(input, worker, await asGh(D));
  if (!held && (await reoffered(input, worker, D))) answer('allow');
  // #1445: pushes that stay on this disk ask nobody, whatever the push switch says.
  if (!held && (await localPush(input, worker))) {
    try {
      await recordAllow(input, worker, D, { by: 'switch', proof: 'local-push' });
    } catch (err) {
      process.stderr.write(`onscope broker: the push's allow was not recorded (${String(err?.message ?? err).split('\n')[0]})\n`);
    }
    answer('allow');
  }
  const why = {};
  // Owner 2026-11-27: a worker's own push of its own branch, plain or with a lease (ownPush), runs whatever the push
  // switch says; the switch still rules every other push line (pushRunsBySwitch) and the owner's own sessions.
  const refused = {}; // ownPush's reason, shown only where push auto would let the line run
  const proof = (await ownPush(input, worker, refused)) || (await pushRunsBySwitch(input, worker, why, refused));
  // #717: the reason the own-branch checks refused the worker's own push, whatever the switch (the push runs once fixed).
  if (!proof && !why.text && refused.text) [why.text, why.other] = [refused.text, refused.other];
  if (proof) {
    // #625: an allow of the broker's own left no trace, so it read as a push that raised no request. Recorded as the
    // switch's (by switch, its proof push-auto or own-lease), never the owner's; a record that fails is said on stderr and the allow stands.
    try {
      await recordAllow(input, worker, D, { by: 'switch', proof });
    } catch (err) {
      process.stderr.write(`onscope broker: the push's allow was not recorded (${String(err?.message ?? err).split('\n')[0]})\n`);
    }
    answer('allow');
  }
  // #573, #625: the merge push of the worker's own branch to main, on the master's recorded go.
  if (await goPush(input, worker, D, why)) answer('allow');
  // #995: a GitHub-side merge (gh pr merge, gh api …/merge) pinned to the go's head, on the same go, spent the same way.
  if (await goMerge(input, worker, D, why)) answer('allow');
  // #737: a plain push to a branch the owner granted this worker.
  if (await grantPush(input, worker, D, why)) answer('allow');
  // #1264: the push of the one tag at the one commit the owner said yes to.
  if (await tagPush(input, worker, D, why)) answer('allow');
  // #766: the owner's approvals auto switch allows a routine request at once, recorded (by switch, proof approvals-auto),
  // never shown in the pane. A request that hits a gate (money, a permanent delete, production, sending to other
  // people), or may, still waits; so does any request whose allow cannot be recorded.
  if (await approvalsAuto(input, worker, D)) answer('allow');
  // #1181: the owner's recorded yes on a question naming this held call's ref; a push the switch asks about and a merge
  // keep their own paths (a grant, the go).
  const call1181 = !why.text && !held ? await heldRef(input) : undefined;
  const ref = call1181?.ref;
  if (call1181 && (await quietYes(input, worker, D, call1181))) answer('allow');
  // #1201: a line that waits only because it is not split needs no yes: told at once, never queued.
  if (!held && (!why.text || why.by === 'line')) {
    const alone = await splitPush(input, worker);
    if (alone && (await needsNobody(input, worker))) answer('deny', `This call did not run, and the owner was not asked. ${splitText(alone)}`);
  }
  const rewrite = await unreadText(input, worker);
  if (rewrite) answer('deny', rewrite);
  const queue = join(D, 'queue');
  const cfg = readJson(join(D, 'broker.json')) ?? {};
  const timeoutSeconds = Number(cfg.timeoutSeconds ?? 600);
  const pollMs = Number(cfg.pollMs ?? 200);
  if (!(timeoutSeconds > 0 && timeoutSeconds <= 600)) throw new Error('broker.json timeoutSeconds must be above 0 and at most 600');
  if (!(pollMs >= 10 && pollMs <= 5000)) throw new Error('broker.json pollMs must be 10 to 5000');
  // Owner 2026-12-11: inside quiet hours a request that would wait for the owner is answered at once and queued for the
  // morning, never a timeout. After every allow path above (re-offer, own push, go, grant, approvals auto), so those
  // behave as today; it allows nothing.
  const { inQuiet, quietAnswer, quietEnd, quietWindow, recordQuiet } = await import('./lib/quiet-hours.mjs');
  const quiet = quietWindow(cfg.quietHours);
  const at = new Date();
  if (inQuiet(quiet, at)) {
    const { asksLead, requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
    const call = { tool: input.tool_name, input: input.tool_input, cwd: input.cwd };
    let kept = true;
    try {
      recordQuiet(D, { at: at.toISOString(), worker: worker.name, id: `${at.getTime()}-${process.pid}`, what: requestLine(call), until: isoLocal(quietEnd(quiet, at).getTime()), tool: call.tool, cwd: call.cwd, ...(call1181 && call1181), ...(why.text && { pushAsks: why.text }), ...(why.text && why.by && { asksBy: why.by }) });
    } catch (err) {
      // Unrecorded, the morning report would not list it: it waits as outside quiet hours, so a miss is still recorded.
      kept = false;
      process.stderr.write(`onscope broker: the quiet-hours call was not recorded, so it waits as usual (${err.message})\n`);
    }
    if (kept) {
      const split = !why.text && (await splitPush(input, worker));
      // As a timeout's answer (unansweredBy): a go or grant reason leads with its own words and is the master's to settle.
      const lead = why.text ? `${asksLead(why.by)}: ${why.text}. ` : '';
      const rerun = why.text ? RERUN(why.by) : '';
      answer('deny', `${lead}${quietAnswer(quiet, ref)}${split ? ` ${SPLIT}` : ''}${rerun}`);
    }
  }

  mkdirSync(queue, { recursive: true, mode: 0o700 });
  chmodSync(queue, 0o700);
  const now = Date.now();
  try {
    sweep(queue, now);
  } catch (err) {
    process.stderr.write(`onscope broker: could not sweep the queue (${err.message})\n`);
  }

  const id = `${now}-${process.pid}`;
  const nonce = randomBytes(16).toString('hex');
  const requestPath = join(queue, `${id}.json`);
  const decisionPath = join(queue, `${id}.decision`);
  cleanup = () => {
    for (const f of [requestPath, decisionPath]) rmSync(f, { force: true });
  };
  // Killed by the hook timeout or a session end: remove the request and print nothing.
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => (cleanup(), process.exit(1)));

  const expires = now + timeoutSeconds * 1000;
  // #1255: the reason the pane and --pending show when no push rule gave one (it changes no answer).
  const outside = refused.joined ? undefined : outsideWhy(input, worker);
  const reason = refused.joined ? { pushAsks: refused.joined, asksBy: 'line' } : outside ? { asks: outside } : {};
  const request = {
    id, nonce, tool: input.tool_name, input: input.tool_input, cwd: input.cwd, session: input.session_id,
    worker: worker.name, created: isoLocal(now), expires: isoLocal(expires), ...(why.text && { pushAsks: why.text }), ...(why.text && why.by && { asksBy: why.by }), ...(!why.text && reason),
  };
  const { asksLead, requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
  const { missedCall, recordMissed } = await import('./missed.mjs');
  writeJsonAtomic(requestPath, request);
  // #1011: worked out now, after the request is in the pane, so its git reads never eat the hook's last seconds (a line
  // with no push word costs nothing).
  const split = !why.text && (await splitPush(input, worker));

  const gone = answeredElsewhere(input, now);
  let looked = now;
  for (;;) {
    // An empty file may be a pane write still in progress: wait for the next poll.
    const text = readText(decisionPath);
    if (text) {
      if ((text === `allow ${nonce}` || text === `allow ${nonce}\n`) && !held) answer('allow');
      if (held && text.startsWith('allow')) answer('deny', HELD(held));
      answer('deny', DENIED);
    }
    if (Date.now() - looked >= Math.min(2000, 10 * pollMs)) {
      looked = Date.now();
      if (gone()) answer('deny', 'Claude Code answered this call itself, so its request was taken back.');
    }
    // Owner 2026-11-27 (#571 deferral removed): a request no one answered is a plain deny, removed from the queue.
    if (Date.now() >= expires) {
      // #823: the owner sees it on the next prompt in the master chat; a write that fails never holds up the deny.
      try {
        recordMissed(D, { at: new Date().toISOString(), worker: worker.name, id, what: requestLine(request), why: `no answer within ${timeoutSeconds} s`, ...missedCall(request), ...(held && { input: undefined }) }); // #1445: held, no allow could run it, so its row offers none
      } catch (err) {
        process.stderr.write(`onscope broker: the missed call was not recorded (${err.message})\n`);
      }
      const lead = why.text ? '' : reason.asks ? `${reason.asks}. ` : reason.pushAsks ? `${asksLead('line')}: ${reason.pushAsks}. ` : '';
      answer('deny', split ? unansweredSplit(timeoutSeconds, split) : `${lead}${unansweredBy(timeoutSeconds, why.text, why.by, asksLead)}${!why.text && held.startsWith('a push') ? SCRATCH : ''}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

// #403: `node broker.mjs --watch [--once [--fresh]] [--for <seconds>]`, the plain form run by the master under Claude Code's Monitor: one line per
// request a worker waits on (those open at the start too, so a re-armed watch misses none), as worker.mjs --pending
// prints it, within a second of its queueing, so it reaches the master chat long before it denies itself. It only
// reads the queue. It stops after --for seconds, saying so. The default, 1790, ends just inside Monitor's longest
// timeout_ms (1800000; its default is 5 minutes, #489), so this `watch stopped` line ends the stream, not Monitor's kill.
// #545: no start line. Each stdout line wakes the master, and a start line at each re-arm cost a turn and a reply with
// nothing for the owner; only requests and the stop line (the master's cue to re-arm; a plain watch's names the --once to start instead, #584) are printed.
// #550: `--watch --once` is for Bash run_in_background, which has no 30-minute cap: it waits up to --for seconds
// (default a day) for a request this master has not been shown, prints it (with any others within a second) and
// exits, so the master wakes once per request, not every 30 minutes. A re-armed --once skips the ids an earlier --once
// printed that still wait (D/watch-seen.json), else it would wake at once on the same request. `--once --fresh`, at a
// master start, ignores that file: a new master was shown nothing yet. In a recorded session it forgets what was said to
// it: a line printed just before a crash reached nobody, and the session resumed under the same id hears it again.
// Any session (docs/design/any-session.md, PR 3): the watch goes by its caller. Run by a recorded session it watches that
// session's own workers and box (scripts/session-notice.mjs has the lines, and the keys already said, which the
// session's hooks share); run by the master, every worker but those of a recorded session that still runs, which the
// master would be refused on.
const WATCH_SECONDS = 1790;
const ONCE_SECONDS = 86400;
async function watch(args) {
  const once = args[1] === '--once';
  const fresh = once && args[2] === '--fresh'; // a master start: show every open request, as a plain --watch does
  const rest = args.slice(1 + once + fresh);
  const secs = rest.length === 0 ? (once ? ONCE_SECONDS : WATCH_SECONDS) : rest[0] === '--for' && rest.length === 2 && /^\d{1,5}$/.test(rest[1]) ? Number(rest[1]) : NaN;
  if (!(secs > 0 && secs <= 86400)) {
    process.stderr.write('usage: broker.mjs --watch [--once [--fresh]] [--for <seconds, 1 to 86400>]\n');
    process.exit(2);
  }
  const { pushAsksLine, queued, requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
  const { askLine, cutLine, openQuestions } = await import('../skills/master/scripts/lib/waiting.mjs');
  const D = dataDir();
  const seenFile = join(D, 'watch-seen.json');
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
  const { claim, isSession, notices, toldKeys } = await import('./session-notice.mjs');
  const { boxOf, inboxFile, MASTER_BOX, ownerNow, roleOf } = await import('./lib/inbox.mjs');
  const me = process.env.CLAUDE_CODE_SESSION_ID;
  // Whose watch this is: the one master's (its settings' variable, or the desktop master's recorded id) or a recorded
  // session's. Any other caller would mark lines as said to a master that never saw them.
  const role = process.env.ONSCOPE_MASTER ? 'master' : roleOf(D, me);
  if (!role && ownerNow(D, me) !== me) {
    // Started just as /clear gave the chat a new id: its end wakes that chat, which starts its own.
    process.stderr.write(`onscope broker: session ${me}'s workers are session ${ownerNow(D, me)}'s now, so nothing is watched under the old id. If that is this chat after a /clear, start broker.mjs --watch --once --fresh again\n`);
    process.exit(2);
  }
  if (role !== 'master' && role !== 'session') {
    process.stderr.write('onscope broker: this session is not the onscope master and has no readable record of its own (worker.mjs --session-master writes one), so nothing is watched: the master runs the watch, or a session that hands work to workers\n');
    process.exit(2);
  }
  const sid = role === 'session' ? me : '';
  if (sid && !isSession(D, sid)) {
    process.stderr.write('onscope broker: this command does not run in the recorded session itself (a headless, background or worker run under its id), so nothing is watched\n');
    process.exit(2);
  }
  const { liveSessions } = await import('./lib/sessions.mjs');
  const { sessionBox, sessionRuns } = await import('./lib/master.mjs');
  let live5 = { at: -Infinity };
  const runs = (id) => {
    if (Date.now() - live5.at > 5000) live5 = { list: liveSessions(), at: Date.now() };
    return sessionRuns(live5.list, id);
  };
  // For the master's watch: the recorded sessions with an inbox that no longer run.
  const goneSessions = () => {
    let ids = [];
    try {
      ids = readdirSync(join(D, 'masters')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
    } catch {} // no session was ever recorded
    return ids.filter((id) => roleOf(D, id) === 'session' && existsSync(inboxFile(D, sessionBox(id))) && !runs(id));
  };
  // Whether this watch looks after worker `w` (or a waiting start, by its owner as `master`).
  const mine = (w) => (sid ? ownerNow(D, w.master) === sid : boxOf(D, w) === MASTER_BOX || !runs(ownerNow(D, w.master)));
  const registry = () => {
    try {
      return readJson(join(D, 'workers.json'))?.workers ?? [];
    } catch {
      return []; // being rewritten: a request is shown, never hidden, by a registry that cannot be read
    }
  };
  const forMaster = (all) => {
    const reg = all.length ? registry() : [];
    return all.filter((r) => mine(reg.find((w) => w?.name === r.worker) ?? {}));
  };
  // [key, line]
  const lines = () => {
    const unread = []; // #1488
    try {
      const all = queued(D, Date.now(), unread);
      return [...unread, ...forMaster(all).map((r) => [r.id, `${r.worker} ${r.id} request ${requestLine(r)} (${pushAsksLine(r)}its wait ends at ${hhmm(r.expires)}, then it is denied${cutLine(D, r)}): show it to the owner now, with the words to type, พิมพ์: อนุมัติ ${r.id}; on the owner's yes, worker.mjs --approve ${r.worker} ${r.id} allow`])];
    } catch (err) {
      return [[`queue-unread:${err.code ?? 'error'}`, err.message]];
    }
  };
  // Owner 2027-01-02: no pane draws a worker's open question by itself, so this line is how the master hears of it. A
  // session's own are in session-notice.mjs. What cannot be read is a line of its own.
  let asked = [];
  let askedAt = 0;
  const askLines = () => {
    if (Date.now() < askedAt) return asked;
    askedAt = Date.now() + Math.min(boxEvery, 5000);
    try {
      const reg = readJson(join(D, 'workers.json'))?.workers ?? [];
      const unread = [];
      const open = openQuestions(D, reg.filter((w) => w?.name && mine(w)), reg, unread).map(askLine);
      asked = [...unread, ...open];
    } catch (err) {
      if (err.code !== 'ENOENT') asked = [['ask-read-failed', `the watch could not read the workers' questions (${String(err.message).split('\n')[0].slice(0, 160)}): one may wait unseen; run worker.mjs --pending`]];
    }
    return asked;
  };
  // #572: the inboxes' lines (skills/master/scripts/lib/inbox-watch.mjs), read every inboxPollMs (broker.json, default 30 s), not every pass.
  let cfg = {};
  try {
    cfg = readJson(join(D, 'broker.json')) ?? {};
  } catch {} // a damaged broker.json: the defaults
  const boxEvery = Math.min(Math.max(Number(cfg.inboxPollMs) || 30_000, 50), 600_000);
  const g = Number(cfg.inboxGraceSeconds ?? 90);
  const grace = Math.min(Math.max(Number.isFinite(g) ? g : 90, 0), 86_400) * 1000;
  const { due, inboxWatch, lastReports, watchBeat } = await import('../skills/master/scripts/lib/inbox-watch.mjs');
  // #1278: while it beats, a worker's --report leaves the wake to this watch. The beat is the master's watch only: a
  // session's would take its place in the one file.
  const live = sid ? { at: Infinity, beat() {}, stop() {} } : watchBeat(D);
  let news = [];
  let newsAt = 0;
  const ownLines = () => {
    if (Date.now() >= newsAt) {
      try {
        news = notices(D, sid, { graceMs: grace });
      } catch {} // an inbox that cannot be read: the inbox watch's own line says so
      newsAt = Date.now() + Math.min(boxEvery, 2000);
    }
    return news;
  };
  const { which } = await import('./lib/tools.mjs');
  let claude = null;
  try {
    claude = which('claude');
  } catch {} // no claude on PATH: the inbox lines say they cannot tell who ended
  // claude agents and gh run async, so a slow one never holds up the queue's lines; without the master's variables
  // (wake.mjs MASTER_VAR), as worker.mjs runs claude, so a background service it starts never takes them (#401).
  const { MASTER_VAR } = await import('./lib/wake.mjs');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !MASTER_VAR.test(k)));
  const run = (argv, timeout, cwd) =>
    new Promise((res) =>
      execFile(argv[0], argv.slice(1), { encoding: 'utf8', timeout, maxBuffer: 8_000_000, env, cwd }, (err, stdout, stderr) =>
        res(err && typeof err.code !== 'number' ? undefined : { exitCode: err ? err.code : 0, stdout: stdout ?? '', stderr: stderr ?? '' }),
      ),
    );
  const inboxLines = inboxWatch({ D, claude, run, graceMs: grace, everyMs: boxEvery, since: live.at, mine, ...(sid ? { box: sessionBox(sid) } : { gone: goneSessions }) });
  // PR care: each background worker's open PR, read with gh every prPollMs (default 3 minutes, 30 s to an hour); an
  // event goes to the worker's inbox and wakes it (worker.mjs --nudge, with the master's own environment, which --nudge
  // checks); what the master still hears of is pr-watch.mjs's prWatch. prWatch: false in broker.json turns it off.
  const { prWatch, QUERY } = await import('../skills/master/scripts/lib/pr-watch.mjs');
  const prEvery = Math.min(Math.max(Number(cfg.prPollMs) || 180_000, 30_000), 3_600_000);
  const gh = async (repo, branch) => {
    const [owner, name] = repo.split('/');
    const r = await run(['gh', 'api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `branch=${branch}`], 30_000, D);
    if (!r || r.exitCode !== 0) throw new Error(r ? String(r.stderr).trim().split('\n')[0] || `gh exited ${r.exitCode}` : 'gh did not run or ran past 30 s');
    return JSON.parse(r.stdout);
  };
  const launcher = join(D, 'bin', 'worker.mjs'); // runs the installed version: after an update this folder is an old one (#1468)
  const workerJs = existsSync(launcher) ? launcher : fileURLToPath(new URL('../skills/master/scripts/worker.mjs', import.meta.url));
  const wake = (name) =>
    new Promise((res) =>
      execFile(process.execPath, [workerJs, '--nudge', name], { encoding: 'utf8', timeout: 180_000, maxBuffer: 1_000_000 }, (err, stdout, stderr) =>
        res({ code: err ? (err.killed ? 'killed' : typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout ?? ''}${stderr ?? ''}` }),
      ),
    );
  const owners = async () => {
    const list = Array.isArray(cfg.prOwners) ? cfg.prOwners.map(String) : [];
    const r = await run(['gh', 'api', 'user', '--jq', '.login'], 20_000, D);
    if (!r || r.exitCode !== 0 || !r.stdout.trim()) throw new Error(r ? String(r.stderr).trim().split('\n')[0] || `gh exited ${r.exitCode}` : 'gh did not run or ran past 20 s');
    return [...list, r.stdout.trim()];
  };
  const prLines = cfg.prWatch === false ? async () => [] : prWatch({ D, gh, wake, owners, mine, bots: Array.isArray(cfg.prBots) ? cfg.prBots.map(String) : [], everyMs: prEvery });
  let pr = [];
  let prReading = null;
  let prLanded = false; // as changeLanded below, for the PR lines' saved keys
  const readPrs = () => {
    if (prReading) return;
    prReading = prLines()
      .then((l) => { if (l) ((pr = l), (prLanded = true)); })
      .catch((err) => (pr = [['pr-watch-failed', `the PR watch failed (${String(err.message).split('\n')[0].slice(0, 160)}): workers' PRs are not looked after until it runs again`]]))
      .finally(() => (prReading = null));
  };
  let box = [];
  let boxAt = 0;
  let reading = null; // one read at a time; the loop goes on with the queue while it runs
  let boxLanded = false; // as changeLanded below: until then no worker's stop is judged (#1375)
  const readBoxes = () => {
    if (reading || Date.now() < boxAt) return reading;
    boxAt = Date.now() + boxEvery;
    reading = inboxLines()
      .then((l) => (box = l))
      .catch((err) => (box = [['inbox-watch-failed', `the watch could not read the inboxes (${String(err.message).split('\n')[0].slice(0, 160)}): reports and unread messages may wait unseen`]]))
      .finally(() => ((reading = null), (boxLanded = true)));
    return reading;
  };
  // #822, #844: the master's own reviewer agents (scripts/lib/agent-stall.mjs stallWatch), read every minute: one whose
  // transcript has not moved for stallMinutes (broker.json, 1 to 1440, default 15) is a line, keyed by its id and mtime.
  const { stallWatch } = await import('./lib/agent-stall.mjs');
  const { configDir } = await import('./lib/paths.mjs');
  const readStalls = stallWatch({ configDir: configDir(), session: process.env.CLAUDE_CODE_SESSION_ID, pid: process.env.CLAUDE_PID, stallMinutes: cfg.stallMinutes });
  // #1375: a worker cut by an API error, or idle for stallMinutes with no report (skills/master/scripts/lib/worker-stall.mjs), read every minute.
  const { workerStallWatch } = await import('../skills/master/scripts/lib/worker-stall.mjs');
  const inboxNames = (name) => box.some(([k]) => k.startsWith(`noreport:${name}:`) || k.startsWith(`noreport-unread:${name}:`));
  const readWorkerStalls = workerStallWatch({ D, configDir: configDir(), stallMinutes: cfg.stallMinutes, mine, inboxNames });
  // Change watch (skills/master/scripts/lib/change-watch.mjs): the registered repos' default-branch CI red and workers
  // that died mid-turn with nothing to wake them, read every changePollMs (broker.json, 60 s to an hour, default 5 minutes).
  const { changeWatch } = await import('../skills/master/scripts/lib/change-watch.mjs');
  const changeLines = changeWatch({ D, run, claude, mine, repos: sid ? [] : cfg.repos, everyMs: cfg.changePollMs });
  let change = [];
  let changeLanded = false; // a change read finished in this run: until then its saved keys are kept, never pruned
  let changeReading = null;
  const readChanges = () => {
    if (changeReading) return;
    changeReading = changeLines()
      .then((l) => ((change = l), (changeLanded = true)))
      // A failed pass keeps the open keys, so a red branch already said is not said again once a pass reads it.
      .catch((err) => (change = [...change.filter(([k]) => k !== 'change-watch-failed'), ['change-watch-failed', `the change watch failed (${String(err.message).split('\n')[0].slice(0, 160)}): a red default branch or a dead worker may go unseen`]]))
      .finally(() => (changeReading = null));
  };
  // #1167: a worker past contextLimitTokens (broker.json, default 150000) is named once per crossing, read every
  // contextPollMs (10 s to an hour, default a minute); its cost.mjs contextWatch says how.
  const { contextWatch } = await import('../skills/master/scripts/cost.mjs');
  const ctxEvery = Math.min(Math.max(Number(cfg.contextPollMs) || 60_000, 10_000), 3_600_000);
  let ctx = [];
  let ctxAt = 0;
  const readContexts = () => {
    if (Date.now() < ctxAt) return;
    ctxAt = Date.now() + ctxEvery;
    try {
      ctx = contextWatch({ D, limit: cfg.contextLimitTokens, prev: ctx, mine });
    } catch (err) {
      // #1122: as a failed read inside it, a pass that throws keeps the workers already named.
      ctx = [...ctx.filter(([k]) => k.startsWith('context:')), ['context-watch-failed', `the context watch failed (${String(err.message).split('\n')[0].slice(0, 160)}): a worker past its context limit may go unseen`]];
    }
  };
  // The start queue (skills/master/scripts/lib/start-gate.mjs), at the inboxes' pace: its runner is started again when it is
  // gone, and a start that waits too long is a line.
  const { queueWatch } = await import('../skills/master/scripts/lib/start-gate.mjs');
  const queueLines = queueWatch();
  let starts = [];
  let startsAt = 0;
  const readStarts = () => {
    if (Date.now() < startsAt) return;
    startsAt = Date.now() + boxEvery;
    starts = queueLines();
    if (!starts.some(([k]) => k.startsWith('start-late:'))) return;
    let waits = [];
    try {
      waits = readJson(join(D, 'start-queue.json'))?.entries ?? [];
    } catch {} // being rewritten: its owner is unknown, so only the master is told
    const ownerOf = (k) => waits.find((e) => `start-late:${e?.id}` === k);
    starts = starts.filter(([k]) => !k.startsWith('start-late:') || mine({ master: ownerOf(k)?.session === true ? ownerOf(k).owner : null }));
  };
  // A session's line is said once by whichever comes first, this watch or a hook; one that cannot be marked is said.
  const toSay = (key, line) => {
    if (!sid) return true;
    try {
      return claim(D, sid, [[key, line]]).length > 0;
    } catch (err) {
      process.stderr.write(`onscope broker: could not mark a line as said (${err.message}); it may be shown again\n`);
      return true;
    }
  };
  const allLines = () => [...(sid ? ownLines() : [...lines(), ...askLines()]), ...box, ...pr, ...change, ...ctx, ...starts, ...readStalls(), ...(boxLanded ? readWorkerStalls() : [])];
  const openIds = () => new Set(allLines().map(([k]) => k));
  const seen = new Set();
  // Seen ids not open yet: inbox keys, whose first read runs while the queue is already watched; shown when it lands.
  const late = new Set();
  readBoxes();
  readContexts();
  readStarts();
  if (sid && fresh) {
    try {
      claim(D, sid, [], { drop: () => true });
    } catch (err) {
      process.stderr.write(`onscope broker: could not forget what was said (${err.message}); a line said before may not be said again\n`);
    }
  }
  if (sid || (once && !fresh)) {
    let old;
    try {
      old = sid ? toldKeys(D, sid) : readJson(seenFile);
    } catch {} // a damaged seen file only means a request may be shown twice
    const open = openIds();
    for (const id of Array.isArray(old) ? old : []) (open.has(id) ? seen : late).add(id);
  }
  const end = Date.now() + secs * 1000;
  let doneAt = Infinity; // --once: a second after its first request
  // A session's watch can outlive it (a crash, /clear): what it prints then reaches nobody who asked, so it says and marks
  // nothing and ends, and the master or the resumed session hears it. Three passes, since the session file may be caught
  // while it is rewritten.
  let lost = 0;
  while (Date.now() < end && Date.now() < doneAt && lost < 3) {
    if (sid && !isSession(D, sid)) {
      lost += 1;
      await new Promise((res) => setTimeout(res, 500));
      continue;
    }
    lost = 0;
    live.beat();
    readBoxes();
    readPrs();
    readChanges();
    readContexts();
    readStarts();
    const all = allLines();
    if (sid) for (const key of toldKeys(D, sid)) late.add(key); // said by the session's hooks meanwhile
    for (const [key] of all) if (late.has(key)) seen.add(key);
    // #1278: a held line (a plan or note, a worker told to carry on) waits, unseen, for a line that wakes the master.
    const { wake, print } = due(all.filter(([key]) => !seen.has(key)), doneAt !== Infinity);
    if (once && wake && doneAt === Infinity) {
      doneAt = Date.now() + 1000;
      live.stop(); // a report from now on nudges: this watch may not read it any more
    }
    for (const [key, line] of print) {
      if (seen.has(key)) continue;
      if (sid && !isSession(D, sid)) break; // the next pass counts it
      seen.add(key);
      if (toSay(key, line)) process.stdout.write(`${line}\n`);
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  live.stop();
  if (sid && !isSession(D, sid)) {
    process.stdout.write(`onscope broker: watch stopped: session ${sid}, whose workers it looked after, no longer runs here (it ended, or /clear gave it a new id). If this chat goes on after a /clear, its workers are its own still: read --inbox master, then start broker.mjs --watch --once --fresh again\n`);
    process.exit(0);
  }
  // #1278: a report sent since the last inbox read, while this watch still beat, got no nudge: named now, held or not.
  let last = [];
  try {
    if (!sid) last = lastReports(D, { graceMs: grace, since: live.at });
  } catch (err) {
    process.stdout.write(`the watch could not read the master's inbox as it ended (${String(err.message).split('\n')[0].slice(0, 160)}): read it now with worker.mjs --inbox master\n`);
  }
  for (const [key, line] of last) {
    if (seen.has(key) || late.has(key)) continue;
    seen.add(key);
    process.stdout.write(`${line}\n`);
  }
  // #584: a plain watch saves its seen ids too, so the --once its stop line hands over does not ping
  // the owner again; only ids a pass saw, so a request queued after the last pass is still new to that --once.
  try {
    const open = new Set([...openIds(), ...last.map(([k]) => k)]);
    // A --once that ends before its first change read lands keeps the saved red, did-not-run, dead and failed-read keys it could not read yet.
    const notRead = changeLanded ? [] : [...late].filter((id) => /^(?:(?:main-red|main-norun|dead|main-read-failed):|dead-list-failed$)/.test(id));
    if (!prLanded) notRead.push(...[...late].filter((id) => /^pr-(?:event|red):/.test(id))); // #1362
    notRead.push(...[...late].filter((id) => /^worker-(?:cut|idle|stall-failed)/.test(id) && (!boxLanded || open.has(id))));
    // A question said before a read of the threads failed is not said again once they read.
    if ([...open].some((id) => /^ask-(?:unread:|read-failed$)/.test(id))) notRead.push(...[...late, ...seen].filter((id) => id.startsWith('ask:')));
    // A session's own news stays said; the watch's other lines are said again when they come back, as the master's are.
    // #1375: an owed report told once stays told while its worker runs again.
    if (sid) claim(D, sid, [], { drop: (k) => !/^(?:(?:inbox|ask|headless):|\d+-\d+$)/.test(k) && !open.has(k) && !notRead.includes(k) && !readWorkerStalls.owed(k) });
    else {
      const owed = [...seen, ...late].filter((id) => !open.has(id) && readWorkerStalls.owed(id));
      writeJsonAtomic(seenFile, [...new Set([...[...seen].filter((id) => open.has(id)), ...notRead, ...owed])]);
    }
  } catch (err) {
    process.stderr.write(`onscope broker: could not save ${seenFile} (${err.message}); the next --once may show these again\n`);
  }
  // A --once that printed a request ends there; the stop line is only for a watch that saw none. #584: the plain watch's
  // stop line moves a master still on the Monitor form to --once.
  const again = once ? 'start it again to keep watching' : `start \`node ${quote(fileURLToPath(import.meta.url))} --watch --once\` with the Bash tool and run_in_background: true in its place (no 30-minute restarts; Monitor only where a background Bash cannot run)`;
  if (doneAt === Infinity) process.stdout.write(`onscope broker: watch stopped after ${secs} s; ${again}\n`);
  process.exit(0);
}
if (process.argv[2] === '--watch') await watch(process.argv.slice(2));

const failed = (why) => `onscope broker could not queue this request (${why}). Record "waiting for approval" in your thread and carry on.`;
let marked = false;
try {
  const input = await readStdin();
  const D = dataDir();
  // The marker is checked before the registry is parsed, so a corrupt registry still answers deny.
  const plain = /^[A-Za-z0-9-]{1,100}$/.test(input.session_id ?? '');
  marked = plain && existsSync(join(D, 'sessions', input.session_id));
  const file = join(D, 'workers.json');
  const reg = plain ? readJson(file) : undefined;
  // The rule of orchestrated() in safety-confirm.mjs: a registry that is not {workers: [objects]} is malformed,
  // handled like one that cannot be read (deny for a marked session, the native dialog otherwise).
  if (reg !== undefined && !(reg && Array.isArray(reg.workers) && reg.workers.every((w) => w && typeof w === 'object'))) {
    const why = `${file} is malformed (it must be {"workers": [objects]})`;
    if (marked) answer('deny', failed(why));
    process.stderr.write(`onscope broker: ${why}\n`);
    process.exit(1);
  }
  const worker = plain && (reg?.workers ?? []).find((w) => w.session === input.session_id);
  if (worker) {
    registry = reg.workers;
    try {
      await serve(input, worker, D);
    } catch (err) {
      answer('deny', failed(err.message));
    }
  } else if (marked) {
    answer('deny', failed('this worker is no longer in the registry'));
  }
} catch (err) {
  if (marked) answer('deny', failed(err.message));
  try {
    cleanup();
  } catch {}
  process.stderr.write(`onscope broker: ${err.message}\n`);
  process.exit(1);
}
