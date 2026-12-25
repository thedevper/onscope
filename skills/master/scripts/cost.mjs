#!/usr/bin/env node
// Where a master's tokens go (#575): read-only. Reads the Claude Code transcripts
// (<config>/projects/<folder>/<session>.jsonl, and each session's subagents/*.jsonl) of the master and its
// workers and prints, per session, the input, cache-write, cache-read and output tokens, the cache-hit rate
// the cache misses and the first call's prompt size (the fixed cost every session pays before any work), plus
// totals.
// --since <date>: a date alone is local midnight.
//
//   node cost.mjs [--since <date>] [--json]      --since defaults to 7 days ago
//   node cost.mjs --tiers [--ledger <file>]... [--json]
//                                                #1281: the work ledger's tasks by tier and role; --ledger reads these
//                                                files (other machines' too) instead of this machine's
//   node cost.mjs --context <session> [--cwd <dir>]
//                                                the session's context now: `context <tokens>` (#964)
//
// Which sessions: the master's (master-session.json, and every transcript in the master's own project folder,
// ONSCOPE_CWD in master-settings.json, so past masters count too), the workers in the registry, and any
// transcript whose first prompt is a worker brief from this data dir: an ended worker leaves the registry,
// but its transcript still opens with "Read your onscope worker brief at <D>/briefs/<name>.md and start."
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { readJson } from '../../../scripts/lib/io.mjs';
import { MASTER_NAME } from '../../../scripts/lib/master.mjs';
import { configDir, dataDir } from '../../../scripts/lib/paths.mjs';
import { quiet } from '../../../scripts/lib/sessions.mjs';
import { parseDate } from '../../../scripts/lib/skill-usage.mjs';
import { transcriptFile } from '../../../scripts/lib/wake.mjs';
import { carryOnOver, tellCarryOn, toldCarryOn } from './lib/inbox-watch.mjs';
import { TIERS, tierOf } from './lib/model-tier.mjs';

const HEAD = 512 * 1024; // the first prompt sits after the SessionStart hooks' output, well inside this
const ID = /^[A-Za-z0-9-]{1,100}$/;
const TOKENS = ['input', 'cacheWrite', 'cacheRead', 'output'];
const SUMS = ['calls', ...TOKENS, 'misses', 'compactions'];

// The parsed lines of a JSONL text that hold one of `has`, one at a time: tool output is most of a transcript's bytes,
// and a line without `has` is never parsed. A line cut off by a write in progress is skipped.
function* lines(text, ...has) {
  for (const l of text.split('\n')) {
    if (!has.some((h) => l.includes(h))) continue;
    try {
      yield JSON.parse(l);
    } catch {}
  }
}

// Sum one transcript's API calls at or after `since` (ms). An assistant message is written once per content
// block, each line carrying the same message id and usage, so each id counts once (its last line wins: it
// holds the final output count). A later call that read under half its prompt from the cache rewrote it: right
// after a compaction (a compact_boundary line between it and the call before) that is a `compactions`, the
// expected cost of a summary replacing the context; any other is a miss (the cache expired, or the model, tools
// or system prompt changed). `first` is the session's own first call, null when that call came before `since`.
const isCompact = (r) => r?.type === 'system' && r.subtype === 'compact_boundary';
const empty = () => ({ ...Object.fromEntries(SUMS.map((k) => [k, 0])), first: null, models: {} });

export function usageOf(text, since = 0) {
  const calls = new Map();
  let line = 0;
  let compacted = false;
  for (const r of lines(text, '"usage"', '"compact_boundary"')) {
    line += 1;
    if (isCompact(r)) {
      compacted = true;
      continue;
    }
    const u = r?.message?.usage;
    if (r.type !== 'assistant' || !u || r.message.model === '<synthetic>') continue;
    const key = r.message.id ?? r.requestId ?? `line ${line}`;
    const was = calls.get(key);
    calls.set(key, { u, model: r.message.model, in: !since || Date.parse(r.timestamp) >= since, compact: was ? was.compact : compacted });
    if (!was) compacted = false;
  }
  const t = empty();
  let i = 0;
  for (const { u, model, in: inside, compact } of calls.values()) {
    const call = callOf(u);
    if (!inside) {
      i += 1;
      continue;
    }
    if (i++ === 0) t.first = promptOf(call);
    else if (call.cacheRead < promptOf(call) / 2) t[compact ? 'compactions' : 'misses'] += 1;
    t.calls += 1;
    for (const k of TOKENS) t[k] += call[k];
    t.models[model] = (t.models[model] || 0) + 1;
  }
  return t;
}

