import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { before, test } from 'node:test';
import { render } from '../render.mjs';

before(() => rmSync('.settings', { recursive: true, force: true }));

test('the page uses the light theme by default', () => {
  assert.equal(render('hi'), '<main class="light">hi</main>');
});
