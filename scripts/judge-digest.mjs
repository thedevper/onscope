#!/usr/bin/env node
// The weekly digest of the approvals judge (docs/judge.md): what it allowed and denied in the last 7 days, for the owner
// to read. The first lines are the counts and what looks wrong; the rest is the detail. It only reads. A file that
// cannot be read is said and the exit code is 1: a failed read is never a 0.
//   node scripts/judge-digest.mjs
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROWS, SECOND } from './judge.mjs';
import { dataDir } from './lib/paths.mjs';
import { JUDGED, WATCH } from './lib/judge-merges.mjs';
import { isSpend, spentIn } from './lib/judge-spends.mjs';
import { clean } from './lib/redact.mjs';
import { usdText } from './lib/usd.mjs';

const DAY = 24 * 3600_000;
const WAIT_MS = 610_000; // the broker hook's limit: a request is answered in it or not at all
const hasAmount = (r) => Number.isInteger(r.spend?.cents) && r.spend.cents > 0;
const CUT = 200; // approve.mjs requestLine() keeps this much of a command

// Text from the logs (a worker's command, a model's reason) as one line: no control or format character, no credential.
const plain = (v) => {
  const text = String(v ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return clean(text) || (text ? '(not shown: it holds a credential shape)' : '(none given)');
};
const local = (ms) => new Date(ms).toLocaleString('sv-SE').slice(0, 16);

// A JSON-lines file as { rows, bad } (bad: lines that do not parse), or undefined when there is none. Throws when it
// cannot be read.
function readLog(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
  const out = { rows: [], bad: 0 };
  for (const l of text.split('\n').filter((x) => x.trim())) {
    try {
      const r = JSON.parse(l);
      if (!r || typeof r !== 'object') throw new Error('no object');
      out.rows.push(r);
    } catch {
      out.bad++;
    }
  }
  return out;
}

// A request's id is `<epoch ms>-<broker pid>`; one broker process serves one request, so the judge's line and the
// owner's decision on the same request share the pid and are less than the hook's limit apart.
const idOf = (id) => {
  const m = /^(\d{1,16})-(\d{1,10})$/.exec(String(id));
  return m && { ms: Number(m[1]), pid: m[2] };
};

// { text, failed }: the digest of data folder D at `now`; `failed` when a file could not be read.
export function digest(D, now = Date.now()) {
  const since = now - 7 * DAY;
  const wrong = [];
  const notes = [];
  let failed = false;
  const read = (name) => {
    try {
      return readLog(join(D, name));
    } catch (err) {
      failed = true;
      wrong.push(`${name} could not be read (${err.code ?? 'failed'}): what it holds is missing here`);
      return null;
    }
  };

  const log = read('approvals.jsonl');
  const title = `Approvals judge, ${local(since)} to ${local(now)} (last 7 days)`;
  if (log === null) return { failed, text: `${title}\nNOT READ: ${wrong[0]}. This is a failed read, not a week with no decision.\n` };
  if (log?.bad) wrong.push(`${log.bad} line(s) of approvals.jsonl do not parse, so a decision may be missing here`);
  // A watch's line and the go of its revert are no decision of the judge: they are read with their merge below.
  const judged = (log?.rows ?? []).filter((r) => r.by === 'judge' && r.kind !== WATCH && r.deploys !== 'revert');
  const undated = judged.filter((r) => !Number.isFinite(Date.parse(r.at))).length;
  if (undated) wrong.push(`${undated} judge line(s) have no readable time and are not counted`);
  const week = judged.filter((r) => Date.parse(r.at) >= since);
  const allowed = week.filter((r) => r.decision === 'allow');
  const denied = week.filter((r) => r.decision !== 'allow');
  const errorOf = (r) => r.error ?? r.second?.error;
  const failures = denied.filter(errorOf);

  // The backup of an allowed delete: 'there', 'gone', 'restored', or 'not read'.
  const backupOf = (r) => {
    const dir = join(D, 'backups', basename(String(r.backup)));
    const isThere = (p) => Boolean(statSync(p, { throwIfNoEntry: false })); // any other error throws
    try {
      if (!isThere(dir)) return 'gone';
      return isThere(join(dir, 'restored.json')) ? 'restored' : 'there';
    } catch {
      failed = true;
      return 'not read';
    }
  };
  const backups = new Map(allowed.filter((r) => r.backup).map((r) => [r, backupOf(r)]));

  const what = (r) => {
    const text = plain(r.what);
    const cut = String(r.what ?? '').replace(/^[^:]*: /, '').length >= CUT;
    return `${local(Date.parse(r.at))} ${plain(r.worker)}: ${text}${cut ? ' [may be cut]' : ''}`;
  };
  for (const r of allowed) {
    const bad = [];
    if (!ROWS.includes(r.row)) bad.push('no known row of the gate table');
    if (r.row === 'never') bad.push('the never row, which the judge may never allow');
    if (r.row === 'money' && !hasAmount(r)) bad.push('new real money with no amount on record');
    if (r.proof !== 'approvals-judge') bad.push('the mark of a real judge allow is missing');
    if (SECOND.has(r.row) && (!r.second || r.second.error)) bad.push('no second model agreed');
    if (r.row === 'delete' && !r.backup) bad.push('no backup is on record');
    if (backups.get(r) === 'gone') bad.push('its backup folder is gone');
    if (backups.get(r) === 'not read') bad.push('its backup folder could not be read');
    if (bad.length) wrong.push(`allowed, but ${bad.join('; ')}: ${what(r)}`);
  }
  // Each merge the judge let deploy: whether it ran, and what the watch after it said last.
  const merges = allowed.filter((r) => r.deploys === JUDGED).map((r) => {
    const of = log.rows.filter((x) => x.carried === r.id);
    return { r, ran: of.some((x) => x.proof === 'go-merge'), watch: of.filter((x) => x.kind === WATCH).at(-1) };
  });
  const FINE = ['healthy', 'rolled-back'];
  for (const { r, ran, watch } of merges) {
    if (ran && !watch) wrong.push(`merged, and no watch of the deploy is on record: ${what(r)}`);
    else if (watch && !FINE.includes(watch.result)) wrong.push(`merged, and its watch ended as ${plain(watch.result)}: ${what(r)}`);
  }
  // The month's spending, counted as the judge counts it: a count that fails is said, never shown as low.
  let spent = '';
  if (log?.rows.some(isSpend)) {
    try {
      const { n, cents } = spentIn(join(D, 'approvals.jsonl'), now);
      spent = `New real money this month: at most $${usdText(cents)} in ${n} run(s).`;
    } catch (err) {
      wrong.push(`${plain(err.message)}. Until next month no spend is allowed`);
    }
  }
  if (failures.length) wrong.push(`${failures.length} request(s) waited because the judge failed (listed under Failures)`);

  // Denied by the judge, then allowed by the owner: in the pane (its event log, which keeps 7 days) or from the master.
  const pane = ['pane-events.1.jsonl', 'pane-events.jsonl'].map(read);
  const events = pane.flatMap((p) => p?.rows ?? []);
  const yes = [
    ...events.filter((e) => e.kind === 'request.decided' && e.by === 'owner'),
    ...(log?.rows ?? []).filter((r) => r.kind === 'request' && r.by === 'owner' && r.via === 'master'),
  ].filter((e) => e.decision === 'allow').map((e) => ({ worker: e.worker, ...idOf(e.id) }));
  const overruled = denied.filter((r) => {
    const id = idOf(r.id);
    return id && yes.some((y) => y.worker === r.worker && y.pid === id.pid && y.ms >= id.ms && y.ms - id.ms <= WAIT_MS);
  });
  const paneBad = pane.reduce((n, p) => n + (p?.bad ?? 0), 0);
  const paneFrom = Math.min(...events.map((e) => Date.parse(e.at)).filter(Number.isFinite));
  if (pane.includes(null)) notes.push('The pane\'s log could not be read, so the denials you then allowed in the pane are not known.');
  else if (!events.length) notes.push('There is no pane log: denials you then allowed in the pane are not known.');
  else if (!Number.isFinite(paneFrom)) notes.push('The pane\'s log has no readable time: denials you then allowed in the pane may be missing.');
  // The pane drops lines older than 7 days once an hour, so a full log may start a little later than the week.
  else if (paneFrom > since + 2 * 3600_000) notes.push(`The pane's log starts at ${local(paneFrom)}: denials you allowed in the pane before that are not counted.`);
  if (paneBad) notes.push(`${paneBad} line(s) of the pane's log do not parse: a denial you then allowed may be missing.`);

  const out = [title];
  out.push(`Allowed: ${allowed.length}. Denied: ${denied.length} (${pane.includes(null) ? 'how many you then allowed is not known' : `${overruled.length} of them you then allowed yourself, as far as the logs show`}).`);
  if (spent) out.push(spent);
  out.push(wrong.length ? `Looks wrong: ${wrong.length}` : 'Looks wrong: nothing found.');
  for (const w of wrong) out.push(`  ! ${w}`);
  for (const n of notes) out.push(`Note: ${n}`);
  if (!week.length) out.push(log ? 'The judge decided nothing in this time.' : 'There is no approvals.jsonl yet: the judge decided nothing.');

  const section = (name, list, show) => list.length && out.push('', `${name} (${list.length})`, ...list.flatMap(show));
  if (week.length) {
    out.push('', 'By row (allowed / denied)');
    for (const row of [...ROWS, null]) {
      const of = (list) => list.filter((r) => (ROWS.includes(r.row) ? r.row : null) === row).length;
      if (of(week)) out.push(`  ${row ?? 'no row'}: ${of(allowed)} / ${of(denied)}`);
    }
  }
  // Every allow but the plain push of a worker's own branch and quota.
  section('Allowed: money, production, delete, send', allowed.filter((r) => r.row !== 'routine' && r.row !== 'quota'), (r) => [
    `  ${plain(r.row)} | ${what(r)}${hasAmount(r) ? ` | at most $${usdText(r.spend.cents)}` : ''}`,
    `    why: ${plain(r.reason)}`,
    ...(r.second ? [`    second model: ${plain(r.second.reason ?? r.second.error)}`] : []),
    ...(r.backup ? [`    backup: ${plain(basename(String(r.backup)))} (${backups.get(r)})`] : []),
  ]);
  section('Merges the judge let deploy', merges, ({ r, ran, watch }) => [`  ${what(r)}`, `    after it: ${!ran ? 'not merged on this go' : watch ? `${plain(watch.result)}${watch.reason ? ` (${plain(watch.reason)})` : ''}` : 'not watched'}`]);
  section('Restored from a backup', allowed.filter((r) => backups.get(r) === 'restored'), (r) => [`  ${what(r)}`]);
  section('Denied, then allowed by you', overruled, (r) => [`  ${what(r)}`, `    the judge said: ${plain(errorOf(r) ?? r.second?.reason ?? r.reason)}`]);
  section('Failures: the judge gave no decision', failures, (r) => [`  ${what(r)}`, `    ${plain(errorOf(r))}`]);
  return { failed, text: `${out.join('\n')}\n` };
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { text, failed } = digest(dataDir());
  process.stdout.write(text);
  if (failed) process.exitCode = 1;
}
