import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeLine } from '../scripts/lib/master.mjs';

test('claudeLine: plain words bare, anything a shell would change quoted, suggestions off by default', () => {
  assert.equal(claudeLine('/a b/claude', ['--name', 'x', '--worktree', 'x', 'Read it.']), "env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '/a b/claude' --name x --worktree x 'Read it.'");
  assert.equal(claudeLine('claude', ['--model', 'opus']), 'CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false claude --model opus');
  for (const w of ['=ls', '~x', '%1', 'a$b', 'a*', '{a,b}', '!x', "it's", '', 'a;b']) assert.notEqual(claudeLine('claude', [w], { suggestionsOff: false }), `claude ${w}`, w);
  assert.equal(claudeLine('/usr/bin/claude', ['--permission-mode=plan', 'a@b:c,d+e'], { suggestionsOff: false }), '/usr/bin/claude --permission-mode=plan a@b:c,d+e');
});
