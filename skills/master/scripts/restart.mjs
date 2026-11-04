#!/usr/bin/env node
// Restarts idle Claude Code sessions in their own cmux surfaces, so they pick up new settings and plugins.
//   node restart.mjs [--dry-run] [<session name>...]      (no names: every idle session)
// Each one is stopped and resumed with the same session id and the same name (--name): a worker keeps its
// worker name, any other session its current one (owner 2026-11-03: a resume without --name renamed
// sessions, and messages to the old names were lost). A worker, and any session that ran with prompt
// suggestions off (one the pane reopened, a worker since ended), comes back with them off. Never restarted:
// the master, this session, a session that is busy or waiting, one outside cmux (a Terminal tab: the
// master skill says what to do instead), and one whose prompt holds a draft that spans lines. A one-line
// draft is not typed back: the screen cannot tell the owner's draft from Claude Code's dim prompt
// suggestion, and typing a suggestion back turns it into text one Enter sends (a restart once left "merge
// PR #1" in ten prompt boxes). It is printed instead, for the owner to retype.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson } from '../../../scripts/lib/io.mjs';
import { claudeNoSuggestions, MASTER_NAME, quote, SUGGESTIONS_OFF } from '../../../scripts/lib/master.mjs';
import { configDir, dataDir } from '../../../scripts/lib/paths.mjs';
import { draftOf, envOf, readScreen, surfaceOf, typeLine } from './cmux.mjs';

// The flags a session is resumed with: its permission mode and model, from its own command line. Its
// first prompt, --name, --resume, --session-id and the --settings the cmux wrapper adds are left out.
// `suggestionsOff`: resumed with prompt suggestions off, always by the shell assignment on a bare `claude`:
// typed into the session's own shell, `claude` there is cmux's shim, which adds cmux's --settings (status and
// notification hooks); the absolute path the process shows is the real binary behind the shim, a versioned
// symlink, and resuming by it would drop them.
export function resumeLine(argv, sessionId, name, { suggestionsOff = false } = {}) {
  const keep = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dangerously-skip-permissions') keep.push(a);
    else if ((a === '--permission-mode' || a === '--model') && argv[i + 1]) keep.push(a, argv[++i]);
    else if (/^--(permission-mode|model)=/.test(a)) keep.push(a);
  }
  return [suggestionsOff ? claudeNoSuggestions('claude') : 'claude', ...keep.map(quote), '--resume', sessionId, '--name', quote(name)].join(' ');
}

// The resume line for a planned session: suggestions stay off for a worker, and for a session whose own
// environment (`env`, its process's, as envOf gives it) had them off.
export const lineFor = (s, argv, env) => resumeLine(argv, s.sessionId, s.name, { suggestionsOff: s.worker || env.split(/\s+/).includes(SUGGESTIONS_OFF) });

// Which sessions to restart, and why the others are left alone.
export function plan(sessions, workers, { names = [], self, master } = {}) {
  return sessions
    .filter((s) => !names.length || names.includes(s.name) || workers.some((w) => w.session === s.sessionId && names.includes(w.name)))
    .map((s) => {
      const worker = workers.find((w) => w.session === s.sessionId);
      const name = worker?.name ?? s.name;
      const skip = s.sessionId === self ? 'this session' : s.sessionId === master || s.name === MASTER_NAME ? 'the master (restart it on its own)' : s.status !== 'idle' ? s.status : '';
      return { ...s, was: s.name, name, skip, worker: !!worker };
    });
}

function liveSessions() {
  const dir = join(configDir(), 'sessions');
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {}
  return files.flatMap((f) => {
    try {
      const s = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      process.kill(s.pid, 0);
      return s.kind === 'interactive' && s.sessionId ? [s] : [];
    } catch {
      return [];
    }
  });
}

const argvOf = (pid) => {
  // ps loses quoting; the flags kept carry no spaces, so splitting on spaces is enough for them.
  const r = spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  return (r.stdout ?? '').trim().split(/\s+/);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function restart(s) {
  const env = envOf(s.pid);
  const surface = surfaceOf(s.pid, env);
  // A Terminal tab: the master stops it and types this line there (skills/master).
  if (!surface) return `skipped: not in a cmux surface; to restart it, stop it and type in its tab: ${lineFor(s, argvOf(s.pid), env)}`;
  const draft = draftOf(readScreen(surface));
  if (draft === undefined) return 'skipped: its prompt holds a draft of several lines, or could not be read';
  const line = lineFor(s, argvOf(s.pid), env);
  process.kill(s.pid, 'SIGTERM');
  for (let i = 0; i < 16 && alive(s.pid); i++) await sleep(500);
  if (alive(s.pid)) return 'failed: it did not stop';
  await sleep(1000);
  if (!typeLine(surface, line, { paste: false })) return `failed: could not type the resume line; type it in that tab: ${line}`;
  let back;
  for (let i = 0; i < 40 && !back; i++) {
    await sleep(500);
    back = liveSessions().find((x) => x.sessionId === s.sessionId);
  }
  if (!back) return `failed: it did not come back; type in that tab: ${line}`;
  return draft ? `restarted as "${s.name}"; its prompt showed (a draft or a suggestion, not typed back): ${draft}` : `restarted as "${s.name}"`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values: o, positionals } = parseArgs({ options: { 'dry-run': { type: 'boolean' } }, allowPositionals: true });
  const workers = readJson(join(dataDir(), 'workers.json'))?.workers ?? [];
  const masterSid = process.env.ONSCOPE_MASTER ? (process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID) : undefined;
  const list = plan(liveSessions(), workers, { names: positionals, self: (process.env.CLAUDE_CODE_SESSION_ID || process.env.CLAUDE_SESSION_ID), master: masterSid });
  for (const n of positionals) if (!list.some((s) => s.name === n || s.was === n)) process.stdout.write(`${n}: no live session of that name\n`);
  for (const s of list) {
    const result = s.skip ? `skipped: ${s.skip}` : o['dry-run'] ? `would restart as "${s.name}"` : await restart(s);
    process.stdout.write(`${s.name}: ${result}\n`);
  }
}
