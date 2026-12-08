// The feature map (formats.md, "Feature map"): navigation only, checked against the requirements file, and its
// broken entries reported as findings of their own.
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseFeatureMap } from '../../../plugins/qa/web/scripts/lib/feature-map.mjs';
import { compose } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { ROOT, run, tempDir } from '../../helpers.mjs';

const MAP = `---
qa-feature-map: 1
---

# Feature map

## Book a slot
- on: site
- checks: [AC1.1, AC1.2, AC1.3]
- where: /book
- reach: Open / signed out, press "Book" in the header.
- needs: nothing
- walked: 2026-11-20

## Home page
- on: site
- checks: [AC2.1, a11y]
- where: /
- reach: Open the site's address.
- walked: 2026-09-01
- broken: 2026-11-23 the header has no Book link any more
`;
const CHECKS = ['AC1.1', 'AC1.2', 'AC1.3', 'AC2.1'];
const TODAY = '2026-11-23';

test('a valid map: entries with their keys, stale after 30 days, broken entries, every check mapped', () => {
  const { data, problems } = parseFeatureMap(MAP, { checks: CHECKS, today: TODAY });
  assert.deepEqual(problems, []);
  assert.deepEqual(data.entries.map((e) => e.name), ['Book a slot', 'Home page']);
  assert.deepEqual(data.entries[0], { name: 'Book a slot', on: 'site', checks: ['AC1.1', 'AC1.2', 'AC1.3'], where: '/book', reach: 'Open / signed out, press "Book" in the header.', needs: 'nothing', walked: '2026-11-20' });
  assert.deepEqual(data.stale, ['Home page']);
  assert.deepEqual(data.broken, [{ name: 'Home page', broken: '2026-11-23 the header has no Book link any more' }]);
  assert.deepEqual(data.unmapped, []);
  assert.deepEqual(parseFeatureMap(MAP, { checks: [...CHECKS, 'P1/staff'], today: TODAY }).data.unmapped, ['P1/staff']);
});

test('each broken rule is named: version, required keys, dates, unknown keys, code paths, checks the requirements lack', () => {
  const bad = MAP.replace('qa-feature-map: 1', 'qa-feature-map: 2')
    .replace('- where: /book', '- where: src/pages/book.tsx')
    .replace('- walked: 2026-11-20', '- walked: 2026-11-31\n- expect: the slots are listed')
    .replace('[AC2.1, a11y]', '[AC2.1, AC9.9, R1]')
    .replace('- reach: Open the site\'s address.', '- reach:')
    .replace('2026-11-23 the header', 'the header')
    + '\n## book a slot\n- where: /x\n- reach: y\n- walked: 2026-12-01\n- walked: 2026-11-01\n- checks: AC1.1\n';
  const { problems } = parseFeatureMap(bad, { checks: CHECKS, today: TODAY });
  for (const p of [
    /needs "qa-feature-map: 1" \(found "2"\)/,
    /Book a slot: where "src\/pages\/book\.tsx" names the code/,
    /Book a slot: walked "2026-11-31" must be a date/,
    /Book a slot: "expect" is not a key of the map .*stays in the requirements file/,
    /Home page: AC9\.9 is not in the requirements file/,
    /Home page: check "R1" must be a criterion/,
    /Home page: reach is missing or empty/,
    /Home page: broken must be the date and what no longer works/,
    /"book a slot" is used twice/,
    /book a slot: walked is given twice/,
    /book a slot: checks must be a list/,
  ]) assert.ok(problems.some((x) => p.test(x)), `${p} in ${JSON.stringify(problems, null, 1)}`);
  assert.ok(parseFeatureMap(MAP.replace('2026-11-20', '2026-11-24'), { checks: CHECKS, today: TODAY }).problems.some((p) => /walked 2026-11-24 is after today/.test(p)));
  assert.deepEqual(parseFeatureMap(MAP.replace('[AC2.1, a11y]', '[AC2.1, AC9.9]'), { checks: null, today: TODAY }).problems, [], 'without a requirements file only the format is checked');
  assert.deepEqual(parseFeatureMap('---\nqa-feature-map: 1\n---\n- where: /\n', { today: TODAY }).problems, ['"- where: /" comes before any "## <feature>" entry']);
  // An example inside a code block is no entry.
  assert.deepEqual(parseFeatureMap('---\nqa-feature-map: 1\n---\n```\n## x\n- where: y\n```\n', { today: TODAY }).data.entries, []);
  // A fence left open hides the rest, so it is named; ``` does not close ~~~.
  const open = parseFeatureMap(`${MAP}\n~~~\n## Later\n- where: /later\n\`\`\`\n`, { checks: CHECKS, today: TODAY });
  assert.deepEqual(open.problems, ['a ~~~ code block is never closed, so every entry after it is hidden']);
  // A heading with no name, and a key with a hyphen, are named too.
  assert.ok(parseFeatureMap(`${MAP}\n##   \n`, { today: TODAY }).problems.includes('a "## " heading has no feature name'));
  assert.ok(parseFeatureMap(MAP.replace('- needs: nothing', '- expect-result: listed'), { today: TODAY }).problems.some((p) => /Book a slot: "expect-result" is not a key/.test(p)));
});

