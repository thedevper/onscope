// qa-web's role file against this onscope (skills/master/scripts/lib/role.mjs), and qa-web without onscope.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../skills/master/scripts/lib/role.mjs';

const QA_WEB = join(ROOT, 'plugins', 'qa-web');
const file = JSON.parse(readFileSync(join(QA_WEB, ROLE_FILE), 'utf8'));

test('qa-web declares all three points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa-web@onscope', dir: QA_WEB, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa-web:qa-web']);
  assert.equal(r.doneCheck.blocks, false, 'a failing QA comments on the PR and does not block the merge (owner 2026-11-16)');
});

test("qa-web's done-check names commands and options its own qa.mjs has", () => {
  const qa = readFileSync(join(QA_WEB, 'scripts', 'qa.mjs'), 'utf8');
  const commands = /const commands = \{([\s\S]*?)\n\};/.exec(qa)[1];
  for (const text of [file.doneCheck.run, file.doneCheck.onFail]) {
    for (const [, cmd] of text.matchAll(/qa\.mjs (\w+)/g)) assert.match(commands, new RegExp(`^\\s+${cmd}[,:]`, 'm'), cmd);
    for (const [, flag] of text.matchAll(/qa\.mjs \w+ --(\w[\w-]*)/g)) assert.match(qa, new RegExp(`'?${flag}'?: \\{ type:`), flag);
  }
  // It reads the run's summary key it names, which qa.mjs run prints (report.mjs count).
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.match(readFileSync(join(QA_WEB, 'scripts', 'lib', 'report.mjs'), 'utf8'), /STATUS_WORD = \{ passed: [^}]*failed:/);
});

test('qa-web works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(QA_WEB).filter((f) => /\.(m?js|ts)$/.test(f));
  assert.ok(code.length > 3);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(QA_WEB, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
});
