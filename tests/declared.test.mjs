// The owner's broker.json "judge" part (scripts/lib/declared.mjs): it only holds, so what is not valid is a throw, never
// an empty list.
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { test } from 'node:test';
import { declaredOf, ghWords, namesDeclared } from '../scripts/lib/declared.mjs';
import { tempDir } from './helpers.mjs';

const sha256 = 'a'.repeat(64);
const deploy = { repo: '/r', command: 'npm run ship', rollback: 'npm run back', health: 'https://a.example.com/', sha256 };
const spend = { repo: '/r', command: 'npm run film', maxUsd: 2.5, sha256 };
const merge = { repo: '/r', deploys: 'push to main', rollback: 'revert', health: 'https://a.example.com/', sha256 };
const wrapper = { path: '/x/gh-as', sha256 };

test('a declaration is read whole, and nothing declared is nothing held', () => {
  for (const cfg of [undefined, {}, { judge: null }, { judge: {} }]) assert.deepEqual(declaredOf(cfg), { deploys: [], spends: [], hosts: [], ghWrapper: undefined });
  const judge = { model: 'm', second: 'n', timeoutSeconds: 30, hosts: ['hooks.example.com:8443'], ghWrapper: { ...wrapper, files: [wrapper] }, deploys: [{ ...deploy, tests: 'npm test', files: ['scripts'] }], spends: [spend], merges: [{ ...merge, checks: ['build'], waitSeconds: 0, watchSeconds: 30, owner: ['a/**'], files: [], additive: { how: 'x', up: ['db/*.sql'] } }] };
  assert.deepEqual(declaredOf({ judge }), { deploys: judge.deploys, spends: judge.spends, hosts: judge.hosts, ghWrapper: judge.ghWrapper });
});

test('one bad key or value is a throw that names the part', () => {
  const bad = (judge, part) => assert.throws(() => declaredOf({ judge }), new RegExp(`broker\\.json judge${part} is not valid`), JSON.stringify(judge));
  for (const v of ['x', 5, []]) bad(v, '');
  for (const [k, ok, odd] of [
    ['deploys', deploy, [{ extra: 1 }, { repo: 'r' }, { rollback: undefined }, { command: 'npm run x; ls' }, { command: 'npm run x *' }, { health: 'ftp://x' }, { rollback: deploy.command }, { sha256: 'x' }, { files: ['../x'] }, { health: 'npm run ship' }]],
    ['spends', spend, [{ extra: 1 }, { maxUsd: 0 }, { maxUsd: '-1' }, { maxUsd: undefined }, { command: '' }]],
    ['merges', merge, [{ extra: 1 }, { deploys: '' }, { rollback: 'vercel rollback' }, { checks: 'build' }, { watchSeconds: 29 }, { additive: { how: 'x', up: [] } }]],
  ]) {
    for (const o of odd) bad({ [k]: [{ ...ok, ...o }] }, `\\.${k}`);
    for (const list of [{}, 'x', null, [null], [ok, ok]]) bad({ [k]: list }, `\\.${k}`);
  }
  bad({ model: 7 }, '\\.model');
  bad({ timeoutSeconds: 1 }, '\\.timeoutSeconds');
  bad({ hosts: ['https://x'] }, '\\.hosts');
  for (const w of [null, 'x', { path: wrapper.path }, { ...wrapper, path: 'gh-as' }, { ...wrapper, path: '/x/../gh-as' }, { ...wrapper, path: '/x/$H' }, { ...wrapper, file: [] }, { ...wrapper, files: ['x'] }]) bad({ ghWrapper: w }, '\\.ghWrapper');
  const repo = tempDir();
  mkdirSync(join(repo, 'scripts'));
  bad({ spends: [{ ...spend, repo, files: ['scripts'] }] }, '\\.spends'); // a spend names each file, never a folder
});

test('a kubectl command takes a path inside the repo, in any spelling, and none of the whole repo or out of it', () => {
  const takes = (command) => {
    try {
      return Boolean(declaredOf({ judge: { deploys: [{ ...deploy, command }] } }));
    } catch {
      return false;
    }
  };
  for (const p of ['k8s/app.yaml', './k8s', 'a/../b', 'a..b', 'a,b', '..a']) assert.ok(takes(`kubectl apply -f ${p}`), p);
  for (const p of ['.', './', './.', './/', '..', '../a', 'a/../..', '/etc/x', 'a,/etc/x', '--x=..', '-fk8s']) assert.ok(!takes(`kubectl apply -f ${p}`), p);
});

test('a call names a declared command, its npm script or a listed file in any spelling a reader sees, and no look-alike', () => {
  const repo = tempDir();
  mkdirSync(join(repo, 'ship'));
  const d = { deploys: [{ ...deploy, repo, command: 'npm run go-live', files: ['ship', 'scripts/release.mjs'] }], spends: [] };
  const names = (command, o = {}) => namesDeclared({ tool_name: 'Bash', tool_input: { command }, cwd: repo, ...o }, d);
  for (const c of ['npm run go-live', 'pnpm go-live', 'NPM RUN GO-LIVE', 'cat scripts/release.mjs', 'node "scripts/rel"ease.mjs', 'node scripts/release', 'node ship/x.mjs']) assert.ok(names(c), c);
  assert.ok(names('node x.mjs', { cwd: join(repo, 'ship') }));
  assert.ok(names('npm run go-live', { tool_name: 'Monitor' }));
  for (const c of ['npm run go-lively', 'node scripts/releases.mjs', 'echo go-live', 'ls ship', 'git commit -m "release notes"', '']) assert.ok(!names(c), c);
  assert.ok(!names('npm run go-live', { tool_name: 'Write' }));
});

test('#1253: the declared gh wrapper reads as gh by its path or behind a shell, any other line as it is', () => {
  const home = { path: join(homedir(), 'bin/gh-as') };
  const gh = ['gh', 'pr', 'merge', '7'];
  for (const [w, words] of [[wrapper, ['/x/gh-as', 'pr', 'merge', '7']], [wrapper, ['bash', '/x/gh-as', 'pr', 'merge', '7']], [wrapper, ['/bin/sh', '-x', '/x/./gh-as', 'pr', 'merge', '7']], [home, ['bash', '~/bin/gh-as', 'pr', 'merge', '7']], [home, ['$HOME/bin/gh-as', 'pr', 'merge', '7']]]) assert.deepEqual(ghWords(words, w), gh, words.join(' '));
  for (const words of [['cat', '/x/gh-as', 'pr'], ['bash', '/x/gh-as2', 'pr'], ['gh', 'pr', 'view']]) assert.equal(ghWords(words, wrapper), words);
  const same = ['bash', '/x/gh-as', 'pr'];
  assert.equal(ghWords(same, undefined), same);
});
