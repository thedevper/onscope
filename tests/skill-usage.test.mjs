import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';
import { isCorrection, signalsFrom } from '../scripts/lib/skill-usage.mjs';

const SCRIPT = 'scripts/skill-usage.mjs';

function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const plugin = join(home, 'plugin');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'onscope', version: '9.9.9' }));
  mkdirSync(join(plugin, 'skills', 'review'), { recursive: true });
  writeFileSync(join(plugin, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\n');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'dev@onscope': [{ scope: 'user', version: '1.2.3' }, { scope: 'project', projectPath: join(home, 'work', 'pinned-app'), version: '0.9.0' }] } }));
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
  assert.equal(hook(env, skillCall('dev:dev', 't2', { cwd: repo })).code, 0);
  assert.equal(hook(env, skillCall('simplify', 't3', { cwd: repo })).code, 0);
  // A project's own install wins over the user's, from a subfolder too; a subagent's run points at its own transcript.
  mkdirSync(join(home, 'work', 'pinned-app', 'src'), { recursive: true });
  assert.equal(hook(env, skillCall('dev:dev', 't4', { cwd: join(home, 'work', 'pinned-app', 'src'), agent_id: 'a1', transcript_path: '/p/s1.jsonl' })).code, 0);
  const [a, b, c, d] = rows(file);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'id', 'repo', 'session', 'skill', 'source', 'transcript', 'version']);
  assert.ok(!Number.isNaN(Date.parse(a.at)));
  assert.deepEqual([a.skill, a.version, a.repo, a.session, a.id], ['onscope:review', '9.9.9', 'example-app', 's1', 't1']);
  assert.deepEqual([b.version, b.repo], ['1.2.3', 'example-app']);
  assert.equal(c.version, null);
  assert.deepEqual([d.version, d.agent, d.transcript], ['0.9.0', 'a1', join('/p', 's1', 'subagents', 'agent-a1.jsonl')]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

// #773: Claude Code 2.1.332+ shows a skill an MCP server ships as `server:skill`. A server that shares an installed
// plugin's name must not take that plugin's version: a `name:skill` is a plugin's only when the plugin ships it.
test('the hook tells a plugin skill from an MCP server skill (server:skill) and a local one', () => {
  const { env, file, repo, home } = setup();
  const at = join(home, 'cfg', 'plugins', 'cache', 'onscope', 'dev', '1.2.3');
  for (const f of ['skills/dev/SKILL.md', 'skills/folder/SKILL.md', 'skills/plain/SKILL.md', 'commands/ship.md', 'extra/tune/SKILL.md', 'custom/special.md', 'tools/deploy/SKILL.md']) {
    mkdirSync(join(at, f, '..'), { recursive: true });
    // skills/plain has no frontmatter: its body line `name: fake` is not a skill name.
    writeFileSync(join(at, f), { 'skills/folder/SKILL.md': '---\nname: renamed\ndescription: x\n---\nbody\n', 'skills/plain/SKILL.md': 'no frontmatter\n\nname: fake\n', 'tools/deploy/SKILL.md': '---\nname: release\n---\n' }[f] ?? 'x\n');
  }
  mkdirSync(join(at, '.claude-plugin'), { recursive: true });
  writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'dev', skills: ['./extra', './tools/deploy'], commands: ['./custom/special.md'] }));
  writeFileSync(join(home, 'cfg', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'dev@onscope': [{ scope: 'user', installPath: at, version: '1.2.3' }] } }));
  const calls = ['dev:dev', 'dev:renamed', 'dev:ship', 'dev:tune', 'dev:review', 'example-server:review', 'onscope:review', 'onscope:other', 'apps/web:deploy', 'simplify', 'dev:..:skills:dev', 'dev:fake', 'dev:special', 'dev:release', 'dev:.', 'dev:custom:special'];
  calls.forEach((s, n) => assert.equal(hook(env, skillCall(s, `t${n}`, { cwd: repo })).code, 0));
  assert.deepEqual(rows(file).map((r) => [r.skill, r.source, r.version]), [
    ['dev:dev', 'plugin', '1.2.3'],
    ['dev:renamed', 'plugin', '1.2.3'],
    // plugin.json sets `commands`, which replaces the default commands/ folder (#852), so commands/ship.md is not loaded.
    ['dev:ship', 'mcp', null],
    ['dev:tune', 'plugin', '1.2.3'],
    ['dev:review', 'mcp', null],
    ['example-server:review', 'unknown', null],
    ['onscope:review', 'plugin', '9.9.9'],
    ['onscope:other', 'mcp', null],
    ['apps/web:deploy', 'local', null],
    ['simplify', 'local', null],
    ['dev:..:skills:dev', 'mcp', null],
    ['dev:fake', 'mcp', null],
    ['dev:special', 'plugin', '1.2.3'],
    ['dev:release', 'plugin', '1.2.3'],
    ['dev:.', 'mcp', null],
    ['dev:custom:special', 'mcp', null],
  ]);
  const sum = summarize(env).skills;
  assert.deepEqual([sum['example-server:review'].source, sum['dev:dev'].source, sum.simplify.source], ['unknown', 'plugin', 'local']);
});

