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

// The body of `[async] function <name>(`, by brace matching from its first `{` after the signature.
function body(src, name) {
  const at = src.search(new RegExp(`(^|\\n)(async )?function ${name}\\(`));
  assert.ok(at >= 0, `${name} not found`);
  const open = src.indexOf('{', src.indexOf(')', at));
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === '{') depth++;
    if (src[k] === '}' && --depth === 0) return src.slice(open, k + 1);
  }
  throw new Error(`unbalanced ${name}`);
}

// Lines that call `name`, with // comments cut off first (a comment may name the function).
const calls = (src, name) => src.split('\n').map((l) => l.replace(/\s\/\/ .*$/, '')).filter((l) => l.includes(`${name}(`) && !l.includes(`function ${name}(`) && !l.trimStart().startsWith('//'));

test('master pane lint: one file write, one no-clobber link and one temp removal, all inside decide()', () => {
  assert.equal((SRC.match(/\$\.fs\.write\(/g) ?? []).length, 1);
  // link(2), not ln: ln given a directory as the target exits 0 with the link inside it.
  assert.equal((SRC.match(/'\/bin\/link'/g) ?? []).length, 1);
  assert.doesNotMatch(SRC, /'\/bin\/ln'/);
  assert.equal((SRC.match(/'\/bin\/rm'/g) ?? []).length, 1);
  assert.doesNotMatch(SRC, /'\/bin\/mv'|'-f', tmp, target/);
  const decide = body(SRC, 'decide');
  assert.match(decide, /\$\.fs\.write\(tmp, text\)/);
  assert.match(decide, /\['\/bin\/link', tmp, target\]/);
  assert.match(decide, /\['\/bin\/rm', '-f', tmp\]/);
  for (const lib of [LIB, SCOPE]) assert.doesNotMatch(lib, /\$\.fs\.write|\$\.process|\.decision/);
});

test('master pane lint: decide() and pressAllow() are reached only from a Button onPress', () => {
  const decideCalls = calls(SRC, 'decide');
  assert.ok(decideCalls.length >= 2);
  for (const l of decideCalls) assert.ok(/(onPress=\{|, )onPress\(\$, \(\) => decide\(/.test(l) || /^\s*await decide\(\$, stem, `allow \$\{nonce\}`\)$/.test(l), l);
  // The one plain call is pressAllow's last line; pressAllow itself is called only from onPress.
  assert.match(body(SRC, 'pressAllow'), /await decide\(\$, stem, `allow \$\{nonce\}`\)/);
  const allowCalls = calls(SRC, 'pressAllow');
  assert.ok(allowCalls.length >= 1);
  for (const l of allowCalls) assert.match(l, /(onPress=\{|, )onPress\(\$, \(\) => pressAllow\(/, l);
});

test('master pane lint: the timer, the hooks and the command never reach the writer', () => {
  // onPress runs only the work a Button handed it (a queued Deny is that Button's own closure).
  for (const name of ['tick', 'tickNow', 'quotaToastsNow', 'snapshot', 'readCards', 'readWorkers', 'readAgents', 'masterData', 'onPress']) {
    const b = body(SRC, name);
    assert.doesNotMatch(b, /decide\(|pressAllow\(|\$\.fs\.write|'\/bin\/link'/, name);
  }
  const hooks = SRC.slice(SRC.indexOf('export const register'));
  const outsideRender = hooks.slice(0, hooks.indexOf("on('ui.render'"));
  assert.doesNotMatch(outsideRender, /decide\(|pressAllow\(|\$\.fs\.write/);
});

test('master pane lint: the mod gives the model no tool, agent or model call, and never submits a prompt', () => {
  // One exception (owner 2026-11-03): suggestMerges asks haiku which questions are one decision; it only
  // suggests, and nothing is joined without the owner's press.
  assert.equal((SRC.match(/\$\.model\.complete\(/g) ?? []).length, 1);
  assert.match(body(SRC, 'suggestMerges'), /\$\.model\.complete\(/);
  for (const src of [SRC.replace('$.model.complete(', ''), LIB, SCOPE]) assert.doesNotMatch(src, /\$\.(tool|agent|model)\b|\$\.prompt\.(?!fill\(|read\(\))|\$\.command\.run\(/);
  // One send across sessions (owner 2026-11-06): peerSend, an answer to a busy background worker, never an approval
  // (a peer's word never carries one: sendAnswer sends it only when the answer holds no approval). Any other answer is
  // typed, or woken, in the worker's own session.
  assert.equal((SRC.match(/\$\.session\.send\(/g) ?? []).length, 1);
  assert.match(body(SRC, 'peerSend'), /\$\.session\.send\(/);
  assert.equal((SRC.match(/\bpeerSend\(/g) ?? []).length, 2); // its definition and the one call, in sendAnswer
  assert.match(body(SRC, 'sendAnswer'), /&& !approval &&[\s\S]*peerSend\(/);
  for (const src of [LIB, SCOPE]) assert.doesNotMatch(src, /\$\.session\./);
  for (const src of [LIB, SCOPE]) assert.doesNotMatch(src, /\$\.prompt\./);
});

test('master pane lint: a question answer is sent or filled only from a press', () => {
  // answer() fills from a press; clearSent() only empties the box of the @worker line it just sent.
  assert.equal((SRC.match(/\$\.prompt\.fill\(/g) ?? []).length, 2);
  assert.equal((SRC.match(/\$\.prompt\.read\(/g) ?? []).length, 2);
  assert.match(body(SRC, 'answer'), /\$\.prompt\.read\(\)[\s\S]*\$\.prompt\.fill\(/);
  assert.match(body(SRC, 'clearSent'), /\$\.prompt\.fill\(\{ text: '', mode: 'replace' \}\)/);
  // otherIn (อื่นๆ) runs only from a press and then opens the worker's session itself.
  const other = body(SRC, 'otherIn');
  for (const name of ['answerIn', 'resend', 'openSession', 'otherIn']) {
    const lines = calls(SRC, name).filter((l) => name !== 'openSession' || !other.includes(l.trim()));
    assert.ok(lines.length >= 1, name);
    for (const l of lines) assert.match(l, new RegExp(`(onPress=\\{|, |=> )onPress\\(\\$, \\(\\) => ${name}\\(`), l);
    assert.doesNotMatch(body(SRC, name), /decide\(|pressAllow\(|\$\.fs\.write/, name);
  }
  // answer() runs only from a press: directly, or from otherIn (อื่นๆ on a background worker, which has no prompt box
  // of its own), which the loop above holds to presses only.
  for (const l of calls(SRC, 'answer')) assert.ok(/(onPress=\{|, )onPress\(\$, \(\) => answer\(/.test(l) || (other.includes(l.trim()) && /^\s*await answer\(\$, `@\$\{q\.worker\} \$\{line\}`\)$/.test(l)), l);
});

// A press reaches its work through onPress, given to a Button directly or through chip() (the Mix
// design's framed button), which passes it on as the Button's onPress.
// A gating hook needs its own failure path (claude plugin validate flags one without .catch). The
// test kit's mocks cannot make the mod's code throw (a throwing or malformed mock answer is skipped
// for the engine's default), so this is checked in the source.
test('master pane lint: the session.receive hook falls back to next(e) when it throws', () => {
  const at = SRC.indexOf("on('session.receive'");
  assert.ok(at >= 0);
  const reg = SRC.slice(at, SRC.indexOf('\n', at));
  assert.match(reg, /on\('session\.receive', \(\$, e, next\) => takeStatus\(\$, e, next\)\)\.catch\(\(\$, e, next\) => next\(e\)\)$/);
});
