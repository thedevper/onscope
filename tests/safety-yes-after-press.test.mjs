// scripts/safety.mjs: messages that arrive after the owner pressed yes.
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { arm, setAs, transcript, TYPED, say, press, confirmLine, sandbox, REGISTRY, MASTERS, NOTICE, OTHERS, arrives } from './lib/safety-helpers.mjs';

test("the owner's pressed yes survives a task notification or a cross-session message that arrives before set; such a message never makes a yes", () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    for (const [what, prompt, as] of OTHERS) {
      for (const absorbed of [false, true]) {
        const how = `${label}: ${what}${absorbed ? ' (absorbed mid-turn)' : ''}`;
        const { env, safetyCli } = sandbox();
        writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
        const pre = arm(env, args, session);
        const file = transcript(pre.stdout);
        press(file, `Apply this switch? ${confirmLine(pre.stdout)}`, 'Yes (Recommended)');
        arrives({ ...env, ...extra }, session, prompt, file, as, absorbed);
        const res = setAs({ ...env, ...extra }, session, args, file);
        assert.equal(res.code, 0, `${how}: ${res.stderr}`);
        assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/, how);
        // The same message saying "yes" right after the confirm reply, with no press: never a yes.
        const other = sandbox();
        writeFileSync(join(other.env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
        const shown = arm(other.env, args, session);
        arrives({ ...other.env, ...extra }, session, 'yes', transcript(shown.stdout), as, absorbed);
        assert.equal(setAs({ ...other.env, ...extra }, session, args).code, 2, `${how}, saying yes`);
      }
    }
  }
});

test('a message of the owner after the press that is not a yes, typed, an accepted suggestion or delivered by the pane, still ends the pressed yes', () => {
  const args = ['secret-scan', 'off'];
  const at = new Date().toISOString();
  const PANE = { origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system', timestamp: at };
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    for (const [what, as, absorbed] of [['typed', TYPED], ['an accepted suggestion', { origin: { kind: 'human' }, promptSource: 'suggestion_accepted' }], ['delivered by the pane', PANE], ['delivered by the pane, absorbed mid-turn', PANE, true], ['typed, absorbed mid-turn', TYPED, true]]) {
      const { env } = sandbox();
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
      writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'pane-deliveries.jsonl'), JSON.stringify({ at, session, text: 'wait, not yet', by: 'pane' }) + '\n');
      const pre = arm(env, args, session);
      const file = transcript(pre.stdout);
      press(file, `Apply this switch? ${confirmLine(pre.stdout)}`, 'Yes (Recommended)');
      arrives({ ...env, ...extra }, session, NOTICE, file, OTHERS[0][2], true);
      arrives({ ...env, ...extra }, session, 'wait, not yet', file, as, absorbed);
      assert.equal(setAs({ ...env, ...extra }, session, args, file).code, 2, `${label}: ${what}`);
    }
  }
});

// The owner's entry may not be in the transcript yet when the async prompt hook reads it (master review of
// PR #274): an older message of another origin with the same text, before the question, is never taken for it.
test("an owner non-yes whose entry is not written yet still ends the pressed yes, even when an older peer message had its text", () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    const { env } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(env, args, session);
    const file = transcript(pre.stdout);
    appendFileSync(file, JSON.stringify({ type: 'user', ...OTHERS[1][2], message: { role: 'user', content: 'wait, not yet' } }) + '\n');
    press(file, `Apply this switch? ${confirmLine(pre.stdout)}`, 'Yes (Recommended)');
    say({ ...env, ...extra }, session, 'wait, not yet', file, null);
    assert.equal(setAs({ ...env, ...extra }, session, args, file).code, 2, label);
  }
});
