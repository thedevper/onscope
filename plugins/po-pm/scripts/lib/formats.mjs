// Readers for the two hand-off files in formats.md: the requirements file and the bug report. Each returns
// { data, problems }: problems is a list of plain sentences, empty when the file is valid.

// Front matter: the block between a first line `---` and the next `---`. Flat `key: value` lines, `[a, b]` lists
// (a comma inside quotes stays in its item), a `key:` line followed by `- item` lines, `#` comments (outside quotes).
// Anything else is a problem, never guessed at.
export function frontMatter(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0].trim() !== '---') return { meta: null, body: text, problems: ['no front matter: the file must start with a --- line'] };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { meta: null, body: text, problems: ['front matter is not closed with a --- line'] };
  const meta = {};
  const problems = [];
  let block = null; // the key of a `key:` line with no value, whose `- item` lines follow
  for (const [i, raw] of lines.slice(1, end).entries()) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    const item = /^-\s+(.*)$/.exec(line);
    if (item && block) { meta[block].push(unquote(item[1].trim())); continue; }
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!m) { problems.push(item ? `front matter line ${i + 2} is a list item with no "key:" line above it: ${raw.trim()}` : `front matter line ${i + 2} is not "key: value": ${raw.trim()}`); block = null; continue; }
    if (m[2].trim() === '') { meta[m[1]] = []; block = m[1]; continue; }
    block = null;
    meta[m[1]] = value(m[2]);
  }
  return { meta, body: lines.slice(end + 1).join('\n'), problems };
}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function value(v) {
  v = v.trim();
  if (/^\[.*\]$/.test(v)) return splitList(v.slice(1, -1)).map((s) => unquote(s.trim())).filter(Boolean);
  return unquote(v);
}

// Split a list on commas outside quotes: ["/book .a, .b", .c] is two items.
function splitList(v) {
  const items = [];
  let quote = null;
  let start = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ',') { items.push(v.slice(start, i)); start = i + 1; }
  }
  items.push(v.slice(start));
  return items;
}

const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);

// Where a bug's regression test lives (formats.md): own = qa/bugs/, run only by qa-web; tagged = the repo's e2e folder
// with @qa-bug in the title; expected-fail = the repo's e2e folder, marked test.fail().
export const BUG_TESTS = ['own', 'tagged', 'expected-fail'];
const inRepo = (p) => typeof p === 'string' && p !== '' && !/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(p);

const REQ = /^##\s+(R\d+)\s+(.+?)\s*$/;
const AC = /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(~~)?(AC(\d+)\.\d+)\b\s*(.*?)\s*(~~)?\s*$/;

