// --pr, --pending, --starts, --jobs and --ready say when they were read, so a session that holds an older handoff note
// follows the read and not the note.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { realTree, run, setup, start } from './lib/worker-fixture.mjs';

// The line as printed in zone `TZ`, its time no older than `from` and no newer than now (it holds whole minutes).
const underLine = (s, args, TZ, offset) => {
  const from = Math.floor(Date.now() / 60_000) * 60_000;
  const r = run(s, args, { TZ });
  assert.equal(r.code, 0, `${args[0]}: ${r.stderr}`);
  const [, day, time, off, rest] = /^read at (\d{4}-\d\d-\d\d) (\d\d:\d\d) ([+-]\d\d:\d\d), later than any handoff or note written before that time\n([^]*)$/.exec(r.stdout) ?? assert.fail(`${args[0]}: ${r.stdout}`);
  assert.equal(off, offset, args[0]);
  const at = Date.parse(`${day}T${time}:00${off}`);
  assert.ok(at >= from && at <= Date.now(), `${args[0]}: ${r.stdout}`);
  assert.doesNotMatch(rest, /^read at /m, `${args[0]} says it once`);
  return rest;
};

test('an empty answer says when it was read, in the local time with its UTC offset', () => {
  const s = setup();
  const none = { '--pending': "nothing waits on the owner's approval\n", '--starts': 'no start waits\n', '--jobs': 'no open job\n', '--ready': 'nothing is held for production\n' };
  for (const [cmd, text] of Object.entries(none)) assert.equal(underLine(s, [cmd], 'Asia/Kolkata', '+05:30'), text);
  for (const [TZ, offset] of [['Etc/GMT+3', '-03:00'], ['UTC', '+00:00']]) assert.equal(underLine(s, ['--pending'], TZ, offset), none['--pending']);
});

test('--pr says it too, over a read that failed', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  realTree(s);
  assert.match(underLine(s, ['--pr', 'refund'], 'Asia/Kolkata', '+05:30'), /^PR of refund: READ FAILED: /);
});
