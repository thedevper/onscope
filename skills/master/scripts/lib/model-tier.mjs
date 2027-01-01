// #1281: the model tier a worker's start proposes, from that start's own facts (the owned and shared globs, --type, the
// destination's words, the role), so the pick is the same on every machine and every start says why. Pure: no file,
// clock or process is read. Threat model: stops the dearest model from being every start's pick unnoticed, and a risky
// task on owned risky files from running on a weak one; does not stop a wrong --why (the work ledger shows that later).

import { familyOf } from '../../../../scripts/lib/model.mjs';
import { globsOf } from './globs.mjs';

export const TIERS = ['haiku', 'sonnet', 'opus', 'fable'];
// A model's tier from any name `--model` takes (an alias, `claude-3-opus-…`, a Bedrock id or ARN, a Vertex id), else
// null (`default`). `opusplan` runs its work on Sonnet, so it counts as that.
export const tierOf = (model) => (/^opusplan\b/i.test(String(model ?? '')) ? 'sonnet' : familyOf(model));
const rank = (tier) => TIERS.indexOf(tier);

// A file pattern names a thing: the word as a whole name or folder, or followed by one of these nouns, so
// `confirm-dialog.tsx`, `secret-garden.tsx` and `broker-logo.svg` are none.
const NOUNS = 'store|cache|vault|scan|check|guard|service|middleware|handler|manager|token|session|utils?|lib|provider|client|server|flow|asks|grant|gate|rules?|queue|record|deploys|merges|sends|spends|backup|wrapper|lines|confirm|match|log|keys?|hash|reset|probe|inputs|runner';
const named = (words) => new RegExp(`(?:^|[/_.-])(?:${words})(?=$|[/.*]|[-_](?:${NOUNS})(?![a-z]))`, 'i');

