import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const frontmatter = (text) => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
const field = (fm, key) => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1].trim();

// S9: built-in /code-review ignores the injected rules page, so the lens prompt must carry the
// rules a review judges by, word for word. rules.md marks them with <!-- lens -->; until that
// marker lands there, the same lines are picked by pattern.
const MARK = '<!-- lens -->';
const FALLBACK = [/^3\. /, /^4\. /, /\*\*Anchor:\*\*/, /\*\*Know:\*\*/, /\*\*Park\*\*/, /\*\*Check\*\*/, /^6a\. /, /^7\. /, /^10\. /];
const strip = (l) => l.replace(MARK, '').trim();

function carriedRules(rulesText) {
  const lines = rulesText.split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  if (marked.length) return marked;
  return FALLBACK.map((re) => lines.find((l) => re.test(l)) ?? assert.fail(`rules.md has a line for ${re}`));
}

// The rule lines in the lens: the list under "## The rules you judge by".
function lensRuleLines(lensText) {
  const section = /## The rules you judge by\n([\s\S]*?)\n## /.exec(lensText)?.[1] ?? '';
  return section.split('\n').map((l) => l.trim()).filter((l) => /^(\d+a?\.|-) /.test(l));
}

function checkDrift(rulesText, lensText) {
  for (const line of carriedRules(rulesText)) assert.ok(lensText.includes(line), `review-lens.md carries: ${line}`);
  const rules = rulesText.split('\n').map(strip);
  const lines = lensRuleLines(lensText);
  assert.ok(lines.length > 0, 'the lens lists its rules');
  for (const line of lines) assert.ok(rules.includes(line), `rules.md still says: ${line}`);
}

test('the lens carries every lens rule verbatim, and every lens rule line is in rules.md', () => {
  checkDrift(read('rules/rules.md'), read('agents/review-lens.md'));
});

test('with markers in rules.md, the marked lines are the list', () => {
  const lens = read('agents/review-lens.md');
  const marked = read('rules/rules.md')
    .split('\n')
    .map((l) => l.replace(` ${MARK}`, ''))
    .map((l) => (FALLBACK.some((re) => re.test(l.trim())) ? `${l} ${MARK}` : l))
    .join('\n');
  assert.doesNotThrow(() => checkDrift(marked, lens));
  const extra = marked.replace(/^(11\. .*)$/m, `$1 ${MARK}`);
  assert.throws(() => checkDrift(extra, lens), /carries: 11\./);
  const stale = lens.replace('**Report truthfully.**', '**Report honestly.**');
  assert.throws(() => checkDrift(marked, stale), /carries|still says/);
  const invented = lens.replace('## Lenses', '- **Invented** a rule rules.md never had.\n\n## Lenses');
  assert.throws(() => checkDrift(marked, invented), /still says: - \*\*Invented\*\*/);
});

test('review-lens is a read-only Sonnet agent', () => {
  const fm = frontmatter(read('agents/review-lens.md'));
  assert.equal(field(fm, 'name'), 'review-lens');
  assert.equal(field(fm, 'model'), 'sonnet');
  assert.ok(field(fm, 'description'));
  const tools = field(fm, 'tools');
  assert.ok(tools, 'tools are listed');
  assert.doesNotMatch(tools, /\b(Edit|Write|NotebookEdit|Agent)\b/);
});

test('the review skill names its depths, the lens agent and the log script', () => {
  const text = read('skills/review/SKILL.md');
  const fm = frontmatter(text);
  assert.equal(field(fm, 'name'), 'review');
  assert.ok([...field(fm, 'description')].length <= 300);
  for (const d of ['| 0 ', '| 1 ', '| 2 ']) assert.ok(text.includes(d), `depth row ${d}`);
  assert.match(text, /onscope:review-lens/);
  assert.match(text, /skills\/review\/scripts\/log\.mjs/);
});