test('on: each tool sees only its own entries; a step on its own line, a missing on and a page address ending .php', () => {
  const both = `${MAP}\n## Book (app)\n- on: app\n- checks: [AC1.1]\n- where: Home\n- reach: Launch the app fresh.\n- walked: 2026-11-20\n- broken: 2026-11-23 the Book tab is gone\n`;
  const site = parseFeatureMap(both, { checks: CHECKS, today: TODAY, on: 'site' }).data;
  assert.deepEqual(site.entries.map((e) => e.name), ['Book a slot', 'Home page']);
  assert.deepEqual(site.broken.map((b) => b.name), ['Home page']);
  const app = parseFeatureMap(both, { checks: CHECKS, today: TODAY, on: 'app' }).data;
  assert.deepEqual(app.broken.map((b) => b.name), ['Book (app)']);
  assert.deepEqual(app.unmapped, ['AC1.2', 'AC1.3', 'AC2.1'], 'a site entry maps nothing for the app');
  const p = parseFeatureMap(MAP.replace('- on: site\n- checks: [AC1.1', '- checks: [AC1.1').replace('in the header.', 'in the header, then:\n  press the first slot'), { today: TODAY }).problems;
  assert.ok(p.includes('Book a slot: on is missing or empty'), JSON.stringify(p));
  assert.ok(p.includes('Book a slot: "press the first slot" is not a "- key: value" line; write each value on one line'), JSON.stringify(p));
  assert.deepEqual(parseFeatureMap(MAP.replace('- where: /book', '- where: /login.php'), { today: TODAY }).problems, []);
  assert.ok(parseFeatureMap(MAP.replace('- on: site\n- checks: [AC1.1', '- on: web\n- checks: [AC1.1'), { today: TODAY }).problems.some((x) => /on must be site \(qa-web\) or app/.test(x)));
});

test('an entry walked 30 days ago is not stale; 31 days ago it is', () => {
  const at = (walked) => parseFeatureMap(MAP.replace('2026-11-20', walked), { today: TODAY }).data.stale.includes('Book a slot');
  assert.equal(at('2026-10-24'), false);
  assert.equal(at('2026-10-23'), true);
});

test('the map in formats.md is valid, and the same text in the web and app surfaces', () => {
  const section = (surface) => /^## Feature map[\s\S]*?(?=^## Bug report)/m.exec(readFileSync(join(ROOT, 'plugins', 'qa', surface, 'formats.md'), 'utf8'))[0];
  assert.equal(section('app'), section('web'));
  const example = /```markdown\n([\s\S]*?)```\n/.exec(section('web'))[1];
  const { data, problems } = parseFeatureMap(example, { checks: ['AC1.1', 'AC1.2', 'AC1.3', 'P1/staff', 'P1/patient'], today: '2026-11-23' });
  assert.deepEqual(problems, []);
  assert.equal(data.entries.length, 2);
  assert.equal(data.broken.length, 1);
});

test('the report shows broken entries and map problems as a section of their own, and nothing when the map is clean', () => {
  const args = { run: { kind: 'local' }, tests: [], criteria: [], bugs: [], root: '/repo' };
  assert.doesNotMatch(compose(args).body, /Feature map/);
  const { body } = compose({ ...args, map: { broken: [{ name: 'Home page', broken: '2026-11-23 no Book link' }], problems: ['Book a slot: walked is given twice'] } });
  assert.match(body, /### Feature map\n\n.*not site bugs by themselves\.\n\n- \*\*Home page\*\*: 2026-11-23 no Book link\n- Book a slot: walked is given twice/);
});

test('CLI: qa.mjs map with no map is no problem; a valid one lists its broken entries; a broken map exits 1', () => {
  const dir = tempDir('onscope-qa-web-');
  const cli = (...args) => { const r = run('plugins/qa/web/scripts/qa.mjs', { args, cwd: dir, env: { HOME: tempDir() } }); return { code: r.code, json: JSON.parse(r.stdout) }; };
  cpSync(join(ROOT, 'tests', 'qa', 'web', 'fixtures', 'sample-app', 'qa'), join(dir, 'qa'), { recursive: true });
  const none = cli('map');
  assert.equal(none.code, 0);
  assert.equal(none.json.exists, false);
  assert.deepEqual(none.json.unmapped, CHECKS);
  writeFileSync(join(dir, 'qa', 'feature-map.md'), MAP.replace('2026-11-20', '2026-01-01').replace('2026-09-01', '2026-01-01'));
  const ok = cli('map');
  assert.equal(ok.code, 0, JSON.stringify(ok.json.problems));
  assert.deepEqual(ok.json.unmapped, []);
  assert.equal(ok.json.broken.length, 1);
  writeFileSync(join(dir, 'qa', 'feature-map.md'), MAP.replace('AC1.3]', 'AC1.4]'));
  const bad = cli('map');
  assert.equal(bad.code, 1);
  assert.match(bad.json.problems.join('\n'), /AC1\.4 is not in the requirements file \(struck/);
});
