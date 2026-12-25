// The developer's two readers of qa/bugs leave no report out silently either (#1347).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';

const lib = (plugin) => readFileSync(join(ROOT, 'plugins', plugin, 'scripts', 'lib', 'skipped-bugs.mjs'), 'utf8');
const report = (n) => `---\nqa-web-bug: 1\nid: BUG-${n}\ntitle: x\nseverity: low\nstatus: open\n---\n\n## Steps\n1. a\n\n## Expected\nx\n\n## Actual\ny\n`;

test("dev's skipped-bugs.mjs is qa's, byte for byte: each plugin installs on its own", () => {
  assert.equal(lib('dev'), lib('qa'));
});

for (const script of ['build.mjs', 'app.mjs']) {
  test(`${script} bugs: a good report exits 0; a skipped one is named and exits 1`, () => {
    const dir = tempDir('dev-skipped-');
    const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
    const run = () => {
      const r = spawnSync(process.execPath, [join(ROOT, 'plugins', 'dev', 'scripts', script), 'bugs', '--root', dir], { encoding: 'utf8' });
      return { status: r.status, json: JSON.parse(r.stdout) };
    };
    put('qa/bugs/BUG-1-a.md', report(1));
    const good = run();
    assert.equal(good.status, 0, JSON.stringify(good.json));
    assert.deepEqual([good.json.ok, good.json.skipped, good.json.bugs.length], [undefined, undefined, 1]);
    for (const path of ['qa/bugs/BUG-orders-2.md', 'qa/bugs/orders/BUG-3-sub.md', 'qa/api/bugs/BUG-4-api.md', 'qa/app/bugs/BUG-5-app.md', 'qa/cli/bugs/BUG-6-cli.md']) put(path, report(2));
    const r = run();
    assert.equal(r.status, 1, JSON.stringify(r.json));
    assert.equal(r.json.ok, false);
    assert.equal(r.json.bugs.length, 1);
    assert.deepEqual(r.json.skipped.map((s) => s.file).sort(), ['qa/api/bugs/BUG-4-api.md', 'qa/app/bugs/BUG-5-app.md', 'qa/bugs/BUG-orders-2.md', 'qa/bugs/orders/BUG-3-sub.md', 'qa/cli/bugs/BUG-6-cli.md']);
    assert.match(r.json.skipped[0].why, /Move it to qa\/bugs\/BUG-\d+-<slug>\.md/);
  });
}
