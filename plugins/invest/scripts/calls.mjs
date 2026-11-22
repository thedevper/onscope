#!/usr/bin/env node
// Scored calls, kept in one append-only JSON-lines file (the config's "calls", else <vault>/invest/calls.jsonl).
// A line is never edited: a call is {op:"call"}, its outcome a later {op:"resolve"} (1 or 0) or {op:"void"}.
//   calls.mjs add --claim "<text>" --confidence <0-100> --resolves <YYYY-MM-DD> --kill "<text>"… [--event <YYYY-MM-DD>]
//             [--base-rate <0-1> --base-rate-source "<text>"] [--ticker <T>]
//   calls.mjs resolve <id> --result 1|0 --evidence "<source, date>"
//   calls.mjs void <id> --reason "<why it cannot resolve to 1 or 0>"
//   calls.mjs list [--open] | due | score | review | check | repair        (each takes --file <path> and --json where it prints)
// Brier = mean((confidence/100 - result)^2). BSS = 1 - Brier / Brier(reference), the reference being each call's base
// rate, or the resolved calls' own hit rate for a call without one. Only node's standard library; nothing is sent.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { callsPath, expand, isDate, loadConfig, round, today, vaultRelative } from './lib/config.mjs';

const day = (iso) => String(iso).slice(0, 10);
// Now as local ISO time with its UTC offset, such as 2026-11-22T21:30:05+07:00.
function localStamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  const two = (n) => String(n).padStart(2, '0');
  return `${new Date(d.getTime() + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}

// Words that make a line an order or a trade instruction rather than a call about the world. A call says what will
// happen ("ACME's Q3 revenue grows more than 10% year on year"), never what to do.
const ORDER = [
  // buy, sell and trim count only as an instruction: at the start of a clause (or "then" there), or after I, we, you,
  // should, must or let's. "ACME will buy Foo Corp", "insiders sell more than 1M shares", "ACME agrees to sell" and
  // "the Fed will begin to trim" are calls about the world.
  /(?:^|[.;:!?,(]\s*(?:then\s+)?|\b(?:i|we|you|should|must|let's)\s+)(?:also\s+)?(buy|sell|trim)\b(?![- ]?(?:off|back|side)\b)/i,
  /\b(take[- ]profit|stop[- ]loss|limit order|market order|position size|go long|go short|short[- ]sell|add to (?:the |my )?position)\b/i,
  /(เข้าซื้อ|ซื้อเพิ่ม|ขายทำกำไร|ตัดขาดทุน|ขายออก|ขายทิ้ง|ควรซื้อ|ควรขาย|ทยอยซื้อ|ทยอยขาย)/,
];
export const orderWords = (text) => ORDER.map((re) => re.exec(String(text ?? ''))).filter(Boolean).map((m) => m[1] ?? m[0]);

export function readLines(file) {
  if (!existsSync(file)) return { lines: [], bad: [] };
  const lines = [];
  const bad = [];
  readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    try {
      const v = JSON.parse(raw);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
      lines.push({ ...v, line: i + 1 });
    } catch (e) {
      bad.push(`line ${i + 1}: not JSON (${e.message})`);
    }
  });
  return { lines, bad };
}

// The calls with their outcome folded in, and every problem the file has (the done-check's list). A call line with a
// problem is status "invalid": it is never scored or due, only voided, and a valid void clears its problems so far.
export function fold(lines) {
  const calls = new Map();
  const list = [];
  const problems = { push: (text, id) => list.push({ text, id }) };
  for (const l of lines) {
    const at = `line ${l.line}`;
    if (l.op === 'call') {
      const p = [];
      // Only what the call says is held to the no-orders line; quoted evidence or a reason may cite a filing that says "sell".
      for (const k of ['claim', 'kill']) for (const w of orderWords([l[k]].flat().join('. '))) p.push(`${k} reads as an order ("${w}"); write what will happen, not what to do`);
      if (typeof l.id !== 'string' || !l.id) p.push('no id');
      if (typeof l.claim !== 'string' || !l.claim.trim()) p.push('no claim');
      if (!Number.isInteger(l.confidence) || l.confidence < 0 || l.confidence > 100) p.push('confidence must be a whole number 0-100');
      if (!isDate(l.resolves_on)) p.push('resolves_on must be a date YYYY-MM-DD');
      if (!Array.isArray(l.kill) || !l.kill.some((k) => typeof k === 'string' && k.trim())) p.push('no kill criteria');
      if (typeof l.at !== 'string' || !isDate(day(l.at))) p.push('no written date (at)');
      else {
        if (isDate(l.resolves_on) && l.resolves_on < day(l.at)) p.push('resolves_on is before the call was written');
        if (l.event_on != null && (!isDate(l.event_on) || l.event_on < day(l.at))) p.push('event_on must be a date on or after the day the call was written');
      }
      if (l.base_rate != null && !(typeof l.base_rate === 'number' && l.base_rate >= 0 && l.base_rate <= 1)) p.push('base_rate must be 0-1');
      for (const x of p) problems.push(`${at}: call ${l.id ?? '?'}: ${x}`, l.id);
      if (calls.has(l.id)) problems.push(`${at}: id ${l.id} is used twice; the first call stands (void ${l.id} to close both)`, l.id);
      else calls.set(l.id, { ...l, status: p.length ? 'invalid' : 'open' });
    } else if (l.op === 'resolve' || l.op === 'void') {
      const c = calls.get(l.id);
      if (!c) problems.push(`${at}: ${l.op} of ${l.id}, which no earlier line writes`);
      else if (c.status === 'invalid' && l.op === 'resolve') problems.push(`${at}: resolve of ${l.id}, whose call line has problems; void it instead`, l.id);
      else if (c.status !== 'open' && c.status !== 'invalid') problems.push(`${at}: ${l.op} of ${l.id}, already ${c.status}`);
      else if (l.op === 'resolve' && l.result !== 0 && l.result !== 1) problems.push(`${at}: result of ${l.id} must be 1 or 0, never partial (void a call that cannot resolve)`, l.id);
      else if (l.op === 'resolve' && !(typeof l.evidence === 'string' && l.evidence.trim())) problems.push(`${at}: resolve of ${l.id} has no evidence`, l.id);
      else if (l.op === 'void' && !(typeof l.reason === 'string' && l.reason.trim())) problems.push(`${at}: void of ${l.id} has no reason`, l.id);
      else if (typeof l.at !== 'string' || !isDate(day(l.at))) problems.push(`${at}: ${l.op} of ${l.id} has no written date (at)`, l.id);
      else if (isDate(day(c.at)) && day(l.at) < day(c.at)) problems.push(`${at}: ${l.op} of ${l.id} is dated before the call`, l.id);
      else {
        if (l.op === 'void') for (let i = list.length - 1; i >= 0; i--) if (list[i].id === l.id) list.splice(i, 1);
        calls.set(l.id, { ...c, status: l.op === 'resolve' ? 'resolved' : 'void', result: l.result, evidence: l.evidence, reason: l.reason, closed_at: l.at });
      }
    } else problems.push(`${at}: unknown op ${JSON.stringify(l.op)}`);
  }
  return { calls: [...calls.values()], problems: list.map((x) => x.text) };
}

export function score(calls) {
  const done = calls.filter((c) => c.status === 'resolved');
  const n = done.length;
  const out = { n, open: calls.filter((c) => c.status === 'open').length, void: calls.filter((c) => c.status === 'void').length, invalid: calls.filter((c) => c.status === 'invalid').length };
  if (!n) return { ...out, brier: null, reference: null, bss: null, hitRate: null, referenceFrom: { baseRate: 0, hitRate: 0 }, buckets: [] };
  const hitRate = done.reduce((s, c) => s + c.result, 0) / n;
  let brier = 0;
  let ref = 0;
  let fromBase = 0;
  for (const c of done) {
    brier += (c.confidence / 100 - c.result) ** 2;
    const b = typeof c.base_rate === 'number' ? (fromBase++, c.base_rate) : hitRate;
    ref += (b - c.result) ** 2;
  }
  brier /= n;
  ref /= n;
  const buckets = [];
  for (let lo = 0; lo < 100; lo += 10) {
    const inB = done.filter((c) => c.confidence >= lo && (c.confidence < lo + 10 || (lo === 90 && c.confidence === 100)));
    if (inB.length) buckets.push({ range: `${lo}-${lo === 90 ? 100 : lo + 9}`, n: inB.length, meanConfidence: round(inB.reduce((s, c) => s + c.confidence, 0) / inB.length / 100), hitRate: round(inB.reduce((s, c) => s + c.result, 0) / inB.length) });
  }
  return { ...out, brier: round(brier), reference: round(ref), bss: ref === 0 ? null : round(1 - brier / ref), hitRate: round(hitRate), referenceFrom: { baseRate: fromBase, hitRate: n - fromBase }, buckets };
}

export const due = (calls, on) => calls.filter((c) => c.status === 'open' && c.resolves_on <= on).sort((a, b) => a.resolves_on.localeCompare(b.resolves_on));

export function review(calls, on) {
  const s = score(calls);
  const weekAgo = new Date(Date.parse(`${on}T00:00:00Z`) - 7 * 864e5).toISOString().slice(0, 10);
  const recent = calls.filter((c) => (c.status === 'resolved' || c.status === 'void') && day(c.closed_at) > weekAgo && day(c.closed_at) <= on);
  const d = due(calls, on);
  const f = (x) => (x == null ? 'n/a' : String(x));
  const out = [`# Calls review ${on}`, '', `Numbers from calls.mjs on the calls file; ${s.n} resolved, ${s.open} open, ${s.void} void.`, '', '## Due to resolve', ''];
  out.push(...(d.length ? d.map((c) => `- ${c.id} (due ${c.resolves_on}, ${c.confidence}%): ${c.claim}`) : ['- none']), '', '## Closed in the last 7 days', '');
  out.push(...(recent.length ? recent.map((c) => `- ${c.id}: ${c.status === 'resolved' ? `result ${c.result} at ${c.confidence}% (${c.evidence})` : `void (${c.reason})`}`) : ['- none']), '', '## Score (all resolved calls)', '');
  out.push(`- Brier ${f(s.brier)} (0 is perfect; always saying 50% scores 0.25)`, `- Reference Brier ${f(s.reference)} (base rate for ${s.referenceFrom.baseRate} calls, the calls' own hit rate for ${s.referenceFrom.hitRate})`, `- Brier skill score ${f(s.bss)} (above 0 beats the reference)`);
  if (s.n < 30) out.push(`- Only ${s.n} resolved: read this as a trend and a format check, not as proof of skill.`);
  if (s.buckets.length) out.push('', '## Calibration', '', '| Confidence | Calls | Mean confidence | Hit rate |', '|---|---|---|---|', ...s.buckets.map((b) => `| ${b.range} | ${b.n} | ${b.meanConfidence} | ${b.hitRate} |`));
  return `${out.join('\n')}\n`;
}

