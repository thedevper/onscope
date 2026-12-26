// Shared by the tests/safety-*.test.mjs files: the owner's flow through the real hooks, and a sandbox to run it in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, run, tempDir } from '../helpers.mjs';
import { runEntry } from '../secret-scan-helpers.mjs';

// The owner's way to loosen a line, end to end through the real hooks: the PreToolUse entry sees
// `preview` run in a session, preview names the request, the owner's next prompt in that session
// is a yes (UserPromptSubmit runs journal.mjs), then `set --yes`. `env` is used as given.
let sessions = 0;
export const node = (script, env, args = [], input = '') => {
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { env: { PATH: process.env.PATH, ...env }, input, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
// The Bash call as Claude Code runs it: the PreToolUse entry of hooks.json sees it first.
export const sh = (words) => words.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' ');
export const hookSees = (env, session, command, transcriptPath) => runEntry({ env, input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, cwd: env.HOME || '/', tool_name: 'Bash', tool_input: { command }, ...(transcriptPath ? { transcript_path: transcriptPath } : {}) }) });
export function arm(env, args, session) {
  hookSees(env, session, `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'preview', ...args])}`);
  return node('safety.mjs', env, ['preview', ...args]);
}
export function setAs(env, session, args, transcriptPath) {
  hookSees(env, session, `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), 'set', ...args, '--yes'])}`, transcriptPath);
  return node('safety.mjs', env, ['set', ...args, '--yes']);
}
// A transcript as Claude Code keeps it (JSONL): the owner's request, then Claude's reply `text`.
export function transcript(text) {
  const file = join(tempDir(), 'transcript.jsonl');
  const lines = [{ type: 'user', message: { role: 'user', content: 'stop asking about this' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }];
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}
// The owner's prompt as Claude Code writes it to the transcript (2.1.325): a typed one is origin human,
// promptSource typed. `as` replaces those fields (a peer's message, a suggestion); null writes no entry.
export const TYPED = { origin: { kind: 'human' }, promptSource: 'typed' };
export const say = (env, session, prompt, transcriptPath, as = TYPED) => {
  if (transcriptPath && as) appendFileSync(transcriptPath, JSON.stringify({ type: 'user', ...as, message: { role: 'user', content: prompt } }) + '\n');
  return node('journal.mjs', env, [], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: env.HOME || '/', prompt, transcript_path: transcriptPath }));
};
// A pressed AskUserQuestion as the transcript has it: Claude's tool_use (input with only the questions),
// then the result with the owner's press (permissionDecision source user_temporary); the set call's PreToolUse
// hook reads it (setAs with the transcript). `decision` and `input` replace those parts.
let asks = 0;
// `meanwhile` runs after the question is shown and before the answer lands (a message arriving while it is open).
export function press(transcriptPath, question, answer, { decision = { decision: 'accept', source: 'user_temporary', grantScope: 'once', reasonCode: 'unknown' }, input, meanwhile } = {}) {
  const id = `toolu_test${++asks}`;
  const questions = [{ question, header: 'Switch', multiSelect: false, options: [{ label: 'Yes (Recommended)', description: 'apply it' }, { label: 'No', description: 'keep it' }] }];
  const tool = input ?? { questions };
  const result = { questions, answers: { [question]: answer }, annotations: {} };
  appendFileSync(transcriptPath, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: tool }] } }) + '\n');
  meanwhile?.();
  appendFileSync(transcriptPath, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `User has answered your questions: "${question}"="${answer}".` }] }, ...(decision ? { permissionDecision: decision } : {}), toolUseResult: result }) + '\n');
}
// The confirm line a preview printed: what Claude puts in its question.
export const confirmLine = (stdout) => /^ {2}(confirm .+\(request [0-9a-f]{16}\))$/m.exec(stdout)?.[1];
// Claude shows the owner the preview, the owner answers yes, Claude runs set.
export function ownerSet(env, ...args) {
  const session = `test-session-${++sessions}`;
  const pre = arm(env, args, session);
  say(env, session, 'yes', transcript(pre.stdout));
  return setAs(env, session, args);
}

export const PUSH_ASK = 'Bash(git push *)';
export const gitq = (...args) => spawnSync('git', args, { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }, encoding: 'utf8' });

