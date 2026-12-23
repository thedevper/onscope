// The work ledger (owner 2026-12-11, phase 1 of the data plan): one line per ended worker in D/work-ledger.jsonl, so a
// task's cost, time and friction outlive its removal from workers.json and compare across Macs and releases
// (docs/formats.md, Work ledger). Measure only: every field is read from a log onscope already keeps, and a field whose
// source cannot be read is left out, never guessed. No message text, destination text or path is copied.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MASTER_NAME } from '../../../../scripts/lib/master.mjs';
import { tierOf } from './model-tier.mjs';
import { usageOf } from '../cost.mjs';

export const LEDGER_FILE = 'work-ledger.jsonl';
const TOKENS = ['input', 'cacheWrite', 'cacheRead', 'output'];
const ID = /^[A-Za-z0-9-]{1,100}$/;
const PLUGIN_JSON = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '.claude-plugin', 'plugin.json');

// The parsed object lines of a JSONL file; [] when it is not there, a throw on any other read error (the caller leaves
// that field out). A torn line is skipped.
function jsonl(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return text.split('\n').flatMap((l) => {
    try {
      const v = l.trim() ? JSON.parse(l) : null;
      return v && typeof v === 'object' ? [v] : [];
    } catch {
      return [];
    }
  });
}
// `fn()`, or undefined when it throws: one unreadable source drops its own fields only.
const tryOr = (fn) => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};
const count = (xs, key) => xs.reduce((a, x) => {
  const k = String(x[key] ?? 'unknown');
  a[k] = (a[k] || 0) + 1;
  return a;
}, {});