// #852 items 1, 6 and 7: the plugin layouts the plugins reference documents (read 2026-12-03): an object map of
// `commands` (name to source or content), a key that replaces the default commands/ folder, a SKILL.md at the plugin
// root with no skills/ folder and no `skills` key (one skill), an install entry with no version. Names match by exact
// case, also on a case-insensitive disk, and a frontmatter `name:` is read past a long description.
test('the hook reads object-map commands, a root SKILL.md, a replaced commands folder, exact case and long frontmatter', () => {
  const { env, file, repo, home } = setup();
  const cache = join(home, 'cfg', 'plugins', 'cache', 'example');
  const make = (name, manifest, files, version = '') => {
    const at = join(cache, name, version);
    mkdirSync(join(at, '.claude-plugin'), { recursive: true });
    writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, ...manifest }));
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(join(at, f, '..'), { recursive: true });
      writeFileSync(join(at, f), body);
    }
    return at;
  };
  const objcmd = make('objcmd', { commands: { status: { source: './commands/status.md' }, about: { content: 'Explain it.' } } }, { 'commands/status.md': 'x\n', 'commands/old.md': 'x\n' });
  const rootskill = make('rootskill', {}, { 'SKILL.md': '---\ndescription: one skill at the root\n---\n' });
  const named = make('named', {}, { 'SKILL.md': '---\nname: inner\n---\n' });
  const listed = make('listed', { commands: ['./extra/'] }, { 'extra/go.md': 'x\n', 'commands/old.md': 'x\n', 'skills/dev/SKILL.md': `---\ndescription: ${'d'.repeat(2500)}\nname: late\n---\n` });
  const noversion = make('noversion', {}, { 'skills/one/SKILL.md': 'x\n' });
  // No plugin.json: the root skill is named for the installed id. `commands: null` keeps commands/.
  const solo = make('solo', {}, { 'SKILL.md': '---\ndescription: x\n---\n' });
  rmSync(join(solo, '.claude-plugin'), { recursive: true });
  // A root SKILL.md beside a `skills` key is no single skill; with `skills: ['.']` the root is named for the plugin, not the version folder.
  const keyed = make('keyed', { skills: ['./extra'] }, { 'SKILL.md': 'x\n', 'extra/a/SKILL.md': 'x\n' });
  const dotted = make('dotted', { skills: ['.'] }, { 'SKILL.md': 'x\n' }, '9.0.0');
  const nullcmd = make('nullcmd', { commands: null }, { 'commands/ship.md': 'x\n' });
  const entry = (installPath, version) => [{ scope: 'user', installPath, ...(version ? { version } : {}) }];
  writeFileSync(join(home, 'cfg', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'objcmd@example': entry(objcmd, '1.0.0'), 'rootskill@example': entry(rootskill, '2.0.0'), 'named@example': entry(named, '3.0.0'), 'listed@example': entry(listed, '4.0.0'), 'noversion@example': entry(noversion), 'solo@example': entry(solo, '5.0.0'), 'nullcmd@example': entry(nullcmd, '6.0.0'), 'keyed@example': entry(keyed, '8.0.0'), 'dotted@example': entry(`${dotted}/`, '9.0.0'), 'junk@example': [{ scope: 'user' }, { scope: 'user', installPath: noversion, version: '7.0.0' }] } }));
  const want = [
    ['objcmd:status', 'plugin', '1.0.0'],
    ['objcmd:about', 'plugin', '1.0.0'],
    ['objcmd:old', 'mcp', null],
    ['objcmd:source', 'mcp', null],
    ['rootskill:rootskill', 'plugin', '2.0.0'],
    ['rootskill:other', 'mcp', null],
    ['named:inner', 'plugin', '3.0.0'],
    ['listed:go', 'plugin', '4.0.0'],
    ['listed:old', 'mcp', null],
    ['listed:dev', 'plugin', '4.0.0'],
    ['listed:DEV', 'mcp', null],
    ['listed:late', 'plugin', '4.0.0'],
    ['noversion:one', 'plugin', null],
    ['solo:solo', 'plugin', '5.0.0'],
    ['nullcmd:ship', 'plugin', '6.0.0'],
    ['keyed:keyed', 'mcp', null],
    ['dotted:dotted', 'plugin', '9.0.0'],
    ['dotted:9.0.0', 'mcp', null],
    // An entry with neither a version nor an installPath is no install: the real one after it decides.
    ['junk:review', 'mcp', null],
  ];
  want.forEach(([s], n) => assert.equal(hook(env, skillCall(s, `t${n}`, { cwd: repo })).code, 0));
  assert.deepEqual(rows(file).map((r) => [r.skill, r.source, r.version]), want);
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
  assert.deepEqual(signalsFrom(lines, 't1'), { correction: true, error: true, exit: false, prompts: 2 });
  // The third prompt is outside the window; an error after the first prompt is a later turn's.
  const later = [use('t1'), result('t1'), prompt('ok'), use('b1', 'Bash'), result('b1', true), prompt('thanks'), prompt('wrong')];
  assert.deepEqual(signalsFrom(later, 't1'), { correction: false, error: false, exit: false, prompts: 2 });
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
  assert.deepEqual(s.skills['onscope:review'], { source: 'plugin', runs: 2, known: 2, unmeasured: 0, status: 'measured', corrections: 1, errors: 1, exits: 0, mixed: 0, versions: { '9.9.9': 2 }, correction_rate: 0.5, error_rate: 0.5, exit_rate: 0 });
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