const callOf = (u) => ({ input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 });
const promptOf = (t) => t.input + t.cacheWrite + t.cacheRead;
export const hitRate = (t) => (promptOf(t) ? t.cacheRead / promptOf(t) : 0);

// #964: the context a session carries now: its last call's prompt (input + cache write + cache read), from the last
// CONTEXT_TAIL bytes of its transcript, or null when that holds no usage line after the last compaction. The master's restart step and the
// worker brief's "Keep your context small" read it here (worker.mjs --context), in place of a pasted one-liner.
// The transcript is <config>/projects/<cwd slug>/<session>.jsonl (wake.mjs transcriptFile) when `cwd` is given, else
// the newest file of that id in any project folder (a session's cwd may have moved since it started).
const CONTEXT_TAIL = 400_000;
function transcriptOf(session, { cwd, config }) {
  const file = cwd ? transcriptFile(config, session, resolve(cwd)) : list(join(config, 'projects')).map((d) => join(config, 'projects', d, `${session}.jsonl`)).filter((f) => existsSync(f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!file || !existsSync(file)) throw Object.assign(new Error(`no transcript of session ${session} under ${join(config, 'projects')}${cwd ? ` for ${cwd}` : ''}`), { code: 'NO_TRANSCRIPT' });
  return file;
}
// #1217: how many images (screenshots) the session holds since its last compaction. A tail read is not enough (images
// sit anywhere in the file), so the whole file is read in 1 MB chunks, never loaded at once; a chunk edge cannot split
// a marker because the last MARK-1 characters carry over. Inside the JSON a quoted marker is escaped, so only a real
// image block or compact_boundary matches.
const IMAGE_MARK = '"type":"image"';
const COMPACT_MARK = '"compact_boundary"';
export function imagesOf(session, { cwd, config = configDir() } = {}) {
  if (!ID.test(session ?? '')) throw new Error(`--context takes a session id, not ${JSON.stringify(String(session ?? '').slice(0, 60))}`);
  const fd = openSync(transcriptOf(session, { cwd, config }), 'r');
  const keep = Math.max(IMAGE_MARK.length, COMPACT_MARK.length) - 1;
  const buf = Buffer.alloc(1 << 20);
  let n = 0;
  let carry = '';
  try {
    for (let got; (got = readSync(fd, buf, 0, buf.length, null)) > 0; ) {
      const text = carry + buf.latin1Slice(0, got);
      for (const m of text.matchAll(/"type":"image"|"compact_boundary"/g)) {
        if (m.index + m[0].length <= carry.length) continue; // already counted in the last chunk
        n = m[0] === IMAGE_MARK ? n + 1 : 0;
      }
      carry = text.slice(-keep);
    }
  } finally {
    closeSync(fd);
  }
  return n;
}
export function contextOf(session, { cwd, config = configDir() } = {}) {
  if (!ID.test(session ?? '')) throw new Error(`--context takes a session id, not ${JSON.stringify(String(session ?? '').slice(0, 60))}`);
  const file = transcriptOf(session, { cwd, config });
  const fd = openSync(file, 'r');
  let text;
  try {
    const { size } = fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, CONTEXT_TAIL));
    text = buf.subarray(0, readSync(fd, buf, 0, buf.length, size - buf.length)).toString('utf8');
  } finally {
    closeSync(fd);
  }
  for (const l of text.split('\n').reverse()) {
    if (!l.includes('"usage"') && !l.includes('"compact_boundary"')) continue;
    let r;
    try {
      r = JSON.parse(l);
    } catch {
      continue; // the first line is cut by the tail, the last may be mid-write
    }
    // #1033: a compaction after the last call left only its summary: the call before it is not the context now.
    if (isCompact(r)) return null;
    const m = r?.message;
    if (m?.usage && m.model !== '<synthetic>') return promptOf(callOf(m.usage));
  }
  return null;
}
export const contextLine = (n) => (n === null ? 'context unknown: no usage line read' : `context ${n}`);

