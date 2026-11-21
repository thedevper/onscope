// Test helpers: run a script as a subprocess with a clean environment that points only at temp dirs.
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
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
// so a full run leaves nothing behind; some tests copy the node binary into theirs. A remove that fails names the test
// and what was left in the error itself: rmSync's retries only retry the rmdir, so one file a leftover process writes
// mid-remove fails it (ENOTEMPTY), and a filtered or cut log once kept only failureType, not the test (2026-11-08).
// The failure fails the file (exit code 1) and is not thrown: a thrown after hook skips the test's hooks after it, and
// one skipped hook was the one that killed the leftover process, which then kept the file alive for 40+ minutes (#488).
export function tempDir(prefix = 'onscope-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  after((t) => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      let left;
      try {
        left = readdirSync(dir, { recursive: true }).slice(0, 20).join(', ');
      } catch (e) {
        left = `unreadable (${e.code})`;
      }
      const msg = `temp dir cleanup failed after test "${t?.name}" in ${process.argv[1]}: ${err.code}; left: ${left}`;
      // A diagnostic shows under its test in the spec report; a file-level hook has none, so stderr.
      if (t?.diagnostic) t.diagnostic(msg);
      else process.stderr.write(`${msg}\n`);
      process.exitCode = 1;
    }
  });
  return dir;
}

// Ends a child a test started and waits for it to exit, at most 5 s: after hooks get no test timeout, and a child
// whose spawn failed (no pid) never emits 'exit', and on Node 22.23 its kill() never returns, blocking the file (#488).
// A runner gets SIGTERM, so it stops its own children too.
export async function endChild(k, { signal = 'SIGKILL' } = {}) {
  if (!k.pid || k.exitCode !== null || k.signalCode !== null) return;
  k.kill(signal);
  let timer;
  await Promise.race([once(k, 'exit'), new Promise((r) => (timer = setTimeout(r, 5000)))]);
  clearTimeout(timer);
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

// The frontmatter of the eval case files (prompt.md, graders/*.md), one reader for every test that reads
// them. The YAML they use: one `key: value` per line, plain, quoted, [a, b] and { k: v } values. Anything
// else throws, so a file this reader cannot read fails here instead of being read differently from the
// eval's YAML parser (evals-graders.test.mjs checks every case file loads with it).
function scalar(raw) {
  const s = raw.trim();
  if (s.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(s)) throw new Error(`bad single-quoted value: ${s}`);
    return s.slice(1, -1).replaceAll("''", "'");
  }
  if (s.startsWith('"')) return JSON.parse(s);
  if (s.startsWith('[') || s.startsWith('{')) {
    if (!/^(\[[^[\]{}]*\]|\{[^[\]{}]*\})$/.test(s)) throw new Error(`nested or unclosed flow value: ${s}`);
    const items = s.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
    if (s.startsWith('[')) return items.map(scalar);
    return Object.fromEntries(items.map((kv) => {
      const m = /^([\w-]+):\s+(.+)$/.exec(kv);
      if (!m) throw new Error(`bad map entry: ${kv}`);
      return [m[1], scalar(m[2])];
    }));
  }
  if (/^(?:true|false)$/.test(s)) return s === 'true';
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === '' || /^[-?:,&*!|>%@`#]/.test(s) || /:\s|\s#/.test(s)) throw new Error(`not a plain value: ${s}`);
  return s;
}

// { fm, body } of a file, null when it has no frontmatter.
export function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!m) {
    if (/^---\s*\n/.test(text)) throw new Error('unterminated frontmatter');
    return null;
  }
  const fm = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const kv = /^([A-Za-z_][\w-]*):\s+(.*)$/.exec(line);
    if (!kv) throw new Error(`not a top-level key: value line: ${line}`);
    if (kv[1] in fm) throw new Error(`duplicate key ${kv[1]}`);
    fm[kv[1]] = scalar(kv[2]);
  }
  return { fm, body: text.slice(m[0].length).trim() };
}

// One grader file (evals/<case>/graders/<name>.md) as the eval reads it: its name and frontmatter keys.
// A regex grader also gets the body as its pattern when the frontmatter has none, as the eval does, its
// match mode (contains when unset), path (its target file's, if any) and re, the pattern compiled with
// its flags. null for a file with no frontmatter, which the eval skips.
export const graderFile = (kase, name) => graderOf(readFileSync(join(ROOT, 'evals', kase, 'graders', `${name}.md`), 'utf8'), name);

// The same, from the file's text.
export function graderOf(text, name) {
  const parsed = frontmatter(text);
  if (!parsed) return null;
  // name is the file's base name, as the tests look graders up by it, even when the frontmatter sets one.
  const g = { ...parsed.fm, name };
  if (g.type !== 'regex') return g;
  if (g.pattern === undefined && parsed.body) g.pattern = parsed.body;
  // No pattern, or an empty one, is refused: '' compiles to a regex that matches anything.
  if (!g.pattern) throw new Error(`grader ${name}: a regex grader with no pattern`);
  g.match ??= 'contains';
  g.path = g.target?.path;
  g.re = new RegExp(g.pattern, g.flags ?? '');
  return g;
}

// Every grader file of a case the eval loads, read by graderFile.
export const graders = (kase) => readdirSync(join(ROOT, 'evals', kase, 'graders')).filter((f) => f.endsWith('.md'))
  .map((f) => graderFile(kase, f.slice(0, -3))).filter(Boolean);
