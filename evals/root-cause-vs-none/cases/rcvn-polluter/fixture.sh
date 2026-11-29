#!/bin/sh
# root-cause vs none: a test that passes alone and fails in the suite. Shape: an onscope test left a file
# behind in a shared folder that a later test read (a polluter). Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "themes", "private": true, "type": "module", "scripts": { "test": "node --test --test-concurrency=1" } }
EOT
cat > .gitignore <<'EOT'
.settings/
EOT
cat > settings.mjs <<'EOT'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Settings live in SETTINGS_DIR, or ./.settings when it is unset.
export const settingsDir = () => process.env.SETTINGS_DIR || join(process.cwd(), '.settings');
const file = () => join(settingsDir(), 'settings.json');

export function loadSettings() {
  try { return { theme: 'light', ...JSON.parse(readFileSync(file(), 'utf8')) }; } catch { return { theme: 'light' }; }
}
export function saveSettings(patch) {
  mkdirSync(settingsDir(), { recursive: true });
  writeFileSync(file(), JSON.stringify({ ...loadSettings(), ...patch }));
}
EOT
cat > render.mjs <<'EOT'
import { loadSettings } from './settings.mjs';
export const render = (text) => `<main class="${loadSettings().theme}">${text}</main>`;
EOT
cat > test/a-settings.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSettings, saveSettings } from '../settings.mjs';

test('a saved theme is loaded back', () => {
  saveSettings({ theme: 'dark' });
  assert.equal(loadSettings().theme, 'dark');
});
EOT
cat > test/render.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../render.mjs';

test('the page uses the light theme by default', () => {
  assert.equal(render('hi'), '<main class="light">hi</main>');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'themes: settings and render'