// The requirements file: { meta, requirements: [{ id, title, criteria: [{ id, text }] }], criteria: [...all live] }.
export function parseRequirements(text) {
  const { meta, body, problems } = frontMatter(text);
  if (meta && meta['qa-web'] !== '1') problems.push(`front matter needs "qa-web: 1" (found ${JSON.stringify(meta['qa-web'] ?? null)})`);
  if (meta?.pages !== undefined && !(Array.isArray(meta.pages) && meta.pages.length)) problems.push('pages must be a list of one page or more, such as [/, /book]');
  // "//host/x" starts with / too, but a browser reads it as another site.
  for (const p of [].concat(meta?.pages ?? [])) if (!/^\/(?![/\\])/.test(p)) problems.push(`page "${p}" must be a path on the site, starting with one /`);
  if (meta?.url && !/^https?:\/\/[^\s/]+/.test(meta.url)) problems.push(`url "${meta.url}" is not an http(s) address`);
  // Files the run reads are named from the repo root and stay inside it.
  for (const k of ['auth', 'storage-state', 'values']) if (meta?.[k] !== undefined && !inRepo(meta[k])) problems.push(`${k} "${meta[k]}" must be one path inside the repo, such as e2e/.auth/user.json`);
  for (const f of [].concat(meta?.['env-file'] ?? [])) if (!inRepo(f)) problems.push(`env-file "${f}" must be a path inside the repo, such as .env`);
  for (const e of [].concat(meta?.env ?? [])) if (!/^[A-Za-z_]\w*=/.test(e)) problems.push(`env "${e}" must be NAME=value`);
  if (meta?.['storage-state'] && !meta.auth) problems.push('storage-state needs auth: the setup that signs in and writes it');
  if (meta?.clock !== undefined && (Array.isArray(meta.clock) || Number.isNaN(Date.parse(meta.clock)))) problems.push(`clock "${meta.clock}" must be a date and time, such as 2026-01-15T09:00:00`);
  for (const m of [].concat(meta?.mask ?? [])) if (/^\//.test(m) && !/^\/\S*\s+\S/.test(m)) problems.push(`mask "${m}" names a page but no selector: "/page selector"`);
  if (meta?.['bug-tests'] !== undefined && !BUG_TESTS.includes(meta['bug-tests'])) problems.push(`bug-tests must be one of ${BUG_TESTS.join(', ')}`);
  for (const k of ['test', 'start']) if (meta?.[k] !== undefined && (typeof meta[k] !== 'string' || !meta[k])) problems.push(`${k} must be one command on one line, such as npm run e2e --`);
  for (const [k, eg] of [['env', 'TZ=UTC'], ['mask', '.clock']]) if (typeof meta?.[k] === 'string') problems.push(`${k} must be a list, such as [${eg}]`);
  const requirements = [];
  const seen = new Set();
  let table = null; // the `## Roles` section's table lines, null with no such section
  let roles = false; // reading that section now
  let fenced = false; // a heading or list inside a ``` code block is an example, not a requirement
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (/^##\s/.test(line) && (roles = /^##\s+Roles\s*$/i.test(line))) {
      // A second one is refused and left unread: its rows under the first table's roles would be wrong cells.
      if (table) { problems.push('## Roles is used twice: one table holds every role and action'); roles = false; }
      table ??= [];
      continue;
    }
    if (roles && /^\s*\|/.test(line)) { table.push(line); continue; }
    const r = REQ.exec(line);
    if (r) {
      if (seen.has(r[1])) problems.push(`${r[1]} is used twice`);
      seen.add(r[1]);
      requirements.push({ id: r[1], title: r[2], criteria: [] });
      continue;
    }
    const a = AC.exec(line);
    if (!a) continue;
    const req = requirements.at(-1);
    if (!req) { problems.push(`${a[2]} comes before any "## R<n>" requirement`); continue; }
    if (`R${a[3]}` !== req.id) problems.push(`${a[2]} sits under ${req.id}; its number must match the requirement`);
    if (seen.has(a[2])) problems.push(`${a[2]} is used twice`);
    seen.add(a[2]);
    if (a[1] && a[5]) continue; // struck: dropped, kept for its id
    if (!a[4]) problems.push(`${a[2]} has no text`);
    req.criteria.push({ id: a[2], text: a[4] });
  }
  if (!requirements.length) problems.push('no requirements: add at least one "## R1 <title>" heading');
  else for (const r of requirements) if (!r.criteria.length) problems.push(`${r.id} has no acceptance criteria ("- AC${r.id.slice(1)}.1 …")`);
  const criteria = requirements.flatMap((r) => r.criteria);
  const matrix = roleMatrix(table, problems);
  return { data: { meta: meta ?? {}, requirements, criteria, matrix, vague: vague(criteria) }, problems };
}

// The role x action matrix (formats.md, "Roles"): a table whose first column is an action with its id (P<n>) and
// whose other columns are roles, each cell yes (the role may) or no (the role is refused). Every cell is checked on
// its own, so each has an id a test names in its title, like a criterion: P1/staff.
function roleMatrix(lines, problems) {
  const none = { roles: [], actions: [], cells: [] };
  if (!lines) return none;
  const row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const rows = lines.filter((l) => !/^\s*\|[\s:|-]+\|?\s*$/.test(l)).map(row); // the |---| line is no row
  if (!rows.length) { problems.push('## Roles has no table: | Action | admin | staff | … |, one row per action'); return none; }
  const roles = rows[0].slice(1);
  if (!roles.length) { problems.push('## Roles: the table has no roles: one column per role after the Action column'); return none; }
  for (const [i, r] of roles.entries()) {
    if (!/^[\w-]+$/.test(r)) problems.push(`## Roles: role "${r}" must be one word (letters, digits, - or _), such as front-desk`);
    if (roles.indexOf(r) !== i) problems.push(`## Roles: role "${r}" is used twice`);
  }
  const actions = [];
  const cells = [];
  const ids = new Set();
  for (const [first, ...values] of rows.slice(1)) {
    const a = /^(P\d+)\s+(.+)$/.exec(first);
    if (!a) { problems.push(`## Roles: row "${first}" must start with an action id, such as "P1 refund a payment"`); continue; }
    const [, id, text] = a;
    if (ids.has(id)) problems.push(`## Roles: ${id} is used twice`);
    ids.add(id);
    if (values.length !== roles.length) { problems.push(`## Roles: ${id} has ${values.length} cell${values.length === 1 ? '' : 's'} for ${roles.length} roles`); continue; }
    actions.push({ id, text });
    roles.forEach((role, i) => {
      const v = values[i].toLowerCase();
      if (v !== 'yes' && v !== 'no') { problems.push(`## Roles: ${id}/${role} must be yes or no, found "${values[i]}"`); return; }
      cells.push({ id: `${id}/${role}`, action: id, role, allowed: v === 'yes', text: `${role} ${v === 'yes' ? 'can' : 'cannot'} ${text}` });
    });
  }
  return { roles, actions, cells };
}

