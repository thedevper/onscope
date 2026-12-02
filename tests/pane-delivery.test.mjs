// The master pane's delivery line, end to end: the line the pane's takeAnswer appends (mods/lib/pane-delivery.mjs,
// the same builder it calls) makes scripts/safety-confirm.mjs count the owner's yes the pane submitted into an adopted
// or loose session, through the real hooks: preview armed by the PreToolUse entry, the yes read by the
// UserPromptSubmit hook (journal.mjs), then `set --yes`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { runEntry } from './secret-scan-helpers.mjs';
import { deliveryLine, PANE_DELIVERIES } from '../mods/lib/pane-delivery.mjs';

const node = (script, env, args = [], input = '') => spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { env: { PATH: process.env.PATH, ...env }, input, encoding: 'utf8' });
const sh = (words) => words.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' ');
const hookSees = (env, session, command) => runEntry({ env, input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, cwd: env.HOME, tool_name: 'Bash', tool_input: { command } }) });
const safety = (env, session, words) => (hookSees(env, session, `node ${sh([join(ROOT, 'scripts', 'safety.mjs'), ...words])}`), node('safety.mjs', env, words));

// The prompt as Claude Code 2.1.325 writes a plugin's $.prompt.submit({ asUser: true }) (a probe plugin, 2026-11-16).
const submitted = (at) => ({ origin: { kind: 'plugin', name: 'onscope', asUser: true }, promptSource: 'system', timestamp: new Date(at).toISOString() });

for (const [what, session, worker, written] of [
  ['an adopted worker', 'adopted-1', 'worker-3', true],
  ['a loose session', 'loose-1', null, true],
  ['an adopted worker, with no line written', 'adopted-1', 'worker-3', false],
]) {
  test(`a yes the master pane delivered to ${what} ${written ? 'loosens the switch' : 'does not count'}`, () => {
    const home = tempDir();
    const data = join(home, 'config', 'onscope');
    mkdirSync(data, { recursive: true });
    const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config') };
    writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-3', session: 'adopted-1', master: 'master-1', kind: 'adopted' }] }));
    const pre = safety(env, session, ['preview', 'secret-scan', 'off']);
    assert.equal(pre.status, 0, pre.stderr);
    const transcript = join(home, 'transcript.jsonl');
    writeFileSync(transcript, [{ type: 'user', message: { role: 'user', content: 'stop asking about this' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: pre.stdout }] } }].map((l) => JSON.stringify(l)).join('\n') + '\n');
    // takeAnswer: the line, then the submit; the prompt lands in the transcript, then UserPromptSubmit runs.
    const now = Date.now();
    if (written) appendFileSync(join(data, PANE_DELIVERIES), deliveryLine({ at: now - 50, session, text: 'yes', worker }));
    appendFileSync(transcript, JSON.stringify({ type: 'user', ...submitted(now), message: { role: 'user', content: 'yes' } }) + '\n');
    node('journal.mjs', env, [], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: home, prompt: 'yes', transcript_path: transcript }));
    const set = safety(env, session, ['set', 'secret-scan', 'off', '--yes']);
    assert.equal(set.status, written ? 0 : 2, set.stderr);
  });
}