function fileOf(values) {
  if (values.file) return { file: expand(values.file) };
  const cfg = loadConfig();
  if (cfg.error) return { error: cfg.error };
  const file = callsPath(cfg.config);
  if (!file) return { error: cfg.exists ? `${cfg.path} names no "calls" file and no "vault"` : `no invest config at ${cfg.path} (write it, or pass --file)`, missingConfig: !cfg.exists, noCalls: cfg.exists };
  return { file, config: cfg.config };
}

// How a write reaches the file. A calls file inside a git vault, with a "save" command in the config, goes through that
// command as the invest skill's notes do (#531): each new file is staged whole at its vault path and the command runs as
// <save> "<message>" <staging folder> <read-at commit>, so the vault is never left with an uncommitted edit for a later
// save to refuse. Anything else (--file, a calls file outside the vault, no save, a vault that is no git repo, no git
// installed) is written in place, as before.
// git and the save see the vault only: a GIT_DIR or GIT_WORK_TREE from a hook or a wrapper would point them elsewhere.
const vaultEnv = () => {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
  return env;
};

function saverOf(where) {
  const { save, vault } = where.config ?? {};
  if (!save || !vault) return null;
  let rel;
  try {
    rel = vaultRelative(where.file, vault);
  } catch (e) {
    die(`cannot read the calls path ${where.file}: ${e.message}`);
  }
  if (!rel) return null;
  // LC_ALL=C: git translates its messages, and "not a git repository" is matched below.
  const head = spawnSync('git', ['-C', vault, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8', env: { ...vaultEnv(), LC_ALL: 'C' } });
  if (head.error?.code === 'ENOENT') return null;
  if (head.error) die(`cannot run git to read the vault's commit before the save: ${head.error.message}`);
  if (head.status !== 0) {
    if (/not a git repository/i.test(head.stderr)) return null;
    // A repo with no commit yet: there is no read-at commit, and the save gets an empty one.
    if (head.status === 1 && !head.stdout.trim()) return { save, vault, rel, readAt: '' };
    die(`cannot read the vault's commit (git rev-parse HEAD in ${vault}): ${head.stderr.trim()}`);
  }
  return { save, vault, rel, readAt: head.stdout.trim() };
}

const saveTimeout = () => {
  const s = Number(process.env.INVEST_SAVE_TIMEOUT);
  return Number.isFinite(s) && s > 0 ? s : 120;
};

// files: { <vault path>: <whole new text> }. Nothing is written in the vault but by the save command, and the vault is
// read after it: a save that exits 0 must leave each file holding its new text.
function saveThrough(saver, files, message) {
  const rels = Object.keys(files);
  const onVault = (rel) => (existsSync(join(saver.vault, rel)) ? readFileSync(join(saver.vault, rel), 'utf8') : null);
  const before = Object.fromEntries(rels.map((rel) => [rel, onVault(rel)]));
  const stage = mkdtempSync(join(tmpdir(), 'invest-calls-'));
  let r;
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(stage, rel)), { recursive: true });
      writeFileSync(join(stage, rel), text);
    }
    // The command is the user's own shell line (such as "bash ~/bin/vault-save.sh"); the three arguments go in as "$@",
    // so no message or path is ever spliced into the shell text. What it prints goes to stderr, so --json stays JSON.
    // A hung save (a lock, a prompt for a password) is stopped after $INVEST_SAVE_TIMEOUT seconds, 120 by default; exec
    // makes the save command itself the process the signal reaches, not only sh.
    r = spawnSync('sh', ['-c', `exec ${saver.save} "$@"`, 'save', message, stage, saver.readAt], { stdio: ['ignore', 2, 2], env: vaultEnv(), timeout: saveTimeout() * 1000 });
  } finally {
    // Removed before any die below: process.exit skips a finally still pending.
    rmSync(stage, { recursive: true, force: true });
  }
  // A stopped save's own children (git, a push) can outlive it, so what the vault holds now says nothing for sure.
  if (r.error?.code === 'ETIMEDOUT') die(`the save command was stopped after ${saveTimeout()} s and may still be running (its git or push steps can outlive it): check the vault (git status, git log) before running this again`);
  const changed = rels.filter((rel) => onVault(rel) !== before[rel]);
  const missed = rels.filter((rel) => onVault(rel) !== files[rel]);
  if (r.error || r.status !== 0) {
    const why = r.error?.message ?? `exit ${r.status}`;
    // A save can fail after its commit (exit 3 for "committed but not pushed", say): the vault read tells these apart.
    if (!missed.length) die(`${rels.join(' and ')} in the vault holds the new text, but the save command reported ${why}: check its output above for the step it did not finish`);
    if (changed.length) die(`the save command failed (${why}) after it changed ${changed.join(' and ')} in the vault, which may now be uncommitted: check it and commit or restore it before running this again`);
    // A calls file written in place before #531 is still uncommitted, and a careful save refuses it every time.
    const dirty = spawnSync('git', ['-C', saver.vault, 'status', '--porcelain', '--', ...rels], { encoding: 'utf8', env: vaultEnv() }).stdout?.trim();
    const hint = dirty ? `\n${rels.join(' or ')} has uncommitted changes in the vault (written in place by an older calls.mjs?); commit it once, then run this again` : '';
    die(`the save command did not save the calls file, so nothing was written (${why})${hint}`);
  }
  if (missed.length) die(`the save command exited 0 but ${missed.join(' and ')} in the vault does not hold the new text, so this write is not saved: the save must copy every file in the staging folder, overwriting`);
}

