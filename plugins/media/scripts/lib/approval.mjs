// The money gate's proof: the owner's recorded answer to the worker's [อนุมัติ] question, read from onscope's approvals
// record (<config>/onscope/approvals.jsonl) by its contract in onscope's docs/formats.md ("Approvals from the master
// chat"), never by importing the master's code: only the master's files may do that. tests/media/role.test.mjs pins the
// file name, the hour, the question id and lastDecision below to the master's own, so a change there fails a test here.
// Read only: nothing here writes the record.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';

const CHOICES = ['สร้าง', 'ไม่สร้าง'];
// The question the worker asks, word for word; the record's `what` must be these words.
// est. is the estimate; up to is what the yes allows (the estimate x gen.mjs HEADROOM).
export const askText = ({ batch, hash, jobs, usd, upToUsd }) => `[อนุมัติ] media batch ${batch} (${hash}): ${jobs} job${jobs === 1 ? '' : 's'}, est. $${usd.toFixed(2)}, up to $${upToUsd.toFixed(2)} [${CHOICES.join(' | ')}]`;
const ASK = /^\[อนุมัติ\] media batch ([a-z0-9-]+) \(([0-9a-f]{12})\): (\d+) jobs?, est\. \$(\d+\.\d{2}), up to \$(\d+\.\d{2}) \[/;
// onscope's question id (a- and 8 hex of the SHA-256 of the trimmed text); tests/media/role.test.mjs pins it to onscope's.
export const questionId = (q) => `a-${createHash('sha256').update(String(q).trim()).digest('hex').slice(0, 8)}`;

// The Claude Code config dir as onscope's scripts/lib/paths.mjs configDir() finds it: CLAUDE_CONFIG_DIR, else read back
// from CLAUDE_PLUGIN_DATA (<config>/plugins/data/<id>, which a hook gets when the env is dropped), else ~/.claude.
function configDir() {
  const raw = process.env.CLAUDE_CONFIG_DIR;
  if (raw) return isAbsolute(raw) && raw !== '/' ? raw : null;
  const data = process.env.CLAUDE_PLUGIN_DATA;
  if (data && isAbsolute(data) && basename(dirname(data)) === 'data' && basename(dirname(dirname(data))) === 'plugins') return dirname(dirname(dirname(data)));
  return join(process.env.HOME || homedir(), '.claude');
}

// onscope's data folder ({ data } or { why }): the approvals record lives there, and so do media's spend ledger, budget
// and lock (media/), which no --assets or MEDIA_ASSETS_DIR can move.
export function onscopeData() {
  const config = configDir();
  if (!config) return { why: 'CLAUDE_CONFIG_DIR is not an absolute path' };
  const data = join(config, 'onscope');
  // path: where the folder is or would be, so status and fetch can record a cost a paid job learns even after the
  // folder was moved away (they create it, as submit's lock does).
  if (!existsSync(data)) return { path: data, why: `no onscope data folder (${data}): a paid submit needs onscope, whose master records the owner's answers` };
  return { data, path: data };
}

// From onscope's contract: the record's file in onscope's data folder, and how long an answer in it stays good.
export const APPROVALS_FILE = 'approvals.jsonl';
export const RELAY_MS = 60 * 60 * 1000;

// The record's lines, as onscope reads them: the last 4 MiB, a line that does not parse skipped.
function entries(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8').slice(-4 * 1024 * 1024);
  } catch {
    return [];
  }
  return text.split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

// The last decision for worker `name` and `id`: a failed wake's line, a merge go, a switch's own allow and the
// broker's own allows are no decision (onscope's lastDecision).
export const lastDecision = (data, name, id) => entries(join(data, APPROVALS_FILE)).filter((r) => r?.worker === name && r.kind !== 'wake' && r.kind !== 'go' && r.by !== 'switch' && r.via !== 'broker' && r.id === id).at(-1);

// Checks that `id` is the owner's allow, recorded for `worker`, of the question this batch asks, within the window.
// Returns { ok: true, approvedUsd, record } or { ok: false, why }.
export function checkApproval({ worker, id, batch, hash, needUsd, now = Date.now() }) {
  if (!/^a-[0-9a-f]{8}$/.test(id ?? '')) return { ok: false, why: 'no --approval <id> (the a-xxxxxxxx id of your [อนุมัติ] question)' };
  const { data, why } = onscopeData();
  if (!data) return { ok: false, why };
  const last = lastDecision(data, worker, id);
  if (!last) return { ok: false, why: `no recorded answer of the owner for ${worker} ${id}` };
  if (last.decision !== 'allow' || last.by !== 'owner') return { ok: false, why: `the last answer to ${id} is ${last.decision} by ${last.by}, not the owner's allow` };
  const age = now - Date.parse(last.at);
  if (!(age >= 0 && age <= RELAY_MS)) return { ok: false, why: `the owner's allow of ${id} is from ${last.at}, outside the ${Math.round(RELAY_MS / 60000)} minute window: ask again` };
  const what = String(last.what ?? '').trim();
  if (questionId(what) !== id) return { ok: false, why: `the record of ${id} holds other words than that id's question` };
  const m = ASK.exec(what);
  if (!m) return { ok: false, why: `${id} is not a media batch question: ${what.slice(0, 120)}` };
  // The whole question as askText writes it, so a hand-made line in another wording proves nothing.
  if (what !== askText({ batch: m[1], hash: m[2], jobs: Number(m[3]), usd: Number(m[4]), upToUsd: Number(m[5]) })) return { ok: false, why: `${id} is not worded as gen.mjs asks` };
  if (m[1] !== batch || m[2] !== hash) return { ok: false, why: `${id} approved batch ${m[1]} (${m[2]}), not ${batch} (${hash}): the batch changed since the owner said yes` };
  const approvedUsd = Number(m[5]);
  if (approvedUsd + 1e-9 < needUsd) return { ok: false, why: `${id} approved up to $${approvedUsd.toFixed(2)}, under this submit's need $${needUsd.toFixed(2)} (the estimate plus headroom)` };
  // The pane records the pressed choice; a yes typed in words picks the first. Either way only สร้าง approves.
  if (last.choice !== undefined && String(last.choice).replace(/\s*\(แนะนำ\)\s*$/, '') !== CHOICES[0]) return { ok: false, why: `the owner chose "${last.choice}", not ${CHOICES[0]}` };
  return { ok: true, approvedUsd, record: { at: last.at, id, by: last.by } };
}
