// The Claude Code adapter (#1240): today's calls, wrapped behind the five operations. worker.mjs starts a worker through
// spawn; the core (scripts/broker.mjs, scripts/lib/wake.mjs) still makes the other calls itself, and a later PR moves
// them over one by one.
// The core never imports a master file (tests/core-imports.test.mjs), so the master's own wake.mjs functions come in
// as arguments: claudeCode({ listAgents, stopAndWake }) from scripts/lib/wake.mjs.
import { spawnSync } from 'node:child_process';
import { checkAdapter, inboxSendTo } from './adapter.mjs';

// The one place the start line is built (worker.mjs's dry run prints it too): a background session in bypassPermissions
// with the worker settings (push asks, the Stop ask guard), its name, an optional model, and the brief as the prompt;
// noChrome (#1278) starts it without the Chrome tools.
export const bgArgs = ({ settings, name, model, prompt, noChrome }) => ['--bg', '--permission-mode', 'bypassPermissions', ...(noChrome ? ['--no-chrome'] : []), '--settings', settings, '--name', name, ...(model ? ['--model', model] : []), prompt];

export const claudeCode = ({ listAgents, stopAndWake }) => checkAdapter({
  harness: 'claude-code',
  // spawn: `claude --bg …` in the worktree, as worker.mjs starts a worker; `env` is worker.mjs's workerEnv() (the
  // master's variables left out). Returns the job id it printed ('' when not read) or throws with claude's words.
  spawn({ claude, cwd, env, ...o }, run = spawnSync) {
    const r = run(claude, bgArgs(o), { cwd, env, encoding: 'utf8', timeout: 60000 });
    const job = /backgrounded\s+\S+\s+([0-9a-f]{8,})\b/.exec(r.stdout ?? '')?.[1] ?? '';
    if (r.status === 0) return { job };
    // claude --bg ran past 60 s: it may still start the worker, so the caller checks claude agents before a retry.
    if (r.error?.code === 'ETIMEDOUT') return { job, timedOut: true };
    const why = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n').find((l) => l && !/^Starting background service/.test(l)) ?? `exit ${r.status}`;
    throw new Error(`claude --bg did not start ${o.name}: ${why.slice(0, 300)}`);
  },
  send: inboxSendTo,
  // events: `claude agents --json` (wake.mjs listAgents); a session's permission requests reach scripts/broker.mjs as a
  // PermissionRequest hook, not through here.
  events: (run, claude) => listAgents(run, claude),
  // respond: the broker's hook answer, the JSON a PermissionRequest hook prints (broker.mjs answer()).
  respond: (behavior, message) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: behavior === 'allow' ? { behavior } : { behavior: 'deny', message } } }),
  // resume: stop, then `claude --resume <id> --bg` with the text (wake.mjs stopAndWake).
  resume: (run, claude, session, text, o) => stopAndWake(run, claude, session, text, o),
});
