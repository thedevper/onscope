// PermissionRequest hook for onscope workers. It queues the request as queue/<id>.json in the plugin
// data dir and waits for queue/<id>.decision, which only a button press in the master pane writes.
// - Only sessions in workers.json are handled; every other session gets no output (native dialog).
// - Config comes from broker.json, never env (env does not reach hooks in --bg sessions).
// - No decision before it expires: deny. Any failure: exit 1 with no output, never 2 and never an
//   allow, so Claude Code falls back to its normal permission handling.
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, readStdin, writeJsonAtomic } from './lib/io.mjs';
import { dataDir } from './lib/paths.mjs';

let cleanup = () => {};

// Full ISO time with the local zone offset, e.g. 2026-11-01T10:15:00+07:00.
function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}

function answer(behavior, message) {
  cleanup();
  const decision = behavior === 'allow' ? { behavior } : { behavior: 'deny', message };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
  process.exit(0);
}

async function main() {
  const input = await readStdin();
  const D = dataDir();
  const worker = input.session_id && (readJson(join(D, 'workers.json'))?.workers ?? []).find((w) => w.session === input.session_id);
  if (!worker) return;

  const cfg = readJson(join(D, 'broker.json')) ?? {};
  const timeoutSeconds = Number(cfg.timeoutSeconds ?? 600);
  const pollMs = Number(cfg.pollMs ?? 200);
  if (!(timeoutSeconds > 0 && timeoutSeconds <= 600)) throw new Error('broker.json timeoutSeconds must be above 0 and at most 600');
  if (!(pollMs >= 10 && pollMs <= 5000)) throw new Error('broker.json pollMs must be 10 to 5000');

  const queue = join(D, 'queue');
  mkdirSync(queue, { recursive: true });
  const now = Date.now();
  const id = `${now}-${process.pid}`;
  const requestPath = join(queue, `${id}.json`);
  const decisionPath = join(queue, `${id}.decision`);
  cleanup = () => {
    for (const f of [requestPath, decisionPath]) if (existsSync(f)) unlinkSync(f);
  };
  // Killed by the hook timeout or a session end: remove the request and print nothing.
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => (cleanup(), process.exit(1)));

  const expires = now + timeoutSeconds * 1000;
  writeJsonAtomic(requestPath, {
    id, tool: input.tool_name, input: input.tool_input, cwd: input.cwd, session: input.session_id,
    worker: worker.name, created: isoLocal(now), expires: isoLocal(expires),
  });

  for (;;) {
    // An empty file may be a pane write still in progress: wait for the next poll.
    const text = existsSync(decisionPath) ? readFileSync(decisionPath, 'utf8') : '';
    if (text) {
      if (/^allow\n?$/.test(text)) answer('allow');
      answer('deny', 'Denied by the owner in the onscope master pane. Do not retry; record it in your thread and carry on.');
    }
    if (Date.now() >= expires) {
      answer('deny', `No approval within ${timeoutSeconds} s. Record "waiting for approval" with this request in your thread (waiting_on_owner) and carry on with other work.`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

try {
  await main();
} catch (err) {
  try {
    cleanup();
  } catch {}
  process.stderr.write(`onscope broker: ${err.message}\n`);
  process.exit(1);
}
