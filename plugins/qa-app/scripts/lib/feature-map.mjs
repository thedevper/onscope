// The feature map (formats.md, "Feature map"): where each feature lives in the running site or app and how a tester
// reaches it, so an explorer or a judge follows a known path instead of finding it again. Navigation only: what a
// feature must do stays in the requirements file, and no entry names the code. Kept byte-equal in qa-web and qa-app,
// which share the file. Returns { data, problems } like formats.mjs: problems is empty when the file is valid.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frontMatter } from './formats.mjs';

export const FEATURE_MAP = 'qa/feature-map.md';
export const STALE_DAYS = 30;
const KEYS = ['on', 'checks', 'where', 'reach', 'needs', 'walked', 'broken'];
const REQUIRED = ['on', 'where', 'reach', 'walked'];
const SURFACES = ['site', 'app']; // on: which tool walks it, qa-web or qa-app; each reads only its own entries
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (d) => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
// The ids formats.mjs gives criteria and role cells (also in qa-app's lib/app.mjs), and the accessibility check.
const CHECK = /^(AC\d+\.\d+|P\d+\/[\w-]+|a11y)$/;
// A source file or folder of the app: the map says where a person goes, never where the code is.
// A file extension counts only when the value is no address: /login.php is a page, login.php is a file.
const SOURCE_DIR = /^(src|lib|app|pages|components|ios|android)\//;
const SOURCE_FILE = /\.(m?[jt]sx?|vue|svelte|astro|dart|swift|kt|kts|java|m|mm|py|rb|php|go|rs|cs)\s*$/;
const namesCode = (w) => SOURCE_DIR.test(w) || (!/^(\/|https?:\/\/)/.test(w) && SOURCE_FILE.test(w));

// text: the map file; checks: the ids the requirements file holds (criteria and role cells), or null to skip that
// check; today: YYYY-MM-DD; on: 'site' or 'app' to keep only that tool's entries in entries, stale, broken and
// unmapped (problems cover the whole file). entries: [{ name, on, checks, where, reach, needs, walked, broken }].
export function parseFeatureMap(text, { checks = null, today, on = null }) {
  const { meta, body, problems } = frontMatter(text);
  if (meta && meta['qa-feature-map'] !== '1') problems.push(`front matter needs "qa-feature-map: 1" (found ${JSON.stringify(meta['qa-feature-map'] ?? null)})`);
  const entries = [];
  let entry = null;
  let fence = null; // the marker that opened the code block we are in, so ``` never closes ~~~
  for (const line of body.split(/\r?\n/)) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f && (!fence || f[1] === fence)) { fence = fence ? null : f[1]; continue; }
    if (fence) continue;
    if (/^##\s*$/.test(line)) { problems.push('a "## " heading has no feature name'); entry = null; continue; }
    const h = /^##\s+(\S.*?)\s*$/.exec(line);
    if (h) {
      if (entries.some((e) => e.name.toLowerCase() === h[1].toLowerCase())) problems.push(`"${h[1]}" is used twice: one entry per feature`);
      entries.push((entry = { name: h[1] }));
      continue;
    }
    const kv = /^\s*[-*]\s+([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (!kv) {
      // Inside an entry every line is a key: a step on a line of its own would be dropped from reach.
      if (entry && line.trim()) problems.push(`${entry.name}: "${line.trim()}" is not a "- key: value" line; write each value on one line`);
      continue;
    }
    if (!entry) { problems.push(`"${line.trim()}" comes before any "## <feature>" entry`); continue; }
    const [, key, value] = kv;
    if (!KEYS.includes(key)) { problems.push(`${entry.name}: "${key}" is not a key of the map (${KEYS.join(', ')}); what a feature must do stays in the requirements file`); continue; }
    if (key in entry) problems.push(`${entry.name}: ${key} is given twice`);
    if (key === 'checks') {
      const list = /^\[(.*)\]$/.exec(value);
      if (!list) { problems.push(`${entry.name}: checks must be a list, such as [AC1.1, P1/staff]`); continue; }
      entry.checks = list[1].split(',').map((s) => s.trim()).filter(Boolean);
    } else entry[key] = value;
  }
  if (fence) problems.push(`a ${fence} code block is never closed, so every entry after it is hidden`);
  for (const e of entries) {
    e.checks ??= [];
    for (const k of REQUIRED) if (!e[k]) problems.push(`${e.name}: ${k} is missing or empty`);
    if (e.walked && !realDate(e.walked)) problems.push(`${e.name}: walked "${e.walked}" must be a date, such as 2026-11-23`);
    else if (e.walked && today && e.walked > today) problems.push(`${e.name}: walked ${e.walked} is after today (${today})`);
    const b = e.broken === undefined ? null : /^(\S+)\s+\S/.exec(e.broken);
    if (e.broken !== undefined && !(b && realDate(b[1]))) problems.push(`${e.name}: broken must be the date and what no longer works, such as "2026-11-23 the Bookings menu item is gone"`);
    if (e.on && !SURFACES.includes(e.on)) problems.push(`${e.name}: on must be site (qa-web) or app (qa-app), not "${e.on}"`);
    if (e.where && namesCode(e.where)) problems.push(`${e.name}: where "${e.where}" names the code; give the page's address or the screen's name`);
    for (const c of e.checks) {
      if (!CHECK.test(c)) problems.push(`${e.name}: check "${c}" must be a criterion (AC1.2), a role cell (P1/staff) or a11y`);
      else if (checks && c !== 'a11y' && !checks.includes(c)) problems.push(`${e.name}: ${c} is not in the requirements file (struck, renumbered or never there)`);
    }
  }
  const days = (d) => (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000;
  const mine = on ? entries.filter((e) => e.on === on) : entries;
  const stale = today ? mine.filter((e) => e.walked && realDate(e.walked) && days(e.walked) > STALE_DAYS).map((e) => e.name) : [];
  const broken = mine.filter((e) => e.broken).map((e) => ({ name: e.name, broken: e.broken }));
  const named = new Set(mine.flatMap((e) => e.checks));
  const unmapped = checks ? checks.filter((c) => !named.has(c)) : [];
  return { data: { entries: mine, stale, broken, unmapped }, problems };
}

// The repo's map as qa.mjs map prints it: no file yet is no problem, the first explorer writes it.
export function loadFeatureMap(root, { checks = null, today, on = null }) {
  const file = join(root, FEATURE_MAP);
  if (!existsSync(file)) return { file, exists: false, entries: [], stale: [], broken: [], unmapped: checks ?? [], problems: [] };
  const { data, problems } = parseFeatureMap(readFileSync(file, 'utf8'), { checks, today, on });
  return { file, exists: true, ...data, problems };
}

// The PR comment's lines for the map: an entry whose path no longer reaches its feature is a finding of its own
// (the site or app moved, or broke there), and so is a problem in the file. None when the map is clean.
export function mapSection({ broken = [], problems = [] }, noun) {
  if (!broken.length && !problems.length) return [];
  return [
    '### Feature map',
    '',
    `Entries of \`${FEATURE_MAP}\` whose path no longer reaches the feature (the ${noun} moved, or broke on the way), and problems in the file; not ${noun} bugs by themselves.`,
    '',
    ...broken.map((x) => `- **${x.name}**: ${x.broken}`),
    ...problems.map((p) => `- ${p}`),
  ];
}
