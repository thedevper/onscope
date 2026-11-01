import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// Policy lint on the master pane's source, beside the behaviour tests in tests/mods/master-pane.test.tsx:
// the one decision writer is reached only from a Button's onPress, and the mod gives the model no
// way in (no tool, no agent, no prompt). Not a boundary: what stops the master model is the master
// sandbox and that the model has no way to press a Button (no `$.ui.press` exists for plugins).
const SRC = readFileSync(join(ROOT, 'mods', 'master-pane.tsx'), 'utf8');
const LIB = readFileSync(join(ROOT, 'mods', 'lib', 'requests.ts'), 'utf8');
const SCOPE = readFileSync(join(ROOT, 'mods', 'lib', 'scope.ts'), 'utf8');

// The body of `async function <name>(`, by brace matching from its first `{` after the signature.
function body(src, name) {
  const at = src.indexOf(`async function ${name}(`);
  assert.ok(at >= 0, `${name} not found`);
  const open = src.indexOf('{', src.indexOf(')', at));
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') depth++;
    if (src[k] === '}' && --depth === 0) return src.slice(open, k + 1);
  }
  throw new Error(`unbalanced ${name}`);
}

const calls = (src, name) => src.split('\n').filter((l) => l.includes(`${name}(`) && !l.includes(`function ${name}(`) && !l.trimStart().startsWith('//'));

test('master pane lint: one file write and one rename, both inside decide()', () => {
  assert.equal((SRC.match(/\$\.fs\.write\(/g) ?? []).length, 1);
  assert.equal((SRC.match(/'\/bin\/mv'/g) ?? []).length, 1);
  const decide = body(SRC, 'decide');
  assert.match(decide, /\$\.fs\.write\(tmp, text\)/);
  assert.match(decide, /\['\/bin\/mv', '-f', tmp, target\]/);
  for (const lib of [LIB, SCOPE]) assert.doesNotMatch(lib, /\$\.fs\.write|\$\.process|\.decision/);
});

test('master pane lint: decide() and pressAllow() are reached only from a Button onPress', () => {
  const decideCalls = calls(SRC, 'decide');
  assert.ok(decideCalls.length >= 2);
  for (const l of decideCalls) assert.ok(/onPress=\{onPress\(\$, \(\) => decide\(/.test(l) || /^\s*await decide\(\$, stem, `allow \$\{nonce\}`\)$/.test(l), l);
  // The one plain call is pressAllow's last line; pressAllow itself is called only from onPress.
  assert.match(body(SRC, 'pressAllow'), /await decide\(\$, stem, `allow \$\{nonce\}`\)/);
  const allowCalls = calls(SRC, 'pressAllow');
  assert.ok(allowCalls.length >= 1);
  for (const l of allowCalls) assert.match(l, /onPress=\{onPress\(\$, \(\) => pressAllow\(/, l);
});

test('master pane lint: the timer, the hooks and the command never reach the writer', () => {
  for (const name of ['tick', 'quotaToasts', 'snapshot', 'readCards', 'readWorkers', 'readAgents', 'masterData']) {
    const b = body(SRC, name);
    assert.doesNotMatch(b, /decide\(|pressAllow\(|\$\.fs\.write|\$\.process\.run\(\['\/bin\/mv'/, name);
  }
  const hooks = SRC.slice(SRC.indexOf('export const register'));
  const outsideRender = hooks.slice(0, hooks.indexOf("on('ui.render'"));
  assert.doesNotMatch(outsideRender, /decide\(|pressAllow\(|\$\.fs\.write/);
});

test('master pane lint: the mod gives the model no tool, agent or model call, and never submits a prompt', () => {
  for (const src of [SRC, LIB, SCOPE]) assert.doesNotMatch(src, /\$\.(tool|agent|model|session\.send)\b|\$\.prompt\.(?!fill\()|\$\.command\.run\(/);
  for (const src of [LIB, SCOPE]) assert.doesNotMatch(src, /\$\.prompt\./);
});

test('master pane lint: a question answer only fills the prompt box, and only from a press', () => {
  assert.equal((SRC.match(/\$\.prompt\.fill\(/g) ?? []).length, 1);
  assert.match(body(SRC, 'answer'), /\$\.prompt\.fill\(/);
  for (const name of ['answer', 'openSession']) {
    const lines = calls(SRC, name);
    assert.ok(lines.length >= 1, name);
    for (const l of lines) assert.match(l, new RegExp(`onPress=\\{onPress\\(\\$, \\(\\) => ${name}\\(`), l);
    assert.doesNotMatch(body(SRC, name), /decide\(|pressAllow\(|\$\.fs\.write/, name);
  }
});
