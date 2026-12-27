// scripts/lib/own-texts.mjs: the one list of what onscope itself puts into a worker's session as a typed prompt (#1316).
// A text missing there reads as the owner's own words and takes back a yes they never took back.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import * as T from '../scripts/lib/own-texts.mjs';
import { ROOT } from './helpers.mjs';

const CMD = 'node /Users/a b/.claude/onscope/bin/worker.mjs';
const NUDGES = [T.messageNudge('m-1-ab', 'onscope-master', `${CMD} --inbox refund`), T.reportNudge('onscope-master', `${CMD} --inbox refund`, `${CMD} --report refund "<report>"`, '10:02:03')];
const CALL = ['1700-42 (Bash: echo "(x)"; npm publish…)', 'which timed out while the owner was away'];
const TEXTS = {
  LIMIT_WAKE: [T.LIMIT_WAKE],
  OPEN_WAKE: [T.OPEN_WAKE],
  missedDenied: [T.missedDenied(...CALL), T.missedDenied(CALL[0], 'which was held for quiet hours')],
  missedAllowed: [T.missedAllowed(...CALL, 30, `${CMD} --missed-done refund 1700-42`)],
  missedAskAgain: [T.missedAskAgain(...CALL)],
  messageNudge: [NUDGES[0]],
  reportNudge: [NUDGES[1]],
  wakeWith: NUDGES.map((n) => T.wakeWith('onscope-master', n)),
  startWith: [T.startWith('/Users/a b/.claude/onscope/briefs/refund.md')],
  relayOf: [T.APPROVAL_FROM, T.DENIAL_FROM].map((f) => T.relayOf(f, '2026-12-24T01:02:03.004Z', 'a-1234abcd', `${CMD} --approved refund a-1234abcd`, 'push it?', 'push')),
};

test('each of onscope\'s own texts is known whole; its start, or it with more words, is the owner\'s', () => {
  const NOT_TEXTS = ['APPROVAL_FROM', 'DENIAL_FROM', 'PRESSED', 'isOrcaNotice', 'isOwnText', 'pressedMark'];
  assert.deepEqual(Object.keys(TEXTS).sort(), Object.keys(T).filter((k) => !NOT_TEXTS.includes(k)).sort(), 'a text with no sample here');
  for (const [name, texts] of Object.entries(TEXTS)) for (const t of texts) {
    assert.equal(T.isOwnText(t), true, `${name}: ${t}`);
    assert.equal(T.isOwnText(t.slice(0, -12)), false, `${name}, cut`);
    assert.equal(T.isOwnText(`stop. ${t}`), false, `${name}, after a stop`);
    // The relay ends in the owner's pick, words of any kind.
    if (name !== 'relayOf') assert.equal(T.isOwnText(`${t} stop`), false, `${name}, then a stop`);
  }
  for (const t of ['Your onscope master "m" is wrong, stop', 'Message from your onscope master "m" was wrong: stop', 'Read your onscope worker brief at /x.md and stop.', 'The owner allowed your call 1-2, but stop', `${T.APPROVAL_FROM}? no, stop`]) assert.equal(T.isOwnText(t), false, t);
});

// Every place in onscope's code that puts a text into a session, by the words it passes. A new one fails here until it is
// said below whose words it carries: onscope's own come from own-texts.mjs, the owner's are a press or a reply.
test('every sender puts in a text of the list, or the owner\'s own words', () => {
  const SINKS = { '.send(': 0, 'sendAnswer(': 3, 'stopAndWake(': 3, 'prompt.submit(': 0, 'startWith(': 0 };
  const KNOWN = {
    // onscope's own
    LIMIT_WAKE: 'own', OPEN_WAKE: 'own', 'said @answerMissed': 'own', 'text @wakeWorker': 'own', 'brief @promptFor': 'own',
    // the owner's press or reply; a cross-session message to a session (a peer's there, never a typed prompt)
    'said @answerOne': 'owner', 'said @deliverQueued': 'owner', 'body @forwardReply': 'owner', '{ text: rec.text, asUser: true } @takeAnswer': 'owner', '{ to: { sessionId: session }, text } @peerSend': 'peer',
    // passing on what a sender above gave
    'text @send': 'passed on', 'text @sendAnswer': 'passed on', 'text @answerMissed': 'passed on',
    'dataDir() @summarize': 'a line in the master\'s inbox, no session',
  };
  const files = ['mods', 'scripts', 'skills'].flatMap((d) => readdirSync(join(ROOT, d), { recursive: true }).map((f) => join(ROOT, d, String(f)))).filter((f) => /\.(?:mjs|tsx?)$/.test(f) && !/\.d\.m?ts$/.test(f));
  const found = new Map();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const [sink, nth] of Object.entries(SINKS)) for (let i = src.indexOf(sink); i >= 0; i = src.indexOf(sink, i + 1)) {
      const line = src.slice(src.lastIndexOf('\n', i) + 1, i);
      if (/\/\/|function $/.test(line) || (sink !== '.send(' && /[\w]$/.test(line))) continue;
      const args = [''];
      for (let j = i + sink.length, depth = 0; j < src.length && (depth || src[j] !== ')'); j++) {
        if ('([{'.includes(src[j])) depth++;
        if (')]}'.includes(src[j])) depth--;
        if (src[j] === ',' && !depth) args.push('');
        else args[args.length - 1] += src[j];
      }
      const fn = [...src.slice(0, i).matchAll(/^(?:export )?(?:async )?function (\w+)|^\s+(send): /gm)].at(-1);
      const arg = args[nth]?.trim();
      found.set(/^[A-Z_]+$/.test(arg) ? arg : `${arg} @${fn?.[1] ?? fn?.[2]}`, relative(ROOT, file));
    }
  }
  assert.deepEqual([...found].filter(([k]) => !KNOWN[k]), [], 'a sender not said here');
  assert.deepEqual(Object.keys(KNOWN).filter((k) => !found.has(k)), [], 'a sender that is gone');
  // One copy: no sender spells such a text out by itself.
  const starts = Object.values(TEXTS).flat().map((t) => t.slice(0, 24));
  const copies = files.filter((f) => !f.endsWith('own-texts.mjs')).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(?:\/\/|\*)|const m = \/|\/i?\.test\(/.test(l) && starts.some((s) => l.includes(s))).map((l) => `${relative(ROOT, f)}: ${l.trim().slice(0, 100)}`));
  assert.deepEqual(copies, []);
});
