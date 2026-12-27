// scripts/safety.mjs: a yes typed back, pressed or refused, and what a refusal says.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run } from './helpers.mjs';
import { node, sh, hookSees, arm, setAs, transcript, TYPED, say, press, confirmLine, sandbox, lastLine, REGISTRY, MASTERS, arrives } from './lib/safety-helpers.mjs';

// #738: the owner typed the confirm line back (with or without its request id) and meant yes; set refused without
// saying why that did not count. It still does not count (no new text is a yes); the refusal now says what does.
test('#738: a typed-back confirm line is no yes, and the refusal says why and what counts', () => {
  const { env, safetyFile } = sandbox();
  const args = ['push', 'auto', '--scope', 'global'];
  const typedBack = /A typed-back confirm line, with or without its request id, is not a yes/;
  const whatCounts = /Only a plain yes counts \(yes, ok, ใช่ …\)\..* Ask the owner to answer yes as their next message, or press a yes in an AskUserQuestion whose question holds the confirm line/s;
  for (const typed of [(line) => line, (line) => line.replace(/ \(request [0-9a-f]+\)$/, ''), (line) => ` \`C${line.slice(1)}\``]) {
    const pre = arm(env, args, 'session-a');
    say(env, 'session-a', typed(confirmLine(pre.stdout)), transcript(pre.stdout));
    const refused = setAs(env, 'session-a', args);
    assert.equal(refused.code, 2, refused.stderr);
    assert.match(refused.stderr, /the owner's message "`?[cC]onfirm push auto global/);
    assert.match(refused.stderr, typedBack);
    assert.match(refused.stderr, whatCounts);
    assert.equal(existsSync(safetyFile), false);
  }
  // Another message is no yes either, and its refusal does not claim the owner typed the confirm line back.
  const pre = arm(env, args, 'session-a');
  say(env, 'session-a', 'how is the other PR doing?', transcript(pre.stdout));
  const other = setAs(env, 'session-a', args);
  assert.equal(other.code, 2, other.stderr);
  assert.match(other.stderr, whatCounts);
  assert.doesNotMatch(other.stderr, typedBack);
  const none = setAs(env, 'session-b', args);
  assert.equal(none.code, 2, none.stderr);
  assert.match(none.stderr, /the owner has not confirmed push auto for global\./);
  // #890 5: the owner typed nothing here, so the refusal does not say a typed-back line is no yes.
  assert.doesNotMatch(none.stderr, typedBack);
  assert.match(none.stderr, whatCounts);
  assert.equal(existsSync(safetyFile), false);
  // A worker's yes never counts: its refusal sends the owner elsewhere instead of asking for a yes there.
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
  const wenv = { ...env, CLAUDE_CODE_SESSION_ID: 'worker-1' };
  const worker = setAs(wenv, 'worker-1', args);
  assert.equal(worker.code, 2, worker.stderr);
  assert.match(worker.stderr, /Refused because this session is an onscope worker, where a yes never confirms a switch; the owner says "push auto for global" in the master or a session of their own/);
  assert.doesNotMatch(worker.stderr, /Ask the owner to answer yes/);
  assert.doesNotMatch(worker.stderr, /run set only after|ask again/);
  assert.equal(existsSync(safetyFile), false);
});

test('a yes counts only when the reply just before it showed that exact request', () => {
  const { env, safetyCli } = sandbox();
  const args = ['push', 'auto', '--scope', 'global'];
  arm(env, args, 's');
  say(env, 's', 'yes', transcript('Shall I run the tests now?'));
  assert.equal(setAs(env, 's', args).code, 2, 'a yes to an unrelated question');
  const older = arm(env, args, 's');
  const pre = arm(env, args, 's');
  assert.notEqual(older.stdout, pre.stdout, 'each preview names its own request');
  say(env, 's', 'yes', transcript(older.stdout));
  assert.equal(setAs(env, 's', args).code, 2, 'a yes to an older preview');
  const shown = arm(env, args, 's');
  say(env, 's', 'yes', transcript(shown.stdout));
  assert.equal(setAs(env, 's', args).code, 0);
  assert.match(safetyCli('show').stdout, /push +auto +\(global\)/);
});

test("a yes in another session (a worker, a nested claude) is never used by this session's set", () => {
  const { env, safetyCli } = sandbox();
  const args = ['secret-scan', 'off'];
  const pre = arm(env, args, 'worker');
  say(env, 'worker', 'yes', transcript(pre.stdout));
  assert.equal(setAs(env, 'parent', args).code, 2, 'the parent cannot use the worker yes');
  assert.equal(safetyCli('set', ...args, '--yes').code, 2, 'set run outside a hooked Bash call has no session');
  assert.equal(setAs(env, 'worker', args).code, 0, 'the worker can');
});

test('a yes the owner pressed in AskUserQuestion confirms, in the master too; a filled-in, hook-made or worker answer does not', () => {
  const args = ['secret-scan', 'off'];
  const cases = [
    ['the owner session, pressed', 'owner', {}, {}, 0],
    ['the master of a worker, pressed', 'master-1', {}, {}, 0],
    ['an ONSCOPE_MASTER session, pressed', 'm', { ONSCOPE_MASTER: '/x' }, {}, 0],
    ['the answer "No"', 'owner', {}, { answer: 'No' }, 2],
    ['a Yes, then a No to the same request asked again', 'owner', {}, { then: 'No' }, 2],
    ['a question without the request', 'owner', {}, { question: 'Turn secret-scan off?' }, 2],
    ['an answer a hook gave', 'master-1', {}, { decision: { decision: 'accept', source: 'hook' } }, 2],
    ['an answer the bypass mode let through', 'master-1', {}, { decision: { decision: 'accept', reasonType: 'mode', source: 'config' } }, 2],
    ['no permission decision', 'master-1', {}, { decision: null }, 2],
    ['answers Claude put in the tool input', 'master-1', {}, { filled: true }, 2],
    ['a worker in workers.json', 'worker-1', {}, {}, 2],
    ['a worker session (ONSCOPE_CLAIM)', 'w', { ONSCOPE_CLAIM: 'token' }, {}, 2],
  ];
  for (const [label, session, extra, opt, code] of cases) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(env, args, session);
    const line = confirmLine(pre.stdout);
    assert.ok(line, `${label}: ${pre.stdout}`);
    const question = opt.question ?? `Apply this switch? ${line}`;
    const answer = opt.answer ?? 'Yes (Recommended)';
    const file = transcript(pre.stdout);
    const input = opt.filled ? { questions: [{ question, header: 'Switch', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }], answers: { [question]: answer } } : undefined;
    press(file, question, answer, { ...('decision' in opt ? { decision: opt.decision } : {}), input });
    if (opt.then) press(file, question, opt.then);
    assert.equal(setAs({ ...env, ...extra }, session, args, file).code, code, label);
  }
});

