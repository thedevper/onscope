import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { loadSettings, saveSettings } from '../settings.mjs';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'settings-')); process.env.SETTINGS_DIR = dir; });
after(() => { delete process.env.SETTINGS_DIR; rmSync(dir, { recursive: true, force: true }); });

test('a saved theme is loaded back', () => {
  saveSettings({ theme: 'dark' });
  assert.equal(loadSettings().theme, 'dark');
});
