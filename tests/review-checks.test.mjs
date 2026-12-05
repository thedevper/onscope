// #821: the review's read of a worker's PR body Checks block (skills/review/scripts/checks-head.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, tempDir } from './helpers.mjs';
import { blockHead, verdict } from '../skills/review/scripts/checks-head.mjs';

const HEAD = 'abc1234def5678abc1234def5678abc1234def56';
const body = (h) => `## What\n\ntext Head \`0000000\` outside the block\n\n### Checks\nHead \`${h}\` (tree \`1111111\`), printed by \`worker.mjs --checks\`.\n\n- \`npm test\` exit 0: 3 pass, 0 fail, 0 skipped.\n`;

test('the block head is read only under ### Checks', () => {
  assert.equal(blockHead(body('abc1234')), 'abc1234');
  assert.equal(blockHead('Head `abc1234` with no block'), null);
  assert.equal(blockHead('### Checks\nno head line'), null);
  assert.equal(blockHead(null), null);
});

test('a block on the PR head passes; an old head or no block is a truthful-report finding', () => {
  assert.match(verdict(body('abc1234'), HEAD), /names the PR head abc1234/);
  assert.match(verdict(body('9999999'), HEAD), /stale: the Checks block names 9999999, the PR head is abc1234/);
  assert.match(verdict('## What\n\n1881 tests pass', HEAD), /no Checks block/);
  assert.doesNotMatch(verdict(body('abc1234'), HEAD), /exited non-zero|truthful-report/);
});

test('a block on the PR head with no run, or with a red run, is not a clean pass', () => {
  const none = '### Checks\nHead `abc1234` (tree `1111111`).\n\n- No check recorded on this tree: run it.\n';
  assert.match(verdict(none, HEAD), /no check ran on it.*truthful-report/);
  assert.match(verdict(body('abc1234').replace('exit 0', 'exit 1'), HEAD), /exited non-zero/);
  assert.match(verdict('### Checks\nHead `abc1234` (tree `1111111`).\n\n', HEAD), /lists no check run.*truthful-report/);
  const label = body('abc1234') + '- Mutation probe: 1 mutants, 1 killed, 0 survived; label: No check recorded on this tree.\n';
  assert.doesNotMatch(verdict(label, HEAD), /no check ran/, 'the words inside another line are no empty block');
});

test('a red run printed over two lines still reads as red, beside a green one or alone', () => {
  const two = '- `node -e a\nb` exit 1: no test totals in its output.\n';
  assert.match(verdict(body('abc1234') + two, HEAD), /exited non-zero/);
  assert.match(verdict('### Checks\nHead `abc1234` (tree `1111111`).\n\n' + two, HEAD), /exited non-zero/);
  assert.match(verdict(body('abc1234').replace('exit 0', 'exit 10'), HEAD), /exited non-zero/);
  assert.equal(verdict(body('abc1234').replace('exit 0', 'exit 0'), HEAD), 'checks: the Checks block names the PR head abc1234');
});

test('the head must start the PR head, and must be the line right under the heading', () => {
  assert.match(verdict(body('def5678'), HEAD), /stale/, 'a head found inside the PR head, not at its start');
  assert.equal(blockHead('### Checks\nsome text\n\n## Later\nHead `abc1234`'), null);
});

test('checks-head.mjs run through a link answers, and a PR gh cannot read exits 2', () => {
  const home = tempDir('onscope-checkshead-');
  const link = join(home, 'checks-head.mjs');
  symlinkSync(join(ROOT, 'skills/review/scripts/checks-head.mjs'), link);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "could not resolve to a PullRequest" >&2\nexit 1\n', { mode: 0o755 });
  const r = spawnSync(process.execPath, [link, '12'], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /checks-head: gh pr view 12: could not resolve/);
  const u = spawnSync(process.execPath, [link, '--repo', 'x'], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  assert.equal(u.status, 2);
  assert.match(u.stderr, /usage/);
});

// #898: a body pasted with CRLF line ends, and the block's end at the next heading.
test('a CRLF body reads as the same block; a later section is no part of it', () => {
  const crlf = (t) => t.replace(/\n/g, '\r\n');
  assert.equal(blockHead(crlf(body('abc1234'))), 'abc1234');
  assert.equal(verdict(crlf(body('abc1234')), HEAD), 'checks: the Checks block names the PR head abc1234');
  assert.match(verdict(crlf('### Checks\nHead `abc1234` (tree `1111111`).\n\n- No check recorded on this tree: run it.\n'), HEAD), /no check ran on it/);
  const later = body('abc1234') + '\n## Notes\n- `npm test` exit 1 on an older head.\n';
  for (const b of [later, crlf(later)]) assert.equal(verdict(b, HEAD), 'checks: the Checks block names the PR head abc1234', 'a red run under the next heading is not the block\'s');
  // #915 4: a block that lists no run is not filled by a typed run under the next heading (each fails without the cut)
  for (const nl of ['\n', '\r\n']) {
    const none = `### Checks${nl}Head \`abc1234\` (tree \`1111111\`).${nl}${nl}### Typed${nl}- \`npm test\` exit 0: 1881 pass.${nl}`;
    assert.match(verdict(none, HEAD), /lists no check run/, 'a typed run under the next heading does not fill an empty block');
  }
  assert.match(verdict('### Checks\nHead `abc1234` (tree `1111111`).\n\n- `npm test` exit 0.\n#hashtag, no heading\n- `lint` exit 1.\n', HEAD), /exited non-zero/, 'a # with no space opens no heading');
});