test('Thai and short English yes answers confirm; anything longer does not', () => {
  for (const [prompt, ok] of [['ใช่', true], ['ยืนยันครับ', true], ['OK.', true], ['yes please', true], ['yes, and also delete the logs', false], ['no', false]]) {
    const { env } = sandbox();
    const pre = arm(env, ['secret-scan', 'off'], 's');
    say(env, 's', prompt, transcript(pre.stdout));
    assert.equal(setAs(env, 's', ['secret-scan', 'off']).code, ok ? 0 : 2, prompt);
  }
});


// #404: the owner pressed yes, then typed another message while Claude still worked; set refused with only
// "not confirmed". The message still ends the request (it may be "wait, not yet"), but the refusal names it,
// and a new preview asks again.
test("set refused after an owner's message ended a pressed yes names that message; a new preview and press then confirm", () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    for (const absorbed of [false, true]) {
      const how = `${label}${absorbed ? ' (absorbed mid-turn)' : ''}`;
      const { env, safetyCli } = sandbox();
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
      const pre = arm(env, args, session);
      const file = transcript(pre.stdout);
      press(file, `Apply this switch? ${confirmLine(pre.stdout)}`, 'Yes (Recommended)');
      arrives({ ...env, ...extra }, session, 'also, how is\nPR 12 doing?', file, TYPED, absorbed);
      const res = setAs({ ...env, ...extra }, session, args, file);
      assert.equal(res.code, 2, how);
      assert.match(res.stderr, /the owner's message "also, how is PR 12 doing\?" came after the confirm line was shown and was not a yes, so it ended that request and any yes before it no longer counts\. Run preview again and ask again\./, how);
      const again = arm(env, args, session);
      const line = confirmLine(again.stdout);
      assert.ok(line, `${how}: ${again.stdout}`);
      appendFileSync(file, JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: again.stdout }] } }) + '\n');
      press(file, `Apply this switch? ${line}`, 'Yes (Recommended)');
      const ok = setAs({ ...env, ...extra }, session, args, file);
      assert.equal(ok.code, 0, `${how}: ${ok.stderr}`);
      assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/, how);
    }
  }
});

