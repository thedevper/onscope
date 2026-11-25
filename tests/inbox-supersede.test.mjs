// #628: a pane answer is an inbox line naming its questions; a later answer to the same questions supersedes the
// earlier one while it is unread, so the worker reads only the newest.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { inboxFile, messages, send, take, unread } from '../scripts/lib/inbox.mjs';
import { answerLine, answerNudge, paneAnswers, PANE_FROM, readLine } from '../mods/lib/pane-delivery.mjs';

const Q = 'api-x\npush feat/x?';
const answer = (D, id, text, question = [Q], at = Date.now()) => {
  mkdirSync(join(D, 'inbox'), { recursive: true });
  appendFileSync(inboxFile(D, 'api-x'), answerLine({ id, at, text, question }));
};

test('a later pane answer to the same question supersedes the unread one: the worker reads only the newest', () => {
  const D = tempDir();
  answer(D, 'm-1-aaaaaa', 'push');
  answer(D, 'm-2-bbbbbb', 'stop');
  assert.deepEqual(unread(D, 'api-x').map((m) => m.text), ['stop']);
  assert.deepEqual(take(D, 'api-x').map((m) => m.text), ['stop']);
  assert.deepEqual(unread(D, 'api-x'), []);
  const all = messages(D, 'api-x');
  assert.equal(all[0].supersededBy, 'm-2-bbbbbb');
  assert.equal(all[0].read, null, 'the superseded answer is never marked read: it was not handed over');
});

test('an answer read before the newer one stays read; the newer one is then read as well', () => {
  const D = tempDir();
  answer(D, 'm-1-aaaaaa', 'push');
  assert.deepEqual(take(D, 'api-x').map((m) => m.text), ['push']);
  answer(D, 'm-2-bbbbbb', 'stop');
  assert.deepEqual(take(D, 'api-x').map((m) => m.text), ['stop']);
  const panes = paneAnswers(readFileSync(inboxFile(D, 'api-x'), 'utf8'));
  assert.deepEqual(panes.map((p) => [p.text, Boolean(p.read)]), [['push', true], ['stop', true]]);
});

test('an answer to other questions, a part of a set, or from another sender supersedes nothing', () => {
  const D = tempDir();
  answer(D, 'm-1-aaaaaa', '1. push ;; 2. tag', [Q, 'api-x\ntag v1?']);
  answer(D, 'm-2-bbbbbb', 'stop', [Q]); // answers only one of the two
  answer(D, 'm-3-cccccc', 'yes', ['api-x\nother?']);
  send(D, 'api-x', { from: 'onscope-master', text: 'rebase first' });
  appendFileSync(inboxFile(D, 'api-x'), `${JSON.stringify({ id: 'm-4-dddddd', at: new Date().toISOString(), from: 'onscope-master', text: 'no', question: [Q] })}\n`);
  assert.deepEqual(unread(D, 'api-x').map((m) => m.text), ['1. push ;; 2. tag', 'stop', 'yes', 'rebase first', 'no']);
});

test('the pane read mark and the nudge: a withdrawn answer is not handed over, a nudged one names its id', () => {
  const D = tempDir();
  answer(D, 'm-1-aaaaaa', 'push');
  appendFileSync(inboxFile(D, 'api-x'), readLine({ id: 'm-1-aaaaaa', at: Date.now() }));
  assert.deepEqual(unread(D, 'api-x'), []);
  const n = answerNudge('node /d/bin/worker.mjs', 'api-x', 'm-2-bbbbbb');
  assert.match(n, /message m-2-bbbbbb in your inbox: read it now with node \/d\/bin\/worker\.mjs --inbox api-x/);
  assert.equal(PANE_FROM, 'master-pane');
});

test('a torn last line before a pane answer loses neither', () => {
  const D = tempDir();
  send(D, 'api-x', { from: 'onscope-master', text: 'first' });
  appendFileSync(inboxFile(D, 'api-x'), '{"id":"m-9-ffffff","at":"x","fr');
  answer(D, 'm-1-aaaaaa', 'push');
  assert.deepEqual(unread(D, 'api-x').map((m) => m.text), ['first', 'push']);
});