test('the real rules.md marks exactly the lines the lens carries', () => {
  const lines = read('rules/rules.md').split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  assert.equal(marked.length, FALLBACK.length, 'one marker per carried rule');
  for (const re of FALLBACK) assert.ok(marked.some((l) => re.test(l)), `marked: ${re}`);
});

const lens = (name) => read('agents/review-lens.md').split('\n').find((l) => new RegExp(`^\\d+\\. \\*\\*${name}\\*\\*`).test(l)) ?? '';

// #433: the master told the owner a merge does not deploy where a push to main fires the live build. The lens reads
// the repo's deploy triggers (or the map fact) before any claim about what a merge deploys.
test('the ci-and-deploy lens reads the deploy triggers before a claim that a merge does or does not deploy', () => {
  const l = lens('ci-and-deploy');
  assert.match(l, /a claim that a merge does or does not deploy/);
  assert.match(l, /merge to main = live deploy/);
  assert.match(l, /a merge question for a repo that deploys on merge and does not say so is a finding/);
});

// #432: a finished task that never loaded the role skill its brief named is a finding of the role lens.
test('the role lens counts a finished task that never loaded its required role skill', () => {
  const l = lens('role');
  assert.match(l, /never loaded the role skill its brief names first/);
  assert.match(l, /docs or tests alone owe none/);
  assert.match(l, /a tool_use entry with `"name":"Skill"` and that exact `input\.skill`; a text match elsewhere in the file \(a brief, a file it read\) is no load/);
});

// #491: a master whose folder is not the PR's repo ran code-review with "high <PR#>"; its bare `gh pr diff <n>` failed
// ("not a git repository") or, inside another repo, read that repo's PR #n. The skill names the repo in every read and
// skips code-review to the manual pass when the session's folder is not the target's repo: even given a PR URL, which
// it reads with `gh pr diff` (release notes v2.1.329), code-review greps callers and reads CLAUDE.md in this folder (#524).
test('the review skill names the PR repo, sends a PR as its URL and skips code-review when the folder is another repo', () => {
  const text = read('skills/review/SKILL.md');
  assert.match(text, /`gh pr diff <n> -R <owner\/repo>`/);
  assert.match(text, /first run `gh repo view --json nameWithOwner -q \.nameWithOwner` in this session's folder/);
  assert.match(text, /`gh pr view <n> -R <owner\/repo>` for a PR\)/);
  assert.match(text, /a PR as its URL \(`medium https:\/\/github\.com\/<owner\/repo>\/pull\/123`\)/);
  assert.match(text, /When it fails or prints another repo, [^\n]*`skipped: session folder is not <owner\/repo>`, and the manual pass runs/);
});

// #524: in both probe runs on Claude Code 2.1.330, native code-review marked a broken CLAUDE.md rule Nit, so step 4
// reads the marks as hints and does not dismiss a rule Nit as taste.
test('the review skill reads code-review marks as hints and acts on CLAUDE.md Nits', () => {
  const step4 = read('skills/review/SKILL.md').split('## 4. Fix or card')[1].split('## 5.')[0];
  assert.match(step4, /`code-review`'s marks\*\* \(Important, Pre-existing, Nit\) are hints/);
  assert.match(step4, /a Nit that breaks a CLAUDE\.md rule is real: fix it in our own change, report it on another author's/);
});

// The 2026-11-22 tune: "the day after its date" read 6 of 105 reviews, and `git log -1` on tune-notes.md gives the
// file's newest commit (a later trim moves the window). The window starts at the commit that added the note's line.
test('the self-tune window starts at the commit that added the newest note', () => {
  const step7 = read('skills/review/SKILL.md').split('## 7. Self-tune')[1];
  assert.match(step7, /--since <that note's --until> --until <now, from date -Iseconds>/);
  assert.match(step7, /git log --reverse --format=%cI -S '- <note date>:' -- skills\/review\/references\/tune-notes\.md/);
  assert.doesNotMatch(step7, /git log -1 /);
});
