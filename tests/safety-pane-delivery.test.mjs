// scripts/safety.mjs: a yes the master pane delivered.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { arm, setAs, transcript, say, sandbox } from './lib/safety-helpers.mjs';

// The master pane delivers the owner's answer into an adopted or loose session as the onscope plugin's prompt (not a
// human's); it counts only with the pane's delivery record for that session and text, just before it (owner
// 2026-11-16: the owner answers from the master; master's design for the pane delivery).
test('a yes the master pane delivered confirms in an adopted or loose session only with its delivery record', () => {
  const args = ['secret-scan', 'off'];
  const reg = JSON.stringify({ version: 1, workers: [{ name: 'worker-3', session: 'adopted-1', master: 'master-1', kind: 'adopted' }] });
  const now = Date.now();
  // The shape Claude Code wrote for a probe plugin's $.prompt.submit({asUser: true}), 2026-11-16.
  const PANE = { origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system', timestamp: new Date(now).toISOString() };
  const rec = (session, over = {}) => ({ at: new Date(now - 5000).toISOString(), session, text: 'yes', worker: 'worker-3', by: 'pane', ...over });
  for (const session of ['adopted-1', 'loose-1']) {
    for (const [what, lines, as, code] of [
      ['with its record', [rec(session)], PANE, 0],
      ['no record', [], PANE, 2],
      ['a record for another session', [rec('other')], PANE, 2],
      ['a record of other text', [rec(session, { text: 'no' })], PANE, 2],
      ['a record older than 2 minutes', [rec(session, { at: new Date(now - 3 * 60_000).toISOString() })], PANE, 2],
      ['a record written after the prompt', [rec(session, { at: new Date(now + 60_000).toISOString() })], PANE, 2],
      ['a record not by the pane', [rec(session, { by: 'worker' })], PANE, 2],
      ['another plugin\'s prompt', [rec(session)], { ...PANE, origin: { kind: 'plugin', name: 'other', asUser: true } }, 2],
      ['onscope\'s prompt not as the user', [rec(session)], { ...PANE, origin: { kind: 'plugin', name: 'onscope' } }, 2],
      ['a peer message, with a record', [rec(session)], { origin: { kind: 'peer' }, promptSource: 'system', isMeta: true, timestamp: PANE.timestamp }, 2],
    ]) {
      const { env } = sandbox();
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), reg);
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'pane-deliveries.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
      const pre = arm(env, args, session);
      say(env, session, 'yes', transcript(pre.stdout), as);
      assert.equal(setAs(env, session, args).code, code, `${session}: ${what}`);
    }
  }
});
