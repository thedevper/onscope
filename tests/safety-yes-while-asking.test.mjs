// scripts/safety.mjs: messages that arrive before the question shows or while it is open.
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { arm, setAs, transcript, TYPED, say, press, confirmLine, sandbox, REGISTRY, MASTERS, NOTICE, OTHERS, arrives } from './lib/safety-helpers.mjs';

// The preview run as Claude's Bash call: its confirm line is only in the tool result, not yet in a reply or a
// question (the master's transcript, 2026-11-27, #705: a peer message absorbed in that gap ended the request,
// and the owner's press a minute later confirmed nothing).
function previewed(stdout) {
  const file = join(tempDir(), 'transcript.jsonl');
  const id = 'toolu_preview';
  const lines = [
    { type: 'user', ...TYPED, message: { role: 'user', content: 'set push auto everywhere' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node safety.mjs preview …' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: stdout }] } },
  ];
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

test("a message the owner did not type, arriving before the question shows the confirm line or while it is open, neither ends nor confirms the request; the owner's own non-yes there still ends it", () => {
  const args = ['secret-scan', 'off'];
  const start = (session) => {
    const s = sandbox();
    writeFileSync(join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(s.env, args, session);
    return { ...s, line: confirmLine(pre.stdout), file: previewed(pre.stdout) };
  };
  // Before the question: right after the preview, as in #705. While it is open: the message's entry is written after
  // the question and before the press; its async hook reads either then or only after the press result landed
  // (that result repeats the confirm line, so it must not count as showing the request again).
  const SPOTS = [['before the question', 'before'], ['while the question is open', 'open'], ['while the question is open, its hook reading after the press', 'late']];
  const asked = (env, session, file, line, prompt, as, absorbed, spot) => {
    const entry = () => arrives(env, session, prompt, file, as, absorbed);
    const written = () => appendFileSync(file, JSON.stringify(absorbed ? { type: 'attachment', timestamp: new Date().toISOString(), attachment: { type: 'queued_command', prompt, origin: as.origin, commandMode: 'prompt' } } : { type: 'user', ...as, message: { role: 'user', content: prompt } }) + '\n');
    if (spot === 'before') entry();
    press(file, `Apply this switch? ${line}`, 'Yes (Recommended)', { meanwhile: spot === 'open' ? entry : spot === 'late' ? written : undefined });
    if (spot === 'late') say(env, session, prompt, file, null);
  };
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    for (const [spot, at] of SPOTS) {
      for (const [what, prompt, as] of OTHERS) {
        for (const absorbed of [false, true]) {
          const how = `${label}: ${what} ${spot}${absorbed ? ' (absorbed mid-turn)' : ''}`;
          const { env, safetyCli, line, file } = start(session);
          asked({ ...env, ...extra }, session, file, line, prompt, as, absorbed, at);
          const res = setAs({ ...env, ...extra }, session, args, file);
          assert.equal(res.code, 0, `${how}: ${res.stderr}`);
          assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/, how);
        }
      }
      // The owner's own message there that is not a yes ends the request: the press confirms nothing.
      for (const absorbed of [false, true]) {
        const how = `${label}: the owner typed a non-yes ${spot}${absorbed ? ' (absorbed mid-turn)' : ''}`;
        const { env, line, file } = start(session);
        asked({ ...env, ...extra }, session, file, line, 'wait, not yet', TYPED, absorbed, at);
        const res = setAs({ ...env, ...extra }, session, args, file);
        assert.equal(res.code, 2, how);
        assert.match(res.stderr, /"wait, not yet" came after the confirm line was shown and was not a yes/, how);
      }
    }
    // Such a message saying "yes" right after the preview, with no press: never a yes.
    for (const [what, , as] of OTHERS) {
      for (const absorbed of [false, true]) {
        const { env, file } = start(session);
        arrives({ ...env, ...extra }, session, 'yes', file, as, absorbed);
        assert.equal(setAs({ ...env, ...extra }, session, args, file).code, 2, `${label}: ${what} saying yes${absorbed ? ' (absorbed mid-turn)' : ''}`);
      }
    }
  }
});

test('a yes the owner types after a notification was absorbed mid-turn still confirms', () => {
  const args = ['secret-scan', 'off'];
  for (const [label, session, extra] of [['the owner session', 'owner', {}], ...MASTERS]) {
    const { env, safetyCli } = sandbox();
    writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
    const pre = arm(env, args, session);
    const file = transcript(pre.stdout);
    arrives({ ...env, ...extra }, session, NOTICE, file, OTHERS[0][2], true);
    say({ ...env, ...extra }, session, 'yes', file);
    const res = setAs({ ...env, ...extra }, session, args);
    assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    assert.match(safetyCli('show').stdout, /secret-scan +off +\(global\)/, label);
  }
});
