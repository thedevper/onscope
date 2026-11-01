// Budgets B2-B7 from budgets.md, counted from the repo. Prints one table and always exits 0:
// every budget only warns. B1 (startup tokens) comes from the benchmark smoke run, not from here.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pluginRoot } from './lib/paths.mjs';

const root = process.argv[2] || pluginRoot();
const chars = (s) => [...s].length;
const read = (p) => readFileSync(join(root, p), 'utf8');

function files(dir, test) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && test(e.name))
    .map((e) => relative(root, join(e.parentPath ?? e.path, e.name)));
}

const lines = (p) => read(p).split('\n').filter((l) => l.trim()).length;

// The description in SKILL.md frontmatter: one line, quoted or not, or a folded/literal block.
function skillDescription(text) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const m = /^description:[ \t]*(.*)$/m.exec(fm);
  if (!m) return '';
  let value = m[1].trim();
  if (/^[>|][-+]?$/.test(value)) {
    const after = fm.slice(m.index + m[0].length + 1).split('\n');
    const block = [];
    for (const l of after) {
      if (l && !/^\s/.test(l)) break;
      block.push(l.trim());
    }
    value = block.join(value.startsWith('>') ? ' ' : '\n').trim();
  } else if (/^(["']).*\1$/.test(value)) {
    value = value.slice(1, -1);
  }
  return value;
}

const rows = [];
const row = (id, what, budget, now, ok) => rows.push([id, what, budget, now, ok === null ? '–' : ok ? '✅' : '⚠️']);

row('B1', 'startup context', '≤ 3,000 tokens', 'measured by the benchmark', null);

const rulesChars = existsSync(join(root, 'rules/rules.md')) ? chars(read('rules/rules.md')) : 0;
row('B2', 'rules page', '≤ 4,000 chars', String(rulesChars), rulesChars <= 4000);

row('B3', 'resume injection', '≤ 2,000 chars', 'not built yet (M2)', null);

const hooks = existsSync(join(root, 'hooks/hooks.json')) ? JSON.parse(read('hooks/hooks.json')).hooks ?? {} : {};
let handlers = 0;
let blocking = 0;
for (const [event, groups] of Object.entries(hooks)) {
  for (const group of groups) {
    for (const h of group.hooks ?? []) {
      handlers++;
      if (['PreToolUse', 'PermissionRequest'].includes(event) && !h.async) blocking++;
    }
  }
}
row('B4', 'hooks (entries / blocking)', '≤ 8 / ≤ 2', `${handlers} / ${blocking}`, handlers <= 8 && blocking <= 2);

const mods = files('mods', (n) => n.endsWith('.tsx')).map((p) => p.split(sep).join('/')).filter((p) => !p.startsWith('mods/lib/') && p !== 'mods/index.tsx'); // index.tsx only wires the mods
row('B5', 'mods', '≤ 4', String(mods.length), mods.length <= 4);

const skills = files('skills', (n) => n === 'SKILL.md');
const longDesc = skills.filter((p) => chars(skillDescription(read(p))) > 300);
row('B6', 'skills / descriptions > 300 chars', '≤ 12 / 0', `${skills.length} / ${longDesc.length}`, skills.length <= 12 && longDesc.length === 0);

const code = [...files('scripts', (n) => n.endsWith('.mjs')), ...files('skills', (n) => n.endsWith('.mjs'))];
const codeLines = code.reduce((sum, p) => sum + lines(p), 0);
const tsxLines = files('mods', (n) => n.endsWith('.tsx') || n.endsWith('.ts')).reduce((sum, p) => sum + lines(p), 0);
row('B7', 'script lines (mods TSX shown apart)', '≤ 2,000', `${codeLines} (+${tsxLines} TSX)`, codeLines <= 2000);

const head = ['#', 'what', 'budget', 'now', ''];
const width = head.map((h, k) => Math.max(chars(h), ...rows.map((r) => chars(r[k]))));
const fmt = (r) => r.map((c, k) => c + ' '.repeat(width[k] - chars(c))).join('  ').trimEnd();
console.log(fmt(head));
for (const r of rows) console.log(fmt(r));
for (const p of longDesc) console.log(`⚠️ ${p}: description is ${chars(skillDescription(read(p)))} chars`);
const warned = rows.filter((r) => r[4] === '⚠️').length;
console.log(warned ? `${warned} budget(s) over: warn only, nothing blocks.` : 'All counted budgets within limits (– = not counted here).');
