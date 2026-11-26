// PermissionRequest hook for onscope workers. It queues the request as queue/<id>.json in the data dir
// and waits for queue/<id>.decision, which only the master writes on the owner's yes. Its two allows of its own are a
// plain push of a branch the owner's recorded [อนุมัติ] yes asked to push (#403, carriedPush), in bypassPermissions
// a push line whose every push the push switch lets run at its folder (#561, pushRunsBySwitch; under the default auto
// only the worker's own branch, plain or with --force-with-lease, 2026-11-26), and on the master's recorded go one
// force-with-lease push of the worker's branch and one fast-forward <branch>:main push (#573, goPush).
// - Only sessions in workers.json are handled; every other session gets no output (its native dialog).
// - The decision must read exactly `allow <nonce>` with the request's random nonce; anything else denies.
//   The nonce is a layer against stale or guessed decisions, not a boundary: the boundary is the master
//   sandbox (skills/master/SKILL.md).
// - Config comes from broker.json, never env (env does not reach hooks in --bg sessions).
// - A bg worker has no one at its native dialog (spike S-b2: no output or exit 1 hangs it), so a session
//   onscope started (its registry entry, or its D/sessions/<id> marker written by the claim) gets a deny
//   on every failure. Other sessions get no output. Never allow on a failure, never exit 2.
// - A master file (tests/core-imports.test.mjs), yet wired for every session while onscope is one plugin: a
//   plugin has one hooks.json and no switch for one hook. With no master or worker it exits at once: measured
//   2026-11-06 (node 22, median of 30 runs) 30 ms per permission dialog against 23 ms for bare node, no
//   output. It moves to the master plugin's hooks.json in card D2 step 2.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, readStdin, writeJsonAtomic } from './lib/io.mjs';
import { dataDir, settingsPath } from './lib/paths.mjs';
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
    let expires;
    try {
      expires = Date.parse(JSON.parse(text).expires);
    } catch {}
    let why;
    if (!Number.isFinite(expires)) why = expires === undefined ? 'cannot be parsed' : 'expires is not a valid time';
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
// answer (owner 2026-11-03). Questions belong in the thread, where the pane draws each with its choices.
export const ASK_IN_THREAD = 'Do not use AskUserQuestion as an onscope worker: the owner answers from the master pane, which shows only your thread\'s questions. Put every question there now, one --waiting each, with the choices at the end in brackets, each a whole sentence (your recommended one first, ending in (แนะนำ)), and its description folded into the sentence: map.mjs thread <domain> <thread> --waiting "<question> [<choice 1 (แนะนำ)> | <choice 2>]" --status waiting. Then wait for the answer typed in your session.';

