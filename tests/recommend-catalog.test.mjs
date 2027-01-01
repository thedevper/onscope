import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogItems, pluginOn } from '../scripts/lib/recommend-catalog.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const catalog = JSON.parse(readFileSync(join(ROOT, 'skills/recommend/catalog.json'), 'utf8'));
// The role plugins this repo ships, each with the catalog its role file's recommend point names.
const ROLES = ['dev', 'dev-ops', 'product'];
const roleCatalog = (r) => JSON.parse(readFileSync(join(ROOT, 'plugins', r, JSON.parse(readFileSync(join(ROOT, 'plugins', r, 'onscope-role.json'), 'utf8')).recommend.catalog), 'utf8'));
const allItems = [...catalog.items, ...ROLES.flatMap((r) => roleCatalog(r).items)];
const record = (config, plugins) => {
  mkdirSync(join(config, 'plugins'), { recursive: true });
  writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
};
const shipped = (...names) => Object.fromEntries(names.map((n) => [`${n}@onscope`, [{ scope: 'user', installPath: join(ROOT, 'plugins', n) }]]));

function sandbox() {
  const home = tempDir();
  const config = join(home, 'config');
  const repo = join(home, 'go-shop');
  mkdirSync(config);
  mkdirSync(repo);
  record(config, shipped(...ROLES)); // onscope's role plugins installed for the user: their catalogs count
  // The catalog as a worker start in `project` reads it: what installed_plugins.json records, by the one load rule.
  const read = (project = repo) => {
    const plugins = JSON.parse(readFileSync(join(config, 'plugins', 'installed_plugins.json'), 'utf8')).plugins;
    return catalogItems(ROOT, plugins, pluginOn(plugins, config, project));
  };
  return { home, config, repo, read };
}

test('catalog: every entry, in onscope and each role catalog, has name, purpose, source, licence verified with a date, install, triggers and why', () => {
  assert.ok(catalog.items.length >= 15);
  const names = new Set();
  for (const it of allItems) {
    assert.match(it.name, /^[a-z0-9-]+$/, JSON.stringify(it));
    assert.ok(!names.has(it.name), `duplicate ${it.name}`);
    names.add(it.name);
    assert.ok(it.for && it.for.length <= 120 && !it.for.includes('\n'), `${it.name}: one-line purpose`);
    assert.match(it.source, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, `${it.name}: source`);
    assert.match(it.licence, /^(MIT|Apache-2\.0)$/, `${it.name}: licence`);
    assert.match(it.licenceVerified, /^\d{4}-\d{2}-\d{2} gh api repos\/[\w.-]+\/[\w.-]+/, `${it.name}: licence check record`);
    assert.ok(['user', 'project'].includes(it.scope), `${it.name}: scope`);
    assert.ok(it.install.plugin || (Array.isArray(it.install.skills) && it.install.skills.length), `${it.name}: install`);
    assert.ok(it.triggers && Array.isArray(it.triggers.topics) && it.triggers.topics.length, `${it.name}: triggers`);
    assert.ok(it.why, `${it.name}: why`);
    if (it.install.marketplace) assert.match(it.install.marketplace, /^[\w.-]+\/[\w.-]+$/, `${it.name}: marketplace`);
    if (it.install.plugin) assert.match(it.install.plugin, /^[\w.-]+@[\w.-]+$/, `${it.name}: plugin`);
    if (it.install.skills) {
      assert.match(it.ref ?? '', /^[0-9a-f]{40}$/, `${it.name}: a skill install is pinned to a 40-hex commit`);
      for (const p of it.install.skills) assert.ok(!p.split('/').includes('..') && !p.startsWith('/'), `${it.name}: ${p}`);
    }
  }
  assert.match(catalog.note, /plugin entries are not pinned/i, 'the plugin pin limit is recorded');
  assert.match(catalog.note, /oiloil-ui-ux-guide/, 'the left-out item and its reason are recorded');
  for (const want of ['rodu', 'context7', 'ddd']) assert.ok(catalog.items.some((i) => i.name === want), want);
});

