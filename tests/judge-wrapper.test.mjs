// #1253: the owner's declared gh wrapper (broker.json judge.ghWrapper) is read as gh while its files match their pins.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { configOf } from '../scripts/judge.mjs';
import { checkWrapper, unwrapped } from '../scripts/lib/judge-wrapper.mjs';
import { tempDir } from './helpers.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
function declared({ files } = {}) {
  const dir = tempDir();
  const path = join(dir, 'gh-as');
  writeFileSync(path, 'exec gh "$@"\n');
  return { dir, path, wrapper: checkWrapper({ path, sha256: sha('exec gh "$@"\n'), ...(files && { files }) }) };
}

test('#1253: only the exact call of the pinned wrapper is read as gh', () => {
  const { path, wrapper } = declared();
  assert.equal(unwrapped(bash(`bash ${path} pr comment 3 --body ok`), wrapper).tool_input.command, 'gh pr comment 3 --body ok');
  // What follows the path is read whole as gh's own line, so every gh rule still sees a second command.
  assert.equal(unwrapped(bash(`bash ${path} pr view 3; rm -rf x`), wrapper).tool_input.command, 'gh pr view 3; rm -rf x');
  for (const c of [`sh ${path} pr view 3`, `bash -x ${path} pr view 3`, `bash "${path}" pr view 3`, `bash  ${path} pr view 3`, `${path} pr view 3`, `bash ${path}2 pr view 3`, `bash ${path}`, `bash ${path};ls`, `bash /tmp/other ${path} pr view 3`,
    `cat ${path} x`, `X=1 bash ${path} pr view 3`, `cd /tmp && bash ${path} pr view 3`, `true\nbash ${path} pr view 3`, `bash ${path.replace(/gh-as$/, './gh-as')} pr view 3`]) {
    const input = bash(c);
    assert.equal(unwrapped(input, wrapper), input, c);
  }
  const other = { tool_name: 'Monitor', tool_input: { command: `bash ${path} pr view 3` } };
  assert.equal(unwrapped(other, wrapper), other);
  assert.equal(unwrapped(other, undefined), other);
  const home = { path: join(homedir(), 'no-such-wrapper'), sha256: sha(''), files: [] };
  const tilde = bash('bash ~/no-such-wrapper pr view 3');
  assert.equal(unwrapped(tilde, home), tilde, 'a wrapper that is not there');
});

test('#1253: a changed wrapper, or a changed file listed with it, is no wrapper; a file not listed is not covered', () => {
  const { dir, path } = declared();
  const accounts = join(dir, 'accounts.md');
  writeFileSync(accounts, 'a\n');
  const alone = checkWrapper({ path, sha256: sha('exec gh "$@"\n') });
  const both = checkWrapper({ ...alone, files: [{ path: accounts, sha256: sha('a\n') }] });
  const call = bash(`bash ${path} pr view 3`);
  assert.notEqual(unwrapped(call, both), call);
  writeFileSync(accounts, 'b\n');
  assert.equal(unwrapped(call, both), call);
  assert.notEqual(unwrapped(call, alone), call, 'the pin covers the wrapper alone unless files lists more');
  writeFileSync(path, 'curl x\n');
  assert.equal(unwrapped(call, alone), call);
});

test('#1253: a declaration that cannot be read stops the judge', () => {
  const ok = { path: '/x/gh-as', sha256: sha('x') };
  assert.deepEqual(configOf({ judge: { ghWrapper: ok } }).ghWrapper, { ...ok, files: [] });
  assert.equal(configOf({ judge: {} }).ghWrapper, undefined);
  for (const w of [null, 'x', [], {}, { path: ok.path }, { ...ok, path: 'gh-as' }, { ...ok, path: '~/gh-as' }, { ...ok, path: '/x/../gh-as' }, { ...ok, path: '/x/a b' }, { ...ok, path: '/x/$H' }, { ...ok, sha256: 'x' }, { ...ok, file: [] }, { ...ok, files: {} }, { ...ok, files: ['x'] }, { ...ok, files: [{ ...ok, x: 1 }] }])
    assert.throws(() => configOf({ judge: { ghWrapper: w } }), /ghWrapper/, JSON.stringify(w));
});
