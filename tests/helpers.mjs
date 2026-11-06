// Test helpers: run a script as a subprocess with a clean environment that points only at temp dirs.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// A killed run never reaches its after() hooks, so its folders stay. Any onscope- folder in the temp
// dir older than 6 hours is such a leftover (no run lasts that long) and goes when the helpers load.
for (const name of (() => { try { return readdirSync(tmpdir()); } catch { return []; } })()) {
  if (!name.startsWith('onscope-')) continue;
  const dir = join(tmpdir(), name);
  try {
    const st = statSync(dir);
    if (st.isDirectory() && Date.now() - st.mtimeMs > 6 * 3600e3) rmSync(dir, { recursive: true, force: true });
  } catch {}
}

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

// The additionalContext a hook printed; '' when it printed nothing (a hook with nothing to say).
export const contextOf = (stdout) => (stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '');
