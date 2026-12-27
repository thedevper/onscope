// product's design contract check: the shipped templates pass it, and each kind of broken contract fails with a named problem.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkCopy, checkFlows, checkStates, hexToRgb, parseTokens, ratio, requirementIds } from '../../plugins/product/scripts/contract.mjs';
import { ROOT, tempDir } from '../helpers.mjs';

const SCRIPT = join(ROOT, 'plugins', 'product', 'scripts', 'contract.mjs');
const TEMPLATES = join(ROOT, 'plugins', 'product', 'skills', 'product', 'templates', 'design');

const cli = (args, cwd = tempDir()) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};
// A copy of the templates in a temp repo, with `edit(name, text)` returning the file's new text.
function contract(edits = {}) {
  const root = tempDir('onscope-product-design-');
  const dir = join(root, 'design');
  cpSync(TEMPLATES, dir, { recursive: true });
  for (const [f, edit] of Object.entries(edits)) writeFileSync(join(dir, f), edit(readFileSync(join(dir, f), 'utf8')));
  return root;
}
const problems = (out, name) => out.checks.find((c) => c.name === name).problems;
const tokens = (doc) => parseTokens(doc).problems;
const C = (hex) => ({ colorSpace: 'srgb', components: hexToRgb(hex), hex });

test('the shipped templates pass every check, from the repo root by default', () => {
  const r = cli(['check'], contract());
  assert.equal(r.code, 0, JSON.stringify(r.out, null, 1));
  assert.deepEqual(r.out.checks.map((c) => c.name), ['files', 'tokens', 'states', 'flows', 'copy', 'contrast', 'design-md']);
  assert.ok(r.out.checks.find((c) => c.name === 'contrast').pairs.length >= 6);
});

test('no design folder, or a missing file, fails and says what is missing', () => {
  const none = cli(['check']);
  assert.equal(none.code, 1);
  assert.match(none.out.problem, /no design contract/);
  const root = contract();
  renameSync(join(root, 'design', 'copy.md'), join(root, 'copy.md'));
  const out = cli(['check'], root);
  assert.equal(out.code, 1);
  assert.deepEqual(problems(out.out, 'files'), ['copy.md is missing']);
});

test('contrast: WCAG 2 ratios match known values, and a pair below its minimum fails the check', () => {
  assert.equal(Math.round(ratio(hexToRgb('#000'), hexToRgb('#fff')) * 100) / 100, 21);
  assert.equal(Math.round(ratio(hexToRgb('#767676'), hexToRgb('#ffffff')) * 100) / 100, 4.54);
  assert.deepEqual(cli(['contrast', '#777777', '#ffffff']).out, { ratio: 4.48, text: false, largeText: true, ui: true });
  const root = contract({ 'design.tokens.json': (s) => s.replace('"#6b7280"', '"#777777"').replace('[0.42, 0.447, 0.502]', '[0.4667, 0.4667, 0.4667]'), 'DESIGN.md': (s) => s.replaceAll('"#6b7280"', '"#777777"') });
  const out = cli(['check'], root);
  assert.equal(out.code, 1);
  assert.deepEqual(problems(out.out, 'contrast'), ['{color.text-muted} on {color.surface}: 4.48:1 is below 4.5:1 for text (WCAG 2.2 AA)']);
  assert.deepEqual(problems(out.out, 'design-md'), []);
});

test('contrast: an unknown use, a missing token, a see-through or unmeasurable colour, and no pairs at all are each named', () => {
  const root = contract({
    'DESIGN.md': (s) => s.replace('| {color.border} | {color.surface} | ui |', '| {color.border} | {color.surface} | icon |\n| {color.nope} | {color.surface} | text |\n| {color.glass} | {color.surface} | text |\n| {color.wide} | {color.surface} | text |'),
    'design.tokens.json': (s) => {
      const j = JSON.parse(s);
      j.color.glass = { $value: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.5 } };
      // A hex fallback on another colour space cannot be checked against its components, so it is not measured either.
      j.color.wide = { $value: { colorSpace: 'oklch', components: [0.5, 0.1, 200], hex: '#ffffff' } };
      return JSON.stringify(j);
    },
  });
  const p = problems(cli(['check'], root).out, 'contrast');
  assert.ok(p.some((x) => /use "icon" is not text, large-text or ui/.test(x)), p.join('\n'));
  assert.ok(p.some((x) => /color\.nope is not a color token/.test(x)));
  assert.ok(p.some((x) => /\{color\.glass\}.*cannot be measured/.test(x)));
  assert.ok(p.some((x) => /\{color\.wide\}.*cannot be measured/.test(x)));
  const empty = contract({ 'DESIGN.md': (s) => s.replace(/\| \{color[^\n]*\n/g, '') });
  assert.match(problems(cli(['check'], empty).out, 'contrast')[0], /lists no contrast pair/);
});