test('summary finds a run in the session\'s subagent transcript when the logged one does not hold it', () => {
  const { env, home } = setup();
  // The layout Claude Code keeps (read from real transcripts, 2026-11-29): <project>/<session>.jsonl and <project>/<session>/subagents/agent-<id>.jsonl.
  const project = join(home, 'projects', '-work-example-app');
  const main = join(project, 's1.jsonl');
  mkdirSync(join(project, 's1', 'subagents'), { recursive: true });
  writeFileSync(main, jsonl([prompt('start'), use('other'), result('other')]));
  writeFileSync(join(project, 's1', 'subagents', 'agent-a0.jsonl'), jsonl([use('x0'), result('x0')]));
  writeFileSync(join(project, 's1', 'subagents', 'agent-a1.jsonl'), jsonl([use('t1'), result('t1'), use('b', 'Bash'), result('b', true)]));
  writeFileSync(join(project, 's1', 'subagents', 'agent-a1.meta.json'), '{"agentType":"general-purpose"}');
  // Logged with the session's transcript (no agent id in the hook input), and once with a subagent path that is not there.
  hook(env, skillCall('onscope:review', 't1', { transcript_path: main }));
  hook(env, skillCall('onscope:review', 'x0', { transcript_path: main, agent_id: 'gone' }));
  // A row with no session id first in its group: the folder still comes from a row that has one.
  writeFileSync(join(project, 's1', 'subagents', 'agent-a2.jsonl'), jsonl([use('x9'), result('x9')]));
  const file = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'skill-usage.jsonl');
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), session: null, skill: 'onscope:review', version: null, repo: 'r', id: 'x9', transcript: main }) + '\n' + readFileSync(file, 'utf8'));
  const k = summarize(env).skills['onscope:review'];
  assert.deepEqual([k.runs, k.known, k.errors, k.unmeasured], [3, 3, 1, 0]);
});

