// Runs the guard-input samples of references/guard-inputs.md against one guard hook script, so the review lens and a
// worker's self-check feed them the same way.
//   node guard-probe.mjs <guard script> [--class <name>...] [--cwd <throwaway copy>] [--root <plugin root>] [--samples <file>]
// Each sample is [class, input, expect] from the JSON block of guard-inputs.md (read here, so the list never drifts). It
// is data: node spawns the guard as a hook (the sample on its stdin, no shell, no argv), in a throwaway folder (--cwd,
// e.g. a lens-copy.mjs copy; else a fresh temp dir) with HOME and CLAUDE_CONFIG_DIR in temp dirs too. A `tool-input`
// sample is the hook's stdin as is; any other is wrapped as a Bash command. The guard refuses when it exits 2 or prints
// a PreToolUse decision of deny or ask (or a block) on stdout. A `mask` sample is not a hook decision: it is not run.
// Prints one line per class: `guards <class> <run>/<listed>, <n> refused, <n> let through[ (first: <input>)]`, then
// `wrong:` lines for each input whose result differs from its expectation. A run that exits other than 0 or 2, dies on a
// signal, runs past its time or floods its output is `crashed` (counted apart, its first error shown): exit 2.
// Else exit 1 when a `refuse` input was let through.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FENCE = '```';

export function loadSamples(file = join(HERE, '..', 'references', 'guard-inputs.md')) {
  const t = readFileSync(file, 'utf8');
  const body = t.split(`${FENCE}json\n`)[1]?.split(`\n${FENCE}`)[0];
  if (!body) throw new Error(`no json sample block in ${file}`);
  return JSON.parse(body);
}

export const refused = ({ status, stdout }) => {
  if (status === 2) return true;
  try {
    const out = JSON.parse(stdout);
    const d = out?.hookSpecificOutput?.permissionDecision ?? out?.permissionDecision ?? out?.decision;
    return d === 'deny' || d === 'ask' || d === 'block';
  } catch {
    return false;
  }
};

export function probe(guard, samples, { classes = [], cwd, root = process.cwd(), timeout = 30000 } = {}) {
  const made = [];
  const temp = (n) => { const d = mkdtempSync(join(tmpdir(), `guard-probe-${n}.`)); made.push(d); return d; };
  try {
    const dir = cwd ? resolve(cwd) : temp('cwd');
    const home = temp('home');
    const cfg = temp('cfg');
    mkdirSync(join(home, '.claude'), { recursive: true });
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: resolve(root), HOME: home, CLAUDE_CONFIG_DIR: cfg };
    const byClass = new Map();
    for (const [c, input, expect] of samples) {
      if (classes.length && !classes.includes(c)) continue;
      if (!byClass.has(c)) byClass.set(c, { listed: 0, run: 0, refused: 0, through: 0, crashed: 0, err: null, first: null, wrong: [] });
      const r = byClass.get(c);
      r.listed++;
      if (expect === 'mask') continue;
      const stdin = c === 'tool-input' ? input : JSON.stringify({ tool_name: 'Bash', tool_input: { command: input } });
      const res = spawnSync(process.execPath, [resolve(guard)], { input: stdin, cwd: dir, env, encoding: 'utf8', timeout });
      // EPIPE: the guard ended before it read all its stdin (a throw at load, an early exit 2). It ran, so its status
      // decides below (#1237). ETIMEDOUT, ENOBUFS: the run was cut short, whatever its status. Any other: no guard ran.
      const cut = /^(?:ETIMEDOUT|ENOBUFS)$/.test(res.error?.code);
      if (res.error && !cut && res.error.code !== 'EPIPE') throw new Error(`guard did not run: ${res.error.message}`);
      r.run++;
      // Only exit 0 (decides on stdout) and exit 2 (blocks) are a decision: any other status or a signal is a crash
      // (a guard that is missing, a syntax error, a throw), never a pass.
      if (cut || (res.status !== 0 && res.status !== 2) || res.signal) {
        r.crashed++;
        const lines = (res.stderr || '').split('\n').filter(Boolean);
        r.err ??= cut ? res.error.message : (lines.find((l) => /error/i.test(l)) ?? lines[0] ?? `status ${res.status} signal ${res.signal}`);
        continue;
      }
      if (refused(res)) r.refused++;
      else {
        r.through++;
        r.first ??= input;
      }
      const did = refused(res) ? 'refuse' : 'pass';
      if (did !== expect) r.wrong.push({ input, expect, did });
    }
    return byClass;
  } finally {
    for (const d of made) rmSync(d, { recursive: true, force: true }); // only the temp folders made above
  }
}

export function report(byClass) {
  const lines = [];
  let bad = false;
  let crashed = false;
  for (const [c, r] of byClass) {
    const first = r.first === null ? '' : ` (first: ${JSON.stringify(r.first)})`;
    lines.push(`guards ${c} ${r.run}/${r.listed}, ${r.refused} refused, ${r.through} let through${first}`);
    if (r.crashed) { lines.push(`  crashed: ${r.crashed} run(s) of the guard failed, first: ${r.err}`); crashed = true; }
    for (const w of r.wrong) {
      lines.push(`  wrong: expected ${w.expect}, ${w.did === 'pass' ? 'passed' : 'refused'}: ${JSON.stringify(w.input)}`);
      if (w.expect === 'refuse') bad = true;
    }
  }
  return { lines, bad, crashed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = { classes: [] };
  let guard;
  let samplesFile;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--class' || a === '--cwd' || a === '--root' || a === '--samples') {
      const v = args[++i];
      if (v === undefined || v.startsWith('--')) { console.error(`guard-probe: ${a} needs a value`); process.exit(2); }
      if (a === '--class') opt.classes.push(v);
      else if (a === '--samples') samplesFile = v;
      else opt[a.slice(2)] = v;
    } else if (a.startsWith('--') || guard) {
      console.error(`guard-probe: unknown argument ${a}`);
      process.exit(2);
    } else guard = a;
  }
  if (!guard) {
    console.error('usage: guard-probe.mjs <guard script> [--class <name>...] [--cwd <copy>] [--root <plugin root>] [--samples <file>]');
    process.exit(2);
  }
  try {
    const samples = loadSamples(samplesFile);
    const known = new Set(samples.map((s) => s[0]));
    const unknown = opt.classes.filter((c) => !known.has(c));
    if (unknown.length) throw new Error(`unknown class: ${unknown.join(', ')}`);
    const { lines, bad, crashed } = report(probe(guard, samples, opt));
    console.log(lines.join('\n'));
    process.exit(crashed ? 2 : bad ? 1 : 0);
  } catch (e) {
    console.error(`guard-probe: ${e.message}`);
    process.exit(2);
  }
}
