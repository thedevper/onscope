import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

test('research description is at most 300 chars and names Thai triggers', () => {
  const text = readFileSync(join(ROOT, 'skills', 'research', 'SKILL.md'), 'utf8');
  const desc = /^description: (.*)$/m.exec(text)?.[1] ?? '';
  assert.ok(desc.length > 50 && [...desc].length <= 300, `${[...desc].length} chars`);
  assert.match(desc, /[฀-๿]/, 'Thai trigger words');
});

test('trigger evals: 5 should-fire and 5 near-miss research cases, Thai and English, free graders only', () => {
  // Flat case folders: claude plugin eval names a case by its folder, so names must be unique.
  const dir = join(ROOT, 'evals');
  const prefix = 'research-trigger-';
  const cases = readdirSync(dir).filter((c) => c.startsWith(prefix)).sort();
  assert.deepEqual(cases.map((c) => c.slice(prefix.length)), ['fire-1', 'fire-2', 'fire-3', 'fire-4', 'fire-5', 'near-1', 'near-2', 'near-3', 'near-4', 'near-5']);
  let thai = 0;
  for (const c of cases) {
    assert.doesNotMatch(readFileSync(join(dir, c, 'prompt.md'), 'utf8').split('---')[1], /: .*: /, `${c}: frontmatter value holds ": "`);
    const prompt = readFileSync(join(dir, c, 'prompt.md'), 'utf8');
    if (/[฀-๿]/.test(prompt)) thai++;
    const graders = readdirSync(join(dir, c, 'graders'));
    assert.deepEqual(graders, ['skill.md'], c);
    const g = readFileSync(join(dir, c, 'graders', 'skill.md'), 'utf8');
    assert.match(g, /^type: tool_used$/m);
    assert.match(g, /^tool: Skill$/m);
    assert.ok(g.includes('research"'), `${c}: grader matches the skill`);
    assert.match(g, c.includes('-fire-') ? /^min: 1$/m : /^max: 0$/m, c);
  }
  assert.ok(thai >= 4 && thai <= 6, `${thai} Thai prompts`);
});

test('every trigger grader matches only the onscope skill, never a same-named skill of another plugin', () => {
  const dir = join(ROOT, 'evals');
  const cases = readdirSync(dir).filter((c) => c.startsWith('research-trigger-'));
  assert.equal(cases.length, 10);
  for (const c of cases) {
    const g = readFileSync(join(dir, c, 'graders', 'skill.md'), 'utf8');
    assert.ok(g.includes(`input_match: '"skill"\\s*:\\s*"(?:onscope:)?research"'`), `${c}: ${g}`);
    const re = new RegExp(/^input_match: '(.*)'$/m.exec(g)[1]);
    assert.ok(re.test('"skill": "onscope:research"') && re.test('"skill": "research"'), c);
    assert.ok(!re.test('"skill": "oh-my-claudecode:research"'), `${c}: another plugin's research must not pass`);
  }
});