test('summary takes the subagent folder from a found run when only a run with no session id is left', () => {
  const { env, file, home } = setup();
  const project = join(home, 'projects', '-work-example-app');
  const main = join(project, 's2.jsonl');
  mkdirSync(join(project, 's2', 'subagents'), { recursive: true });
  writeFileSync(main, jsonl([use('m1'), result('m1')]));
  writeFileSync(join(project, 's2', 'subagents', 'agent-x.jsonl'), jsonl([use('m2'), result('m2'), use('b', 'Bash'), result('b', true)]));
  hook(env, skillCall('onscope:map', 'm1', { transcript_path: main, session_id: 's2' }));
  writeFileSync(file, readFileSync(file, 'utf8') + JSON.stringify({ at: new Date().toISOString(), session: null, skill: 'onscope:map', version: null, repo: 'r', id: 'm2', transcript: main }) + '\n');
  const k = summarize(env).skills['onscope:map'];
  assert.deepEqual([k.runs, k.known, k.errors, k.unmeasured], [2, 2, 1, 0]);
});

test('summary marks a skill whose runs are mostly unmeasured as unmeasured, not as one that never catches', () => {
  const { env, file, home } = setup();
  const transcript = join(home, 'session.jsonl');
  writeFileSync(transcript, jsonl([use('k1'), result('k1'), prompt('ok'), prompt('next'), use('k2'), result('k2'), prompt('fine'), prompt('go')]));
  hook(env, skillCall('onscope:map', 'k1', { transcript_path: transcript }));
  hook(env, skillCall('onscope:map', 'k2', { transcript_path: transcript }));
  const gone = (id, skill) => JSON.stringify({ at: '2026-01-01T00:00:00.000Z', session: 's0', skill, version: '9.9.9', repo: 'r', id, transcript: join(home, 'gone.jsonl') }) + '\n';
  // Three runs of review, one measured; one run of map unmeasured beside its two measured ones.
  writeFileSync(file, readFileSync(file, 'utf8') + gone('u1', 'onscope:review') + gone('u2', 'onscope:review') + gone('u3', 'onscope:map'));
  writeFileSync(transcript, readFileSync(transcript, 'utf8') + jsonl([use('k3'), result('k3'), prompt('ok'), prompt('next')]));
  hook(env, skillCall('onscope:review', 'k3', { transcript_path: transcript }));
  const s = summarize(env).skills;
  assert.deepEqual([s['onscope:review'].runs, s['onscope:review'].known, s['onscope:review'].unmeasured, s['onscope:review'].status], [3, 1, 2, 'unmeasured']);
  assert.equal(s['onscope:review'].correction_rate, 0);
  assert.deepEqual([s['onscope:map'].runs, s['onscope:map'].unmeasured, s['onscope:map'].status], [3, 1, 'measured']);
  // Exactly half measured is not more than half: still unmeasured.
  writeFileSync(file, readFileSync(file, 'utf8') + gone('u4', 'onscope:map'));
  assert.deepEqual([summarize(env).skills['onscope:map'].known, summarize(env).skills['onscope:map'].status], [2, 'unmeasured']);
  // No measured run at all: unmeasured, and its rates are null, not 0.
  writeFileSync(file, gone('u9', 'simplify'));
  assert.deepEqual(summarize(env).skills.simplify, { source: null, runs: 1, known: 0, unmeasured: 1, status: 'unmeasured', corrections: 0, errors: 0, exits: 0, mixed: 0, versions: { '9.9.9': 1 }, correction_rate: null, error_rate: null, exit_rate: null });
});

test('summary refuses a bad date and reads a missing log as no runs', () => {
  const { env } = setup();
  assert.deepEqual(summarize(env), { runs: 0, skills: {} });
  const r = run(SCRIPT, { args: ['summary', '--since', '2026-02-31'], env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not a date/);
});

// #920: a Bash result's exit code is only in its text ("Exit code 8\n…"; read from real transcripts, 2026-12-04).
// A command that exits non-zero by design (gh pr checks: 8 pending, 1 no checks) is an exit, not a skill error.
const failed = (id, text) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: text }] } });