test('states: a component that leaves a state unaccounted for, or gives no reason, fails; synonyms count', () => {
  const md = (body) => `# Components\n\n## Card\n\n${body}\n`;
  assert.deepEqual(checkStates(md('- **States:** default, hover, focus-visible, pressed, disabled, loading, error, empty')).problems, []);
  assert.deepEqual(checkStates(md('- **States:** default, hover\n- **Not applicable:** focus (not interactive), active (not interactive), disabled (never off), loading (static), error (static), empty (always has content)')).problems, []);
  assert.deepEqual(checkStates(md('- **States:** default, hover, focus')).problems, ['Card: states active, disabled, loading, error, empty are neither designed nor listed under Not applicable with a reason']);
  assert.match(checkStates(md('- **States:** default, hover, focus, active, disabled, loading, error\n- **Not applicable:** empty')).problems[0], /"empty" under Not applicable needs a reason/);
  assert.match(checkStates(md('- **States:** default, glowing, hover, focus, active, disabled, loading, error, empty')).problems[0], /unknown state glowing/);
  assert.deepEqual(checkStates(md('- **Purpose:** shows a thing')).problems, ['Card: no "- **States:**" line']);
  // A second States or Not applicable line adds to the first; `code` marks around a name are fine.
  assert.deepEqual(checkStates(md('- **States:** default, hover\n- **Not applicable:** focus (static), active (static)\n- **Not applicable:** `disabled` (never off), loading (static), error (static), empty (always full)')).problems, []);
  assert.deepEqual(checkStates(md('- **States:** default, hover, focus, active\n- **States:** disabled, loading, error, empty')).problems, []);
  assert.deepEqual(checkStates('# Components\n').problems, ['components.md has no component (a "## Name" section)']);
  // A "## Heading" inside a code block is an example, not a component.
  assert.equal(checkStates(md('- **States:** default, hover, focus, active, disabled, loading, error, empty\n\n```md\n## Not a component\n```')).count, 1);
});

