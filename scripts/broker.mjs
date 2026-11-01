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

async function serve(input, worker, D) {
  const cfg = readJson(join(D, 'broker.json')) ?? {};
  const timeoutSeconds = Number(cfg.timeoutSeconds ?? 600);
  const pollMs = Number(cfg.pollMs ?? 200);
  if (!(timeoutSeconds > 0 && timeoutSeconds <= 600)) throw new Error('broker.json timeoutSeconds must be above 0 and at most 600');
  if (!(pollMs >= 10 && pollMs <= 5000)) throw new Error('broker.json pollMs must be 10 to 5000');

  const queue = join(D, 'queue');
  mkdirSync(queue, { recursive: true, mode: 0o700 });
  chmodSync(queue, 0o700);
  const now = Date.now();
  for (const f of readdirSync(queue).filter((n) => n.endsWith('.json'))) {
    let expires;
    try {
      expires = Date.parse(JSON.parse(readText(join(queue, f))).expires);
    } catch {
      continue;
    }
    // Both the recorded expiry and the file's own age must agree, so a clock jump cannot sweep a live request.
    let mtime;
    try {
      mtime = statSync(join(queue, f)).mtimeMs;
    } catch {
      continue;
    }
    if (expires < now && mtime < expires) for (const p of [f, f.replace(/\.json$/, '.decision')]) rmSync(join(queue, p), { force: true });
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
