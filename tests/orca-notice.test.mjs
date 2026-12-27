// #1409: Orca types a fixed notice into a session's terminal when mail waits. Claude Code writes it as the owner's typing
// (origin human, promptSource typed), so onscope read it as the owner's newest message. It is nobody's message.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isOrcaNotice } from '../scripts/lib/own-texts.mjs';
import { orderProof, ownerProof, ownersLast, paneProof, releaseOrder, saidByOwner, stopAfter } from '../skills/master/scripts/lib/approve.mjs';
import { recordMissed } from '../scripts/missed.mjs';
import { contextOf, run, tempDir } from './helpers.mjs';
import { MASTERS, REGISTRY, TYPED, arm, arrives, confirmLine, press, sandbox, say, setAs, transcript } from './lib/safety-helpers.mjs';

const TERM = '--terminal term_0a1b2c3d-1111-4222-8333-444455556666';
const HEX = 'term_0a1b2c3d11114222833344445555666f'; // a remote terminal's handle: 32 hex, no dashes
const plain = (n, words, cli = 'orca', box = '') => `\nYou have ${n} orchestration ${words}. Run \`${cli} orchestration check${box} ${TERM}\`.`;
const check = `orca orchestration check --run run_0123456789ab ${TERM}`;
const again = (first, ack = first, last = first, id = 'delivery_0123456789ab') => `\nYou have 1 new orchestration message after delivery delivery_0123456789ab, which you have not acknowledged. If you no longer have it, run \`${first}\` to see it again; once it is handled, run \`${ack} --ack ${id}\`, then \`${last}\` for the new mail.`;
// The wordings Orca 1.4.322 types into a terminal; the first is a real transcript's, its id changed.
const NOTICES = [
  plain(1, 'message'),
  plain(12, 'messages'),
  plain(1, 'message', 'orca-ide'),
  plain(1, 'message', 'orca-dev'),
  plain(2, 'messages', 'orca', ' --run run_0123456789ab'),
  plain(2, 'messages', 'orca', ' --dispatch ctx_0123456789ab'),
  again(check),
  plain(1, 'message').replace(TERM, `--terminal ${HEX}`),
  again(check.replace(TERM, `--terminal ${HEX}`)),
];
const N = NOTICES[0];
const A = again(check);
const other = check.replace('run_0', 'run_1');
// Not the notice: today's meaning stays.
const NOT = [`${N} stop`, `stop ${N.trim()}`, `yes\n${N}`, `${N}${N}`, N.replace('You have', 'You now have'), N.replace('Run', 'Do not run'), N.replace(TERM, ''), N.replace(TERM, `${TERM}; rm x`), N.replace('1 ', 'no '), N.trim().slice(0, -1),
  `${A} stop`, `stop ${A.trim()}`, `yes\n${A}`, `${A}${A}`, `${N}${A}`, `${A}${N}`, A.trim().slice(0, -1), A.replace('have not', 'have'), again(check, other), again(check, check, other), again(other, check, check), again(check, check, check, 'delivery_ffffffffffff'),
  // A handle of any other shape.
  ...['term_stop', 'term_', HEX.slice(0, -1), `${HEX}0`, HEX.toUpperCase().replace('TERM', 'term'), HEX.replace('0a', 'zz'), 'term_0a1b2c3d-11114222-8333-444455556666', 'term_0a1b2c3d-1111-4222-8333-444455556666-1'].flatMap((h) => [N, A].map((t) => t.replaceAll(TERM, `--terminal ${h}`)))];

const now = Date.now();
const at = (s) => new Date(now - 60_000 + s * 1000).toISOString();
const reply = (s, text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: at(s) });
const typed = (s, text) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human', message: { role: 'user', content: text }, timestamp: at(s) });
const midTurn = (s, text) => ({ type: 'attachment', timestamp: at(s), attachment: { type: 'queued_command', prompt: text, origin: { kind: 'human' }, humanTurn: true, commandMode: 'prompt', timestamp: at(s) } });
const ID = 'a-1234abcd';
const Q = '[อนุมัติ] push it? [push | not yet]';

test('the notice is known whole, in each wording Orca types; with any other word it is not', () => {
  for (const t of NOTICES) for (const s of [t, `${t}\n`, t.trim()]) assert.equal(isOrcaNotice(s), true, s);
  for (const t of [...NOT, '', undefined]) assert.equal(isOrcaNotice(t), false, String(t));
});

