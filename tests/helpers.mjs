// Test helpers: run a script as a subprocess with a clean environment that points only at temp dirs.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Each temp dir is removed when the test that made it ends (or the file ends, when made outside a test),
// so a full run leaves nothing behind; some tests copy the node binary into theirs.
export function tempDir(prefix = 'onscope-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// env holds only PATH plus what the test passes, so the real HOME and CLAUDE_CONFIG_DIR never leak in.
export function run(script, { args = [], env = {}, input = '', cwd } = {}) {
  if (!env.HOME) throw new Error('tests must pass a temp HOME');
  const res = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    env: { PATH: process.env.PATH, ...env },
    input,
    cwd,
    encoding: 'utf8',
  });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}
