import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, ROOT, run, tempDir } from './helpers.mjs';

// Owner 2026-11-15 postmortem: a guard stopped the owner's order in the master and Claude sent the owner to another
// session. The master page says the order goes through by the guard's own path, and the path it names is real.
test('a master session is told to carry out a guarded order of the owner by the guard\'s own path, naming a skill that exists', () => {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [] }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data };
  const res = run('skills/master/scripts/master-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
  assert.equal(res.code, 0, res.stderr);
  const ctx = contextOf(res.stdout);
  const rule = ctx.split('\n').find((l) => l.includes('a guard stops'));
  assert.ok(rule, ctx);
  assert.match(rule, /in the same turn/);
  assert.match(rule, /never send the owner to another session/);
  const skill = rule.match(/`onscope:([a-z-]+)` skill/)?.[1];
  assert.ok(skill && existsSync(join(ROOT, 'skills', skill, 'SKILL.md')), `the named skill exists: ${skill}`);
});

// 2026-11-19: the master's report after each worker message repeated the whole pending list. One line: what changed
// and how many still wait; the full list on a status request only.
test('the master reports a worker message in one line with how many still wait, the full list only on a status request', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /After each worker message, report in one line what changed and `N still waiting`; the full pending list only when the owner asks for status\./);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = skill.split('\n').find((l) => l.startsWith('- **After each worker message, one line:**'));
  assert.ok(line);
  assert.match(line, /Never repeat the whole pending list/);
});

// #433: "merging this PR does not deploy" was said of a repo whose push to main fires the live build. The master reads
// the deploy triggers or quotes the map fact before saying either, and says it plainly in the merge question.
test('the master reads a repo\'s deploy triggers or its map fact before saying a merge does or does not deploy', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = skill.split('\n').find((l) => l.startsWith('- **Does a merge deploy:**'));
  assert.ok(line, 'the master skill has a Does a merge deploy line');
  assert.match(line, /`merge to main = live deploy`/);
  assert.match(line, /no read, no claim/);
  assert.match(line, /says plainly that merging deploys to live/);
  assert.match(line, /or that a merge does not deploy/);
});

// #545: the master chat moved too fast to read: a reply to each watch re-arm and each routine worker message, and the
// same open decisions repeated in each. Routine events get at most one line, the open decisions live in the pane, and a
// worker's report is short, its detail in the thread.
test('the master keeps routine events to one line, its open decisions in the pane, and a worker reports in short', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /A Monitor event or a worker message with nothing for the owner gets at most that one line, and a re-armed watch none\./);
  assert.match(rules, /name one in chat only when it is added or answered, never the open ones again/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const keep = skill.split('\n').find((l) => l.startsWith("- **The owner's open decisions, in one place (#545):**"));
  assert.ok(keep, 'the master skill says where the open decisions live');
  assert.match(keep, /`<onscope data>\/owner-decisions\.md`/);
  const pane = readFileSync(join(ROOT, 'mods', 'lib', 'decisions.ts'), 'utf8');
  assert.match(pane, /export const DECISIONS_FILE = 'owner-decisions\.md'/, 'the file the skill names is the one the pane reads');
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.match(brief, /send the master one short report[^\n]*what the master must do[^\n]*whether a merge deploys\. Only these[^\n]*goes in your thread \(its decisions/);
});

// #548: with two or more workers the owner scrolled to find which worker said what. The master's one line per worker
// message starts with the worker's name in brackets, and the master skill says which chat lines no plugin can hide.
test('the master starts its one line per worker message with [worker-name] and names the chat lines it cannot hide', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /That line starts with the worker's name in brackets, `\[api-refunds\] PR merged; 1 still waiting`/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = skill.split('\n').find((l) => l.startsWith('- **After each worker message, one line:**'));
  assert.match(line, /The line starts with `\[<worker>\]`/);
  assert.match(line, /no plugin can hide them/);
  assert.match(line, /`Skills restored`/);
});
