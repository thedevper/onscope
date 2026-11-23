// PermissionRequest hook for onscope workers. It queues the request as queue/<id>.json in the data dir
// and waits for queue/<id>.decision, which only the master writes on the owner's yes. Its two allows of its own are a
// plain push of a branch the owner's recorded [อนุมัติ] yes asked to push (#403, carriedPush), and, in
// bypassPermissions, a push line whose every push the push switch lets run at its folder (#561, pushRunsBySwitch).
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
import { spawnSync } from 'node:child_process';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { readJson, readStdin, writeJsonAtomic } from './lib/io.mjs';
import { dataDir, settingsPath } from './lib/paths.mjs';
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
// expansion ($, `, ~, globs), and nothing else may follow or precede (another pipe, a redirect to a file, ; or a second &&).
const DIR = String.raw`("[^-"$\x60\\][^"$\x60\\]*"|'[^-'][^']*'|[^-\s"'$\x60\\;&|<>()~*?[\]{}#=][^\s"'$\x60\\;&|<>()~*?[\]{}]*)`;
const CD = new RegExp(String.raw`^cd ${DIR} && (.*)$`);
const PUSH = new RegExp(String.raw`^git(?: -C ${DIR})? push(?: (?:-u|--set-upstream|-q|--quiet))* origin (?<b>(?!-)[\w./-]+)(?::\k<b>)?(?: 2>&1)?(?: \| tail -(?:n )?\d{1,4})?$`);
const unquote = (w) => (/^["']/.test(w) ? w.slice(1, -1) : w);
// Folder `at` is the worktree or inside it, by real paths: bash's cd and git -C follow a link, so
// <worktree>/link-to-another-repo is not inside it.
function inside(at, worktree) {
  const real = (d) => { try { return realpathSync.native(d); } catch { return undefined; } };
  const wt = typeof worktree === 'string' && worktree ? real(resolve(worktree)) : undefined;
  const a = at ? real(at) : undefined;
  return Boolean(wt && a && (a === wt || a.startsWith(`${wt}${sep}`)));
}
// The branch a plain push sends and the folder it runs in, from `cwd`, or undefined. Words split by one ASCII space
// only: bash keeps a tab, two spaces or a non-ASCII space (U+00A0) inside a quoted folder and does not split on a
// non-ASCII one, so the command is read as bash reads it, never collapsed (a line break runs two commands).
export function pushOf(command, cwd = '') {
  let c = command.replace(/^ +| +$/g, '');
  if (/[^\S ]| {2}/.test(c)) return undefined;
  let at = resolve(cwd);
  const cd = CD.exec(c);
  if (cd && !isAbsolute(unquote(cd[1]))) return undefined; // bash looks a relative cd up in CDPATH first
  if (cd) [at, c] = [resolve(at, unquote(cd[1])), cd[2]];
  const m = PUSH.exec(c);
  // A .. after a link climbs from the link's target, not from where resolve() puts it.
  if ([cd?.[1], m?.[1]].some((d) => d !== undefined && /(?:^|\/)\.\.(?:\/|$)/.test(unquote(d)))) return undefined;
  return m ? { branch: m.groups.b, cwd: m[1] ? resolve(at, unquote(m[1])) : at } : undefined;
}
// #561: a worker's settings ask before every git push (worker.mjs PUSH_ASKS), since in bypassPermissions the secret
// scan never asks and the machine-wide Bash(git push *) rule is gone once any narrower push switch is set (#404): a
// worker's push in a repo whose switch asks ran unasked. So the request reaches here for every push, and a line whose
// pushes the switch all lets run (push = auto in each one's folder, read as the secret scan reads the line and the
// switch) is allowed at once, as before. Its allow answers the whole call, so every step of the line must be one of
// the plain shapes a push line takes (cd; git add, commit, push, status, fetch, pull, rebase,
// reset, switch, merge, log, diff, rev-parse or branch with no option that runs a program; tail), in fixed words: anything else (a
// `claude plugin install` or `git clone` another ask rule guards, a redirect, an expansion, sh -c), a git step the
// scan cannot read, and a switch or line that cannot be read go to the pane.
const STEP = /^(?:cd \S+|git (?:-C \S+ )?(?:add|commit|push|status|fetch|pull|rebase|reset|switch|merge|log|diff|rev-parse|branch)(?!.* (?:-x|--exec|--receive-pack|--upload-pack)(?:[= ]|$))(?: .*)?|tail -(?:n )?\d{1,4})$/s;
export async function pushRunsBySwitch(input) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return false;
  try {
    const command = String(input.tool_input?.command ?? '');
    const { shellWords } = await import('./shell-words.mjs');
    const steps = shellWords(command);
    if (!steps.length || steps.some((s) => s.depth || s.here || s.out?.length || s.w.some((w) => w.dyn) || !STEP.test(s.w.map((w) => w.t).join(' ')))) return false;
    const { gitActions } = await import('./secret-scan.mjs');
    const { defaults, effective, readSafety, scopesFor } = await import('./safety.mjs');
    const actions = gitActions(command, String(input.cwd || process.cwd()));
    const pushes = actions.filter((a) => a.kind === 'push');
    if (!pushes.length || actions.some((a) => a.kind === 'any' || a.blind || a.gone)) return false;
    const state = readSafety();
    const defs = defaults(readJson(settingsPath()) ?? {});
    return pushes.every((a) => effective(state, 'push', scopesFor(a.ctx.dir, a.ctx.env, state), defs).value !== 'ask');
  } catch {
    return false;
  }
}
// The branch a plain push in the worker's own worktree sends, or undefined: never main, master, HEAD or a ref path
// (heads/main is main), and git must know it as a local branch there and not as a tag (v1.2.3 pushes a tag), so the
// name pushes only that branch.
export function pushedBranch(input, worktree) {
  if (input.tool_name !== 'Bash' || input.permission_mode !== 'bypassPermissions') return undefined;
  const { cwd, branch } = pushOf(String(input.tool_input?.command ?? ''), String(input.cwd ?? '')) ?? {};
  if (!branch || /^(?:main|master|HEAD)$|^(?:refs|heads|tags|remotes)\//.test(branch)) return undefined;
  if (!inside(cwd, worktree)) return undefined;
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

async function serve(input, worker, D) {
  if (input.tool_name === 'AskUserQuestion') answer('deny', ASK_IN_THREAD);
  if (await pushRunsBySwitch(input)) answer('allow');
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

  const queue = join(D, 'queue');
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
  writeJsonAtomic(requestPath, {
    id, nonce, tool: input.tool_name, input: input.tool_input, cwd: input.cwd, session: input.session_id,
    worker: worker.name, created: isoLocal(now), expires: isoLocal(expires),
  });

  for (;;) {
    // An empty file may be a pane write still in progress: wait for the next poll.
    const text = readText(decisionPath);
    if (text) {
      if (text === `allow ${nonce}` || text === `allow ${nonce}\n`) answer('allow');
      answer('deny', 'Denied by the owner in the onscope master pane. Do not retry; record it in your thread and carry on.');
    }
    if (Date.now() >= expires) {
      answer('deny', `No approval within ${timeoutSeconds} s. Record "waiting for approval" with this request in your thread (waiting_on_owner) and carry on with other work.`);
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
// nothing for the owner; only requests and the stop line (the master's cue to re-arm) are printed.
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
  const { queued, requestLine } = await import('../skills/master/scripts/lib/approve.mjs');
  const D = dataDir();
  const seenFile = join(D, 'watch-seen.json');
  const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
  const openIds = () => new Set(queued(D).map((r) => r.id));
  const seen = new Set();
  if (once && !fresh) {
    let old;
    try {
      old = readJson(seenFile);
    } catch {} // a damaged seen file only means a request may be shown twice
    const open = openIds();
    for (const id of Array.isArray(old) ? old : []) if (open.has(id)) seen.add(id);
  }
  const end = Date.now() + secs * 1000;
  let doneAt = Infinity; // --once: a second after its first request
  while (Date.now() < end && Date.now() < doneAt) {
    for (const r of queued(D)) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      if (once && doneAt === Infinity) doneAt = Date.now() + 1000;
      process.stdout.write(`${r.worker} ${r.id} request ${requestLine(r)} (denied by itself at ${hhmm(r.expires)}): show it to the owner now; on the owner's yes, worker.mjs --approve ${r.worker} ${r.id} allow\n`);
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  if (once) {
    try {
      const open = openIds();
      writeJsonAtomic(seenFile, [...seen].filter((id) => open.has(id)));
    } catch (err) {
      process.stderr.write(`onscope broker: could not save ${seenFile} (${err.message}); the next --once may show these again\n`);
    }
  }
  // A --once that printed a request ends there; the stop line is only for a watch that saw none.
  if (doneAt === Infinity) process.stdout.write(`onscope broker: watch stopped after ${secs} s; start it again to keep watching\n`);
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