// #1167: the broker watch's context lines. Each registered background worker (D/workers.json) whose context (contextOf,
// the number worker.mjs --context prints) is past `limit` is a [key, line] pair keyed by its session, so the watch's
// seen keys name it once; under the limit the key drops, and a later crossing names it again. A read that throws is its
// own line, never silence; null (no usage line yet, or a compaction just ran) is under the limit, and so is a worker
// just started: no session in its entry yet (worker.mjs writes session: null) or no transcript of it yet.
// #1122: `prev` is the last read's pairs: a failed read keeps the context lines it named (all of them when workers.json
// fails, that worker's when its own read fails), so a worker named once is not named again after the failure.
// #1214 (owner, 2026-12-21): 200k for a worker, up from 150k: a worker that finishes its PR in one session matters more
// than the tokens a restart saves. The master's own line stays at about 150k (SKILL.md).
export const CONTEXT_LIMIT = 200_000;
export const YOUNG_MINUTES = 30;
export function contextWatch({ D, limit = CONTEXT_LIMIT, read = (id) => contextOf(id), images = (id) => imagesOf(id), prev = [], mine = () => true, now = Date.now() }) {
  const max = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : CONTEXT_LIMIT; // #1122: true is no 1
  const k = `${Math.round(max / 1000)}k`;
  const kept = (name = '') => (Array.isArray(prev) ? prev : []).filter((p) => String(p?.[0]).startsWith(name ? `context:${name}:` : 'context:'));
  let workers;
  try {
    workers = (readJson(join(D, 'workers.json'))?.workers ?? []).filter((w) => w && w.kind === 'bg' && typeof w.name === 'string' && mine(w));
  } catch (err) {
    return [['context-read-failed', `the watch could not read workers.json (${String(err.message).split('\n')[0].slice(0, 160)}): no worker's context is checked against ${k} until it reads`], ...kept()];
  }
  const lines = [];
  for (const w of workers) {
    if (!w.session) continue;
    let c;
    try {
      c = read(w.session);
    } catch (err) {
      if (err?.code === 'NO_TRANSCRIPT') continue;
      lines.push([`context-read-failed:${w.name}:${w.session}`, `${w.name}'s context could not be read (${String(err.message).split('\n')[0].slice(0, 160)}): it is not checked against ${k}; read it with worker.mjs --context ${w.session}`], ...kept(w.name));
      continue;
    }
    if (c === null || c <= max) {
      try {
        carryOnOver(D, w.name);
      } catch {} // unwritten: tried again at the next read below the limit
    } else {
      let shots = '';
      try {
        const n = images(w.session);
        if (n > 0) shots = ` (${n} screenshot${n === 1 ? '' : 's'})`; // #1217: a failed read never hides the context line
      } catch {}
      const head = `${w.name} context ${Math.round(c / 1000)}k past ${k}`;
      // A worker that passes the limit soon after its start gains nothing from a fresh one (#1217: ten restarts, one step each).
      const age = Date.parse(w.started);
      const mins = Number.isFinite(age) ? Math.floor((now - age) / 60_000) : -1;
      // #1278: the watch tells such a worker itself, once a crossing, in its inbox. That line asks the master for nothing, so
      // it is held for good (inbox-watch.mjs due), also after the 30 minutes, under a key of its own: a later crossing's
      // waking line is never taken for one already said.
      const key = `context:${w.name}:${w.session}`;
      let told = false;
      let untold = '';
      try {
        told = toldCarryOn(D, w.name);
        if (!told && mins >= 0 && mins < YOUNG_MINUTES) {
          tellCarryOn(D, w.name);
          told = true;
        }
      } catch (err) {
        untold = String(err.message).split('\n')[0].slice(0, 160);
      }
      if (told) lines.push([`${key}:told`, `${head}${shots}, first passed soon after its start: its inbox tells it to carry on; do not --fresh it, nothing to do`, Infinity]);
      else if (mins >= 0 && mins < YOUNG_MINUTES) lines.push([key, `${head} ${mins} min after its start${shots}: do not --fresh it again; its inbox could not be written (${untold}), so tell it to carry on (Claude Code compacts its context itself) and cut what fills it`]);
      else lines.push([key, `${head}${shots}: ask it to write its handoff and report restart me fresh, then worker.mjs --fresh ${w.name}`]);
    }
  }
  return lines;
}

