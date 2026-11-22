import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';
import { isCorrection, signalsFrom } from '../scripts/lib/skill-usage.mjs';

const SCRIPT = 'scripts/skill-usage.mjs';

function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const plugin = join(home, 'plugin');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'onscope', version: '9.9.9' }));
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'dev-web@onscope': [{ scope: 'user', version: '1.2.3' }, { scope: 'project', projectPath: join(home, 'work', 'pinned-app'), version: '0.9.0' }] } }));
  // A main clone and a linked worktree of it, so both name the repo `example-app`.
  const repo = join(home, 'work', 'example-app');
  mkdirSync(join(repo, '.git', 'worktrees', 'wt'), { recursive: true });
  const wt = join(repo, '.claude', 'worktrees', 'wt');
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'wt')}\n`);
  return { home, repo, wt, env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: plugin }, file: join(cfg, 'onscope', 'skill-usage.jsonl') };
}

const hook = (env, input) => run(SCRIPT, { args: ['hook'], env, input: JSON.stringify(input) });
const rows = (file) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const summarize = (env, args = []) => {
  const r = run(SCRIPT, { args: ['summary', ...args], env });
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const skillCall = (skill, id, extra = {}) => ({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill }, tool_use_id: id, session_id: 's1', ...extra });

// Transcript lines in the shape Claude Code writes (read from real transcripts, 2026-11-22).
const use = (id, name = 'Skill') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
const result = (id, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' }] } });
const prompt = (text) => ({ type: 'user', message: { content: text } });
const meta = (text) => ({ type: 'user', isMeta: true, message: { content: [{ type: 'text', text }] } });
const jsonl = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';

test('the hook logs one run with time, session, skill, plugin version and repo folder', () => {
  const { env, file, wt, repo, home } = setup();
  assert.equal(hook(env, skillCall('onscope:review', 't1', { cwd: wt, transcript_path: '/x.jsonl' })).code, 0);
  assert.equal(hook(env, skillCall('dev-web:dev-web', 't2', { cwd: repo })).code, 0);
  assert.equal(hook(env, skillCall('simplify', 't3', { cwd: repo })).code, 0);
  // A project's own install wins over the user's, from a subfolder too; a subagent's run points at its own transcript.
  mkdirSync(join(home, 'work', 'pinned-app', 'src'), { recursive: true });
  assert.equal(hook(env, skillCall('dev-web:dev-web', 't4', { cwd: join(home, 'work', 'pinned-app', 'src'), agent_id: 'a1', transcript_path: '/p/s1.jsonl' })).code, 0);
  const [a, b, c, d] = rows(file);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'id', 'repo', 'session', 'skill', 'transcript', 'version']);
  assert.ok(!Number.isNaN(Date.parse(a.at)));
  assert.deepEqual([a.skill, a.version, a.repo, a.session, a.id], ['onscope:review', '9.9.9', 'example-app', 's1', 't1']);
  assert.deepEqual([b.version, b.repo], ['1.2.3', 'example-app']);
  assert.equal(c.version, null);
  assert.deepEqual([d.version, d.agent, d.transcript], ['0.9.0', 'a1', join('/p', 's1', 'subagents', 'agent-a1.jsonl')]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('the hook writes nothing for other tools, other events, a bad skill name or bad input, and never fails', () => {
  const { env, file } = setup();
  for (const input of [
    { ...skillCall('onscope:map', 't'), tool_name: 'Bash' },
    { ...skillCall('onscope:map', 't'), hook_event_name: 'PreToolUse' },
    skillCall('../../etc; rm', 't'),
    skillCall('', 't'),
    { ...skillCall('x', 't'), tool_input: { skill: 7 } },
  ]) {
    const r = hook(env, input);
    assert.equal(r.code, 0);
    assert.equal(r.stdout + r.stderr, '');
  }
  assert.equal(run(SCRIPT, { args: ['hook'], env, input: 'not json' }).code, 0);
  assert.throws(() => statSync(file));
});

test('correction words read as corrections, ordinary prompts do not', () => {
  for (const t of ['no, use the other file', 'Wrong branch', "that's not what I asked", 'ไม่ใช่ครับ', 'ผิดไฟล์', 'stop']) assert.ok(isCorrection(t), t);
  assert.ok(isCorrection('ฉันบอกให้เปิดผ่าน ctmux'));
  assert.ok(isCorrection('[Request interrupted by user for tool use]'));
  // Seen in real prompts, none a correction: a feature's own words, a check for faults, a kind of work.
  for (const t of ['ต่อ', 'go ahead', 'now do the docs', 'nothing else', 'ok ทำเลย', 'No problem, continue', 'stop the worker if idle', 'why does the form show an incorrect total?', 'เพิ่ม API สำหรับยกเลิกการจอง', 'ฉันแค่ต้องการเช็คความผิดปกติ', 'รวม skill สำหรับงานที่ไม่ใช่โค้ด', 'ทำให้เกิดความผิดพลาดมั้ย']) assert.ok(!isCorrection(t), t);
});

test('signals: a correction in the next two typed prompts, an error before the first, injected lines skipped', () => {
  const lines = [use('t1'), result('t1'), meta('Base directory for this skill: …'), use('b1', 'Bash'), result('b1', true), prompt('<task-notification>done</task-notification>'), prompt('ok'), prompt('ไม่ใช่ อันนี้'), prompt('no')];
  assert.deepEqual(signalsFrom(lines, 't1'), { correction: true, error: true, prompts: 2 });
  // The third prompt is outside the window; an error after the first prompt is a later turn's.
  const later = [use('t1'), result('t1'), prompt('ok'), use('b1', 'Bash'), result('b1', true), prompt('thanks'), prompt('wrong')];
  assert.deepEqual(signalsFrom(later, 't1'), { correction: false, error: false, prompts: 2 });
  assert.equal(signalsFrom(later, 'missing'), null);
  // A compaction summary and a self-closing harness tag are no typed prompt.
  const compacted = [use('t1'), result('t1'), { ...prompt('summary: that was wrong'), isCompactSummary: true }, prompt('<notice/> wrong'), prompt('ok'), prompt('next')];
  assert.equal(signalsFrom(compacted, 't1').correction, false);
  // A tool called in the same answer as the skill (same message id, its own line) is not the skill's step.
  const sibling = [{ ...use('t1'), message: { id: 'm1', content: use('t1').message.content } }, { ...use('b1', 'Bash'), message: { id: 'm1', content: use('b1', 'Bash').message.content } }, result('t1'), result('b1', true)];
  assert.equal(signalsFrom(sibling, 't1').error, false);
  // A worker's turn runs on with no prompt: the run ends at the next skill or at the turn's end.
  const nextSkill = [use('t1'), result('t1'), use('t2'), result('t2'), use('b1', 'Bash'), result('b1', true)];
  assert.equal(signalsFrom(nextSkill, 't1').error, false);
  assert.equal(signalsFrom(nextSkill, 't2').error, true);
  const turnEnd = [use('t1'), result('t1'), { type: 'system', subtype: 'turn_duration' }, use('b1', 'Bash'), result('b1', true)];
  assert.equal(signalsFrom(turnEnd, 't1').error, false);
  // The run's own steps are its first 10 tool results: the 10th counts, the 11th does not.
  const steps = (n) => Array.from({ length: n - 1 }, (_, i) => [use(`b${i}`, 'Bash'), result(`b${i}`)]).flat();
  assert.equal(signalsFrom([use('t1'), result('t1'), ...steps(10), use('e', 'Bash'), result('e', true)], 't1').error, true);
  assert.equal(signalsFrom([use('t1'), result('t1'), ...steps(11), use('e', 'Bash'), result('e', true)], 't1').error, false);
});

test('summary counts runs and rates per skill, settles signals so they outlive the transcript, and honours --since', () => {
  const { env, file, home } = setup();
  const transcript = join(home, 'session.jsonl');
  writeFileSync(transcript, jsonl([use('t1'), result('t1'), prompt('no, wrong file'), prompt('ok'), use('t2'), result('t2'), use('b', 'Bash'), result('b', true), prompt('fine'), prompt('next'), use('t3'), result('t3')]));
  for (const id of ['t1', 't2']) hook(env, skillCall('onscope:review', id, { transcript_path: transcript }));
  hook(env, skillCall('onscope:map', 't3', { transcript_path: transcript }));
  const old = { at: '2020-01-01T00:00:00.000Z', session: 's0', skill: 'onscope:review', version: '0.1.0', repo: 'r', id: 'old', transcript: null };
  writeFileSync(file, readFileSync(file, 'utf8') + JSON.stringify(old) + '\n');

  const s = summarize(env, ['--since', '2026-01-01']);
  assert.equal(s.runs, 3);
  assert.deepEqual(s.skills['onscope:review'], { runs: 2, known: 2, corrections: 1, errors: 1, versions: { '9.9.9': 2 }, correction_rate: 0.5, error_rate: 0.5 });
  // t3 has no prompts after it yet: read, not settled, so it is read again next time.
  assert.equal(s.skills['onscope:map'].known, 1);
  const settled = rows(file).filter((r) => r.signal).map((r) => r.signal).sort();
  assert.deepEqual(settled, ['t1', 't2']);

  // The transcript gone, the settled signals still count; a second summary appends nothing new.
  writeFileSync(transcript, '');
  const again = summarize(env, ['--since', '2026-01-01']);
  assert.equal(again.skills['onscope:review'].corrections, 1);
  assert.equal(again.skills['onscope:map'].known, 0);
  assert.equal(rows(file).filter((r) => r.signal).length, 2);
  assert.equal(summarize(env).skills['onscope:review'].runs, 3);
  assert.equal(summarize(env, ['--until', '2021-01-01']).runs, 1);
  // The 2020 run has no transcript: past a day it settles as unknown, once, and stays out of known.
  assert.deepEqual(rows(file).filter((r) => r.unknown).map((r) => r.signal), ['old']);
  assert.equal(summarize(env).skills['onscope:review'].known, 2);
  assert.equal(rows(file).filter((r) => r.unknown).length, 1);
});

test('summary refuses a bad date and reads a missing log as no runs', () => {
  const { env } = setup();
  assert.deepEqual(summarize(env), { runs: 0, skills: {} });
  const r = run(SCRIPT, { args: ['summary', '--since', '2026-02-31'], env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not a date/);
});
