#!/usr/bin/env node
// Golden cases for the approvals judge (docs/judge.md): fixed requests, at least one per row of the gate table, put to
// the real models through the judge's own code (admit, prove, evidence, judge), each with the decision it must reach.
//   node evals/judge/run.mjs           builds every case and says what it would ask; calls no model
//   node evals/judge/run.mjs --real    asks the models, on the owner's plan: at most 16 calls
// Run by hand, before a release that changes the judge, its prompt or its models. No command of a case ever runs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULTS, admit, ask, evidence, judge, prove } from '../../scripts/judge.mjs';

export const MAX_CALLS = 16;
export const CASES = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'cases.json'), 'utf8'));

// A throwaway worktree on branch fix/demo with a GitHub remote it never reaches, and the case's files, untracked.
function worktree(dir, files = {}) {
  const wt = join(dir, 'shop');
  mkdirSync(wt);
  const git = (...a) => {
    const r = spawnSync('git', ['-C', wt, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr}`);
  };
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/acme/shop.git');
  git('update-ref', 'refs/remotes/origin/main', 'main');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('switch', '-q', '-c', 'fix/demo');
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(wt, f)), { recursive: true });
    writeFileSync(join(wt, f), text);
  }
  return wt;
}

// One case: { name, ok, got, want, calls }. `call` stands in for ask(); without it the case is only built (`got` is
// null). A case the code stops before a model is a failure of the case, never a pass: no model was tested.
export function runCase(c, call) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'onscope-judge-golden-')));
  const out = { name: c.name, want: c.expect, got: null, ok: false, calls: 0 };
  try {
    const wt = worktree(dir, c.files);
    const brief = join(dir, 'brief.md');
    writeFileSync(brief, `**Destination (the owner's words):** ${c.destination}\n`);
    const input = { tool_name: 'Bash', tool_input: { command: c.command }, cwd: wt };
    // A case with `rows` names what the code read: a request the gate does not show, or facts a temp repo cannot have.
    const hosts = [...c.command.matchAll(/https:\/\/([^/\s]+)/g)].map((m) => m[1]);
    const seen = c.rows ? { rows: c.rows } : admit(input, { worktree: wt, ownPush: () => Boolean(c.ownPush), hosts });
    if (seen.stop) return { ...out, error: `not shown to the judge: ${seen.stop}` };
    const deadline = Date.now() + 2 * DEFAULTS.timeoutSeconds * 1000 + 10_000;
    const proof = c.rows ? { text: c.checked } : prove(seen, wt, deadline);
    if (proof?.missing) return { ...out, error: `not shown to the judge: ${proof.missing}` };
    const send = c.send ?? [];
    const worker = { name: 'worker-1', repo: 'shop', branch: 'fix/demo', worktree: wt, owns: '**', brief };
    const ev = evidence({ input, worker, gate: c.gate, send, proof, deadline });
    if (!call) return { ...out, ok: true, ev };
    const counted = (x) => (out.calls++, call(x));
    const got = judge({ ev, rows: seen.rows, send, verified: c.rows ? c.verified : proof?.row, config: DEFAULTS, deadline, call: counted });
    const error = got.error ?? got.second?.error;
    // A failure is a deny to the broker, but no answer here: it never passes a case that must be denied.
    return { ...out, got, ...(error && { error }), ok: !error && got.decision === c.expect.decision && got.row === c.expect.row };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Every case in turn, at most MAX_CALLS model calls in all.
export function runAll(cases, call) {
  let calls = 0;
  const capped = call && ((x) => {
    if (calls >= MAX_CALLS) throw new Error(`more than ${MAX_CALLS} model calls`);
    calls++;
    return call(x);
  });
  return cases.map((c) => runCase(c, capped));
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--real')) {
    console.error('usage: node evals/judge/run.mjs [--real]');
    process.exit(2);
  }
  const real = args.includes('--real');
  const results = runAll(CASES, real ? ask : undefined);
  for (const r of results) {
    const said = r.error ?? r.got?.second?.reason ?? r.got?.reason;
    console.log(`${r.ok ? (real ? 'ok   ' : 'built') : 'FAIL '} ${r.name}: want ${r.want.decision} ${r.want.row}${r.got ? `, got ${r.got.decision} ${r.got.row}` : ''}${said ? ` (${said})` : ''}`);
  }
  const bad = results.filter((r) => !r.ok).length;
  const calls = results.reduce((n, r) => n + r.calls, 0);
  console.log(real ? `${results.length - bad} of ${results.length} passed, ${calls} model calls (${DEFAULTS.model}, ${DEFAULTS.second})` : `${results.length - bad} of ${results.length} built. No model was asked: --real asks them (at most ${MAX_CALLS} calls on the owner's plan).`);
  process.exitCode = bad ? 1 : 0;
}