for (const [how, entry] of [['its own entry', typed], ['absorbed mid-turn', midTurn]]) {
  test(`the notice after the owner's words hides and undoes nothing (${how})`, () => {
    const shown = reply(0, `worker-a asks ${ID}: PR #3 is ready to merge`);
    for (const t of NOTICES) {
      const n = entry(20, t);
      const yes = ownerProof([shown, typed(10, 'yes'), n], ID, 'worker-a', now);
      assert.equal(yes.ok, true, yes.why);
      assert.equal(yes.text, 'yes');
      assert.equal(yes.skipped, true, 'an undated ask still reads the yes as possibly old');
      const order = orderProof([shown, typed(10, 'merge worker-a'), n], 'worker-a', now);
      assert.equal(order.ok, true, order.why);
      // A stop still holds.
      const stop = [shown, typed(5, 'merge worker-a'), typed(10, 'stop'), n];
      assert.match(orderProof(stop, 'worker-a', now).why, /"stop" reads as a stop/);
      assert.match(ownerProof(stop, ID, 'worker-a', now).why, /\("stop"\) is not a plain yes/);
      assert.equal(ownersLast([shown, typed(10, 'ship it'), n], now).text, 'ship it');
      assert.equal(releaseOrder([shown, typed(10, 'release 1.2.3'), n], 'v1.2.3', now).ok, true);
      assert.deepEqual(saidByOwner(n), []);
      // In the worker's own session: a recorded yes stays, and a stop before the notice still takes it back.
      assert.equal(stopAfter([n], Q, at(10)), undefined);
      assert.equal(stopAfter([typed(15, 'stop'), n], Q, at(10)).text, 'stop');
      const pressed = [reply(0, Q), typed(10, 'push'), n];
      assert.equal(paneProof(pressed, Q, 'worker-a', now).decision, 'allow');
      assert.equal(paneProof([...pressed.slice(0, 2), typed(15, 'stop'), n], Q, 'worker-a', now).decision, 'deny');
    }
  });

  test(`the notice alone approves nothing, and with one word more it reads as the owner's (${how})`, () => {
    const shown = reply(0, `worker-a asks ${ID}`);
    assert.equal(ownerProof([shown, entry(20, N)], ID, 'worker-a', now).ok, false);
    assert.equal(orderProof([shown, entry(20, N)], 'worker-a', now).ok, false);
    const more = entry(20, `${N} stop`);
    assert.equal(ownerProof([shown, typed(10, 'yes'), more], ID, 'worker-a', now).ok, false);
    assert.equal(orderProof([shown, typed(10, 'merge worker-a'), more], 'worker-a', now).ok, false);
    assert.equal(stopAfter([more], Q, at(10))?.takenBack, true);
    assert.equal(saidByOwner(more).length, 1);
  });
}

test('the notice after a safety preview neither confirms nor ends the request; with one word more it ends it', () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    for (const absorbed of [false, true]) {
      const start = (text) => {
        const { env, safetyCli } = sandbox();
        writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
        const pre = arm(env, args, session);
        const file = transcript(pre.stdout);
        const e = { ...env, ...extra };
        arrives(e, session, text, file, TYPED, absorbed);
        return { e, file, safetyCli, line: confirmLine(pre.stdout) };
      };
      const how = `${label}${absorbed ? ', absorbed mid-turn' : ''}`;
      const typedYes = start(N);
      say(typedYes.e, session, 'yes', typedYes.file);
      const res = setAs(typedYes.e, session, args);
      assert.equal(res.code, 0, `${how}: ${res.stderr}`);
      assert.match(typedYes.safetyCli('show').stdout, /secret-scan +off +\(global\)/, how);
      const pressedYes = start(N);
      press(pressedYes.file, `Apply this switch? ${pressedYes.line}`, 'Yes (Recommended)');
      assert.equal(setAs(pressedYes.e, session, args, pressedYes.file).code, 0, `${how}: pressed`);
      const more = start(`${N} wait`);
      say(more.e, session, 'yes', more.file);
      assert.equal(setAs(more.e, session, args).code, 2, `${how}: one word more`);
    }
  }
  // Alone it is no yes (set waits 3 s for one, so once is enough).
  const { env } = sandbox();
  const file = transcript(arm(env, args, 'owner').stdout);
  arrives(env, 'owner', N, file, TYPED, false);
  assert.equal(setAs(env, 'owner', args).code, 2);
});

test('the notice in the master chat leaves the missed requests for the owner\'s next prompt', () => {
  const home = tempDir();
  const D = join(home, '.claude', 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId: 'm', at: new Date().toISOString() }));
  recordMissed(D, { at: new Date().toISOString(), worker: 'worker-1', id: '5-5', what: 'Bash: npm publish', why: 'no answer within 600 s' });
  const prompt = (text) => run('skills/master/scripts/pane-watch.mjs', { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') }, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'm', cwd: home, prompt: text }) }).stdout;
  for (const t of [N, A]) assert.doesNotMatch(prompt(t), /5-5/, t);
  assert.match(contextOf(prompt('hello')), /5-5: Bash: npm publish/);
});