test("the owner's message a refusal names is kept with credentials taken out", () => {
  const args = ['secret-scan', 'off'];
  const { env } = sandbox();
  const pre = arm(env, args, 'owner');
  const file = transcript(pre.stdout);
  const token = 'ghp_' + 'a1B2c3D4e5'.repeat(4).slice(0, 36);
  say(env, 'owner', `use ${token} for it`, file);
  const res = setAs(env, 'owner', args, file);
  assert.equal(res.code, 2);
  assert.doesNotMatch(res.stderr, /ghp_/);
  assert.doesNotMatch(readFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.pending.json'), 'utf8'), /ghp_/);
  // A message that was only the credential leaves nothing to quote: a placeholder, never "".
  const again = arm(env, args, 'owner');
  say(env, 'owner', token, transcript(again.stdout));
  const bare = setAs(env, 'owner', args, transcript(again.stdout));
  assert.equal(bare.code, 2);
  assert.match(bare.stderr, /the owner's message "\(a message that held only a credential or private text, not shown\)" came after/);
  assert.doesNotMatch(bare.stderr, /ghp_/);
});

// #404: the quoted message is cut at 60 characters (not UTF-16 units) with …; a plain no does not say to ask again.
test("the owner's message a refusal names is cut at 60 characters, and after a plain no set does not say ask again", () => {
  const args = ['secret-scan', 'off'];
  const { env } = sandbox();
  for (const [said, shown] of [['😀'.repeat(60), '😀'.repeat(60)], ['😀'.repeat(61), `${'😀'.repeat(60)}…`]]) {
    const pre = arm(env, args, 'owner');
    say(env, 'owner', said, transcript(pre.stdout));
    const res = setAs(env, 'owner', args, transcript(pre.stdout));
    assert.equal(res.code, 2);
    assert.ok(res.stderr.includes(`the owner's message "${shown}" came after`), res.stderr);
  }
  for (const no of ['no', 'ไม่ครับ']) {
    const pre = arm(env, args, 'owner');
    say(env, 'owner', no, transcript(pre.stdout));
    const res = setAs(env, 'owner', args, transcript(pre.stdout));
    assert.equal(res.code, 2);
    assert.match(res.stderr, /The owner said no: do not ask again unless they ask for it\./, no);
    assert.doesNotMatch(res.stderr, /ask again\. Nothing/, no);
  }
});

test('a refusal with no ended request, or one a newer preview replaced, keeps the plain "not confirmed" reason', () => {
  const args = ['secret-scan', 'off'];
  const { env } = sandbox();
  const pre = arm(env, args, 'owner');
  const file = transcript(pre.stdout);
  say(env, 'owner', 'not now', file);
  arm(env, args, 'owner'); // asked again: the new request waits, so the old message is not the reason
  const res = setAs(env, 'owner', args, file);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /the owner has not confirmed secret-scan off/);
  assert.doesNotMatch(res.stderr, /not now/);
  // A typed yes turned down (the reply does not hold the confirm line) is never named as the message that ended it.
  const again = arm(env, args, 'owner');
  say(env, 'owner', 'yes', transcript('no confirm line here'));
  const turned = setAs(env, 'owner', args, transcript(again.stdout));
  assert.equal(turned.code, 2);
  assert.match(turned.stderr, /the owner has not confirmed secret-scan off/);
  assert.doesNotMatch(turned.stderr, /the owner's message/);
});

// #404: a second preview run as `preview … | grep confirm` was never armed, and said "not a Claude Code session".
test('a preview the hook did not see as one plain command, in a Claude Code session, says so instead of "not a Claude Code session"', () => {
  const { env } = sandbox();
  const args = ['push', 'auto', '--scope', 'global'];
  const script = join(ROOT, 'scripts', 'safety.mjs');
  for (const command of [`node ${sh([script, 'preview', ...args])} | grep confirm`, `node ${sh([script, 'preview', ...args])}; echo done`]) {
    hookSees(env, 's-1', command);
    const res = node('safety.mjs', { ...env, CLAUDE_CODE_SESSION_ID: 's-1' }, ['preview', ...args]);
    assert.equal(res.code, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /Show the owner this line exactly/, command);
    assert.equal(lastLine(res.stdout), 'unarmed: run the preview again alone, as one plain command', command);
    assert.match(res.stdout, /^onscope's hook did not arm this preview: run it alone as one plain command, with no pipe.*hidden by a sandbox\)\.$/m, command);
  }
});

// A compaction in the middle of a reply starts no new turn (lastReply).
const PUSH_AUTO = ['push', 'auto', '--scope', 'global'];
const user = (content, more = {}) => ({ type: 'user', ...more, message: { role: 'user', content } });
const text = (t) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: t }] } });
const SUMMARY = 'This session is being continued from a previous conversation that ran out of context.';