const die = (msg) => {
  process.stderr.write(`calls: ${msg}\n`);
  process.exit(1);
};

// The one sanctioned edit of the append-only file: lines that are not JSON objects move, as written, to <file>.bad,
// and the rest is written back unchanged through a temporary file and a rename, so a crash leaves one whole file.
// In a git vault with "save", both files go through the save command instead, in one commit.
function repair(where) {
  const { file } = where;
  if (!existsSync(file)) return console.log(`calls: no file at ${file}; nothing to repair`);
  const { bad } = readLines(file);
  if (!bad.length) return console.log(`calls: every line of ${file} reads; nothing to repair`);
  const keep = [];
  const moved = [];
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    if (!raw.trim()) continue;
    let ok = false;
    try {
      const v = JSON.parse(raw);
      ok = !!v && typeof v === 'object' && !Array.isArray(v);
    } catch {}
    (ok ? keep : moved).push(raw);
  }
  const kept = keep.length ? `${keep.join('\n')}\n` : '';
  const saver = saverOf(where);
  if (saver) {
    const oldBad = existsSync(`${file}.bad`) ? readFileSync(`${file}.bad`, 'utf8') : '';
    saveThrough(saver, { [saver.rel]: kept, [`${saver.rel}.bad`]: `${oldBad}${moved.join('\n')}\n` }, 'invest: calls repair');
  } else {
    appendFileSync(`${file}.bad`, `${moved.join('\n')}\n`);
    const tmp = `${file}.repair-${process.pid}`;
    writeFileSync(tmp, kept);
    renameSync(tmp, file);
  }
  console.log(`calls: moved ${moved.length} line${moved.length === 1 ? '' : 's'} to ${file}.bad; run "calls.mjs check" next`);
}

