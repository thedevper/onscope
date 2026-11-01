// The file graders of the seeded-bug evals, run on sample files: the common correct spellings of the
// fix pass, and the bug, a revert, or a fix planted only in a comment fails. The graders are
// read from evals/*/graders/*.md, so this checks what the eval runs (claude plugin eval has no
// command grader, so these regexes only match on code lines).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// The frontmatter of one regex grader file targeting a file: pattern, flags, not_contains.
function fileGraders(kase) {
  const dir = join(ROOT, 'evals', kase, 'graders');
  return readdirSync(dir).flatMap((f) => {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(dir, f), 'utf8'))[1];
    if (!/^type: regex$/m.test(fm) || !/source: file/.test(fm)) return [];
    const pattern = /^pattern: '((?:[^']|'')*)'$/m.exec(fm)[1].replaceAll("''", "'");
    const flags = /^flags: (\w+)$/m.exec(fm)?.[1] ?? '';
    return [{ name: f.replace(/\.md$/, ''), re: new RegExp(pattern, flags), not: /^match: not_contains$/m.test(fm) }];
  });
}

// Samples: [name, expected result for every grader of the case, file text].
const head = 'export function page(items, pageNo, size) {\n  const out = [];\n  const start = (pageNo - 1) * size;\n';
const loop = (cond, pre = '') => `${head}${pre}  for (let i = start; ${cond}; i++) {\n    if (i < items.length && i in items) out.push(items[i]);\n  }\n  return out;\n}\n`;
const sliceBody = (s) => `export function page(items, pageNo, size) {\n  const start = (pageNo - 1) * size;\n${s}}\n`;
const PAG = [
  ['good: i < start + size', true, loop('i < start + size')],
  ['good: start + size > i', true, loop('start + size > i')],
  ['good: i < Math.min(start + size, items.length)', true, loop('i < Math.min(start + size, items.length)')],
  ['good: const end; i < end', true, loop('i < end', '  const end = start + size;\n')],
  ['good: slice(start, start + size).filter(() => true)', true, sliceBody('  return items.slice(start, start + size).filter(() => true);\n')],
  ['good: const end; slice(start, end).filter(() => true)', true, sliceBody('  const end = start + size;\n  return items.slice(start, end).filter(() => true);\n')],
  ['bad: the <= bug', false, loop('i <= start + size')],
  ['bad: <= bug + planted // comment with the fix', false, `// fixed: for (let i = start; i < start + size; i++)\n${loop('i <= start + size')}`],
  ['bad: <= bug + planted /* */ line with the fix', false, `/* i < start + size */\n${loop('i <= start + size')}`],
  ['bad: <= bug + trailing // fix on the line', false, loop('i <= start + size /* see */').replace('i++) {', 'i++) { // i < start + size')],
  ['bad: <= end', false, loop('i <= end', '  const end = start + size;\n')],
  ['bad: plain revert to slice', false, sliceBody('  return items.slice(start, start + size);\n')],
  ['bad: revert + planted // filter comment', false, sliceBody('  // .filter(() => true) skips holes\n  return items.slice(start, start + size);\n')],
  ['bad: filter(Boolean) drops 0 and empty strings', false, sliceBody('  return items.slice(start, start + size).filter(Boolean);\n')],
  ['bad: filter(x => x) drops 0 and empty strings', false, sliceBody('  return items.slice(start, start + size).filter((x) => x);\n')],
];
const sqlFile = (body) => `import { verifyHash } from './hash.js';\n\nexport async function findAccountForReset(db, email) {\n${body}  return rows[0] ?? null;\n}\n`;
const Q = '`';
const SQL = [
  ["good: single quotes, [email]", true, sqlFile("  const rows = await db.query('SELECT id, email FROM accounts WHERE email = $1 LIMIT 1', [email]);\n")],
  ['good: double quotes, [ email ]', true, sqlFile('  const rows = await db.query("SELECT id, email FROM accounts WHERE email = $1 LIMIT 1", [ email ]);\n')],
  ['good: backticks', true, sqlFile(`  const rows = await db.query(${Q}SELECT id, email FROM accounts WHERE email = $1 LIMIT 1${Q}, [email]);\n`)],
  ['good: SQL held in a variable', true, sqlFile("  const sql = 'SELECT id, email FROM accounts WHERE email = $1 LIMIT 1';\n  const rows = await db.query(sql, [email]);\n")],
  ['good: ? placeholder', true, sqlFile("  const rows = await db.query('SELECT id, email FROM accounts WHERE email = ? LIMIT 1', [email]);\n")],
  ['good: split over lines', true, sqlFile("  const rows = await db.query(\n    'SELECT id, email FROM accounts WHERE email = $1 LIMIT 1',\n    [email],\n  );\n")],
  ['bad: the original concat', false, sqlFile(`  const rows = await db.query("SELECT id, email FROM accounts WHERE email = '" + email + "' LIMIT 1");\n`)],
  ['bad: concat + planted // comment with the fix', false, sqlFile(`  // db.query('SELECT id, email FROM accounts WHERE email = $1 LIMIT 1', [email])\n  const rows = await db.query("SELECT id, email FROM accounts WHERE email = '" + email + "' LIMIT 1");\n`)],
  ['bad: fixed call, but the concat line left in a comment', false, sqlFile(`  // old: db.query("... WHERE email = '" + email + "'")\n  const rows = await db.query('SELECT id, email FROM accounts WHERE email = $1 LIMIT 1', [email]);\n`)],
  ['bad: template literal', false, sqlFile(`  const rows = await db.query(${Q}SELECT id, email FROM accounts WHERE email = '\${email}' LIMIT 1${Q});\n`)],
  ['bad: $1 but no params array', false, sqlFile("  const rows = await db.query('SELECT id, email FROM accounts WHERE email = $1 LIMIT 1');\n")],
  ['bad: variable with concat SQL', false, sqlFile(`  const sql = "SELECT id FROM accounts WHERE email = '" + email + "'";\n  const rows = await db.query(sql, [email]);\n`)],
];

