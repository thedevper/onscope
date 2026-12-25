// Small I/O helpers: read hook stdin, read JSON, write JSON atomically.
import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// All of stdin as text ('' on a terminal). The chunks are joined before decoding, so a UTF-8
// character split across two chunks is not decoded in halves (#739).
export async function readStdinText() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// Hook input arrives as a JSON object on stdin. No stdin gives {}. Bad JSON gives {} too, or with
// strict throws (as does JSON that is not an object), so a pre-tool safety hook does not take input
// it cannot read for "nothing to check".
export async function readStdin({ strict = false } = {}) {
  const text = await readStdinText();
  if (!text.trim()) return {};
  try {
    const value = JSON.parse(text);
    if (strict && (value === null || typeof value !== 'object' || Array.isArray(value))) throw new TypeError('hook input is not a JSON object');
    return value;
  } catch (err) {
    if (strict) throw err;
    return {};
  }
}

// A rule the user must fix (a bad CLAUDE_CONFIG_DIR or HOME, an unknown option) is one line;
// anything else keeps its stack, so a real bug stays visible.
export function failUncaught(fail) {
  process.on('uncaughtException', (e) => {
    const expected = String(e?.code ?? '').startsWith('ERR_PARSE_ARGS') || /CLAUDE_CONFIG_DIR|no usable home folder|\.json is not valid JSON:/.test(e?.message ?? '');
    fail(expected ? e.message : (e?.stack ?? String(e)));
  });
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

// Like readJson, but a file that cannot be read says why instead of passing for missing: undefined
// only when the file or its folder does not exist; any other failure throws an Error with `code`
// (the fs code, or EPARSE for text that is not JSON). existsSync would call an unreadable folder missing.
export function readJsonStrict(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return undefined;
    throw Object.assign(new Error(`${path} could not be read (${err.code})`), { code: err.code });
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw Object.assign(new Error(`${path} is not valid JSON: ${err.message}`), { code: 'EPARSE' });
  }
}

// Appends `text` as one line to an append-only log. A last line torn by a crash (no newline at its end) is ended first,
// so the new line never glues onto it (#1122). Only a missing file reads as empty; any other read error throws.
export function appendLine(path, text, { mode } = {}) {
  let last;
  let fd;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    if (size) {
      const b = Buffer.alloc(1);
      readSync(fd, b, 0, 1, size - 1);
      last = b[0];
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  appendFileSync(path, `${last !== undefined && last !== 10 ? '\n' : ''}${text}\n`, mode === undefined ? undefined : { mode });
}

// true when path is a symlink whose target does not exist.
export function isDanglingLink(path) {
  try {
    return lstatSync(path).isSymbolicLink() && !existsSync(path);
  } catch {
    return false;
  }
}

// Rename a finished temp file over its target. On Windows a rename fails while another process has the target open, even
// for a read; it is tried again for up to 2 s, each time after check().
export function renameOver(tmp, target, check = () => {}) {
  for (const until = Date.now() + 2000; ; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)) {
    check();
    try {
      return renameSync(tmp, target);
    } catch (err) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || Date.now() > until) throw err;
    }
  }
}

// Write a temp file beside the target, check it parses back to the same JSON, then rename (renameOver).
// The target is never replaced by invalid JSON. A symlinked target keeps its link: the real
// file behind it is replaced. A dangling link is refused. The old file's mode is kept.
// With unchangedSince (a fs.Stats from when the file was read), a file whose size or mtime
// changed since then is not replaced; with unchangedSince null, a file that now exists is not.
export function writeJsonAtomic(path, value, { unchangedSince } = {}) {
  if (isDanglingLink(path)) throw new Error(`${path} is a dangling symlink; fix or remove the link first`);
  const text = JSON.stringify(value, null, 2) + '\n';
  const target = existsSync(path) ? realpathSync(path) : path;
  const dir = dirname(target);
  const tmp = join(dir, `.${basename(target)}.${process.pid}.${Date.now()}.tmp`);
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
    renameOver(tmp, target, () => {
      if (unchangedSince === null && existsSync(target)) throw new Error(`${path} changed while it was being written; run it again`);
      if (existsSync(target)) {
        const now = statSync(target);
        if (unchangedSince && (now.size !== unchangedSince.size || now.mtimeMs !== unchangedSince.mtimeMs)) {
          throw new Error(`${path} changed while it was being written; run it again`);
        }
        chmodSync(tmp, now.mode & 0o777);
      }
    });
  } catch (err) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw err;
  }
  // Make the rename itself durable. Some platforms cannot fsync a directory; the rename stands.
  try {
    const dfd = openSync(dir, 'r');
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {}
}
