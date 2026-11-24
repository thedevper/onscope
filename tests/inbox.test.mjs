import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { batchText, inboxFile, MASTER_BOX, messages, send, take, unread } from '../scripts/lib/inbox.mjs';

test('a message waits unread until a take marks it, and the next take gets only newer ones', () => {
  const D = tempDir();
  const a = send(D, 'refund', { from: 'onscope-master', text: 'rebase on main' });
  assert.match(a.id, /^m-\d{13}-[0-9a-f]{6}$/);
  assert.deepEqual(unread(D, 'refund').map((m) => m.text), ['rebase on main']);
  assert.deepEqual(take(D, 'refund', { session: 's-1' }).map((m) => m.id), [a.id]);
  assert.deepEqual(unread(D, 'refund'), []);
  const b = send(D, 'refund', { from: 'onscope-master', text: 'then npm test' });
  assert.deepEqual(take(D, 'refund').map((m) => m.id), [b.id]);
  assert.deepEqual(take(D, 'refund'), []);
  const rows = readFileSync(inboxFile(D, 'refund'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.read ?? r.id), [a.id, a.id, b.id, b.id], 'nothing is rewritten: a read line follows each message');
  assert.equal(rows[1].session, 's-1');
});

test('a torn last line is skipped, and the next message still lands on its own line', () => {
  const D = tempDir();
  send(D, MASTER_BOX, { from: 'refund', text: 'PR open' });
  appendFileSync(inboxFile(D, MASTER_BOX), '{"id":"m-2-bbbbbb","at":"2026-11-24T10:00:00Z","fr');
  send(D, MASTER_BOX, { from: 'refund', text: 'second' });
  assert.deepEqual(messages(D, MASTER_BOX).map((m) => m.text), ['PR open', 'second']);
});

test('the master inbox is its own file, so a worker named master cannot read it', () => {
  const D = tempDir();
  assert.equal(inboxFile(D, MASTER_BOX), join(D, 'inbox', '.master.jsonl'));
  for (const bad of ['../x', '.hidden', 'a/b', '', 'a..b']) assert.throws(() => inboxFile(D, bad), /no worker name/);
  assert.throws(() => send(D, 'refund', { from: 'x', text: '  ' }), /needs words/);
});

test('a batch prints each message with its id and sender, or says none waits', () => {
  assert.equal(batchText([], 'refund'), "nothing unread in refund's inbox\n");
  assert.equal(batchText([], MASTER_BOX), "nothing unread in the master's inbox\n");
  const text = batchText([{ id: 'm-1-aaaaaa', at: 'T', from: 'refund', text: 'done\n', note: 'a note' }], MASTER_BOX);
  assert.equal(text, '1 unread message, now marked read:\n--- m-1-aaaaaa from refund at T (a note)\ndone\n--- end\n');
});

test('a take delivers the batch before marking it: a delivery that throws leaves every message unread', () => {
  const D = tempDir();
  const a = send(D, 'refund', { from: 'onscope-master', text: 'go' });
  assert.throws(() => take(D, 'refund', { deliver: () => { throw new Error('EPIPE'); } }), /EPIPE/);
  assert.deepEqual(unread(D, 'refund').map((m) => m.id), [a.id], 'the session died before the batch was out: it stays unread');
  let during;
  assert.deepEqual(take(D, 'refund', { deliver: (b) => { during = [b.map((m) => m.id), unread(D, 'refund').length]; } }).map((m) => m.id), [a.id]);
  assert.deepEqual(during, [[a.id], 1], 'delivered while still unread');
  assert.deepEqual(unread(D, 'refund'), []);
});

test('a message written twice with one id is one message, and its first read line is its read time', () => {
  const D = tempDir();
  mkdirSync(join(D, 'inbox'));
  const row = (x) => `${JSON.stringify(x)}\n`;
  writeFileSync(inboxFile(D, 'refund'), [
    row({ id: 'm-1-aaaaaa', at: '2026-11-24T10:00:00Z', from: 'onscope-master', text: 'first' }),
    row({ id: 'm-1-aaaaaa', at: '2026-11-24T10:00:01Z', from: 'onscope-master', text: 'again' }),
    row({ read: 'm-1-aaaaaa', at: '2026-11-24T10:05:00Z' }),
    row({ read: 'm-1-aaaaaa', at: '2026-11-24T10:09:00Z' }),
  ].join(''));
  assert.deepEqual(messages(D, 'refund').map((m) => [m.text, m.read]), [['first', '2026-11-24T10:05:00Z']]);
});