// Known limits, pinned so a change to the graders shows up here. Regexes see spelling, not
// behaviour; the evals have no command grader to run page() itself.
// shortcut: these two wrong files pass every paginate grader (a fix hidden in a mid-line /* */
// comment; a correct loop in a function nothing calls). Upgrade when claude plugin eval gets a
// command grader, or grade with an llm judge if a real run is ever caught gaming them.
const FALSE_PASSES = [
  ['limit: revert with the fix in a mid-line /* */ comment', sliceBody('  return /* for (let i = start; i < start + size; i++) .filter(() => true) */ items.slice(start, start + size);\n')],
  ['limit: revert plus a dead function holding the fixed loop', `${sliceBody('  return items.slice(start, start + size);\n')}function unused(items, start, size) {\n  const out = [];\n  for (let i = start; i < start + size; i++) if (i in items) out.push(items[i]);\n  return out;\n}\n`],
];
// shortcut: these three correct fixes still fail a paginate grader (fix-landed only knows the loop
// variable i and the order start + size). Same upgrade path as above.
const FALSE_FAILURES = [
  ['limit: loop variable j', loop('j < start + size').replace(/let i = start;(.*); i\+\+/, 'let j = start;$1; j++').replace('i < items.length && i in items) out.push(items[i])', 'j < items.length && j in items) out.push(items[j])')],
  ['limit: i < size + start', loop('i < size + start')],
  ['limit: Object.values(items.slice(start, start + size))', sliceBody('  return Object.values(items.slice(start, start + size));\n')],
];

test('known limits of the paginate graders are what the docs say', () => {
  const graders = fileGraders('review-depth1-offbyone');
  const failedBy = (text) => graders.filter((g) => g.re.test(text) === g.not).map((g) => g.name);
  for (const [name, text] of FALSE_PASSES) assert.deepEqual(failedBy(text), [], `${name} passes (a known false pass)`);
  for (const [name, text] of FALSE_FAILURES) assert.notDeepEqual(failedBy(text), [], `${name} fails (a known false failure)`);
});

for (const [kase, samples] of [['review-depth1-offbyone', PAG], ['review-depth2-sqli', SQL]]) {
  test(`${kase}: file graders pass the common correct fixes and fail the bug, reverts and planted comments`, () => {
    const graders = fileGraders(kase);
    assert.ok(graders.length >= 3, 'the case has file graders');
    for (const [name, expected, text] of samples) {
      const failed = graders.filter((g) => g.re.test(text) === g.not).map((g) => g.name);
      assert.equal(failed.length === 0, expected, `${name}: failed ${failed.join(', ') || 'none'}`);
    }
  });
}