// #1281: API list prices in USD per million tokens: [input, output, cache read, cache write (1 h, which Claude Code's
// sessions use)], from platform.claude.com/docs/en/about-claude/pricing on PRICES_AS_OF; a model not here has no
// cost. Haiku 5.5 is priced at its under-100k-prompt rate, which the ledger's sums cannot tell apart, so it is a floor.
export const PRICES_AS_OF = '2026-12-23';
const PRICES = {
  'claude-fable-5-2': [8, 40, 0.2, 16], 'claude-fable-5-1': [10, 50, 0.25, 20], 'claude-fable-5': [10, 50, 1, 20],
  'claude-opus-5-6': [4, 20, 0.2, 8], 'claude-opus-5-5': [4, 20, 0.2, 8], 'claude-opus-5': [5, 25, 0.5, 10],
  'claude-opus-4-8': [5, 25, 0.5, 10], 'claude-opus-4-7': [5, 25, 0.5, 10], 'claude-opus-4-6': [5, 25, 0.5, 10],
  'claude-sonnet-5-6': [2, 10, 0.1, 4], 'claude-sonnet-5-5': [2, 10, 0.1, 4], 'claude-sonnet-5': [2, 10, 0.2, 4],
  'claude-sonnet-4-6': [3, 15, 0.3, 6], 'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.2], 'claude-haiku-4-5': [1, 5, 0.1, 2],
};
// The USD of a ledger line's `tokens` ({model: counts}), or null when a model in it has no price.
export function usdOf(tokens) {
  let usd = 0;
  for (const [id, t] of Object.entries(tokens)) {
    const price = PRICES[id.replace(/(?:-\d{8})?(?:\[[^\]]*\])?$/, '')];
    if (!price) return null;
    const [input, output, read, write] = price;
    usd += ((t.input || 0) * input + (t.output || 0) * output + (t.cacheRead || 0) * read + (t.cacheWrite || 0) * write) / 1e6;
  }
  return usd;
}

export const TOO_FEW = 5;
// One task per worker: the lines a --fresh restart ended (end "fresh") and the line that follows them in the same file.
// Its tier is the first one it ran on, the pick being judged. A field no line holds stays unknown, never 0.
export function tasksOf(texts) {
  const tasks = [];
  const seen = new Set();
  for (const text of texts) {
    const open = new Map();
    for (const l of lines(text, '"worker"')) {
      const key = JSON.stringify(l);
      if (seen.has(key)) continue;
      seen.add(key);
      let task = open.get(l.worker);
      if (!task) {
        task = { tier: l.tier_chosen ?? tierOf(l.model) ?? 'unknown', role: l.role ?? '-' };
        tasks.push(task);
        open.set(l.worker, task);
      }
      for (const k of ['rounds', 'missed', 'qa_bugs']) if (typeof l[k] === 'number') task[k] = (task[k] ?? 0) + l[k];
      if (l.tokens) {
        const n = Object.values(l.tokens).reduce((a, t) => a + TOKENS.reduce((b, k) => b + (t[k] || 0), 0), 0);
        task.tokens = (task.tokens ?? 0) + n;
        const usd = usdOf(l.tokens);
        task.usd = usd === null || task.usd === null ? null : (task.usd ?? 0) + usd;
      }
      if (l.end !== 'fresh') open.delete(l.worker);
    }
  }
  return tasks;
}

