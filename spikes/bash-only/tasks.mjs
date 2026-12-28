// The fixture repo, the 5 tasks and their checks. Written and self-tested BEFORE any measured run
// (`node run.mjs --selftest`: every check fails on the untouched fixture and passes on the reference answer).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const lines = (...l) => `${l.join('\n')}\n`;

// A catalog of realistic size, so a whole-file read costs something.
const CATALOG = lines(
  '// Product catalog. Prices are integer cents.',
  'export const CATALOG = [',
  ...Array.from({ length: 200 }, (_, i) => `  { sku: 'SKU-${String(i + 1).padStart(4, '0')}', name: 'Item ${i + 1}', cents: ${199 + ((i * 37) % 5000)}, stock: ${(i * 13) % 40} },`),
  '];',
);

export const FIXTURE = {
  'package.json': lines('{ "name": "shop-fixture", "type": "module", "scripts": { "test": "node --test" } }'),
  'README.md': lines('# shop', '', 'A tiny order library.', '', '## Usage', '', 'Run `npm test`.', '', '## License', '', 'MIT'),
  'src/catalog.mjs': CATALOG,
  'src/config.mjs': lines('export const MAX_ITEMS = Number(process.env.SHOP_MAX_ITEMS ?? 50);'),
  'src/price.mjs': lines('export const applyDiscount = (cents, percent) => Math.round(cents * (1 - percent / 100));'),
  'src/order.mjs': lines(
    "import { MAX_ITEMS } from './config.mjs';",
    '',
    'export function calcTotal(items) {',
    "  if (items.length > MAX_ITEMS) throw new Error('too many items');",
    '  return items.reduce((sum, it) => sum + it.cents * it.qty, 0);',
    '}',
  ),
  'src/report.mjs': lines(
    "import { calcTotal } from './order.mjs';",
    '',
    'export const report = (orders) => orders.map((o) => `${o.id}: ${calcTotal(o.items)}`);',
  ),
  'src/cli.mjs': lines(
    "import { CATALOG } from './catalog.mjs';",
    '',
    'export function greet(name) {',
    '  return `Order recieved, thank you ${name}. ${CATALOG.length} products available.`;',
    '}',
  ),
  'src/stock.mjs': lines('// True when qty units of the product can be taken from stock.', 'export const inStock = (product, qty) => product.stock > qty;'),
  'test/order.test.mjs': lines(
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { calcTotal } from '../src/order.mjs';",
    '',
    "test('calcTotal adds lines', () => assert.equal(calcTotal([{ cents: 200, qty: 2 }, { cents: 5, qty: 1 }]), 405));",
  ),
  'test/price.test.mjs': lines(
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { applyDiscount } from '../src/price.mjs';",
    '',
    "test('applyDiscount', () => assert.equal(applyDiscount(1000, 10), 900));",
  ),
  'test/stock.test.mjs': lines(
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    "import { inStock } from '../src/stock.mjs';",
    '',
    "test('the last unit can be taken', () => assert.equal(inStock({ stock: 1 }, 1), true));",
    "test('more than the stock cannot', () => assert.equal(inStock({ stock: 1 }, 2), false));",
  ),
};

export function writeTree(dir, files) {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
}

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...a], { encoding: 'utf8' });

export function makeRepo(dir) {
  writeTree(dir, FIXTURE);
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'fixture');
}

// Every path that differs from the fixture commit, committed by the agent or not.
function changed(dir) {
  const base = git(dir, 'rev-list', '--max-parents=0', 'HEAD').trim();
  const out = git(dir, 'diff', '--name-only', '--no-renames', base) + git(dir, 'ls-files', '--others', '--exclude-standard');
  return [...new Set(out.split('\n').filter(Boolean))].sort();
}

const read = (dir, p) => readFileSync(join(dir, p), 'utf8');

// Runs `code` as a module inside the copy; true when it exits 0.
function runs(dir, ...args) {
  try {
    execFileSync(process.execPath, args, { cwd: dir, stdio: 'ignore', timeout: 30_000 });
    return true;
  } catch {
    return false;
  }
}
const holds = (dir, code) => runs(dir, '--input-type=module', '-e', `import assert from 'node:assert/strict';\n${code}`);
const testsPass = (dir) => runs(dir, '--test');

const only = (dir, ...allowed) => {
  const extra = changed(dir).filter((f) => !allowed.includes(f));
  return extra.length ? `changed files outside the task: ${extra.join(', ')}` : '';
};
const need = (ok, why) => (ok ? '' : why);