// owner/name from a GitHub remote URL, else null.
export function repoOf(url) {
  const m = /github\.com[/:]([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(String(url ?? '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// Tokens per model over transcripts (each a JSONL text), through cost.mjs usageOf: it sums tokens across models and
// counts calls per model, so each model's tokens are usageOf over that model's lines alone. A JSON string escapes its
// quotes, so `"model":"<id>"` appears unescaped only as a message's own model key.
export function tokensByModel(texts) {
  const out = {};
  for (const text of texts) {
    for (const model of Object.keys(usageOf(text).models)) {
      const own = text.split('\n').filter((l) => l.includes(`"model":${JSON.stringify(model)}`)).join('\n');
      const u = usageOf(own);
      const t = (out[model] ??= { calls: 0, ...Object.fromEntries(TOKENS.map((k) => [k, 0])) });
      t.calls += u.calls;
      for (const k of TOKENS) t[k] += u[k];
    }
  }
  return out;
}

// A session's transcript and its subagents' transcripts, in any project folder (its cwd may have moved).
function transcriptsOf(config, session) {
  if (!ID.test(session ?? '')) return [];
  const projects = join(config, 'projects');
  const dirs = readdirSync(projects);
  const files = [];
  for (const d of dirs) {
    const main = join(projects, d, `${session}.jsonl`);
    if (!existsSync(main)) continue;
    files.push(main);
    const sub = join(projects, d, session, 'subagents');
    if (existsSync(sub)) for (const f of readdirSync(sub)) if (f.endsWith('.jsonl')) files.push(join(sub, f));
  }
  return files;
}

// The count of `## Decisions` lines that carry ตัดสินเอง (a worker's own call, brief.md), or undefined with no thread.
export function decidedSelf(text) {
  if (!text) return undefined;
  const m = /^## Decisions\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text);
  return m ? m[1].split('\n').filter((l) => /^- /.test(l) && l.includes('ตัดสินเอง')).length : 0;
}

// #1281: a review round sent back is the master's inbox message in the send-back format (references/review.md, "A
// finding sent back": `Cause:` with `Repro:`, or `Fix guide:`). Reworded ones are not seen.
export const sentBack = (text) => /\bFix guide:/i.test(text) || (/\bCause\b[^\n]{0,60}:/.test(text) && /\bRepro:/.test(text));
const REAL = ['fixed', 'reported', 'carded'];

// The ledger line of worker entry `w`, ended at `at`. `D` is the data folder, `config` the Claude Code config folder,
// `sessions` the session ids the worker ran under, `thread` its thread file's text ('' when none), `domain` the
// thread's domain, `end` 'end' or 'fresh' (the --end a --fresh restart runs).
export function ledgerLine({ w, D, config, at = new Date().toISOString(), sessions = [], thread = '', domain, end = 'end', remote }) {
  const since = Date.parse(w.started);
  const known = Number.isFinite(since);
  const mine = (xs) => xs.filter((x) => x.worker === w.name && Date.parse(x.at) >= since);
  const line = { at, end, worker: w.name };
  const version = tryOr(() => JSON.parse(readFileSync(PLUGIN_JSON, 'utf8')).version);
  if (typeof version === 'string') line.onscope = version;
  const care = known ? tryOr(() => mine(jsonl(join(D, 'pr-care.jsonl')))) : undefined;
  const pr = care?.at(-1);
  line.repo = (typeof pr?.repo === 'string' && pr.repo) || repoOf(remote) || (typeof w.repo === 'string' ? w.repo.split('/').pop() : undefined);
  if (typeof domain === 'string') line.domain = domain;
  const type = /^([a-z]+)\//.exec(w.branch ?? '')?.[1];
  if (type) line.type = type;
  if (w.role) line.role = w.role;
  // No session id or no transcript found is no reading: the field is left out, never {}.
  const tokens = tryOr(() => {
    const files = [...new Set(sessions)].flatMap((s) => transcriptsOf(config, s));
    return files.length ? tokensByModel(files.map((f) => readFileSync(f, 'utf8'))) : undefined;
  });
  const top = tokens && Object.entries(tokens).sort((a, b) => b[1].calls - a[1].calls)[0]?.[0];
  if (w.model || top) line.model = w.model || top;
  // #1281: the tier the start proposed and the one it ran on, with the master's reason when they differ.
  if (w.proposed) line.tier_proposed = w.proposed;
  if (tierOf(line.model)) line.tier_chosen = tierOf(line.model);
  if (w.why) line.why = w.why;
  if (w.harness) line.harness = w.harness;
  if (w.usage && typeof w.usage === 'object') line.usage = w.usage; // agy's own count (#1240)
  if (known) {
    line.started = w.started;
    line.ended = at;
    line.wall_hours = Math.round(((Date.parse(at) - since) / 3600e3) * 100) / 100;
  }
  if (pr) {
    if (typeof pr.url === 'string') line.pr = pr.url;
    line.merged = pr.outcome === 'merged' ? true : pr.outcome === 'closed' ? false : 'unknown';
    if (pr.outcome === 'merged' && pr.at) line.merged_at = pr.at;
    line.ci = { pushes: pr.pushes ?? 0, reruns: pr.reruns ?? 0, redToGreenMs: Array.isArray(pr.redToGreenMs) ? pr.redToGreenMs : [] };
  } else if (care) line.merged = 'unknown';
  if (tokens) line.tokens = tokens;
  const numbers = tryOr(() => jsonl(join(D, 'worker-numbers.jsonl')).filter((x) => x.worker === w.name && x.thread === (w.thread ?? null)));
  if (numbers) line.fresh = numbers.filter((x) => x.event === 'fresh').length;
  if (!known) return line;
  const scope = tryOr(() => jsonl(join(D, 'scope-events.jsonl')).filter((x) => x.worker === w.name && x.started === w.started));
  if (scope) line.scope_widenings = scope.length;
  const approvals = tryOr(() => mine(jsonl(join(D, 'approvals.jsonl'))));
  if (approvals) {
    const asks = approvals.filter((x) => x.kind !== 'go');
    line.approvals = { decision: count(asks, 'decision'), by: count(asks, 'by'), go: approvals.length - asks.length };
  }
  const presses = tryOr(() => mine(jsonl(join(D, 'pane-presses.jsonl'))).filter((x) => x.by === 'pane' && !x.withdrawn).length);
  const decided = tryOr(() => mine(jsonl(join(D, 'pane-events.jsonl'))).filter((x) => x.kind === 'request.decided' && x.by === 'owner' && x.via === 'pane').length);
  if (presses !== undefined && decided !== undefined) line.owner_presses = presses + decided;
  const missed = tryOr(() => mine(jsonl(join(D, 'missed.jsonl'))).length);
  if (missed !== undefined) line.timeouts = missed;
  // The worker's inbox, read before --end moves it aside: the messages sent to it (wakes, go lines, pane answers) by
  // sender; read lines carry no `from` and are not counted.
  const inbox = tryOr(() => jsonl(join(D, 'inbox', `${w.name}.jsonl`)).filter((x) => typeof x.id === 'string' && typeof x.from === 'string' && Date.parse(x.at) >= since));
  if (inbox) {
    line.messages = count(inbox, 'from');
    line.rounds = inbox.filter((x) => x.from === MASTER_NAME && typeof x.text === 'string' && sentBack(x.text)).length;
  }
  // The findings logged under this worker's name (review/scripts/log.mjs). No log at all is no reading.
  const found = tryOr(() => (existsSync(join(D, 'review-log.jsonl')) ? jsonl(join(D, 'review-log.jsonl')).filter((x) => x.worker === w.name && Date.parse(x.date) >= since) : undefined));
  // With no row under its name nothing is known: left out, never a zero a mean would take.
  if (found?.length) {
    const { missed = 0, ...outcomes } = count(found, 'outcome');
    line.findings = outcomes;
    line.missed = missed;
    // A QA worker's product bugs that held up, apart from its own PR's defects: only rows marked so.
    const bugs = found.filter((x) => x.product_bug === true);
    if (w.role === 'qa' && bugs.length) line.qa_bugs = bugs.filter((x) => REAL.includes(x.outcome)).length;
  }
  const self = decidedSelf(thread);
  if (self !== undefined) line.decided_self = self;
  return line;
}

// Append `line` to D/work-ledger.jsonl (0600). Throws on failure; the caller warns on stderr and goes on.
export function writeLedger(D, line) {
  appendFileSync(join(D, LEDGER_FILE), `${JSON.stringify(line)}\n`, { mode: 0o600 });
}

// git's origin URL of `repoPath`, or undefined.
export function remoteOf(repoPath) {
  if (typeof repoPath !== 'string') return undefined;
  const r = spawnSync('git', ['-C', repoPath, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.trim() : undefined;
}
