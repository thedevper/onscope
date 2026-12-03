// Each .d.mts beside a .mjs (the types `claude plugin validate --strict` reads for a .mjs a mod or a mod test imports,
// #786) declares only values its .mjs still exports, so a value the .mjs dropped or renamed is caught here rather than
// type-checking clean and reading as undefined in the pane. Names only: a changed signature or literal value is not
// compared. A .d.mts may declare less than the .mjs exports (only what the mods use): a mod that uses an undeclared
// value fails validate --strict itself.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../../helpers.mjs';
import { repoFiles } from './roots.mjs';

// The value names a declaration file exports (types and interfaces are not values).
const declared = (text) => [
  ...[...text.matchAll(/^export\s+(?:declare\s+)?(?:const|let|var|function|async\s+function|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]),
  ...[...text.matchAll(/^export\s+(?:declare\s+)?\{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter((x) => x && !/^type\s/.test(x)).map((x) => x.split(/\s+as\s+/).at(-1))),
].sort();

test('every value a .d.mts declares is exported by its .mjs', async () => {
  const pairs = repoFiles().filter((f) => f.endsWith('.d.mts'));
  assert.ok(pairs.length >= 5, `found ${pairs.length} .d.mts files`);
  for (const d of pairs) {
    const mjs = d.replace(/\.d\.mts$/, '.mjs');
    const values = new Set(Object.keys(await import(pathToFileURL(join(ROOT, mjs)).href)));
    const names = declared(readFileSync(join(ROOT, d), 'utf8'));
    assert.ok(names.length > 0, `${d} declares no value`);
    assert.deepEqual(names.filter((n) => !values.has(n)), [], `${d} declares values ${mjs} does not export`);
  }
});

test('the declared names are read from every export form a .d.mts uses', () => {
  const text = 'export declare const A: string\nexport declare function b(x: string): string\nexport function c(): void\nexport const D = 1\nexport type T = string\nexport interface I { x: 1 }\nexport { e, f as g, type H, type J as K }\n';
  assert.deepEqual(declared(text), ['A', 'D', 'b', 'c', 'e', 'g'].sort());
});