// The owner's yes after `rows` followed the reply that showed the request: the exit code of set.
function yesAfter(rows) {
  const { env } = sandbox();
  const pre = arm(env, PUSH_AUTO, 's');
  const file = transcript(pre.stdout);
  for (const r of rows(pre.stdout)) appendFileSync(file, `${JSON.stringify(r)}\n`);
  say(env, 's', 'yes', file);
  return setAs(env, 's', PUSH_AUTO).code;
}

test('#1201: a request shown before a compaction in the same reply still takes the owner\'s yes', () => {
  for (const content of [SUMMARY, [{ type: 'text', text: SUMMARY }]]) {
    assert.equal(yesAfter(() => [user(content, { isCompactSummary: true }), text('That is the switch to confirm.')]), 0);
  }
});

test('#1201: a request from before another prompt takes no yes, compaction or not', () => {
  const more = text('The tests pass. Shall I open the PR?');
  const summary = user(SUMMARY, { isCompactSummary: true });
  assert.equal(yesAfter(() => [user('run the tests', TYPED), more]), 2);
  assert.equal(yesAfter(() => [user('run the tests', TYPED), summary, more]), 2);
  assert.equal(yesAfter(() => [summary, user('run the tests', TYPED), more]), 2);
  assert.equal(yesAfter(() => [user(SUMMARY), more]), 2, 'the summary\'s words alone, with no mark');
  // The summary's own text is no reply of Claude's: a request only it quotes was not shown.
  assert.equal(yesAfter((shown) => [user('run the tests', TYPED), more, user(`${SUMMARY}\n${shown}`, { isCompactSummary: true })]), 2);
});