// #403: the push of the one branch an [อนุมัติ] question named, right after the owner's yes to it, raised a second
// prompt that waited 600 s unseen. Only one plain push of a branch to itself (no flag but -u, no force, never main,
// master or a tag) is carried, and only in bypassPermissions: there the secret scan never asks (it warns, or denies a
// credential), so the prompt is the push switch's own ask rule (Bash(git push *)); in any other mode it may be the
// scan's ask about a credential, which only the owner's own answer to it passes.
// #529: as workers really push (20 days of worker transcripts): mostly with the output cut (`2>&1 | tail -3`), some
// quiet (-q), some from `cd <worktree> &&` or as `git -C <worktree> push`. Those carry too; a folder is one word with no
// expansion ($, `, ~, globs), and nothing else may follow or precede (another pipe, a redirect to a file, a second ; or &&).
// #671: `cd <dir>; git push …` reads the same as with &&: the folder must exist by its real path (inside() reads it).
// A cd that fails anyway leaves a `;` push in the starting folder, so pushOf returns that folder as `start` and
// pushedBranch wants it inside the worktree too.
const DIR = String.raw`("[^-"$\x60\\][^"$\x60\\]*"|'[^-'][^']*'|[^-\s"'$\x60\\;&|<>()~*?[\]{}#=][^\s"'$\x60\\;&|<>()~*?[\]{}]*)`;
const CD = new RegExp(String.raw`^cd ${DIR}( &&|;) (.*)$`);
const PUSH = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-u|--set-upstream|-q|--quiet))* origin (?<b>(?!-)[\w./-]+)(?::\k<b>)?(?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?$`);
const unquote = (w) => (/^["']/.test(w) ? w.slice(1, -1) : w);
// Folder `at` is the worktree or inside it, by real paths: bash's cd and git -C follow a link, so
// <worktree>/link-to-another-repo is not inside it.
const real = (d) => { try { return realpathSync.native(d); } catch { return undefined; } };
function inside(at, worktree) {
  const wt = typeof worktree === 'string' && worktree ? real(resolve(worktree)) : undefined;
  const a = at ? real(at) : undefined;
  return Boolean(wt && a && (a === wt || a.startsWith(`${wt}${sep}`)));
}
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
  return m ? { branch: m.groups.b, cwd: m[1] ? resolve(at, unquote(m[1])) : at, start } : undefined;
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
const STEP = new RegExp(String.raw`^(?:cd \S+|git (?:-C \S+ )?(?:add|commit|push|status|fetch|pull|rebase|reset|switch|merge|log|diff|rev-parse|branch)(?!.* -[^-\s=]*x)(?!.* --(?:${RUNS})(?:[= ]|$))(?!(?<=diff|log)(?: .*)? -[^-\s=]*o)(?: .*)?|tail -(?:n )?\d{1,4})$`, 's');
// Owner 2026-11-25, master review 4 of #653: under the default push auto (not confirmed by the owner) a worker's own
// push runs unasked only as a line that is that one command: PUSH's shapes (git [-C <dir>] push [-u|-q] origin <b>
// [:<b>], output cut by `2>&1 | tail -N`), at most after `cd <absolute dir inside its worktree> &&` or `;` (#671), no
// chain, redirect or second command, of the branch checked out in the worker's worktree, from its own repo
// (ownLease, ownRepoPush). Any other line goes to the pane: a chain's other steps can push or change what the push
// sends, and no allowlist of them held. Owner 2026-11-26: the same push with --force-with-lease (LEASE's shapes: no
// expected value, no +, no :<other>) runs too, with no go or open PR; its proof word is own-lease.
function ownPush(input, worker, why = {}) {
  if (!worker?.worktree) return false;
  if (ownLease(input, worker, PUSH, false, why)) return 'push-auto';
  // Unlike the go's and PR care's lease, a default it cannot read refuses it: no go or PR says the branch is no default.
  return ownLease(input, worker, LEASE, false, why) ? 'own-lease' : false;
}
// #679: a push the switch would let run but ownPush refuses leaves its reason in `why.text`.
export async function pushRunsBySwitch(input, worker, why = {}) {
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
    if (eff.some((e) => e.value === 'ask')) return false;
    // A push auto the owner did not confirm (the default): only the worker's own branch, plain or with a lease
    // (ownPush); a bare --force, a + refspec, main, a tag or another branch still asks. The proof word is returned.
    return !eff.some((e) => e.scope === 'default') ? 'push-auto' : ownPush(input, worker, why);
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
  if (!branch || /^(?:main|master|HEAD)$|^(?:refs|heads|tags|remotes)\//.test(branch)) return undefined;
  if (!inside(cwd, worktree) || (start !== undefined && !inside(start, worktree))) return undefined;
  const has = (ref) => spawnSync('git', ['-C', cwd, 'show-ref', '--verify', '--quiet', ref], { stdio: 'ignore', timeout: 5000 }).status === 0;
  return has(`refs/heads/${branch}`) && !has(`refs/tags/${branch}`) ? branch : undefined;
}
// The owner's recorded yes it rides on: worker `name`'s [อนุมัติ] question that asks to push `branch` (the word push
// right before the name, or a backticked git push of it), answered by the owner with its plain yes (the first choice,
// itself a push with no stop or condition word) within the hour (a pane press by the press's time, as --approved reads
// it), still its latest decision, and not carried before. Only records approvals.jsonl holds count: worker.mjs
// --approve writes by: owner only behind the owner's proof, --approved only for the owner's press. The worker writes
// the question's words, so this is a layer like the nonce, not a boundary (skills/master/SKILL.md).
// `lib` is skills/master/scripts/lib/approve.mjs, loaded only for a push so every other dialog stays fast.
const NOT = /\b(?:no|not|never|nothing|don'?t|can'?t|cannot|hold|wait|stop|skip|later|cancel|without|except|but|after|until|unless|when|if|once|discard|drop|abandon|revert|undo|tomorrow)\b|\?|ไม่|อย่า(?!ง)|รอ|หยุด|ยกเลิก|ห้าม|ถ้า|หลัง|เว้น/i;
export function carriedPush(lib, D, name, branch, now = Date.now(), worktree = '') {
  const { APPROVALS_FILE, RELAY_MS, choicesOf, entries, unTagged } = lib;
  const recs = entries(join(D, APPROVALS_FILE)).filter((r) => r?.worker === name);
  const latest = new Map(recs.map((r) => [r.id, r]));
  const used = new Set(recs.map((r) => r.carried).filter(Boolean));
  const target = new RegExp(`\\bpush (?:(?:the|branch|-u|--set-upstream|origin) )*['"\`]?${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.[\\w])`, 'i');
  return recs.findLast((r) => {
    // Never one passed on an earlier order or a carried yes (proof order, carried): the owner did not read that question.
    if (r.kind !== 'question' || r.decision !== 'allow' || r.by !== 'owner' || ![undefined, 'reworded'].includes(r.proof) || latest.get(r.id) !== r || used.has(r.id)) return false;
    if (!(now - Date.parse(r.via === 'pane' ? r.promptAt : r.at) < RELAY_MS)) return false;
    const raw = unTagged(String(r.what ?? ''));
    const q = raw.replace(/\s+/g, ' ');
    const plain = choicesOf(q)[0];
    // #529: a question that quotes its one command, a plain push of this branch (the brief's re-ask of an expired push:
    // "run `<command>` again? … [run it again | not now]"): its plain yes may say run, not push. The span is read from
    // the question's own text (not collapsed), and its words outside the span and the choices must ask to run it.
    const spans = raw.match(/`[^`]*`/g) ?? [];
    const asked = spans.length === 1 ? pushOf(spans[0].slice(1, -1), worktree) : undefined;
    const stem = spans.length === 1 ? raw.replace(spans[0], ' ').replace(/\[[^\]]*\]\s*$/, '') : '';
    const quoted = asked?.branch === branch && inside(asked.cwd, worktree) && /\b(?:re-?run|run|again)\b/i.test(stem);
    // Its yes says push, or run it again: "run the checks first" runs something else.
    const yesWord = quoted ? /\bpush\b|\brun (?:it |that |the push )?again\b/i : /\bpush\b/i;
    // A question with choices: its plain yes (the first) must itself say so, with no stop or condition word.
    if (plain === undefined ? r.choice !== undefined : (r.choice !== undefined && r.choice !== plain) || !yesWord.test(plain) || NOT.test(plain.replace(/\(แนะนำ\)/, ''))) return false;
    return quoted || target.test(q);
  });
}

const DENIED = 'Denied by the owner in the onscope master pane. Do not retry; record it in your thread and carry on.';
// #571: a request no one answered within the hook's limit (600 s, Claude Code's own cap) died there, and the owner's
// later yes found nothing to apply to. Claude Code's native defer (permissionDecision "defer") is PreToolUse-only and
// works only in claude -p, and workers are interactive --bg sessions, so the broker keeps the request itself: deferred
// for a day, its nonce unchanged, pressable in the pane and decided by --approve as before.
export const DEFER_MS = 24 * 60 * 60 * 1000;
// #679: `asks`, the broker's pushAsks, leads the answer, so the worker can fix its own push (git branch --unset-upstream).
const deferredText = (id, secs, asks) => `${asks ? `push auto asks: ${asks}. ` : ''}No answer from the owner within ${secs} s, so this call did not run. The request stays open as deferred ${id}: the owner can still allow it in the master pane or the master chat, and then the master tells you to run exactly this same call once more, which passes without a new prompt. Do not ask it again in your thread: note "waiting for approval: deferred ${id}" there (waiting_on_owner) and carry on with other work.${asks ? ' If you fix the push as the reason says, run the same call again: once push auto lets it run, this deferred request is withdrawn, so take the note out.' : ''}`;
// The input a rerun must repeat: every field but Bash's description and timeout, which Claude picks anew each time.
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const callOf = (tool, input) => {
  const { description, timeout, ...rest } = input && typeof input === 'object' ? input : {};
  return `${tool}\n${canon(tool === 'Bash' ? rest : input)}`;
};
// The deferred requests of this worker for this very call (tool, input, folder), oldest first. The owner's allow on one
// (`allow <nonce>`, as the pane and --approve write it) passes this call at once, once: both files are removed and the
// carry recorded under the approvals lock, so two reruns cannot both ride on it. A deny on one denies it. One with no
// decision is removed: this call's own request, queued next, is the one open now.
function deferredOf(input, worker, queue) {
  const mine = [];
  if (!existsSync(queue)) return mine;
  const call = callOf(input.tool_name, input.tool_input);
  for (const f of readdirSync(queue)) {
    if (!/^\d+-\d+\.json$/.test(f)) continue;
    let r;
    try {
      r = JSON.parse(readText(join(queue, f)));
    } catch {
      continue;
    }
    if (r?.deferred && Date.parse(r.expires) > Date.now() && r.id === f.slice(0, -5) && r.worker === worker.name && r.cwd === input.cwd && /^[0-9a-f]{32}$/.test(r.nonce) && callOf(r.tool, r.input) === call) mine.push(r);
  }
  return mine;
}
async function rerunOf(input, worker, D, queue) {
  const mine = deferredOf(input, worker, queue);
  if (!mine.length) return undefined;
  try {
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { withLock } = await import('./lib/lock.mjs');
    return withLock(join(D, lib.APPROVALS_FILE), () => {
      let out;
      for (const r of mine.sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const [req, dec] = [join(queue, `${r.id}.json`), join(queue, `${r.id}.decision`)];
        if (!existsSync(req)) continue; // spent by another rerun meanwhile
        const text = readText(dec);
        if (!out && lib.allows(text, r.nonce)) {
          lib.record(D, {
            at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: lib.requestLine(r),
            decision: 'allow', by: 'owner', via: 'broker', proof: 'deferred', carried: r.id, session: input.session_id,
          });
          out = 'allow';
        } else if (!out && text) out = 'deny';
        for (const f of [req, dec]) rmSync(f, { force: true });
      }
      return out;
    });
  } catch {
    return undefined; // a library or the lock that fails: this call is queued for the owner, as any other
  }
}
// #573: the master's merge go (worker.mjs --go <worker> <reviewed head>, a `go` line in approvals.jsonl with a nonce)
// carries one `git push --force-with-lease origin <branch>` of the worker's own branch, from its own worktree, whose tree
// is the reviewed head's: the squash onto main that the merge rule pushes to the PR branch first. Only the worker's
// latest go counts, within the hour, once (a later record carries its id). Every other force push asks, as before.
const LEASE = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-u|--set-upstream|-q|--quiet))* --force-with-lease(?: (?:-u|--set-upstream|-q|--quiet))* origin (?<b>(?!-)[\w./-]+)(?::\k<b>)?(?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?$`);
const treeOf = (dir, rev) => {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', `${rev}^{tree}`], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.trim() : undefined;
};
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
// worker's own wrong-ref push, not a steered one. A default that cannot be read refuses the own push; a lease (the go's or PR care's, as before #625)
// still runs then, since it only rewrites the worker's own branch.
// #679: each refusal also leaves a short reason in plain words in `why.text`, which the queued request carries.
function ownRepoPush(dir, worktree, branch, lease = false, why = {}) {
  const run = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8', timeout: 5000 });
  const no = (text) => ((why.text = text), false);
  // The git dir (by real path) is what a push reads, so it alone names the repo: a nested repo, a submodule and a repo
  // elsewhere whose core.worktree names the worktree (its top folder is the worktree too) each have their own.
  const gitDir = (d) => { const r = run(d, 'rev-parse', '--absolute-git-dir'); return r.status === 0 ? real(r.stdout.trim()) : undefined; };
  const gd = gitDir(dir);
  if (!gd || gd !== gitDir(worktree)) return no(gd && gitDir(worktree) ? `the push runs in another repo (${dir}), not your worktree's` : `the repo of ${dir} or of your worktree cannot be read`);
  if (run(worktree, 'config', '--get-all', 'remote.origin.push').status !== 1) return no('the clone sets remote.origin.push, a push mapping that can send it to another ref');
  // push.default upstream (in any scope) sends `git push origin <b>` to the branch's upstream, so an upstream set to
  // origin/main pushes it to main. Only none, or its own name, keeps the destination <b> whatever push.default says.
  const up = run(worktree, 'config', '--get-all', `branch.${branch}.merge`);
  if (!(up.status === 1 || (up.status === 0 && up.stdout === `refs/heads/${branch}\n`))) {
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
  if (def === undefined) return lease || no('the clone\'s default branch cannot be read (origin/HEAD and the branch\'s reflog name none)');
  return def === '' ? no('the clone\'s origin/HEAD names no branch of origin') : def === branch ? no(`${branch} is the clone's default branch`) : true;
}
// The worker's own branch a lease push (or with `re` MERGE, a merge push) sends, or undefined: the branch checked out in its worktree (worktrees share
// one clone's refs, so another worker's branch is a local branch here too), pushed from the worktree's own repo (not
// one made inside it, git init sub) to itself (a remote.origin.push mapping would send it to another ref, main, with no
// :<dst> on the line), and never the clone's default branch.
// With `lease` false (ownPush), a clone's default branch it cannot read refuses the push.
function ownLease(input, worker, re = LEASE, lease = true, why = {}) {
  const branch = pushedBranch(input, worker.worktree, re);
  if (!branch) return undefined;
  const run = (dir, ...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', timeout: 5000 });
  const own = run(worker.worktree, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  if (own.status !== 0 || own.stdout.trim() !== branch) return (why.text = `${branch} is not the branch checked out in your worktree`), undefined;
  return ownRepoPush(pushOf(String(input.tool_input.command), String(input.cwd ?? ''), re).cwd, worker.worktree, branch, lease, why) ? branch : undefined;
}
// #625: the merge rule's last push, `git push origin <branch>:main` after the squash, is the go's too: under the default
// push auto it waited on the owner though the go is the merge yes. Only a plain push (no force, no +) of the worker's
// own branch to main, whose tree is the go's and which is a fast-forward of the clone's origin/main; once per go.
const MERGE = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-q|--quiet))* origin (?<b>(?!-)[\w./-]+):main(?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?$`);
async function goPush(input, worker, D) {
  const lease = ownLease(input, worker);
  const merge = lease ? undefined : ownLease(input, worker, MERGE);
  const branch = lease ?? merge;
  if (!branch) return false;
  // The lease push and the merge push each carry the go once.
  const proof = merge ? 'go-merge' : 'go';
  try {
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { withLock } = await import('./lib/lock.mjs');
    return withLock(join(D, lib.APPROVALS_FILE), () => {
      const recs = lib.entries(join(D, lib.APPROVALS_FILE)).filter((r) => r?.worker === worker.name);
      const go = recs.findLast((r) => r.kind === 'go');
      if (!go || !/^[0-9a-f]{32}$/.test(go.nonce ?? '') || !/^[0-9a-f]{40}$/.test(go.head ?? '') || recs.some((r) => r.carried === go.id && (r.proof ?? 'go') === proof)) return false;
      if (!(Date.now() - Date.parse(go.at) < lib.RELAY_MS)) return false;
      const tree = treeOf(worker.worktree, `refs/heads/${branch}`);
      if (!tree || tree !== treeOf(worker.worktree, go.head)) return false;
      if (merge && spawnSync('git', ['-C', worker.worktree, 'merge-base', '--is-ancestor', 'refs/remotes/origin/main', `refs/heads/${branch}`], { stdio: 'ignore', timeout: 5000 }).status !== 0) return false;
      lib.record(D, {
        at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: lib.requestLine({ tool: input.tool_name, input: input.tool_input }),
        decision: 'allow', by: 'master', via: 'broker', proof, carried: go.id, head: go.head, session: input.session_id,
      });
      return true;
    });
  } catch {
    return false; // a library or the lock that fails: the owner's prompt, as before
  }
}

// PR care (owner's yes, 2026-11-25: own branch only, with a lease; never main, never another branch): a worker rebasing
// its open PR onto the default branch pushes its own branch with --force-with-lease without asking, while the PR watch
// (skills/master/scripts/lib/pr-watch.mjs) holds that branch's PR open for this worker and its base is another branch.
// The merge still waits on the master's go: this pushes only the PR's own branch. Since 2026-11-26 the push switch's
// auto lets that lease run anyway (ownPush), so this carries it only where the switch asks.
async function carePush(input, worker, D) {
  const branch = ownLease(input, worker);
  if (!branch) return false;
  try {
    const { openPr } = await import('../skills/master/scripts/lib/pr-watch.mjs');
    const st = openPr(D, worker.name, branch);
    if (!st) return false;
    await recordAllow(input, worker, D, { by: 'owner', proof: 'pr-care', pr: String(st.url ?? '') });
    return true;
  } catch {
    return false; // a library, the state file or the lock that fails: the owner's prompt, as before
  }
}

// One approvals line for an allow the broker gives itself, under the approvals lock; throws when it cannot write.
async function recordAllow(input, worker, D, fields) {
  const lib = await import('../skills/master/scripts/lib/approve.mjs');
  const { withLock } = await import('./lib/lock.mjs');
  withLock(join(D, lib.APPROVALS_FILE), () => lib.record(D, {
    at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: lib.requestLine({ tool: input.tool_name, input: input.tool_input }),
    decision: 'allow', via: 'broker', session: input.session_id, ...fields,
  }));
}

async function serve(input, worker, D) {
  if (input.tool_name === 'AskUserQuestion') answer('deny', ASK_IN_THREAD);
  const why = {};
  const proof = await pushRunsBySwitch(input, worker, why);
  if (proof) {
    // #625: a push the switch let run left no trace, so it read as a push that raised no request. Recorded as the
    // switch's, never the owner's; a record that fails is said on stderr and the allow stands, as the switch says.
    try {
      await recordAllow(input, worker, D, { by: 'switch', proof });
    } catch (err) {
      process.stderr.write(`onscope broker: the push switch's allow was not recorded (${String(err?.message ?? err).split('\n')[0]})\n`);
    }
    // #679: a worker that fixed its push (unset the upstream) and ran it again: its deferred request for this same call
    // is spent, so it leaves the pane and --watch instead of waiting on the owner for a day.
    for (const r of deferredOf(input, worker, join(D, 'queue'))) for (const f of [`${r.id}.json`, `${r.id}.decision`]) rmSync(join(D, 'queue', f), { force: true });
    answer('allow');
  }
  const queue = join(D, 'queue');
  // #571: the rerun of a deferred request the owner answered since; an unanswered one is superseded by this request.
  const back = await rerunOf(input, worker, D, queue);
  if (back === 'allow') answer('allow');
  if (back === 'deny') answer('deny', DENIED);
  // #573: the merge's force push of the worker's own branch, on the master's recorded go.
  if (await goPush(input, worker, D)) answer('allow');
  if (await carePush(input, worker, D)) answer('allow');
  const branch = pushedBranch(input, worker.worktree);
  // A carry that fails (a library or the lock) falls through to the owner's prompt, as before #403.
  if (branch) try {
    const lib = await import('../skills/master/scripts/lib/approve.mjs');
    const { withLock } = await import('./lib/lock.mjs');
    // Under the file's lock, so two pushes at once cannot both ride on one yes.
    const yes = withLock(join(D, lib.APPROVALS_FILE), () => {
      const r = carriedPush(lib, D, worker.name, branch, Date.now(), worker.worktree);
      if (!r) return undefined;
      const what = lib.requestLine({ tool: input.tool_name, input: input.tool_input });
      lib.record(D, {
        at: new Date().toISOString(), worker: worker.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what,
        decision: 'allow', by: 'owner', via: 'broker', proof: 'carried-push', carried: r.id, session: input.session_id,
      });
      return r;
    });
    if (yes) answer('allow');
  } catch {}
  const cfg = readJson(join(D, 'broker.json')) ?? {};
  const timeoutSeconds = Number(cfg.timeoutSeconds ?? 600);
  const pollMs = Number(cfg.pollMs ?? 200);
  if (!(timeoutSeconds > 0 && timeoutSeconds <= 600)) throw new Error('broker.json timeoutSeconds must be above 0 and at most 600');
  if (!(pollMs >= 10 && pollMs <= 5000)) throw new Error('broker.json pollMs must be 10 to 5000');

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
  const request = {
    id, nonce, tool: input.tool_name, input: input.tool_input, cwd: input.cwd, session: input.session_id,
    worker: worker.name, created: isoLocal(now), expires: isoLocal(expires), ...(why.text && { pushAsks: why.text }),
  };
  // The one writer of the request file: the request, and its deferred rewrite below.
  const put = (r) => writeJsonAtomic(requestPath, r);
  put(request);

  for (;;) {
    // An empty file may be a pane write still in progress: wait for the next poll.
    const text = readText(decisionPath);
    if (text) {
      if (text === `allow ${nonce}` || text === `allow ${nonce}\n`) answer('allow');
      answer('deny', DENIED);
    }
    if (Date.now() >= expires) {
      // #571: the request stays in the queue, deferred for a day with its nonce, so the owner's later yes (a press in
      // the pane, or --approve) still applies to it; the rerun of this same call then passes at once (rerunOf).
      const at = Date.now();
      put({ ...request, deferred: isoLocal(at), expires: isoLocal(at + DEFER_MS) });
      cleanup = () => {};
      answer('deny', deferredText(id, timeoutSeconds, why.text));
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
// master start, ignores that file: a new master was shown nothing yet.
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
  const { deferredDecided, pushAsksLine, queued, requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
  const D = dataDir();
  const seenFile = join(D, 'watch-seen.json');
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
  // #571: a deferred request the owner answered in the pane wakes no worker by itself: the master tells it (--rerun).
  // [key, line, held]: a plain --watch re-armed every 30 minutes would print a deferred one again each time (it was
  // shown while it waited, and --pending lists it), so it marks it seen without printing it.
  const lines = () => [
    ...queued(D).map((r) => [r.id, `${r.worker} ${r.id} request ${requestLine(r)} (${pushAsksLine(r)}${r.deferred ? `deferred since ${hhmm(r.deferred)}: its worker carries on, and on a yes runs it again` : `its wait ends at ${hhmm(r.expires)}, then it stays open as deferred`}): show it to the owner now; on the owner's yes, worker.mjs --approve ${r.worker} ${r.id} allow`, !once && !!r.deferred]),
    ...deferredDecided(D).map((r) => [`decided:${r.id}`, `${r.worker} ${r.id} deferred request ${requestLine(r)} was ${r.verdict === 'allow' ? 'allowed' : 'denied'} in the pane: tell ${r.worker} now with worker.mjs --rerun ${r.worker} ${r.id}`, false]),
  ];
  // #572: the inboxes' lines (skills/master/scripts/lib/inbox-watch.mjs), read every inboxPollMs (broker.json, default 30 s), not every pass.
  let cfg = {};
  try {
    cfg = readJson(join(D, 'broker.json')) ?? {};
  } catch {} // a damaged broker.json: the defaults
  const boxEvery = Math.min(Math.max(Number(cfg.inboxPollMs) || 30_000, 50), 600_000);
  const g = Number(cfg.inboxGraceSeconds ?? 90);
  const grace = Math.min(Math.max(Number.isFinite(g) ? g : 90, 0), 86_400) * 1000;
  const { inboxWatch } = await import('../skills/master/scripts/lib/inbox-watch.mjs');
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
  const inboxLines = inboxWatch({ D, claude, run, graceMs: grace });
  // PR care: each background worker's open PR, read with gh every prPollMs (default 3 minutes, 30 s to an hour); an
  // event goes to the worker's inbox and wakes it (worker.mjs --nudge, with the master's own environment, which --nudge
  // checks), and only a failed read or a wake that did not land is a line here. prWatch: false in broker.json turns it off.
  const { prWatch, QUERY } = await import('../skills/master/scripts/lib/pr-watch.mjs');
  const prEvery = Math.min(Math.max(Number(cfg.prPollMs) || 180_000, 30_000), 3_600_000);
  const gh = async (repo, branch) => {
    const [owner, name] = repo.split('/');
    const r = await run(['gh', 'api', 'graphql', '-f', `query=${QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `branch=${branch}`], 30_000, D);
    if (!r || r.exitCode !== 0) throw new Error(r ? String(r.stderr).trim().split('\n')[0] || `gh exited ${r.exitCode}` : 'gh did not run or ran past 30 s');
    return JSON.parse(r.stdout);
  };
  const workerJs = fileURLToPath(new URL('../skills/master/scripts/worker.mjs', import.meta.url));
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
  const prLines = cfg.prWatch === false ? async () => [] : prWatch({ D, gh, wake, owners, bots: Array.isArray(cfg.prBots) ? cfg.prBots.map(String) : [], everyMs: prEvery });
  let pr = [];
  let prReading = null;
  const readPrs = () => {
    if (prReading) return;
    prReading = prLines()
      .then((l) => { if (l) pr = l.map(([k, line]) => [k, line, false]); })
      .catch((err) => (pr = [['pr-watch-failed', `the PR watch failed (${String(err.message).split('\n')[0].slice(0, 160)}): workers' PRs are not looked after until it runs again`, false]]))
      .finally(() => (prReading = null));
  };
  let box = [];
  let boxAt = 0;
  let reading = null; // one read at a time; the loop goes on with the queue while it runs
  const readBoxes = () => {
    if (reading || Date.now() < boxAt) return reading;
    boxAt = Date.now() + boxEvery;
    reading = inboxLines()
      .then((l) => (box = l.map(([k, line]) => [k, line, false])))
      .catch((err) => (box = [['inbox-watch-failed', `the watch could not read the inboxes (${String(err.message).split('\n')[0].slice(0, 160)}): reports and unread messages may wait unseen`, false]]))
      .finally(() => (reading = null));
    return reading;
  };
  const allLines = () => [...lines(), ...box, ...pr];
  const openIds = () => new Set(allLines().map(([k]) => k));
  const seen = new Set();
  // Seen ids not open yet: inbox keys, whose first read runs while the queue is already watched; shown when it lands.
  const late = new Set();
  readBoxes();
  if (once && !fresh) {
    let old;
    try {
      old = readJson(seenFile);
    } catch {} // a damaged seen file only means a request may be shown twice
    const open = openIds();
    for (const id of Array.isArray(old) ? old : []) (open.has(id) ? seen : late).add(id);
  }
  const end = Date.now() + secs * 1000;
  let doneAt = Infinity; // --once: a second after its first request
  while (Date.now() < end && Date.now() < doneAt) {
    readBoxes();
    readPrs();
    for (const [key, line, held] of allLines()) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (held || late.has(key)) continue;
      if (once && doneAt === Infinity) doneAt = Date.now() + 1000;
      process.stdout.write(`${line}\n`);
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  // #584: a plain watch saves its seen ids too (shown, or held back), so the --once its stop line hands over does not ping
  // the owner again; only ids a pass saw, so a request queued after the last pass is still new to that --once.
  try {
    const open = openIds();
    writeJsonAtomic(seenFile, [...seen].filter((id) => open.has(id)));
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