function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      file: { type: 'string' }, json: { type: 'boolean' }, open: { type: 'boolean' }, claim: { type: 'string' }, confidence: { type: 'string' },
      resolves: { type: 'string' }, event: { type: 'string' }, kill: { type: 'string', multiple: true }, 'base-rate': { type: 'string' },
      'base-rate-source': { type: 'string' }, ticker: { type: 'string' }, result: { type: 'string' }, evidence: { type: 'string' }, reason: { type: 'string' },
    },
  });
  const [cmd, id] = positionals;
  const where = fileOf(values);
  const on = today();
  if (cmd === 'check') {
    // The done-check: no config and no --file means no calls were written, which passes, said so.
    // A config with no "calls" and no "vault" has nowhere to keep a call either: it passes the same way.
    if (where.missingConfig || where.noCalls) return console.log(JSON.stringify({ ok: true, failed: 0, calls: 0, note: where.error }));
    if (where.error) die(where.error);
    const { lines, bad } = readLines(where.file);
    const { calls, problems } = fold(lines);
    const all = [...bad.map((b) => `${b}; "calls.mjs repair" moves it to ${where.file}.bad`), ...problems];
    console.log(JSON.stringify({ ok: all.length === 0, failed: all.length, calls: calls.length, file: where.file, problems: all }, null, values.json ? 0 : 2));
    process.exit(all.length ? 1 : 0);
  }
  if (where.error) die(where.error);
  if (cmd === 'repair') return repair(where);
  const { lines, bad } = readLines(where.file);
  // A torn or hand-broken line is skipped, never fatal: the file is append-only, so one bad line would stop every command.
  if (bad.length) process.stderr.write(`calls: skipped ${bad.length} line${bad.length === 1 ? '' : 's'} that cannot be read (${bad.join('; ')}); "calls.mjs repair" moves them to ${where.file}.bad\n`);
  const { calls, problems } = fold(lines);
  const write = (obj) => {
    const saver = saverOf(where);
    const old = existsSync(where.file) ? readFileSync(where.file, 'utf8') : '';
    // After a torn last line (no newline), the new line starts on its own line instead of joining the torn one.
    const line = `${/(^|\n)$/.test(old) ? '' : '\n'}${JSON.stringify(obj)}\n`;
    if (saver) return saveThrough(saver, { [saver.rel]: old + line }, `invest: calls ${cmd} ${obj.id}`);
    mkdirSync(dirname(where.file), { recursive: true });
    appendFileSync(where.file, line);
  };
  // Stamped in local time with its offset, so its day is the same local day today() gives and add checks against.
  const at = process.env.INVEST_TODAY ? `${on}T12:00:00.000Z` : localStamp();

  if (cmd === 'add') {
    const p = [];
    const confidence = Number(values.confidence);
    if (!/^\d{1,3}$/.test(values.confidence ?? '') || confidence > 100) p.push('--confidence must be a whole number 0-100');
    if (!values.claim?.trim()) p.push('--claim is needed: one sentence that will be plainly true or false on the date');
    if (!isDate(values.resolves)) p.push('--resolves must be a date YYYY-MM-DD');
    else if (values.resolves < on) p.push(`--resolves ${values.resolves} has passed: a call is written before its outcome is known`);
    if (values.event !== undefined && (!isDate(values.event) || values.event < on)) p.push('--event must be a date today or later: a call is written before the event');
    if (isDate(values.event) && isDate(values.resolves) && values.resolves < values.event) p.push('--resolves is before --event');
    const kill = (values.kill ?? []).map((k) => k.trim()).filter(Boolean);
    if (!kill.length) p.push('--kill is needed at least once: metric, threshold and date that would prove the view wrong');
    let baseRate = null;
    if (values['base-rate'] !== undefined) {
      // Strict, as --confidence is: Number('') and Number(' ') are 0, so an empty value would be stored as a 0% base rate.
      baseRate = Number(values['base-rate']);
      if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/.test(values['base-rate'])) p.push('--base-rate must be a number 0-1, such as 0.35');
      if (!values['base-rate-source']?.trim()) p.push('--base-rate-source is needed with --base-rate (where the rate came from, n and window)');
    }
    for (const w of orderWords([values.claim, ...kill].join('. '))) p.push(`reads as an order ("${w}"): write what will happen, not what to do`);
    if (p.length) die(p.join('\n       '));
    const stamp = on.replaceAll('-', '');
    let k = 1;
    while (calls.some((c) => c.id === `c-${stamp}-${k}`)) k++;
    const call = { op: 'call', id: `c-${stamp}-${k}`, at, claim: values.claim.trim(), confidence, resolves_on: values.resolves, event_on: values.event ?? null, kill, base_rate: baseRate, base_rate_source: values['base-rate-source']?.trim() ?? null, ticker: values.ticker ?? null };
    write(call);
    return console.log(values.json ? JSON.stringify(call) : `calls: wrote ${call.id} (${confidence}%, resolves ${call.resolves_on}) to ${where.file}`);
  }
  if (cmd === 'resolve' || cmd === 'void') {
    const c = calls.find((x) => x.id === id);
    if (!c) die(`no call ${id ?? '(give its id)'} in ${where.file}`);
    if (c.status === 'invalid' && cmd === 'resolve') die(`${id}'s call line has problems ("calls.mjs check" lists them), so it cannot be scored; void it: calls.mjs void ${id} --reason "..."`);
    if (c.status !== 'open' && c.status !== 'invalid') die(`${id} is already ${c.status}`);
    if (cmd === 'resolve') {
      if (values.result !== '1' && values.result !== '0') die('--result must be 1 (it happened) or 0 (it did not); a call that cannot resolve to either is voided: calls.mjs void <id> --reason "..."');
      if (!values.evidence?.trim()) die('--evidence is needed: the source and date that show the outcome');
      write({ op: 'resolve', id, at, result: Number(values.result), evidence: values.evidence.trim() });
      return console.log(`calls: ${id} resolved ${values.result} (Brier ${round((c.confidence / 100 - Number(values.result)) ** 2)})`);
    }
    if (!values.reason?.trim()) die('--reason is needed');
    write({ op: 'void', id, at, reason: values.reason.trim() });
    return console.log(`calls: ${id} voided; it is left out of the score`);
  }
  if (problems.length) process.stderr.write(`calls: ${where.file} has problems (calls.mjs check lists them): ${problems.length}\n`);
  if (cmd === 'list') {
    const list = values.open ? calls.filter((c) => c.status === 'open') : calls;
    return console.log(values.json ? JSON.stringify(list) : list.map((c) => `${c.id} ${c.status}${c.status === 'resolved' ? ` ${c.result}` : ''} ${c.confidence}% resolves ${c.resolves_on}: ${c.claim}`).join('\n') || 'calls: none');
  }
  if (cmd === 'due') {
    const d = due(calls, on);
    return console.log(values.json ? JSON.stringify(d) : d.map((c) => `${c.id} due ${c.resolves_on} (${c.confidence}%): ${c.claim}`).join('\n') || 'calls: none due');
  }
  if (cmd === 'score') return console.log(JSON.stringify(score(calls), null, values.json ? 0 : 2));
  if (cmd === 'review') return process.stdout.write(review(calls, on));
  die('usage: calls.mjs add|resolve|void|list|due|score|review|check|repair (see the top of this file)');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