test('signals: a plain non-zero Bash exit is an exit, apart from a tool error; a timed-out command stays an error', () => {
  const exitOnly = [use('t1'), result('t1'), use('b1', 'Bash'), failed('b1', 'Exit code 8\nci  pending  3s'), use('b2', 'Bash'), failed('b2', [{ type: 'text', text: 'Exit code 1\nno checks reported on the example branch' }])];
  assert.deepEqual(signalsFrom(exitOnly, 't1'), { correction: false, error: false, exit: true, prompts: 0 });
  const both = [...exitOnly, use('e1', 'Edit'), failed('e1', '<tool_use_error>String to replace not found in file.</tool_use_error>')];
  assert.deepEqual(signalsFrom(both, 't1'), { correction: false, error: true, exit: true, prompts: 0 });
  const timedOut = [use('t1'), result('t1'), use('b1', 'Bash'), failed('b1', 'Exit code 143\nCommand timed out after 2m 0s')];
  const imageFirst = [use('t1'), result('t1'), use('b1', 'Bash'), failed('b1', [{ type: 'image', source: {} }, { type: 'text', text: 'Exit code 8\npending' }])];
  assert.equal(signalsFrom(imageFirst, 't1').exit, true);
  assert.deepEqual(signalsFrom(timedOut, 't1'), { correction: false, error: true, exit: false, prompts: 0 });
  // A hook's refusal of a Bash command and an "Exit code" line from another tool are errors.
  const refused = [use('t1'), result('t1'), use('b1', 'Bash'), failed('b1', 'PreToolUse:Bash hook error: blocked'), use('m1', 'mcp__example__run'), failed('m1', 'Exit code 2')];
  assert.deepEqual(signalsFrom(refused, 't1'), { correction: false, error: true, exit: false, prompts: 0 });
});

test('summary counts a run whose only failures were plain exits in exits, not in errors, and settles it so', () => {
  const { env, file, home } = setup();
  const transcript = join(home, 'session.jsonl');
  writeFileSync(transcript, jsonl([
    use('t1'), result('t1'), use('b1', 'Bash'), failed('b1', 'Exit code 8\nci  pending'), prompt('ok'), prompt('next'),
    use('t2'), result('t2'), use('e1', 'Edit'), failed('e1', '<tool_use_error>String to replace not found in file.</tool_use_error>'), prompt('ok'), prompt('next'),
  ]));
  for (const id of ['t1', 't2']) hook(env, skillCall('onscope:review', id, { transcript_path: transcript }));
  const k = summarize(env).skills['onscope:review'];
  assert.deepEqual([k.known, k.errors, k.exits, k.error_rate, k.exit_rate], [2, 1, 1, 0.5, 0.5]);
  assert.deepEqual(rows(file).filter((r) => r.signal).map((r) => [r.signal, r.error, r.exit]), [['t1', false, true], ['t2', true, false]]);
  writeFileSync(transcript, '');
  const again = summarize(env).skills['onscope:review'];
  assert.deepEqual([again.errors, again.exits, again.mixed], [1, 1, 0]);
  // A signal line settled before #920 has no exit: its error may be a plain exit, so it is counted in mixed.
  writeFileSync(file, readFileSync(file, 'utf8') + JSON.stringify({ at: '2026-01-01T00:00:00.000Z', session: 's0', skill: 'onscope:review', version: '9.9.9', repo: 'r', id: 'p1', transcript: null }) + '\n' + JSON.stringify({ signal: 'p1', at: '2026-01-02T00:00:00.000Z', correction: false, error: true }) + '\n');
  const before = summarize(env).skills['onscope:review'];
  assert.deepEqual([before.known, before.errors, before.exits, before.mixed], [3, 2, 1, 1]);
});

