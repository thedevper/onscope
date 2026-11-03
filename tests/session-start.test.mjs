import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8').trim();

function check(res) {
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(rules), 'the whole rules page is injected');
  assert.ok(ctx.length < 10000, 'stays under the native 10k SessionStart cap');
}

test('injects the rules page from CLAUDE_PLUGIN_ROOT', () => {
  const home = tempDir();
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'test-session' });
  check(run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_PLUGIN_ROOT: ROOT }, input }));
});

test('finds the rules page without CLAUDE_PLUGIN_ROOT and with empty stdin', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() } }));
});

test('bad stdin does not break the hook', () => {
  check(run('scripts/session-start.mjs', { env: { HOME: tempDir() }, input: 'not json' }));
});

const pad = (n) => String(n).padStart(2, '0');
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Two domains, each with a fact expiring soon; only "here" is bound to the folder the session starts in.
function twoDomains() {
  const home = tempDir();
  const cfg = join(home, 'config');
  // The folder is bound but never made: for a folder that exists, the start spawns a detached scan that
  // writes into the temp home while the test's cleanup removes it (ENOTEMPTY under load), as resume.test.mjs avoids too.
  const repo = join(home, 'work', 'app');
  for (const [d, folders, facts] of [
    ['here', `folders:\n  - ${repo}\n`, [`- [2026-10-28 → ${day(3)}] bound fact b\n`, `- [2026-10-28 → ${day(3)}] bound fact a\n`, `- [2026-10-28 → ${day(2)}] bound fact first\n`]],
    ['elsewhere', '', [`- [2026-10-28 → ${day(3)}] unbound fact\n`]],
  ]) {
    const dir = join(cfg, 'onscope', 'domains', d);
    mkdirSync(join(dir, 'nodes'), { recursive: true });
    writeFileSync(join(dir, 'domain.md'), `---\nname: ${d}\nkind: tech\n${folders}---\n# ${d}\n`);
    writeFileSync(join(dir, 'nodes', 'x.md'), `---\nid: thing:x\ntype: thing\n---\n# x\n\n## Facts\n${facts.join('')}`);
  }
  const start = () => {
    // A loaded full parallel run can pass the 2 s default deadline, and then the memory part is skipped by design.
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MEMORY_MS: '60000' }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: repo }) });
    assert.equal(res.code, 0, res.stderr);
    return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  };
  return { start };
}

test('expiring facts come only from the domains bound to the folder or the session', () => {
  const ctx = twoDomains().start();
  assert.match(ctx, /\[here\] thing:x: bound fact a/);
  assert.doesNotMatch(ctx, /unbound fact|\[elsewhere\]/);
});

test('two starts with the same memory print the same block, facts in a fixed order', () => {
  const { start } = twoDomains();
  const first = start();
  assert.equal(start(), first);
  const order = ['bound fact first', 'bound fact a', 'bound fact b'].map((t) => first.indexOf(t));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), `order: ${order}`);
});

test('--subagent prints only the six-line subagent block: no rules page, no memory', () => {
  const res = run('scripts/session-start.mjs', { args: ['--subagent'], env: { HOME: tempDir() }, input: JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' }) });
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SubagentStart');
  const lines = out.hookSpecificOutput.additionalContext.split('\n');
  assert.equal(lines.length, 6);
  assert.equal(lines[0], 'You are a subagent; you report to the session that started you, not to the user.');
  assert.match(lines[1], /^- Report truthfully: .*\(rule 3\)$/);
  assert.match(lines[2], /^- Don't touch others' work: .*`add -A`.*\(rule 4\)$/);
  assert.match(lines[3], /^- Least code, with its floor: .*\(rule 6a\)$/);
  assert.match(lines[4], /^- Never weaken a check to make it pass, and never special-case the test's input; .*say so\.$/);
  assert.equal(lines[5], '- Your last message is your result.');
});
