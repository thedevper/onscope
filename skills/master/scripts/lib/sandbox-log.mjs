// A sandboxed worker's PostToolUse and PostToolUseFailure hook on Bash: logs each sandbox denial the call met to
// D/sandbox-denials.jsonl, one JSON line per call, so a week of the trial can be counted (skills/master/SKILL.md).
// worker.mjs copies this file to D at each start and names that copy, run by bare node: it imports only node's own
// modules and finds D as the folder it sits in. Measured on Claude Code 2.1.323: a network denial ends the output
// with a <sandbox_violations> block ("deny network-outbound example.com:443 (host is not on the allow list)"); a
// file denial shows only the tool's own "Operation not permitted" line, logged as kind "file" for a failed call
// only (a clean call's output may just mention the words, as a grep of code does). Anything else is not logged; the
// hook never answers, so it never changes the call's result.
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const D = dirname(fileURLToPath(import.meta.url));
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

function denial(input) {
  if (input?.tool_name !== 'Bash') return undefined;
  const r = input.tool_response;
  const text = typeof input.error === 'string' ? input.error : [r?.stdout, r?.stderr].filter((x) => typeof x === 'string').join('\n');
  // Claude Code appends the block at the end; one earlier in the output is the command's own text (a cat or grep).
  const block = /<sandbox_violations>\s*([\s\S]*?)\s*<\/sandbox_violations>\s*$/.exec(text)?.[1];
  const failed = typeof input.error === 'string';
  const lines = block ? block.split('\n') : failed ? text.split('\n').filter((l) => /operation not permitted|\bEPERM\b/i.test(l)) : [];
  const detail = lines.map((l) => l.trim()).filter(Boolean).slice(0, 10).map((l) => cut(l, 300));
  if (!detail.length) return undefined;
  const command = typeof input.tool_input?.command === 'string' ? cut(input.tool_input.command, 300) : '';
  return { at: new Date().toISOString(), session: input.session_id ?? null, cwd: input.cwd ?? null, kind: block ? 'sandbox' : 'file', detail, command };
}

try {
  const entry = denial(JSON.parse(readFileSync(0, 'utf8')));
  if (entry) appendFileSync(join(D, 'sandbox-denials.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
} catch {}