test('settle (#1167): runs when never settled or over 20 h old, writes its stamp, and does nothing while fresh', () => {
  const { env, wt, file } = setup();
  const stamp = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'skill-usage-settled.json');
  hook(env, skillCall('onscope:review', 't1', { cwd: wt, transcript_path: join(wt, 'gone.jsonl') }));
  // Backdate the run so it settles as unknown (transcript gone, older than a day).
  const old = rows(file).map((r) => ({ ...r, at: '2020-01-01T00:00:00.000Z' }));
  writeFileSync(file, old.map((r) => JSON.stringify(r)).join('\n') + '\n');
  rmSync(stamp, { force: true }); // the hook already stamped once: start from never settled
  const r1 = run(SCRIPT, { args: ['settle'], env });
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(r1.stdout, '');
  assert.ok(rows(file).some((r) => r.signal === 't1'), 'the pending run is settled');
  const first = JSON.parse(readFileSync(stamp, 'utf8')).lastAt;
  assert.ok(Date.now() - Date.parse(first) < 60_000);
  // Fresh: a second call touches nothing.
  const before = readFileSync(file, 'utf8');
  run(SCRIPT, { args: ['settle'], env });
  assert.equal(JSON.parse(readFileSync(stamp, 'utf8')).lastAt, first);
  assert.equal(readFileSync(file, 'utf8'), before);
  // Older than 20 h: runs again.
  writeFileSync(stamp, JSON.stringify({ lastAt: new Date(Date.now() - 21 * 3600e3).toISOString() }));
  run(SCRIPT, { args: ['settle'], env });
  assert.ok(Date.now() - Date.parse(JSON.parse(readFileSync(stamp, 'utf8')).lastAt) < 60_000);
});

test('the Skill hook settles old runs by itself when the last settle is over 20 h old (#1167)', () => {
  const { env, wt, file } = setup();
  const stamp = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'skill-usage-settled.json');
  hook(env, skillCall('onscope:review', 't1', { cwd: wt, transcript_path: join(wt, 'gone.jsonl') }));
  writeFileSync(file, rows(file).map((r) => JSON.stringify({ ...r, at: '2020-01-01T00:00:00.000Z' })).join('\n') + '\n');
  writeFileSync(stamp, JSON.stringify({ lastAt: new Date(Date.now() - 21 * 3600e3).toISOString() }));
  hook(env, skillCall('onscope:review', 't2', { cwd: wt, transcript_path: join(wt, 'gone.jsonl') }));
  assert.ok(rows(file).some((r) => r.signal === 't1'), 'the old run is settled by the hook');
  assert.ok(Date.now() - Date.parse(JSON.parse(readFileSync(stamp, 'utf8')).lastAt) < 60_000);
});

test('pendingRuns counts runs and those over 24 h old with no signal (#1167)', async () => {
  const { env, wt, file } = setup();
  hook(env, skillCall('onscope:review', 't1', { cwd: wt }));
  hook(env, skillCall('onscope:review', 't2', { cwd: wt }));
  const [a, b] = rows(file);
  writeFileSync(file, [{ ...a, at: '2020-01-01T00:00:00.000Z' }, b, { signal: 'x' }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
  try {
    const { pendingRuns } = await import('../scripts/lib/skill-usage.mjs');
    assert.deepEqual(pendingRuns(new Date()), { runs: 2, overdue: 1 });
    writeFileSync(file, JSON.stringify({ signal: a.id }) + '\n' + JSON.stringify({ ...a, at: '2020-01-01T00:00:00.000Z' }) + '\n');
    assert.deepEqual(pendingRuns(new Date()), { runs: 1, overdue: 0 });
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
  }
});

test('settle prints its error and exits 1 when it cannot run; the hook stays silent (#1167)', () => {
  const { env, wt } = setup();
  hook(env, skillCall('onscope:review', 't1', { cwd: wt }));
  // The stamp's path is a folder, so the write of the stamp fails.
  const stamp = join(env.CLAUDE_CONFIG_DIR, 'onscope', 'skill-usage-settled.json');
  rmSync(stamp, { force: true });
  mkdirSync(stamp);
  const r = run(SCRIPT, { args: ['settle', '--force'], env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^skill usage: settle failed: /);
  const h = hook(env, skillCall('onscope:review', 't2', { cwd: wt }));
  assert.equal(h.code, 0);
  assert.equal(h.stderr, '');
});