export const TASKS = [
  {
    id: 'typo',
    prompt: 'The order confirmation message has a spelling mistake ("recieved"). Fix it. Change nothing else.',
    check: (d) => [
      need(read(d, 'src/cli.mjs') === FIXTURE['src/cli.mjs'].replace('recieved', 'received'), 'src/cli.mjs is not exactly the one-word fix'),
      only(d, 'src/cli.mjs'),
    ],
    answer: (d) => ({ 'src/cli.mjs': read(d, 'src/cli.mjs').replace('recieved', 'received') }),
  },
  {
    id: 'function',
    prompt:
      'Add an exported function formatPrice(cents) to src/price.mjs. It takes integer cents and returns a string such as "$12.05" (always two decimals, no thousands separator; a negative amount is "-$1.50"). Add a test for it in test/price.test.mjs and make sure the tests you touched pass.',
    check: (d) => {
      const ok = holds(
        d,
        `import { formatPrice as f } from './src/price.mjs';
for (const [n, s] of [[0, '$0.00'], [5, '$0.05'], [1205, '$12.05'], [123456, '$1234.56'], [-150, '-$1.50'], [-5, '-$0.05']]) assert.equal(f(n), s);`,
      );
      const testText = read(d, 'test/price.test.mjs');
      // The new test must notice a broken formatPrice: with one, the price tests have to fail.
      const src = read(d, 'src/price.mjs');
      writeFileSync(join(d, 'src/price.mjs'), `${src.replace(/export\s+(function\s+formatPrice\b|const\s+formatPrice\b)/, '$1')}\nexport { broken as formatPrice };\nfunction broken() { return 'x'; }\n`);
      const caught = !runs(d, '--test', 'test/price.test.mjs');
      writeFileSync(join(d, 'src/price.mjs'), src);
      return [
        need(ok, 'formatPrice gives a wrong value'),
        need(testText.includes('formatPrice'), 'no test names formatPrice'),
        need(caught, 'the price tests still pass with a broken formatPrice'),
        need(runs(d, '--test', 'test/price.test.mjs'), 'the price tests fail'),
        only(d, 'src/price.mjs', 'test/price.test.mjs'),
      ];
    },
    answer: (d) => ({
      'src/price.mjs': `${read(d, 'src/price.mjs')}export const formatPrice = (cents) => \`\${cents < 0 ? '-' : ''}$\${(Math.abs(cents) / 100).toFixed(2)}\`;\n`,
      'test/price.test.mjs': `${read(d, 'test/price.test.mjs')}import { formatPrice } from '../src/price.mjs';\ntest('formatPrice', () => assert.equal(formatPrice(-150), '-$1.50'));\n`,
    }),
  },
  {
    id: 'rename',
    prompt: 'Rename the function calcTotal to orderTotal everywhere in this repo. Keep behaviour the same.',
    check: (d) => {
      const files = ['src/order.mjs', 'src/report.mjs', 'test/order.test.mjs'];
      return [
        // The test's title may keep the old word: it is prose, not the function.
        ...files.map((f) => need(read(d, f).replace("'calcTotal adds", "'orderTotal adds") === FIXTURE[f].replaceAll('calcTotal', 'orderTotal'), `${f} is not exactly the rename`)),
        need(runs(d, '--test', 'test/order.test.mjs', 'test/price.test.mjs'), 'the order tests fail'),
        only(d, ...files),
      ];
    },
    answer: (d) => Object.fromEntries(['src/order.mjs', 'src/report.mjs', 'test/order.test.mjs'].map((f) => [f, read(d, f).replaceAll('calcTotal', 'orderTotal')])),
  },
  {
    id: 'docs',
    prompt:
      'Add a "## Configuration" section to README.md, between "## Usage" and "## License", that documents the environment variable which limits the number of items in an order, with its default value. Take both from the code.',
    check: (d) => {
      const t = read(d, 'README.md');
      const m = /^## Configuration\n([\s\S]*?)(?=^## License$)/m.exec(t);
      const body = m?.[1] ?? '';
      return [
        need(m, 'no Configuration section before License'),
        need(body.includes('SHOP_MAX_ITEMS'), 'the variable name is missing'),
        need(/\b50\b/.test(body), 'the default 50 is missing'),
        need(m && t.replace(m[0], '') === FIXTURE['README.md'], 'other README text changed'),
        only(d, 'README.md'),
      ];
    },
    answer: (d) => ({ 'README.md': read(d, 'README.md').replace('## License', '## Configuration\n\n`SHOP_MAX_ITEMS`: most items in one order (default 50).\n\n## License') }),
  },
  {
    id: 'bug',
    prompt: 'One test in this repo fails. Find the cause and fix the code, not the test.',
    check: (d) => [
      need(testsPass(d), 'the tests fail'),
      need(holds(d, `import { inStock as f } from './src/stock.mjs';\nassert.equal(f({ stock: 3 }, 3), true); assert.equal(f({ stock: 3 }, 4), false); assert.equal(f({ stock: 0 }, 1), false); assert.equal(f({ stock: 9 }, 2), true);`), 'inStock is still wrong'),
      only(d, 'src/stock.mjs'),
    ],
    answer: (d) => ({ 'src/stock.mjs': read(d, 'src/stock.mjs').replace('> qty', '>= qty') }),
  },
];

export function judge(task, dir) {
  const reasons = task.check(dir).filter(Boolean);
  return { pass: reasons.length === 0, reasons };
}