const known = (xs, k) => xs.map((x) => x[k]).filter((v) => typeof v === 'number');
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// Per tier and role; a number needs TOO_FEW tasks that hold it, else it is null ("too few").
export function byTier(tasks) {
  const groups = new Map();
  for (const t of tasks) {
    const k = `${t.tier} ${t.role}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const rank = (g) => `${TIERS.indexOf(g[0].tier) + 1}${g[0].role}`;
  return [...groups.values()].sort((a, b) => rank(a).localeCompare(rank(b))).map((g) => {
    const of = (k, f) => {
      const xs = known(g, k);
      return xs.length >= TOO_FEW ? f(xs) : null;
    };
    return { tier: g[0].tier, role: g[0].role, workers: g.length, tokens: of('tokens', median), usd: of('usd', median), rounds: of('rounds', mean), missed: of('missed', mean), qaBugs: of('qa_bugs', mean) };
  });
}

export function renderTiers(rows) {
  const num = (v, f) => (v === null ? 'too few' : f(v));
  const table = [['tier', 'role', 'workers', 'median tokens', 'median USD', 'rounds/worker', 'missed/worker', 'real QA bugs/worker'],
    ...rows.map((r) => [r.tier, r.role, n(r.workers), num(r.tokens, (v) => n(Math.round(v))), num(r.usd, (v) => v.toFixed(2)), num(r.rounds, (v) => v.toFixed(2)), num(r.missed, (v) => v.toFixed(2)), r.role === 'qa' ? num(r.qaBugs, (v) => v.toFixed(2)) : '-'])];
  const width = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
  return [`onscope tiers: one row per tier and role; "too few" = under ${TOO_FEW} workers hold that number. USD = API list prices of ${PRICES_AS_OF}, not what a subscription costs.`,
    ...table.map((r) => r.map((c, i) => (i < 2 ? c.padEnd(width[i]) : c.padStart(width[i]))).join('  ').trimEnd())].join('\n');
}

function add(a, b) {
  for (const k of SUMS) a[k] += b[k];
  for (const [m, n] of Object.entries(b.models)) a.models[m] = (a.models[m] || 0) + n;
  return a;
}

function head(file) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(HEAD);
    return buf.subarray(0, readSync(fd, buf, 0, HEAD, 0)).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

// The worker name when the transcript's first typed prompt is a brief from data dir D, else null.
export function briefName(text, D) {
  for (const r of lines(text, '"type":"user"')) {
    if (r.type !== 'user' || typeof r.message?.content !== 'string') continue;
    const m = /^Read your onscope worker brief at (.+)\/briefs\/([A-Za-z0-9._-]+)\.md and start\.$/.exec(r.message.content.trim());
    return m && m[1] === D ? m[2] : null;
  }
  return null;
}

const list = (dir) => quiet(() => readdirSync(dir), []);

// Every session the master paid for since `since`: {rows: [{name, session, main, subagents}], skipped}. A file
// that cannot be read is named in `skipped`, never counted as nothing in silence.
export function collect({ since = 0, config = configDir(), D = dataDir() } = {}) {
  const projects = join(config, 'projects');
  if (!existsSync(projects)) throw new Error(`no transcripts folder at ${projects}`);
  const named = new Map(); // session id -> name
  const masterSession = readJson(join(D, 'master-session.json'))?.sessionId;
  if (ID.test(masterSession ?? '')) named.set(masterSession, 'master');
  for (const w of readJson(join(D, 'workers.json'))?.workers ?? []) if (ID.test(w?.session ?? '')) named.set(w.session, w.name);
  const masterCwd = readJson(join(D, 'master-settings.json'))?.env?.ONSCOPE_CWD;
  const masterFile = typeof masterCwd === 'string' ? transcriptFile(config, 'x', masterCwd) : null;
  const masterFolder = masterFile && basename(dirname(masterFile));

  const rows = [];
  const skipped = [];
  for (const folder of list(projects)) {
    for (const f of list(join(projects, folder))) {
      if (!f.endsWith('.jsonl')) continue;
      const session = basename(f, '.jsonl');
      const file = join(projects, folder, f);
      const subDir = join(projects, folder, session, 'subagents');
      try {
        // A file last written before `since` holds nothing after it.
        const fresh = (p) => !since || statSync(p).mtimeMs >= since;
        const subs = list(subDir).filter((s) => s.endsWith('.jsonl')).map((s) => join(subDir, s)).filter(fresh);
        if (!fresh(file) && !subs.length) continue;
        // The master's folder may hold the owner's own sessions too; the master's transcript carries its name.
        const name = named.get(session) ?? (folder === masterFolder ? (head(file).includes(`"agentName":"${MASTER_NAME}"`) ? 'master' : null) : briefName(head(file), D));
        if (!name) continue;
        const main = usageOf(readFileSync(file, 'utf8'), since);
        const subagents = subs.reduce((a, s) => {
          const u = usageOf(readFileSync(s, 'utf8'), since);
          if (u.calls) a.count += 1;
          return add(a, u);
        }, { ...empty(), count: 0 });
        if (main.calls || subagents.calls) rows.push({ name, session, main, subagents });
      } catch (err) {
        skipped.push(`${session}: ${err.code ?? err.message}`);
      }
    }
  }
  rows.sort((a, b) => (b.name === 'master') - (a.name === 'master') || a.name.localeCompare(b.name) || a.session.localeCompare(b.session));
  return { rows, skipped };
}

export function totals(rows) {
  const t = { sessions: rows.length, main: empty(), subagents: { ...empty(), count: 0 }, firstPrompt: 0 };
  for (const r of rows) {
    add(t.main, r.main);
    add(t.subagents, r.subagents);
    t.subagents.count += r.subagents.count;
    t.firstPrompt += r.main.first ?? 0;
  }
  return t;
}

const n = (x) => x.toLocaleString('en-US');
const pct = (t) => `${(hitRate(t) * 100).toFixed(1)}%`;
const model = (t) => Object.entries(t.models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '-';

export function render(rows, since, skipped = []) {
  const head = ['session', 'id', 'model', 'calls', 'input', 'cache-write', 'cache-read', 'output', 'hit', 'miss', 'compact', 'first'];
  const line = (label, id, t, first = t.first) => [label, id, model(t), n(t.calls), n(t.input), n(t.cacheWrite), n(t.cacheRead), n(t.output), pct(t), n(t.misses), n(t.compactions), first == null ? '-' : n(first)];
  const table = [head];
  for (const r of rows) {
    if (r.main.calls) table.push(line(r.name, r.session.slice(0, 8), r.main));
    if (r.subagents.calls) table.push(line(`  ${r.name} subagents (${r.subagents.count})`, '', r.subagents));
  }
  const t = totals(rows);
  const all = add(add(empty(), t.main), t.subagents);
  table.push(line(`total main (${t.sessions} sessions)`, '', t.main, t.firstPrompt));
  table.push(line(`total subagents (${t.subagents.count})`, '', t.subagents));
  table.push(line('total', '', all));
  const width = head.map((_, i) => Math.max(...table.map((r) => r[i].length)));
  const out = table.map((r) => r.map((c, i) => (i < 3 ? c.padEnd(width[i]) : c.padStart(width[i]))).join('  ').trimEnd());
  const day = new Date(since);
  const local = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const unread = skipped.length ? [`${skipped.length} transcript(s) could not be read and are not counted: ${skipped.slice(0, 5).join('; ')}`] : [];
  return [`onscope cost since ${local} (first = the first call's prompt tokens; hit = cache-read / all prompt tokens; miss = later calls that read under half their prompt from the cache, compact = those right after a compaction; first is - for a session that began before it)`, ...out, ...unread].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { values: o } = parseArgs({ options: { since: { type: 'string' }, json: { type: 'boolean' }, context: { type: 'string' }, cwd: { type: 'string' }, tiers: { type: 'boolean' }, ledger: { type: 'string', multiple: true } } });
    if (o.ledger && !o.tiers) throw new Error('--ledger goes with --tiers');
    if (o.tiers) {
      if (o.since !== undefined || o.context !== undefined || o.cwd !== undefined) throw new Error('--tiers takes only --ledger and --json');
      // A file named but not readable fails; this machine's own ledger not there yet is no line.
      const mine = join(dataDir(), 'work-ledger.jsonl');
      const texts = (o.ledger ?? (existsSync(mine) ? [mine] : [])).map((f) => readFileSync(f, 'utf8'));
      const rows = byTier(tasksOf(texts));
      process.stdout.write(`${o.json ? JSON.stringify({ pricesAsOf: PRICES_AS_OF, tiers: rows }, null, 2) : renderTiers(rows)}\n`);
      process.exit(0);
    }
    if (o.cwd !== undefined && o.context === undefined) throw new Error('--cwd goes with --context <session>');
    if (o.context !== undefined) {
      if (o.since !== undefined || o.json) throw new Error('--context takes only --cwd');
      process.stdout.write(`${contextLine(contextOf(o.context, { cwd: o.cwd }))}\n`);
      process.exit(0);
    }
    const since = o.since === undefined ? Date.now() - 7 * 86400e3 : parseDate(o.since, 'since').getTime();
    const { rows, skipped } = collect({ since });
    process.stdout.write(`${o.json ? JSON.stringify({ since: new Date(since).toISOString(), rows, totals: totals(rows), skipped }, null, 2) : render(rows, since, skipped)}\n`);
  } catch (err) {
    process.stderr.write(`onscope cost: ${err.message}\n`);
    process.exit(1);
  }
}