// A temp home: config dir (data in <config>/onscope), and a git repo named shop-demo-api bound to
// domain shop-demo.
export function sandbox({ settings, folders = ['~/work/shop-demo-api'] } = {}) {
  const home = tempDir();
  const config = join(home, 'config');
  const data = join(config, 'onscope');
  const repo = join(home, 'work', 'shop-demo-api');
  mkdirSync(join(data, 'domains', 'shop-demo'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  gitq('init', '-q', repo);
  const domainFile = join(data, 'domains', 'shop-demo', 'domain.md');
  writeFileSync(domainFile, `---\nname: shop-demo\nkind: tech\nfolders:\n${folders.map((f) => `  - ${f}\n`).join('')}---\n# Shop Demo\n`);
  const settingsFile = join(config, 'settings.json');
  const safetyFile = join(data, 'safety.json');
  if (settings) writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  const safetyCli = (...args) => run('scripts/safety.mjs', { args, env });
  const owner = (...args) => ownerSet(env, ...args);
  const key = `repo:${realpathSync(repo)}/.git`;
  const marksFile = join(data, 'safety.confirmed.json');
  return { home, repo, key, env, domainFile, settingsFile, safetyFile, marksFile, safetyCli, owner };
}

export const load = (file) => JSON.parse(readFileSync(file, 'utf8'));
// The log lines `set` writes for each switch, so a written fixture counts as confirmed.
// One request per log entry: a request counts for the first entry that carries it.
export const confirmedLog = (switches, n = 0) => Object.entries(switches).flatMap(([scope, v]) => Object.entries(v).map(([line, to], i) => ({ at: '2026-11-01T10:00:00+07:00', scope, line, from: 'ask', to, by: 'owner yes', request: `0123456789abc${String(n++).padStart(3, '0')}` })));
export const marksFor = (log) => JSON.stringify({ marks: log.map(({ at, scope, line, to, request }) => ({ at, scope, line, to, request, used: true, usedAt: at })) });
export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The last line a preview prints: every path that cannot confirm ends in "cannot apply: …" or "busy: …".
export const lastLine = (s) => s.trimEnd().split('\n').at(-1);
export const REGISTRY = JSON.stringify({ version: 1, workers: [{ name: 'worker-2', session: 'worker-1', master: 'master-1' }] });
export const MASTERS = [['the master of a worker', 'master-1', {}], ['a master session (ONSCOPE_MASTER)', 'm', { ONSCOPE_MASTER: '/x' }]];
// A message that is not the owner's reaching the session's prompt hook, as Claude Code 2.1.325 writes it: its own
// prompt entry, or, absorbed while a tool ran (the owner's AskUserQuestion press), a queued_command attachment
// (the master's transcript, 2026-11-17: the press and a task notification landed in the same second).
export const NOTICE = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';
const PEER_MSG = '<cross-session-message from="uds:/tmp/x.sock" from-name="worker-2">\nPR merged\n</cross-session-message>';
export const OTHERS = [
  ['a task notification', NOTICE, { origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system' }],
  ['a cross-session message', PEER_MSG, { origin: { kind: 'peer', from: 'uds:/tmp/x.sock' }, promptSource: 'system', isMeta: true }],
];
export const arrives = (env, session, prompt, file, as, absorbed) => {
  const timestamp = as.timestamp ?? new Date().toISOString();
  if (absorbed) appendFileSync(file, JSON.stringify({ type: 'attachment', timestamp, attachment: { type: 'queued_command', prompt, origin: as.origin, commandMode: 'prompt', timestamp } }) + '\n');
  return say(env, session, prompt, file, absorbed ? null : as);
};

// Settings as an older mirror() left them: prose for a confirmed project push auto and for a hand-written
// repo push auto it never checked.
export function staleProse() {
  const sb = sandbox();
  const { repo, key, env, safetyFile, settingsFile, marksFile } = sb;
  assert.equal(run('scripts/setup.mjs', { args: ['--yes'], env }).code, 0);
  const folders = [realpathSync(repo)];
  const good = { 'domain:shop-demo': { push: 'auto' } };
  const log = confirmedLog(good);
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { ...good, [key]: { push: 'auto' } }, domains: { 'shop-demo': folders }, log }));
  writeFileSync(marksFile, marksFor(log));
  const kept = `onscope switch: push in project shop-demo (folders ${folders[0]}): plain git push of the current branch runs without asking (never force push); the owner said so.`;
  const stale = `onscope switch: push in the repository at ${folders[0]}: plain git push of the current branch runs without asking (never force push); the owner said so.`;
  const s = load(settingsFile);
  s.autoMode = { allow: ['$defaults', kept, stale] };
  writeFileSync(settingsFile, JSON.stringify(s, null, 2));
  const prose = () => (load(settingsFile).autoMode?.allow ?? []).filter((r) => r.startsWith('onscope switch:'));
  return { ...sb, kept, stale, prose };
}