test('catalog: the exa plugin is offered for research topics and carries its privacy note', () => {
  const exa = catalog.items.find((i) => i.name === 'exa');
  assert.ok(exa, 'exa entry');
  assert.equal(exa.install.plugin, 'exa@claude-plugins-official');
  assert.equal(exa.source, 'https://github.com/exa-labs/exa-mcp-server');
  assert.equal(exa.licence, 'MIT');
  assert.equal(exa.scope, 'user');
  for (const t of ['research', 'deep research', 'หาข้อมูล', 'competitor analysis', 'literature review']) assert.ok(exa.triggers.topics.includes(t), t);
  assert.match(exa.why, /trains on query data/);
  assert.match(exa.why, /never a client, project or person's name or code/);
});

// A role plugin of the test's own, with a role file whose recommend point names its catalog (written as given).
function rolePlugin(home, name, catalog, point = { v: 1, catalog: 'recommend.json' }) {
  const dir = join(home, 'plugins', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'onscope-role.json'), JSON.stringify({ role: name, recommend: point }));
  if (catalog !== undefined) writeFileSync(join(dir, 'recommend.json'), typeof catalog === 'string' ? catalog : JSON.stringify(catalog));
  return { [`${name}@test`]: [{ scope: 'user', installPath: dir }] };
}

const entry = (name, extra = {}) => ({ name, for: 'A test item', source: 'https://github.com/example/x', licence: 'MIT', scope: 'user', install: { plugin: `${name}@example` }, triggers: { files: ['go.mod'], topics: ['test'] }, why: 'A test.', ...extra });

test('a role catalog is read while its plugin is installed and enabled, each item says where it is from, and is ignored when turned off', () => {
  const { config, home, repo, read } = sandbox();
  const on = read().items;
  assert.equal(on.find((i) => i.name === 'golang-samber')?.from, 'dev');
  assert.equal(on.find((i) => i.name === 'context7')?.from, 'onscope');
  // Turned off for the user: dev's items are gone, with nothing said.
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'dev@onscope': false } }));
  const off = read();
  assert.deepEqual(off.notes, []);
  assert.ok(!off.items.some((i) => i.from === 'dev'));
  // Turned off in the project's own settings only: off there, on outside it.
  writeFileSync(join(config, 'settings.json'), '{}');
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'dev@onscope': false } }));
  assert.ok(!read().items.some((i) => i.from === 'dev'));
  assert.ok(read(join(home, 'elsewhere')).items.some((i) => i.from === 'dev'));
});

test('a role plugin installed only for another project adds nothing here', () => {
  const { config, home, read } = sandbox();
  record(config, { 'dev@onscope': [{ scope: 'project', projectPath: join(home, 'elsewhere'), installPath: join(ROOT, 'plugins', 'dev') }] });
  assert.ok(!read().items.some((i) => i.from === 'dev'));
});

test('no role plugin installed: only onscope catalog items, and no note', () => {
  const { config, read } = sandbox();
  record(config, {});
  const { items, notes } = read();
  assert.deepEqual(notes, []);
  assert.deepEqual(items.map((i) => i.name), catalog.items.map((i) => i.name));
  for (const i of items) assert.equal(i.from, 'onscope', i.name);
});

test('a malformed or newer role catalog is skipped with one note; the rest still works', () => {
  const { config, home, read } = sandbox();
  const fresh = () => rmSync(join(home, 'plugins'), { recursive: true, force: true });
  const cases = [
    ['not JSON', '{ nope', /broken's recommend\.json cannot be read: .*: skipped/],
    ['no items', { version: 1 }, /broken's recommend\.json has no items list: skipped/],
    ['an item without why', { version: 1, items: [{ ...entry('half'), why: undefined }] }, /broken's recommend\.json: half has no why: skipped/],
    ['a newer catalog', { version: 2, items: [entry('later')] }, /broken's recommend\.json is version 2, newer than this onscope reads \(1\): skipped/],
    ['no catalog file', undefined, /recommend\.catalog: recommend\.json is not there: skipped/],
    ['a plugin id that is no string', { version: 1, items: [entry('odd', { install: { plugin: 5, skills: ['a'] } })] }, /odd: install needs a plugin or a list of skills: skipped/],
  ];
  for (const [label, cat, note] of cases) {
    fresh();
    record(config, { ...shipped('dev'), ...rolePlugin(home, 'broken', cat) });
    const got = read();
    assert.equal(got.notes.length, 1, `${label}: ${got.notes}`);
    assert.match(got.notes[0], note, label);
    assert.ok(got.items.some((i) => i.name === 'golang-samber'), `${label}: dev still read`);
  }
  // A newer recommend point, or one with no version: skipped and named, never fatal.
  for (const [point, note] of [[{ v: 2, catalog: 'recommend.json' }, /recommend is version 2, newer than this onscope reads \(1\): skipped/], [{ catalog: 'recommend.json' }, /recommend needs a version/]]) {
    fresh();
    record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('fine')] }, point));
    const got = read();
    assert.match(got.notes.join('\n'), note);
    assert.ok(!got.items.some((i) => i.name === 'fine'));
  }
  // A role file that cannot be read is named too, not passed over in silence.
  fresh();
  record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('fine')] }));
  writeFileSync(join(home, 'plugins', 'broken', 'onscope-role.json'), '{ nope');
  assert.match(read().notes.join('\n'), /onscope-role\.json of broken@test cannot be read \(EPARSE\): its recommend catalog is skipped/);
  // The same name twice in one catalog: the first is used, and the note says so.
  fresh();
  record(config, rolePlugin(home, 'broken', { version: 1, items: [entry('twin'), entry('twin', { for: 'B' })] }));
  const twin = read();
  assert.deepEqual(twin.notes, ["twin is in broken's catalog twice: the first is used"]);
  assert.equal(twin.items.filter((i) => i.name === 'twin').length, 1);
  // A catalog outside the plugin is refused.
  fresh();
  writeFileSync(join(home, 'outside.json'), JSON.stringify({ version: 1, items: [entry('stray')] }));
  record(config, rolePlugin(home, 'broken', undefined, { v: 1, catalog: '../../outside.json' }));
  const out = read();
  assert.match(out.notes.join('\n'), /is outside the plugin: skipped/);
  assert.ok(!out.items.some((i) => i.name === 'stray'));
});

