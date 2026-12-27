// #841: contract.mjs check --dir docs/design looked for docs/qa/requirements.md only, missed the repo's
// qa/requirements.md and skipped the requirement-id check with no word. It now finds the nearest qa/requirements.md
// up to the repo root, and says so when the id check is skipped.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';

const SCRIPT = join(ROOT, 'plugins', 'product', 'scripts', 'contract.mjs');
const TEMPLATES = join(ROOT, 'plugins', 'product', 'skills', 'product', 'templates', 'design');
const REQS = '# Requirements\n\n## R1 Sign in\n\n- AC1.1 one\n';

// A made-up repo (example-app) inside an outer folder, the contract at docs/design.
function repo() {
  const outer = tempDir('onscope-product-design-');
  const root = join(outer, 'example-app');
  mkdirSync(join(root, '.git'), { recursive: true });
  cpSync(TEMPLATES, join(root, 'docs', 'design'), { recursive: true });
  return { outer, root };
}
const flows = (root) => {
  const r = spawnSync(process.execPath, [SCRIPT, 'check', '--dir', 'docs/design'], { cwd: root, encoding: 'utf8' });
  return JSON.parse(r.stdout).checks.find((c) => c.name === 'flows');
};

test('check --dir docs/design reads qa/requirements.md at the repo root', () => {
  const { root } = repo();
  mkdirSync(join(root, 'qa'));
  writeFileSync(join(root, 'qa', 'requirements.md'), REQS);
  const f = flows(root);
  assert.deepEqual(f.problems, ['Sign in: AC1.2 is not a live id in qa/requirements.md or qa/requirements/*.md']);
  assert.equal(realpathSync(f.requirements), realpathSync(join(root, 'qa', 'requirements.md')));
});

test('with no qa/requirements.md up to the repo root the flows check says the id check was skipped', () => {
  const { outer, root } = repo();
  // One above the repo root is another project's: never read.
  mkdirSync(join(outer, 'qa'));
  writeFileSync(join(outer, 'qa', 'requirements.md'), REQS);
  const f = flows(root);
  assert.equal(f.ok, true);
  assert.equal(f.requirements, undefined);
  assert.match(f.note, /^requirement ids not checked: no qa\/requirements\.md/);
});

// Review of #841: a contract folder that is the repo root, or a project with no .git of its own under a repo at HOME
// (dotfiles), must not take another project's qa/requirements.md from above it.
const flowsAt = (cwd, dir, env = process.env) => {
  const r = spawnSync(process.execPath, [SCRIPT, 'check', '--dir', dir], { cwd, encoding: 'utf8', env });
  return JSON.parse(r.stdout).checks.find((c) => c.name === 'flows');
};

test('a contract folder that is the repo root never reads a qa/requirements.md above the repo', () => {
  const outer = tempDir('onscope-product-design-');
  const root = join(outer, 'example-app');
  mkdirSync(join(root, '.git'), { recursive: true });
  cpSync(TEMPLATES, root, { recursive: true });
  mkdirSync(join(outer, 'qa'));
  writeFileSync(join(outer, 'qa', 'requirements.md'), REQS);
  const f = flowsAt(root, '.');
  assert.equal(f.requirements, undefined);
  assert.match(f.note, /^requirement ids not checked/);
});

test('a project with no .git under a repo at HOME reads only the folder above its contract', () => {
  const home = tempDir('onscope-product-design-');
  mkdirSync(join(home, '.git'));
  const app = join(home, 'work', 'example-app');
  cpSync(TEMPLATES, join(app, 'design'), { recursive: true });
  mkdirSync(join(home, 'work', 'qa'));
  writeFileSync(join(home, 'work', 'qa', 'requirements.md'), REQS);
  const f = flowsAt(app, 'design', { ...process.env, HOME: home });
  assert.equal(f.requirements, undefined);
});

// #852 item 6: reversing the walk (root first) passed every test above. With qa/requirements.md both in docs/ (right
// above docs/design) and at the repo root, the nearest one is read: its ids decide the check.
test('the nearest qa/requirements.md above the contract folder wins over the repo root one', () => {
  const { root } = repo();
  mkdirSync(join(root, 'qa'));
  writeFileSync(join(root, 'qa', 'requirements.md'), '# Requirements\n\n## R9 Other\n\n- AC9.1 other\n');
  mkdirSync(join(root, 'docs', 'qa'));
  writeFileSync(join(root, 'docs', 'qa', 'requirements.md'), REQS);
  const f = flows(root);
  assert.equal(realpathSync(f.requirements), realpathSync(join(root, 'docs', 'qa', 'requirements.md')));
  assert.deepEqual(f.problems, ['Sign in: AC1.2 is not a live id in qa/requirements.md or qa/requirements/*.md']);
});
