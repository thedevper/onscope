import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const pad = (n) => String(n).padStart(2, '0');
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8').trim();

function world() {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  const repo = join(home, 'work', 'shop-demo-api');
  const dom = (...p) => join(data, 'domains', 'shop-demo', ...p);
  mkdirSync(dom('threads'), { recursive: true });
  mkdirSync(dom('journal'), { recursive: true });
  mkdirSync(dom('nodes'), { recursive: true });
  writeFileSync(dom('domain.md'), `---\nname: shop-demo\nkind: tech\nfolders:\n  - ${repo}\n---\n# Shop Demo\n`);
  const start = (input = {}) => {
    const res = run('scripts/session-start.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'new', cwd: repo, ...input }) });
    assert.equal(res.code, 0, res.stderr);
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes(rules), 'the rules are still injected');
    return ctx.slice(ctx.indexOf(rules) + rules.length);
  };
  return { home, data, repo, dom, start };
}

function thread(dom, name, { status = 'in-progress', updated = '2026-10-31T14:02', next = 'Add the approve button', dest = 'one-click refunds' } = {}) {
  writeFileSync(dom('threads', `${name}.md`), `---\nid: thread:${name}\ndomain: shop-demo\nstatus: ${status}\nsession: old\nnodes: []\nupdated: ${updated}\nwaiting_on_owner: null\n---\n# ${name} title\n**Destination:** ${dest}\n**Check:** ⏳\n\n## Next\n- ${next}\n\n## Decisions\n\n## Parked\n\n## Blockers\n- none\n`);
}

test('no domain and no memory: only the rules are injected', () => {
  const { start, home } = world();
  assert.equal(start({ cwd: home }).trim(), '');
});

test('resume names the open thread, its next step and the journal tail, and says to wait', () => {
  const { dom, start } = world();
  thread(dom, 'refund-flow');
  thread(dom, 'old-work', { status: 'done', updated: '2026-10-31T15:00', next: 'nothing' });
  thread(dom, 'older', { updated: '2026-10-01T10:00', next: 'stale next' });
  writeFileSync(dom('journal', '2026-10-31-old.md'), '14:02 prompt  Add the approve button\n14:06 stop    Added the button.\n');
  const mem = start();
  assert.match(mem, /refund-flow title/);
  assert.match(mem, /Add the approve button/);
  assert.match(mem, /14:06 stop {4}Added the button\./);
  assert.match(mem, /wait/i);
  assert.doesNotMatch(mem, /nothing|stale next/, 'only the latest open thread');
});

test('unanswered inbox items are asked once more, then dropped', () => {
  const { dom, start } = world();
  writeFileSync(dom('inbox.md'), '- id: 2026-10-31-1\n  asked: 1\n  kind: fact\n  node: table:orders\n  text: refunds only within 7 days\n  source: thread refund-flow\n- id: 2026-10-31-2\n  asked: 2\n  kind: fact\n  node: table:orders\n  text: already asked twice\n  source: x\n');
  const first = start();
  assert.match(first, /refunds only within 7 days/);
  assert.doesNotMatch(first, /already asked twice/);
  assert.match(readFileSync(dom('inbox.md'), 'utf8'), /^- id: 2026-10-31-1\n  asked: 2\n/);
  assert.doesNotMatch(readFileSync(dom('inbox.md'), 'utf8'), /already asked twice/);
  start({ source: 'compact' });
  assert.match(readFileSync(dom('inbox.md'), 'utf8'), /refunds only within 7 days/, 'a compact restart does not count as an ask');
  const third = start();
  assert.doesNotMatch(third, /refunds only within 7 days/);
  assert.equal(readFileSync(dom('inbox.md'), 'utf8').trim(), '');
});

test('facts expiring within 7 days are listed, from any domain; struck, open and later ones are not', () => {
  const { dom, start, home } = world();
  writeFileSync(dom('nodes', 'shop-x.md'), `---\nid: shop:x\ntype: shop\ndomain: shop-demo\naliases: []\nlinks: []\n---\n# x\n\n## Facts\n- [2026-10-28 → ${day(5)}] commission 12% until the end of the month\n  source: chat\n- [2026-10-28 → ${day(20)}] later promo\n  source: chat\n- [2026-10-28 → ] open fact\n  source: chat\n- [2026-10-28 → ${day(2)}] ~~struck fact~~\n  source: chat\n- [2026-10-28 → ${day(-1)}] yesterday fact\n  source: chat\n`);
  const mem = start({ cwd: home });
  assert.match(mem, new RegExp(`commission 12% until the end of the month.*${day(5)}`));
  assert.doesNotMatch(mem, /later promo|open fact|struck fact|yesterday fact/);
});

test('the memory part stays within 2,000 characters', () => {
  const { dom, start } = world();
  thread(dom, 'big', { next: 'n'.repeat(3000), dest: 'd'.repeat(3000) });
  writeFileSync(dom('journal', '2026-10-31-old.md'), Array.from({ length: 50 }, (_, i) => `10:${pad(i)} stop    ${'j'.repeat(400)}`).join('\n') + '\n');
  writeFileSync(dom('inbox.md'), Array.from({ length: 20 }, (_, i) => `- id: 2026-10-31-${i}\n  asked: 1\n  kind: fact\n  node: table:orders\n  text: ${'t'.repeat(300)}\n  source: x\n`).join(''));
  const facts = Array.from({ length: 40 }, (_, i) => `- [2026-10-28 → ${day(3)}] ${'f'.repeat(200)} ${i}\n  source: chat\n`).join('');
  writeFileSync(dom('nodes', 'shop-x.md'), `---\nid: shop:x\ntype: shop\n---\n# x\n\n## Facts\n${facts}`);
  const mem = start();
  assert.ok(mem.trim().length > 0);
  assert.ok(mem.length <= 2002, `memory part is ${mem.length} chars`);
});

test('a broken memory file never breaks the rules injection', () => {
  const { dom, start } = world();
  mkdirSync(dom('threads', 'dir.md'));
  writeFileSync(dom('inbox.md'), '\u0000garbage');
  start();
});