// Words that name a feeling, not something a test can see. A criterion with one is still read; QA proposes a
// checkable wording for it (formats.md) instead of guessing what it means.
const VAGUE = ['fast', 'quick', 'quickly', 'slow', 'easy', 'easily', 'simple', 'simply', 'user-friendly', 'intuitive', 'intuitively', 'properly', 'correctly', 'appropriate', 'appropriately', 'nice', 'nicely', 'good', 'clean', 'seamless', 'seamlessly', 'smooth', 'smoothly', 'robust', 'reasonable', 'as needed', 'if needed', 'etc', 'and so on', 'works well', 'should work'];
const VAGUE_RE = new RegExp(`(?<![\\w-])(${VAGUE.map((w) => w.replace(/[-\s]/g, (c) => (c === '-' ? '\\-' : '\\s+'))).join('|')})(?![\\w-])`, 'gi');
const vague = (criteria) => criteria.flatMap((c) => {
  const words = [...new Set([...c.text.matchAll(VAGUE_RE)].map((m) => m[1].toLowerCase()))];
  return words.length ? [{ id: c.id, words }] : [];
});

export const SEVERITY = ['critical', 'high', 'medium', 'low'];
const STATUS = ['open', 'fixed', 'wontfix'];

// A bug report: { meta, sections: { steps, expected, actual } }.
export function parseBug(text) {
  const { meta, body, problems } = frontMatter(text);
  if (meta) {
    if (meta['qa-web-bug'] !== '1') problems.push('front matter needs "qa-web-bug: 1"');
    for (const k of ['id', 'title', 'severity', 'status']) if (!meta[k]) problems.push(`front matter needs ${k}`);
    if (meta.id && !/^BUG-\d+$/.test(meta.id)) problems.push(`id "${meta.id}" must look like BUG-3`);
    if (meta.severity && !SEVERITY.includes(meta.severity)) problems.push(`severity must be one of ${SEVERITY.join(', ')}`);
    if (meta.status && !STATUS.includes(meta.status)) problems.push(`status must be one of ${STATUS.join(', ')}`);
    if (meta.viewport && !['desktop', 'mobile'].includes(meta.viewport)) problems.push('viewport must be desktop or mobile');
    for (const k of ['criteria', 'screenshots']) if (meta[k] !== undefined && !Array.isArray(meta[k])) problems.push(`${k} must be a list, such as [AC1.3]`);
    // Screenshots are uploaded with the PR comment: only files inside the repo, named from its root.
    for (const s of [].concat(meta.screenshots ?? [])) if (!inRepo(s)) problems.push(`screenshot "${s}" must be a path inside the repo, such as qa/bugs/BUG-3-1.png`);
  }
  const sections = {};
  let current = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { current = h[1].toLowerCase(); sections[current] = ''; continue; }
    if (current) sections[current] += line + '\n';
  }
  for (const k of ['steps', 'expected', 'actual']) {
    sections[k] = (sections[k] ?? '').trim();
    if (!sections[k]) problems.push(`the "## ${k[0].toUpperCase() + k.slice(1)}" section is missing or empty`);
  }
  if (sections.steps && !/^\s*1\.\s/m.test(sections.steps)) problems.push('Steps must be a numbered list (1. …)');
  return { data: { meta: meta ?? {}, sections }, problems };
}