test('tokens: the DTCG 2025.10 rules - type required, names, value shapes, aliases and loops, groups and $extends', () => {
  assert.deepEqual(tokens({ color: { $type: 'color', a: { $value: C('#112233') }, b: { $value: '{color.a}' } } }), []);
  assert.deepEqual(tokens({ a: { $value: 4 } }), ['a: no $type on the token or a parent group']);
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: '#ff0000' } } }), ['c.a: a color $value is an object {colorSpace, components, alpha?, hex?} (2025.10), not a string']);
  assert.deepEqual(tokens({ s: { $type: 'dimension', a: { $value: '4px' } } }), ['s.a: a dimension is {value: number, unit: "px" | "rem"}']);
  assert.deepEqual(tokens({ d: { $type: 'duration', a: { $value: { value: 1, unit: 'min' } } } }), ['d.a: a duration is {value: number, unit: "ms" | "s"}']);
  assert.deepEqual(tokens({ e: { $type: 'cubicBezier', a: { $value: [1.2, 0, 0, 1] } } }), ['e.a: a cubicBezier is [x1, y1, x2, y2] with x1 and x2 from 0 to 1']);
  assert.deepEqual(tokens({ w: { $type: 'fontWeight', a: { $value: 'semibold' }, b: { $value: 'semi-bold' } } }), ['w.a: a fontWeight is 1-1000 or a DTCG weight name such as "bold"']);
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: { colorSpace: 'srgb', components: [1.2, 0, 0] } } } }), ['c.a: component 0 (1.2) is outside srgb\'s range']);
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: { colorSpace: 'hsl', components: [360, 50, 50] } } } }), ['c.a: component 0 (360) is outside hsl\'s range']);
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: { colorSpace: 'cmyk', components: [0, 0, 0] } } } }), ['c.a: colorSpace "cmyk" is not one DTCG names']);
  assert.deepEqual(tokens({ c: { $type: 'color', 'a.b': { $value: C('#000000') } } }), ['c: the name "a.b" holds {, } or .']);
  const loop = tokens({ n: { $type: 'number', a: { $value: '{n.b}' }, b: { $value: '{n.a}' } } });
  assert.equal(loop.length, 1);
  assert.match(loop[0], /alias cycle/);
  assert.deepEqual(tokens({ n: { $type: 'number', a: { $value: '{n.zz}' } } }), ['n.a: alias {n.zz} names no token']);
  assert.deepEqual(tokens({ n: { $type: 'number', a: { $value: 1 } }, c: { $type: 'color', a: { $value: '{n.a}' } } }), ['c.a: is color but its alias {n.a} is number']);
  assert.deepEqual(tokens({ a: { $value: 1, $type: 'number', child: { $value: 2 } } }), ['a: a token cannot also hold child (an object with $value is a token, not a group)']);
  assert.deepEqual(tokens({ a: { $type: 'number', $sorted: true, x: { $value: 1 } } }), ['a: $sorted is not a DTCG 2025.10 group property']);
  assert.deepEqual(tokens({ a: { $type: 'colour', x: { $value: 1 } } }), ['a: $type "colour" is not a DTCG type']);
  // An alias does not repeat its target's problem; a hex fallback must be the colour the components give.
  assert.deepEqual(tokens({ p: { $type: 'color', a: { $value: { colorSpace: 'srgb', components: [2, 0, 0] } } }, c: { $type: 'color', b: { $value: '{p.a}' } } }), ["p.a: component 0 (2) is outside srgb's range"]);
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: { colorSpace: 'srgb', components: [0, 0, 0], hex: '#ffffff' } } } }), ['c.a: hex #ffffff is not the colour its components give']);
  // $extends copies the base group's tokens and type; the extending group's own entries win.
  const ext = parseTokens({ base: { $type: 'dimension', sm: { $value: { value: 4, unit: 'px' } }, md: { $value: { value: 8, unit: 'px' } } }, dense: { $extends: '{base}', md: { $value: { value: 6, unit: 'px' } } } });
  assert.deepEqual(ext.problems, []);
  assert.deepEqual([ext.tokens.get('dense.sm').value.value, ext.tokens.get('dense.md').value.value], [4, 6]);
  assert.match(tokens({ a: { $extends: '{b}' }, b: { $extends: '{a}' } })[0], /cycle/);
  assert.match(tokens({ a: { $type: 'number', x: { $extends: '{a}' }, y: { $value: 1 } } })[0], /a\.x: \$extends makes a cycle through a/);
  assert.deepEqual(tokens({ a: { $extends: '{base.sm}' }, base: { $type: 'number', sm: { $value: 1 } } }), ['a: $extends must name a group as {group.path}']);
  // Composite values check their parts, aliases included.
  assert.deepEqual(tokens({ c: { $type: 'color', a: { $value: C('#000000') } }, b: { $type: 'border', x: { $value: { color: '{c.a}', width: { value: 1, unit: 'px' }, style: 'solid' } }, y: { $value: { color: '{c.a}', width: 1, style: 'wavy' } } } }), ['b.y: width: a dimension is {value: number, unit: "px" | "rem"}']);
  assert.deepEqual(tokens({ t: { $type: 'typography', a: { $value: { fontFamily: 'Inter', fontSize: { value: 1, unit: 'rem' }, fontWeight: 400, letterSpacing: { value: 0, unit: 'px' }, lineHeight: '150%' } } } }), ['t.a: lineHeight: a number is a JSON number']);
});

test('design-md: drift between DESIGN.md colours and the tokens, sections out of order, a duplicate section, bad JSON', () => {
  const drift = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace('primary: "#1d4ed8"', 'primary: "#1d4ed9"').replace('  error: "#b91c1c"\n', '  error: "#b91c1c"\n  accent: "#ff00ff"\n') })).out;
  assert.deepEqual(problems(drift, 'design-md'), ['DESIGN.md colour primary (#1d4ed9) differs from the token color.primary', 'DESIGN.md colour accent has no token color.accent in design.tokens.json']);
  const order = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace('## Shapes', '## Overview') })).out;
  assert.deepEqual(problems(order, 'design-md'), ['DESIGN.md: the section "Overview" appears twice']);
  const swapped = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace('## Typography', '## TMP').replace('## Colors', '## Typography').replace('## TMP', '## Colors') })).out;
  assert.match(problems(swapped, 'design-md')[0], /sections run Overview, Typography, Colors/);
  const bad = cli(['check'], contract({ 'design.tokens.json': (s) => s.slice(0, -5) })).out;
  assert.match(problems(bad, 'tokens')[0], /is not JSON/);
});