test("a name in onscope's and a role's catalog: onscope's is used, named once; a role's own item says its plugin", () => {
  const { config, home, read } = sandbox();
  record(config, rolePlugin(home, 'extra', { version: 1, items: [entry('context7', { for: 'A copy' }), entry('extra-go')] }));
  const { items, notes } = read();
  assert.deepEqual(notes, ["context7 is in onscope's catalog and extra's: onscope's is used"]);
  assert.equal(items.find((i) => i.name === 'context7').for, catalog.items.find((i) => i.name === 'context7').for);
  assert.equal(items.find((i) => i.name === 'extra-go').from, 'extra');
});

// sha256 of JSON.stringify(item) as skills/recommend/catalog.json held it before the split, first 16 hex. The role
// plugins merged on 2026-12-08: dev-backend's and dev-web's entries are dev's, po-pm's are product's.
const MOVED = {
  dev: { 'golang-samber': '4de18ba1aecbf297', 'golang-eduardo': '00f32c6dd8627c75', 'ecc-go': '59396026def849c1', 'ecc-backend': 'fbb1098fa4807548', 'frontend-design': 'd8519f0314da8db2', 'ecc-web': 'd9b508c2bed94dd5', 'nothing-design': 'c9235d25cd79d2bc', 'ui-ux-pro-max': '75ca56ffd3b3d080', vercel: '6bff991e04015c3f' },
  'dev-ops': { 'ecc-terminal-ops': 'a618687014655b92' },
  product: { 'pm-product-on-purpose': '90ba6e6c911bbbb6', 'pm-wondelai': '2d126a81df522915', 'map-user-flow': 'db8439b69703e564' },
};
// Every moved entry is still in its role catalog, byte for byte, and gone from onscope's. Other entries a role adds are
// the catalog-shape test's to judge, not this one's.
function movedProblems(moved, catalogOf, onscope) {
  const out = [];
  for (const [role, items] of Object.entries(moved)) {
    const got = catalogOf(role).items;
    for (const name of Object.keys(items)) if (!got.some((i) => i.name === name)) out.push(`${role}: ${name} is missing`);
    for (const it of got.filter((i) => i.name in items)) {
      if (createHash('sha256').update(JSON.stringify(it)).digest('hex').slice(0, 16) !== items[it.name]) out.push(`${role}: ${it.name} changed`);
      if (onscope.items.some((i) => i.name === it.name)) out.push(`${it.name} is still in onscope's catalog`);
    }
  }
  return out;
}

test('moved entries keep their exact fields: each is the entry onscope 0.3 shipped, byte for byte as JSON', () => {
  assert.deepEqual(movedProblems(MOVED, roleCatalog, catalog), []);
});

test('the moved-entry check lets a role add a well-formed entry, and still fails on one changed field or a missing entry', () => {
  const real = roleCatalog('product');
  const only = { product: MOVED.product };
  const extra = { ...real, items: [...real.items, { ...real.items[0], name: 'pm-new-entry' }] };
  assert.deepEqual(movedProblems(only, () => extra, catalog), []);
  const target = real.items.find((i) => i.name in only.product);
  const changed = { ...real, items: real.items.map((i) => (i === target ? { ...i, why: `${i.why} ` } : i)) };
  assert.deepEqual(movedProblems(only, () => changed, catalog), [`product: ${target.name} changed`]);
  const missing = { ...real, items: real.items.filter((i) => i !== target) };
  assert.deepEqual(movedProblems(only, () => missing, catalog), [`product: ${target.name} is missing`]);
});
