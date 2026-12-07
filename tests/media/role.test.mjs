// media's role file against this onscope (skills/master/scripts/lib/role.mjs), its plugin files, and the marketplace.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';
import { APPROVALS_FILE, RELAY_MS } from '../../skills/master/scripts/lib/approvals.mjs';
import * as media from '../../plugins/media/scripts/lib/approval.mjs';
import { lastDecision as onscopeLastDecision, questionId as onscopeQuestionId } from '../../skills/master/scripts/lib/approve.mjs';

const { askText, questionId } = media;

const PLUGIN = join(ROOT, 'plugins', 'media');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

test('media declares its points at versions this onscope reads, and they read with no note', () => {
  for (const k of Object.keys(file).filter((k) => !k.startsWith('$') && k !== 'role')) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'media@onscope', dir: PLUGIN, version: plugin.version, file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['media:media']);
  assert.match(r.brief.rules, /No paid call without the owner's yes/);
  assert.ok(r.review.questions.length >= 3);
});

test("the gate reads onscope's record as onscope does: the same question id, file name, window and last decision", () => {
  const ask = askText({ batch: 'hero', hash: 'abcdef012345', jobs: 2, usd: 0.12, upToUsd: 0.14 });
  assert.equal(questionId(ask), onscopeQuestionId(ask));
  assert.equal(media.APPROVALS_FILE, APPROVALS_FILE);
  assert.equal(media.RELAY_MS, RELAY_MS);
  // Every kind of line the record holds, for two workers and two ids: both readers pick the same last decision.
  const data = tempDir('media-record-');
  const id = questionId(ask);
  const rows = [
    { worker: 'pics', id, kind: 'question', what: ask, decision: 'allow', by: 'owner', via: 'pane' },
    { worker: 'pics', id, kind: 'question', what: ask, decision: 'deny', by: 'master', via: 'master' },
    { worker: 'pics', kind: 'wake', of: 'x', what: ask },
    { worker: 'pics', id, kind: 'go', head: 'f'.repeat(40), by: 'master' },
    { worker: 'pics', id, kind: 'request', decision: 'allow', by: 'switch', via: 'broker' },
    { worker: 'pics', id, kind: 'request', decision: 'allow', by: 'owner', via: 'broker' },
    { worker: 'other', id, kind: 'question', what: ask, decision: 'allow', by: 'owner' },
    { worker: 'pics', id: 'a-00000000', kind: 'question', what: 'x', decision: 'allow', by: 'owner' },
  ];
  for (let n = 1; n <= rows.length; n++) {
    writeFileSync(join(data, APPROVALS_FILE), `${rows.slice(0, n).map((r) => JSON.stringify(r)).join('\n')}\nnot json\n`);
    for (const [w, i] of [['pics', id], ['other', id], ['pics', 'a-00000000'], ['nobody', id]]) assert.deepEqual(media.lastDecision(data, w, i), onscopeLastDecision(data, w, i), `${n} rows, ${w} ${i}`);
  }
  // A pane question is at most 200 characters (map.mjs --waiting), so the longest ask must fit.
  assert.ok(askText({ batch: 'a'.repeat(40), hash: 'abcdef012345', jobs: 50, usd: 9999.99, upToUsd: 9999.99 }).length <= 200);
});

test('media stands alone: no file reads the role file or imports from outside the plugin; skill links resolve', () => {
  for (const f of walk(PLUGIN).filter((f) => /\.m?js$/.test(f))) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
  }
  const skillDir = join(PLUGIN, 'skills', 'media');
  for (const [, p] of readFileSync(join(skillDir, 'SKILL.md'), 'utf8').matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(skillDir, p)), p);
  for (const f of ['LICENSE', 'CREDITS.md', 'README.md']) assert.ok(statSync(join(PLUGIN, f)).isFile(), f);
  // The README carries the dated provider facts and says no real paid call was made.
  const readme = readFileSync(join(PLUGIN, 'README.md'), 'utf8');
  assert.match(readme, /read 2026-12-05/);
  assert.ok(readme.includes('No test or development run of this plugin made a real paid call'), 'the README says no real paid call was made');
});

test('the name is in one place per file: plugin.json, the role file and the marketplace agree', () => {
  assert.equal(plugin.name, 'media');
  assert.equal(file.role, plugin.name);
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/media');
  assert.equal(entry?.name, plugin.name);
  assert.match(market.description, /media/);
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /--role media/);
});
