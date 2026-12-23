// #1278: a new worker starts with a small context: connectors, user MCP servers, synced skills and Chrome are off
// unless the start keeps them.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NO_THREAD, plugins, run, setup, start, threadFile, workers } from './lib/worker-fixture.mjs';

const dry = (s, name, extra = []) => {
  const res = start(s, name, ['--dry-run', ...extra]);
  assert.equal(res.code, 0, res.stderr);
  return JSON.parse(res.stdout);
};
const OFF = /^\*\*Off for this worker \(#1278\):\*\* /m;

test('a worker starts with connectors, user MCP servers, synced skills and Chrome off; --keep-tools keeps them', () => {
  const s = setup();
  for (const d of ['ai-news', 'synced/account-1/pdf', 'synced/account-1/docx']) mkdirSync(join(s.cfg, 'skills', d), { recursive: true });
  writeFileSync(join(s.cfg, '.claude.json'), JSON.stringify({ mcpServers: { shop: {} }, projects: { [realpathSync(s.repo)]: { hasTrustDialogAccepted: true, mcpServers: { local: {} } } } }));
  const lean = dry(s, 'lean');
  assert.equal(lean.settings.disableClaudeAiConnectors, true);
  assert.deepEqual(lean.settings.deniedMcpServers, [{ serverName: 'local' }, { serverName: 'shop' }]);
  const { dataviz, 'ai-news': mine, ...rest } = lean.settings.skillOverrides;
  assert.deepEqual([dataviz, mine], ['name-only', 'name-only']);
  assert.deepEqual(Object.entries(rest).filter(([, v]) => v === 'off'), [['anthropic-skills:docx', 'off'], ['anthropic-skills:pdf', 'off']]);
  assert.equal(rest['code-review'], undefined, 'review skills stay described');
  assert.equal(lean.settings.enableArtifact, false);
  assert.equal(lean.settings.enableWorkflows, false);
  assert.deepEqual(lean.settings.env, { CLAUDE_CODE_ENABLE_CFC: '0' });
  assert.equal(lean.settings.syncClaudeAiSkills, undefined, 'never moves the downloaded skills away');
  assert.match(lean.open.command, / --no-chrome /);
  assert.match(lean.brief, OFF);
  assert.equal(lean.entry.toolsOff, true);
  // A synced skill the destination names stays on.
  const named = start(s, 'named', ['--dry-run', '--destination', 'fill the form with the pdf skill']);
  assert.equal(named.code, 0, named.stderr);
  assert.deepEqual(Object.keys(JSON.parse(named.stdout).settings.skillOverrides).filter((n) => n.startsWith('anthropic-skills:')), ['anthropic-skills:docx']);

  const kept = dry(s, 'kept', ['--keep-tools', 'it reads the mailbox']);
  for (const k of ['disableClaudeAiConnectors', 'deniedMcpServers', 'skillOverrides', 'enableArtifact', 'enableWorkflows', 'env']) assert.equal(kept.settings[k], undefined, k);
  assert.doesNotMatch(kept.open.command, /--no-chrome/);
  assert.doesNotMatch(kept.brief, OFF);
  assert.equal(kept.entry.keepTools, 'it reads the mailbox');
  assert.equal(kept.entry.toolsOff, undefined);
  assert.match(start(s, 'blank', ['--dry-run', '--keep-tools', ' ']).stderr, /--keep-tools needs the why/);
});

test('a repo with .mcp.json and a role plugin with an MCP server keep the tools by default, and the plugin stays on', () => {
  const s = setup();
  plugins(s, { 'onscope@onscope': [], 'deal-desk@example-market': ['deal-desk'] });
  const dir = join(s.home, 'plugin-cache', 'deal-desk@example-market');
  writeFileSync(join(dir, 'onscope-role.json'), JSON.stringify({ role: 'deal-desk', brief: { v: 1, skills: ['deal-desk'], check: 'npm test' } }));
  assert.equal(dry(s, 'plain', ['--role', 'deal-desk']).entry.toolsOff, true);
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'true' } } }));
  const role = dry(s, 'with-mcp', ['--role', 'deal-desk']);
  assert.equal(role.entry.toolsOff, undefined);
  assert.equal(role.settings.disableClaudeAiConnectors, undefined);
  assert.ok(!role.pluginsOff.includes('deal-desk@example-market'));
  rmSync(join(dir, '.mcp.json'));
  writeFileSync(join(s.repo, '.mcp.json'), '{"mcpServers":{}}\n');
  assert.equal(dry(s, 'repo-mcp', ['--role', 'deal-desk']).settings.disableClaudeAiConnectors, undefined);
});