// The riskiest rows of the master skill's Model paragraph, which are those of review depth 2: `says` is each row's words
// in both files (tests/model-tier.test.mjs holds them to it), `words` what a destination says for it, `files` what a
// code file of it is called.
export const RISKY_ROWS = [
  {
    row: 'approvals', says: ['matches, dedupes or relays the owner'],
    words: /\bapprovals? (?:check|judge|gate|switch|rule|record|flow)s?\b|\b(?:match|dedupe|relay)\w*\b[^.;]{0,40}\b(?:answers?|approvals?)\b/i,
    // go, land and ship carry or spend the owner's merge yes (#1201): by path, as their names are ordinary words.
    files: [named('approv\\w*|judge|broker|push-grant|kill-grant'), /(?:^|\/)master\/scripts\/lib\/(?:go|land|ship)\.mjs$/],
  },
  {
    row: 'guards', says: ['allows or blocks a merge, push'],
    words: /\b(?:guard|hook|gate)s?\b[^.;]{0,60}\b(?:merge|push|deploy|delete|deletes|rm)\b|\b(?:block|allow|refuse|deny|denie)[sd]?\b[^.;]{0,40}\b(?:merge|push|deploy|delete|deletion)s?\b/i,
    files: [named('guards?|gate|delete-match|safety'), /^hooks\/|^plugins\/[^/]+\/hooks\/|(?:^|\/)hooks\.json$|(?:^|\/)(?:\.claude\/hooks|\.githooks|[\w-]*git-hooks)\//],
  },
  {
    row: 'money', says: ['money'],
    words: /\b(?:payments?|billing|invoices?|refunds?|charges? (?:a |the )?(?:card|customer))\b|ชำระเงิน|คืนเงิน/i,
    files: [named('payments?|billing|invoices?|refunds?|payouts?|money|spends?')],
  },
  {
    row: 'auth', says: ['auth', 'sessions, passwords, tokens'],
    words: /\b(?:auth|authentication|authorization|oauth|log-?in|sign-?in|sign-?out|passwords?|secrets?|credentials?|api[ -]keys?|(?:access|refresh|auth|session) tokens?)\b|รหัสผ่าน|ล็อกอิน/i,
    files: [named('o?auth|authn|authz|authentication|authorization|log-?in|sign-?(?:in|out)|passwords?|secrets?|credentials?|redact(?:ion)?|tokens?[-_](?:store|cache|vault)|sessions?[-_]store'), /(?:^|\/)sessions?\.(?:[cm]?[jt]sx?|py|rb|go|java|kt|rs|php)$/],
  },
  {
    row: 'sql', says: ['queries built from input'],
    words: /\bSQL\b|\bquer(?:y|ies) built from\b/i,
    files: [/\.sql$/],
  },
  {
    row: 'migration', says: ['migration'],
    words: /\bmigrations?\b|\bmigrate[sd]? (?:the |a )?(?:schema|database|db|table|data)\b/i,
    files: [/(?:^|\/)migrations?\/|migrat/],
  },
  {
    row: 'data delete', says: ['deletes of user data'],
    words: /\b(?:delet|purg|eras|wip)(?:e|es|ed|ing)\b[^.;]{0,30}\b(?:user|customer|account)s?(?:'s)? (?:data|records?|files?)\b|\bpermanent(?:ly)? delet/i,
    files: [/(?:^|[/_.-])(?:purge|erase)(?=[/_.-]|$)/],
  },
  {
    row: 'processes', says: ['spawns, waits on or kills processes'],
    words: /\b(?:spawn|kill)(?:s|ed|ing)?\b[^.;]{0,30}\bprocess(?:es)?\b|\borphan(?:ed)? process/i,
    files: [named('kill|spawn|proc|heavy-slot|subprocess|child[-_]process|process[-_](?:start|spawn|runner|manager)|start[-_]process|daemon'), /(?:^|\/)master\/scripts\/lib\/fresh\.mjs$/],
  },
  {
    row: 'lock', says: ['lock'],
    words: /\b(?:a|the|file|shared) lock\b(?!-?file)|\block(?:ing)? (?:race|bug)\b|\bdeadlock/i,
    files: [/(?:^|[/_.-])(?:lock|lease)(?=[/_.-]|$)/],
  },
];

// A string is read as the scope guard reads it: split by spaces and commas, prose left out (lib/globs.mjs).
const list = (globs) => (Array.isArray(globs) ? globs : globsOf(String(globs ?? '')).split(' ')).map((g) => String(g).trim()).filter(Boolean);
// A file a risk is read from: not a test, not Markdown (a doc about approvals is no approval check), no asset or lockfile.
const isCode = (g) => !/(?:^|\/)tests?\/|\.test\.|\.(?:md|svg|png|jpe?g|gif|webp|ico|s?css|woff2?)$|(?:^|\/)package-lock\.json$/i.test(g);
// A Markdown or plain doc that nobody runs: skills, rules, agents, commands and hooks are behaviour Claude reads.
const isDoc = (g) => /(?:\.(?:md|mdx|txt|rst)|(?:^|\/)docs\/\*\*?)$/i.test(g) && !/(?:^|\/)(?:skills|rules|agents|commands|hooks|output-styles|mods|tests?)\//i.test(g) && !/(?:^|\/)(?:CLAUDE|AGENTS)\.md$/i.test(g);
const MECHANICAL = /^\s*(?:(?:only )?(?:bump|rename)|version bump|docs?[- ]only)\b/i;

// {tier, risky, reasons}: `opus` when an owned code file (`risky`: never lowered) or the destination's words (only a
// proposal: --why goes lower) are of a riskiest row, `haiku` for docs only, a version bump or a rename, else `sonnet` (a
// `--type release` start too).
// `fable` is never proposed, only chosen.
export function proposeTier({ owns, shares, type, destination, role } = {}) {
  const text = String(destination ?? '');
  const owned = list(owns);
  const byFile = [];
  const byWord = [];
  for (const { row, words, files } of RISKY_ROWS) {
    // Shared files are often the large ones everybody adds a line to: a risk is read from a task's own files.
    const file = owned.find((g) => isCode(g) && files.some((f) => f.test(g)));
    if (file) byFile.push(`${row}: owns ${file.slice(0, 80)}`);
    // A word is only a hint (an owned file is the proof), so no filter guesses what it leaves out.
    const said = words.exec(text)?.[0];
    if (said) byWord.push(`${row}: the destination says "${said.replace(/\s+/g, ' ').slice(0, 60)}"`);
  }
  if (byFile.length || byWord.length) return { tier: 'opus', risky: byFile.length > 0, reasons: [...byFile, ...byWord] };
  const all = [...owned, ...list(shares)];
  // A product or QA lead reads and judges, so its docs are no mechanical work.
  if (!['product', 'qa'].includes(role)) {
    if (type === 'release') return { tier: 'sonnet', risky: false, reasons: ['--type release'] };
    const mechanical = MECHANICAL.exec(text)?.[0];
    if (mechanical) return { tier: 'haiku', risky: false, reasons: [`the destination says "${mechanical.trim()}"`] };
    if (all.length && all.every(isDoc)) return { tier: 'haiku', risky: false, reasons: ['docs only'] };
  }
  return { tier: 'sonnet', risky: false, reasons: ['no riskiest row in its destination or files'] };
}

// Why a start on `model` cannot run as asked, else null. Below a proposal that rests on an owned file is refused with no
// override (a model of no known tier too); any other tier than the proposed one needs `why`.
export function tierRefusal({ model, proposal, why }) {
  const chosen = tierOf(model);
  if (chosen === proposal.tier) return null;
  const reasons = proposal.reasons.join('; ');
  if (proposal.risky && (!chosen || rank(chosen) < rank(proposal.tier))) return `--model ${model} is below the proposed ${proposal.tier}, which rests on an owned file of a riskiest row (${reasons}): it is never lowered, use --model ${proposal.tier} or above`;
  if (!String(why ?? '').trim()) return `--model ${model} is not the proposed ${proposal.tier} (${reasons}): add --why "<reason>"`;
  return null;
}

const basis = (p) => (p.tier !== 'opus' ? '' : p.risky ? 'by an owned file, never lowered: ' : 'by words only, --why goes lower: ');
export const proposalLine = (p) => `model proposed: ${p.tier} (${basis(p)}${p.reasons.join('; ')})`;
