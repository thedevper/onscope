// How worker.mjs starts a worker: a Claude Code background session.
import { spawnSync } from 'node:child_process';

// The one place the start line is built (worker.mjs's dry run prints it too): a background session in bypassPermissions
// with the worker settings (push asks, the Stop ask guard), its name, an optional model, and the brief as the prompt;
// noChrome (#1278) starts it without the Chrome tools.
export const bgArgs = ({ settings, name, model, prompt, noChrome }) => ['--bg', '--permission-mode', 'bypassPermissions', ...(noChrome ? ['--no-chrome'] : []), '--settings', settings, '--name', name, ...(model ? ['--model', model] : []), prompt];

// `claude --bg …` in the worktree; `env` is worker.mjs's workerEnv() (the master's variables left out). Returns the job id
// it printed ('' when not read) or throws with claude's words.
export function spawnBg({ claude, cwd, env, ...o }, run = spawnSync) {
  const r = run(claude, bgArgs(o), { cwd, env, encoding: 'utf8', timeout: 60000 });
  const job = /backgrounded\s+\S+\s+([0-9a-f]{8,})\b/.exec(r.stdout ?? '')?.[1] ?? '';
  if (r.status === 0) return { job };
  // claude --bg ran past 60 s: it may still start the worker, so the caller checks claude agents before a retry.
  if (r.error?.code === 'ETIMEDOUT') return { job, timedOut: true };
  const why = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n').find((l) => l && !/^Starting background service/.test(l)) ?? `exit ${r.status}`;
  throw new Error(`claude --bg did not start ${o.name}: ${why.slice(0, 300)}`);
}