test('a later start rewrites another worker\'s settings and keeps its tools off; a start keeps the choice in workers.json', () => {
  const s = setup();
  const file = (n) => join(realpathSync(s.data), 'worker-settings', `${n}.json`);
  const read = (n) => JSON.parse(readFileSync(file(n), 'utf8'));
  const first = start(s, 'first');
  assert.equal(first.code, 0, first.stderr);
  const before = read('first');
  assert.equal(before.disableClaudeAiConnectors, true);
  const second = start(s, 'second', ['--keep-tools', 'it needs the browser', '--thread', 'second']);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(read('first').disableClaudeAiConnectors, true);
  assert.deepEqual(read('first').env, before.env);
  assert.equal(read('first').enableWorkflows, false);
  assert.equal(read('second').disableClaudeAiConnectors, undefined);
  const entries = Object.fromEntries(workers(s).map((w) => [w.name, w]));
  assert.equal(entries.first.toolsOff, true);
  assert.equal(entries.second.keepTools, 'it needs the browser');
});

const briefOf = (s, name = 'refund') => readFileSync(workers(s).find((w) => w.name === name).brief, 'utf8');
const settingsAt = (s, name = 'refund') => JSON.parse(readFileSync(join(realpathSync(s.data), 'worker-settings', `${name}.json`), 'utf8'));
const offLines = (text) => text.split('\n').filter((l) => OFF.test(l)).length;