test('CRLF files are read as LF: the colour drift is still caught and the States lines still count', () => {
  const crlf = (s) => s.replace(/\n/g, '\r\n');
  const out = cli(['check'], contract({ 'DESIGN.md': (s) => crlf(s.replace('primary: "#1d4ed8"', 'primary: "#1d4ed9"')), 'components.md': crlf })).out;
  assert.deepEqual(problems(out, 'design-md'), ['DESIGN.md colour primary (#1d4ed9) differs from the token color.primary']);
  assert.deepEqual(problems(out, 'states'), []);
});

test('a colors: line in a form the reader cannot read is named, not skipped', () => {
  const out = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace('  error: "#b91c1c"\n', '  error: "#b91c1c"\n  brand:\n    main: "#123456"\n') })).out;
  assert.deepEqual(problems(out, 'design-md'), ['DESIGN.md colors: cannot read "brand:"; write each as name: "#rrggbb", flat, named as its color.<name> token', 'DESIGN.md colour main has no token color.main in design.tokens.json']);
});

test('run through a symlinked install path, the CLI still checks (a silent exit 0 would pass the doneCheck)', () => {
  const link = join(tempDir(), 'contract.mjs');
  symlinkSync(SCRIPT, link);
  const r = spawnSync(process.execPath, [link, 'check'], { cwd: tempDir(), encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(JSON.parse(r.stdout).problem, /no design contract/);
});

test('front matter with a BOM or a comment after colors: is still compared, and a DESIGN.md without one is named', () => {
  const drift = (s) => s.replace('primary: "#1d4ed8"', 'primary: "#1d4ed9"');
  const bom = cli(['check'], contract({ 'DESIGN.md': (s) => `\uFEFF${drift(s)}` })).out;
  assert.deepEqual(problems(bom, 'design-md'), ['DESIGN.md colour primary (#1d4ed9) differs from the token color.primary']);
  const comment = cli(['check'], contract({ 'DESIGN.md': (s) => drift(s).replace(/^colors:$/m, 'colors: # brand palette') })).out;
  assert.deepEqual(problems(comment, 'design-md'), ['DESIGN.md colour primary (#1d4ed9) differs from the token color.primary']);
  const none = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace(/^---\n[\s\S]*?\n---\n/, '') })).out;
  assert.match(problems(none, 'design-md')[0], /no colors: map/);
});

test('fenced examples in DESIGN.md are not sections or contrast pairs', () => {
  const out = cli(['check'], contract({ 'DESIGN.md': (s) => s.replace('## Shapes', '```md\n## Overview\n| {color.nope} | {color.surface} | text |\n```\n\n## Shapes') })).out;
  assert.deepEqual(problems(out, 'design-md'), []);
  assert.deepEqual(problems(out, 'contrast'), []);
});

test('a ratio that rounds to its minimum is shown with three decimals, never "4.5:1 is below 4.5:1"', () => {
  // #617d6e on white is 4.4998:1, which rounds to 4.5.
  const out = cli(['check'], contract({ 'design.tokens.json': (s) => {
    const j = JSON.parse(s);
    j.color['text-muted'].$value = C('#617d6e');
    return JSON.stringify(j);
  } })).out;
  const p = problems(out, 'contrast').find((x) => x.startsWith('{color.text-muted}'));
  assert.ok(p, JSON.stringify(problems(out, 'contrast')));
  assert.doesNotMatch(p, /: 4\.5:1 is below 4\.5:1/);
  assert.match(p, /: 4\.499:1 is below 4\.5:1/);
});

