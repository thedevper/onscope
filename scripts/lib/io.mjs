// Small I/O helpers: read hook stdin, read JSON, write JSON atomically.
import { chmodSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// Hook input arrives as JSON on stdin. Never throws: no stdin or bad JSON gives {}.
export async function readStdin() {
  if (process.stdin.isTTY) return {};
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

// undefined when the file is missing; throws when it exists but is not valid JSON.
export function readJson(path) {
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${path} is not valid JSON: ${err.message}`);
  }
}

// Write a temp file beside the target, check it parses back to the same JSON, then rename.
// The target is never replaced by invalid JSON. A symlinked target keeps its link: the real
// file behind it is replaced. The old file's mode is kept.
export function writeJsonAtomic(path, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const target = existsSync(path) ? realpathSync(path) : path;
  const tmp = join(dirname(target), `.${basename(target)}.${process.pid}.${Date.now()}.tmp`);
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const back = readFileSync(tmp, 'utf8');
    if (JSON.stringify(JSON.parse(back)) !== JSON.stringify(value)) throw new Error('temp file does not match what was meant to be written');
    if (existsSync(target)) chmodSync(tmp, statSync(target).mode & 0o777);
    renameSync(tmp, target);
  } catch (err) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw err;
  }
}