test('the brief a real start writes, and --rebrief rewrites, says once what is off', () => {
  const s = setup();
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(offLines(briefOf(s)), 1);
  assert.match(res.stdout, /Off for it \(#1278\): claude\.ai connectors, user MCP servers, synced claude\.ai skills and Chrome; --keep-tools "<why>" keeps them\./);
  assert.doesNotMatch(res.stdout, /Its destination names/);
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
  assert.equal(offLines(briefOf(s)), 1);
});

test('a start whose destination names a browser or a denied server says which; --keep-tools says nothing', () => {
  const s = setup();
  writeFileSync(join(s.cfg, '.claude.json'), JSON.stringify({ mcpServers: { shop: {} }, projects: { [realpathSync(s.repo)]: { hasTrustDialogAccepted: true } } }));
  const res = start(s, 'refund', ['--destination', 'read the shop orders in Chrome']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Its destination names Chrome, shop\./);
  const kept = start(s, 'kept', ['--destination', 'open it in a browser', '--thread', 'kept', '--keep-tools', 'it needs one']);
  assert.equal(kept.code, 0, kept.stderr);
  assert.doesNotMatch(kept.stdout, /#1278/);
});

test('a skill override the user holds in any of the three settings files is left alone', () => {
  const s = setup();
  for (const d of ['synced/account-1/pdf', 'synced/account-1/docx']) mkdirSync(join(s.cfg, 'skills', d), { recursive: true });
  mkdirSync(join(s.repo, '.claude'), { recursive: true });
  writeFileSync(join(s.repo, '.claude', 'settings.local.json'), JSON.stringify({ skillOverrides: { schedule: 'off' } }));
  writeFileSync(join(s.repo, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { loop: 'on' } }));
  writeFileSync(join(s.cfg, 'settings.json'), JSON.stringify({ skillOverrides: { dataviz: 'on', 'anthropic-skills:pdf': 'on' } }));
  const { skillOverrides } = dry(s, 'refund').settings;
  for (const n of ['schedule', 'loop', 'dataviz', 'anthropic-skills:pdf']) assert.equal(skillOverrides[n], undefined, n);
  assert.equal(skillOverrides['anthropic-skills:docx'], 'off');
  assert.equal(skillOverrides.init, 'name-only');
});

test('a skills folder or settings file that cannot be read is named and the start goes on; a missing one is silent', () => {
  const s = setup();
  const quietStart = start(s, 'quiet', ['--thread', 'quiet', '--dry-run']);
  assert.equal(quietStart.stderr, '');
  const synced = join(s.cfg, 'skills', 'synced');
  mkdirSync(join(synced, 'account-1', 'pdf'), { recursive: true });
  writeFileSync(join(s.cfg, 'settings.json'), '{ not json');
  chmodSync(synced, 0);
  try {
    const res = start(s, 'refund');
    assert.equal(res.code, 0, res.stderr);
    const lines = res.stderr.split('\n').filter(Boolean);
    assert.equal(lines.filter((l) => l.includes(`${synced} could not be read`) && l.includes('synced claude.ai skills stay on')).length, 1, res.stderr);
    assert.equal(lines.filter((l) => l.includes(`${join(s.cfg, 'settings.json')} could not be read`)).length, 1, res.stderr);
  } finally {
    chmodSync(synced, 0o700);
  }
});

test('a non-tech domain and a role that uses a plugin with an MCP server keep the tools', () => {
  const s = setup();
  mkdirSync(join(s.data, 'domains', 'shop-demo'), { recursive: true });
  writeFileSync(join(s.data, 'domains', 'shop-demo', 'domain.md'), '---\nkind: non-tech\n---\n');
  assert.equal(dry(s, 'refund').entry.toolsOff, undefined);
  rmSync(join(s.data, 'domains', 'shop-demo', 'domain.md'));
  plugins(s, { 'onscope@onscope': [], 'deal-desk@example-market': ['deal-desk'], 'crm@example-market': ['crm'] });
  writeFileSync(join(s.home, 'plugin-cache', 'deal-desk@example-market', 'onscope-role.json'), JSON.stringify({ role: 'deal-desk', brief: { v: 1, skills: ['deal-desk'], check: 'npm test', plugins: ['crm'] } }));
  assert.equal(dry(s, 'plain', ['--role', 'deal-desk']).entry.toolsOff, true);
  writeFileSync(join(s.home, 'plugin-cache', 'crm@example-market', '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'true' } } }));
  assert.equal(dry(s, 'used', ['--role', 'deal-desk']).entry.toolsOff, undefined);
});

// A started worker that asked for a fresh restart: its thread holds a handoff from its session.
function handedOff(extra = []) {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD, ...extra]);
  assert.equal(res.code, 0, res.stderr);
  const [w] = workers(s);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${w.session}: handoff: tests are next\n`);
  return s;
}

test('--fresh carries --keep-tools over, and takes it for a worker that had its tools off', () => {
  const carried = handedOff(['--keep-tools', 'it reads the mailbox']);
  assert.equal(run(carried, ['--fresh', 'refund']).code, 0);
  assert.equal(workers(carried)[0].keepTools, 'it reads the mailbox');
  assert.equal(settingsAt(carried).disableClaudeAiConnectors, undefined);
  const given = handedOff();
  assert.equal(settingsAt(given).disableClaudeAiConnectors, true);
  const res = run(given, ['--fresh', 'refund', '--keep-tools', 'it needs the browser']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(given)[0].keepTools, 'it needs the browser');
  assert.equal(settingsAt(given).disableClaudeAiConnectors, undefined);
  assert.equal(offLines(briefOf(given)), 0);
});
