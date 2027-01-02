import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { repoFiles } from './mods/helpers/roots.mjs';

// Card D2 step 1 (docs/design/core-and-master.md, 1.3, on PR #75): the core never imports the master. These are the master's
// files; only they may import one another. The core reads the master's data by the contract in docs/formats.md.
// scripts/lib/{master,caller,install,tools}.mjs are the master's script libs (design 1.1): /setup imported
// master.mjs for the start line until step 1, so they are held to the same rule.
const isMaster = (f) => f.startsWith('skills/master/') || f === 'mods/master-pane.tsx' || f === 'scripts/broker.mjs' || f === 'scripts/session-notice.mjs' || f === 'scripts/push-grant.mjs' || f === 'scripts/kill-grant.mjs' || /^mods\/lib\/(events|reports|feed|requests|scope|wake|live|tools|decisions|orca|ready)\.ts$/.test(f) || /^scripts\/lib\/(master|caller|install|tools|wake|live|push-grant)\.mjs$/.test(f);
// Tests are not plugin code; the master's tests import the master.
const ALLOWED = (f) => f.startsWith('tests/');
// The one import allowed until step 2 splits the plugins: a plugin's hooks.json names one hooks module, so
// mods/index.tsx registers the pane with the core's mods.
const UNTIL_SPLIT = ['mods/index.tsx -> mods/master-pane.tsx'];
const CODE = /\.(mjs|cjs|js|ts|tsx)$/;
// Static `from '…'`, `import '…'`, dynamic `import('…')` and `require('…')`; relative specifiers only (a bare
// one is a package, never a file of this repo).
const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])(\.{1,2}\/[^'"`]+)\1/g;

// The repo's code files as git sees them (#761: an ignored tmp/ copy of the plugin is not one).
const files = () => repoFiles().filter((f) => CODE.test(f));

// A specifier as a repo file: mods import TypeScript without its extension.
function target(from, spec) {
  const p = relative(ROOT, resolve(ROOT, dirname(from), spec));
  return CODE.test(p) ? p : ['.ts', '.tsx'].map((x) => p + x).find((f) => existsSync(join(ROOT, f))) ?? p;
}
const masterImports = (file, text) => [...text.matchAll(SPEC)].map((m) => target(file, m[2])).filter(isMaster);
// A master script run or imported by a built path, as session-start.mjs ran worker.mjs before step 1:
// join(pluginRoot(), 'skills', 'master', ...) or a string holding skills/master/. Only quoted text counts, so a
// comment naming the folder does not.
const BUILT = /(['"`])skills\1\s*,\s*(['"`])master\2|(['"`])[^'"`\n]*skills\/master\/[^'"`\n]*\3/;

// budget-check.mjs names the master skill's text to count its characters: that one string, in that one file, runs nothing.
const CAPS_ONLY = (f, text) => (f === 'scripts/budget-check.mjs' ? text.replaceAll("'skills/master/SKILL.md'", "''") : text);

test('no file outside the master imports a master file', () => {
  const all = files();
  assert.ok(all.includes('scripts/session-start.mjs') && all.includes('skills/master/scripts/registry.mjs'), 'the walk reaches the plugin files');
  const core = all.filter((f) => !isMaster(f) && !ALLOWED(f)).map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]);
  assert.deepEqual(core.filter(([f, text]) => BUILT.test(CAPS_ONLY(f, text))).map(([f]) => f), [], 'a core file names a master script by path');
  const found = core.flatMap(([f, text]) => masterImports(f, text).map((t) => `${f} -> ${t}`));
  assert.deepEqual(found.filter((e) => !UNTIL_SPLIT.includes(e)), []);
  assert.deepEqual(UNTIL_SPLIT.filter((e) => !found.includes(e)), [], 'an allowed import that is gone leaves the list');
});

// The check itself: each import form the scan reads is caught, a core-to-core import is not.
test('the import scan catches static, dynamic, require and built-path forms', () => {
  const caught = (text, from = 'scripts/x.mjs') => masterImports(from, text);
  assert.deepEqual(caught("const { claimWorker } = await import('../skills/master/scripts/registry.mjs');"), ['skills/master/scripts/registry.mjs']);
  assert.deepEqual(caught("import { a } from './broker.mjs';"), ['scripts/broker.mjs']);
  assert.deepEqual(caught("import { register } from './master-pane'", 'mods/band.tsx'), ['mods/master-pane.tsx']);
  assert.deepEqual(caught("import { note } from './lib/events'", 'mods/band.tsx'), ['mods/lib/events.ts']);
  assert.deepEqual(caught("const r = require('../skills/master/scripts/worker.mjs')"), ['skills/master/scripts/worker.mjs']);
  assert.deepEqual(caught("import { masterStartLine, noBackslash } from './lib/master.mjs';"), ['scripts/lib/master.mjs']);
  assert.ok(BUILT.test("realpathSync.native(join(pluginRoot(), 'skills', 'master', 'scripts', 'worker.mjs'))"));
  assert.ok(BUILT.test('const w = `${root}/skills/master/scripts/worker.mjs`;'));
  assert.ok(!BUILT.test("// skills/master/scripts/master-start.mjs: this core hook imports nothing of the master."));
  assert.ok(!BUILT.test("join(pluginRoot(), 'skills', 'map', 'scripts', 'map.mjs')"));
  assert.deepEqual(caught("import { readStdin } from './lib/io.mjs';\nimport { x } from '../skills/map/scripts/store.mjs';"), []);
});
