// PermissionRequest hook for onscope workers. It queues the request as queue/<id>.json in the data dir
// and waits for queue/<id>.decision, which only a button press in the master pane writes.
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
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readJson, readStdin, writeJsonAtomic } from './lib/io.mjs';
import { dataDir } from './lib/paths.mjs';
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

async function serve(input, worker, D) {
  if (input.tool_name === 'AskUserQuestion') answer('deny', ASK_IN_THREAD);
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
