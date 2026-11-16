// Readers for the two hand-off files in formats.md: the requirements file and the bug report. Each returns
// { data, problems }: problems is a list of plain sentences, empty when the file is valid.

// Front matter: the block between a first line `---` and the next `---`. Flat `key: value` lines, `[a, b]` lists,
// `#` comments (outside quotes). Anything else is a problem, never guessed at.
export function frontMatter(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0].trim() !== '---') return { meta: null, body: text, problems: ['no front matter: the file must start with a --- line'] };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { meta: null, body: text, problems: ['front matter is not closed with a --- line'] };
  const meta = {};
  const problems = [];
  for (const [i, raw] of lines.slice(1, end).entries()) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!m) { problems.push(`front matter line ${i + 2} is not "key: value": ${raw.trim()}`); continue; }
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
  if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
  return unquote(v);
}

const unquote = (s) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s);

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
  const requirements = [];
  const seen = new Set();
  let fenced = false; // a heading or list inside a ``` code block is an example, not a requirement
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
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
  return { data: { meta: meta ?? {}, requirements, criteria: requirements.flatMap((r) => r.criteria) }, problems };
}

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
    for (const s of [].concat(meta.screenshots ?? [])) if (/^[/\\~]|^[a-zA-Z]:|(^|[/\\])\.\.([/\\]|$)/.test(s)) problems.push(`screenshot "${s}" must be a path inside the repo, such as qa/bugs/BUG-3-1.png`);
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