test('an alias to a group with $root names the $root token, also in the contrast table', () => {
  const doc = { color: { $type: 'color', accent: { $root: { $value: C('#1d4ed8') }, light: { $value: C('#dbeafe') } }, link: { $value: '{color.accent}' } } };
  assert.deepEqual(tokens(doc), []);
  assert.deepEqual(parseTokens(doc).tokens.get('color.link').value, C('#1d4ed8'));
  const out = cli(['check'], contract({
    'design.tokens.json': (s) => {
      const j = JSON.parse(s);
      j.color.accent = { $root: { $value: C('#1d4ed8') } };
      return JSON.stringify(j);
    },
    'DESIGN.md': (s) => s.replace('| {color.border} | {color.surface} | ui |', '| {color.border} | {color.surface} | ui |\n| {color.accent} | {color.surface} | text |'),
  })).out;
  assert.deepEqual(problems(out, 'tokens'), []);
  assert.ok(out.checks.find((c) => c.name === 'contrast').pairs.some((p) => p.pair === '{color.accent} on {color.surface}'));
});

test('flows: each cites its criteria in qa-web id form and has error, empty and exit paths; an empty file fails', () => {
  const flow = (body) => `# Flows\n\n## Book\n\n${body}\n`;
  const full = '- **Error paths:** x\n- **Empty path:** y\n- **Exit:** z';
  assert.deepEqual(checkFlows(flow(`- **Requirement:** R1 / AC1.2, AC1.3\n${full}`)).problems, []);
  assert.deepEqual(checkFlows(flow(`- **Requirement:** R1 / AC1.2; R2 / AC2.1\n${full}`)).problems, []);
  assert.deepEqual(checkFlows(flow(full)).problems, ['Book: no "- **Requirement:** R1 / AC1.2, AC1.3" line naming the acceptance criteria it rests on']);
  assert.deepEqual(checkFlows(flow(`- **Requirement:** link the acceptance criterion\n${full}`)).problems, ['Book: requirement "link the acceptance criterion" is not in the form R1 / AC1.2, AC1.3']);
  assert.deepEqual(checkFlows(flow(`- **Requirement:** R1 / AC2.1\n${full}`)).problems, ['Book: AC2.1 is not a criterion of R1']);
  assert.deepEqual(checkFlows(flow('- **Requirement:** R1 / AC1.1\n- **Error paths:** x')).problems, ['Book: no "- **Empty path:**" line', 'Book: no "- **Exit:**" line']);
  assert.deepEqual(checkFlows('# Flows\n').problems, ['flows.md has no flow (a "## Name" section per user task)']);
  assert.deepEqual(checkFlows('# Flows\n\n```md\n## Example\n```\n').problems, ['flows.md has no flow (a "## Name" section per user task)']);
  // With the requirements file, every cited id must be live in it; a struck criterion is not.
  const ids = requirementIds('# Requirements\n\n## R1 Book\n\n- AC1.1 one\n- [x] AC1.2 two\n- ~~AC1.3 gone~~\n\n```md\n## R9 Example\n```\n');
  assert.deepEqual([...ids], ['R1', 'AC1.1', 'AC1.2']);
  assert.deepEqual(checkFlows(flow(`- **Requirement:** R1 / AC1.2, AC1.3\n${full}`), ids).problems, ['Book: AC1.3 is not a live id in qa/requirements.md or qa/requirements/*.md']);
});

test('the flows check reads qa/requirements.md beside design/, and copy.md needs a section', () => {
  const root = contract({ 'copy.md': () => '# Copy\n\nNothing yet.\n' });
  mkdirSync(join(root, 'qa'));
  writeFileSync(join(root, 'qa', 'requirements.md'), '# Requirements\n\n## R1 Sign in\n\n- AC1.1 one\n');
  const out = cli(['check'], root);
  assert.equal(out.code, 1);
  assert.deepEqual(problems(out.out, 'flows'), ['Sign in: AC1.2 is not a live id in qa/requirements.md or qa/requirements/*.md']);
  assert.deepEqual(problems(out.out, 'copy'), ['copy.md has no section (a "## Strings" table of every interface string by key)']);
  assert.deepEqual(checkCopy('# Copy\n\n## Strings\n').problems, []);
  // An empty flows.md fails the whole check.
  assert.equal(cli(['check'], contract({ 'flows.md': () => '' })).code, 1);
});

test('usage errors exit 2', () => {
  assert.equal(cli([]).code, 2);
  assert.equal(cli(['check', '--dir']).code, 2);
  assert.equal(cli(['check', '--dir', '--other']).code, 2);
  assert.equal(cli(['check', '--strict']).code, 2);
  assert.equal(cli(['check', 'design', 'extra']).code, 2);
  assert.equal(cli(['contrast', '#000', '#fff', '#111']).code, 2);
  assert.equal(cli(['contrast', 'red', '#fff']).code, 2);
});
