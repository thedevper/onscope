// qa-app's pure steps, read by qa.mjs and tested on fixtures without a simulator: a Maestro flow's header and its
// screenshot assertions, the record copy that makes their baselines, a JUnit report, an accessibility look at a
// `maestro hierarchy` dump, which criteria the suite replayed, and the pinned simulator out of `simctl list -j`.

// The ids a flow's name carries: criteria (AC1.2), role cells (P1/staff) and bugs (BUG-3), as qa-web's test titles do.
const CHECK = /\b(AC\d+\.\d+|P\d+\/[\w-]+)(?![\w.])/g;
export const checkIds = (name) => [...new Set([...String(name).matchAll(CHECK)].map((m) => m[1]))];
export const bugId = (name) => /\bBUG-\d+\b/.exec(String(name))?.[0] ?? null;

// A ` #` outside quotes starts a YAML comment, which Maestro drops (formats.mjs's own copy is not exported).
const uncomment = (line) => {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return line;
};
const unquote = (s) => { s = uncomment(s).trim(); return /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s; };
const list = (v) => (/^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean) : [unquote(v)]);

// A flow file: the header (appId, name, tags) above its first `---` line, and the paths its assertScreenshot steps name.
// A flow with no `---` is all steps (Maestro reads it so when a workspace config sets appId).
export function parseFlow(text) {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex((l) => /^---\s*$/.test(l));
  const head = cut < 0 ? [] : lines.slice(0, cut);
  const meta = { tags: [] };
  for (let i = 0; i < head.length; i++) {
    const m = /^(appId|name|tags):\s*(.*?)\s*$/.exec(head[i]);
    if (!m) continue;
    if (m[1] !== 'tags') meta[m[1]] = unquote(m[2]);
    else if (m[2]) meta.tags = list(m[2]);
    else for (let j = i + 1; j < head.length && /^\s+-\s+/.test(head[j]); j++) meta.tags.push(unquote(head[j].replace(/^\s+-\s+/, '').trim()));
  }
  return { ...meta, shots: shotSteps(cut < 0 ? lines : lines.slice(cut + 1)).map((s) => s.path) };
}

// Each `- assertScreenshot: <path>` or `- assertScreenshot:` block (`path:`, `cropOn:`, `thresholdPercentage:`,
// `label:` below it), with the lines it spans. A path that is a variable or a script (`${…}`) is kept as written.
function shotSteps(lines) {
  const steps = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)-\s+assertScreenshot:\s*(.*?)\s*$/.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    let end = i;
    while (end + 1 < lines.length && (lines[end + 1].trim() === '' || lines[end + 1].search(/\S/) > indent + 1)) end++;
    while (end > i && lines[end].trim() === '') end--;
    const path = m[2] ? unquote(m[2]) : unquote(lines.slice(i + 1, end + 1).map((l) => /^\s+path:\s*(.+?)\s*$/.exec(l)?.[1]).find(Boolean) ?? '');
    steps.push({ start: i, end, indent, path, block: !m[2] });
  }
  return steps;
}


// Maestro has no record mode: a baseline is a takeScreenshot of the same screen, copied to where assertScreenshot reads
// it. The record copy of a flow takes a screenshot in place of each assertion (with the same cropOn), named
// `<prefix>-<k>` so it is found in the artifact folder; `only` picks the paths to record (default all).
export function recordCopy(text, prefix, only = null) {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex((l) => /^---\s*$/.test(l));
  const offset = cut + 1;
  const shots = [];
  const skipped = [];
  const edits = [];
  for (const s of shotSteps(lines.slice(offset))) {
    if (/\$\{/.test(s.path) || !s.path) { skipped.push(s.path); continue; }
    if (only && !only.includes(s.path)) continue;
    const name = `${prefix}-${shots.length + 1}`;
    const [at, end] = [s.start + offset, s.end + offset];
    const keys = s.block ? lines.slice(at + 1, end + 1) : [];
    const inner = keys.find((l) => l.trim())?.match(/^\s*/)[0] ?? ' '.repeat(s.indent + 4);
    const body = keys.filter((l) => !/^\s+(path|thresholdPercentage):/.test(l));
    edits.push([at, end - at + 1, `${' '.repeat(s.indent)}- takeScreenshot:`, `${inner}path: ${name}`, ...body]);
    shots.push({ path: s.path, name });
  }
  for (const [at, n, ...add] of edits.reverse()) lines.splice(at, n, ...add);
  return { text: lines.join('\n'), shots, skipped };
}

const XML = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML[e.toLowerCase()]));
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decode(m[3] ?? m[4])]));

// `maestro test --format junit`: one <testcase> per flow, named after the flow's `name:` (else its file name). A case
// with a <failure> or <error> failed; <skipped> did not run.
export function parseJunit(xml) {
  return [...String(xml).matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, a, inner = '']) => {
    const at = attrs(a);
    const f = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(inner);
    const status = f ? 'failed' : /<skipped\b/.test(inner) ? 'skipped' : 'passed';
    const message = f ? (attrs(f[2]).message || decode((f[3] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim()).slice(0, 500) : undefined;
    return { name: at.name ?? at.id ?? '', status, ...(message && { message }), ...(at.time && { time: Number(at.time) }) };
  });
}

// What the suite did of each check (criterion or role cell), as qa-web counts it: passed (every flow naming it ran and
// passed), failing (one failed, every one was skipped, or an open bug's flow names it: a known bug, never a pass) or
// none (no flow names it).
export function replayed(checks, cases, bugCases = []) {
  const out = { passed: [], failing: [], none: [] };
  for (const id of checks) {
    const mine = cases.filter((c) => checkIds(c.name).includes(id));
    const ran = mine.filter((c) => c.status !== 'skipped');
    const bug = bugCases.some((c) => checkIds(c.name).includes(id) && c.status === 'failed');
    out[bug ? 'failing' : !mine.length ? 'none' : ran.length && ran.every((c) => c.status === 'passed') ? 'passed' : 'failing'].push(id);
  }
  return out;
}

// An accessibility look at one screen's `maestro hierarchy` JSON (nodes of { attributes, children }): a control a
// person can tap with no name a screen reader can say, and a tap target under `min` on either side, in the dump's own
// units (iOS reports points, so 44; Android reports pixels, so 48 dp times the screen's density). [R-a11y-1]
const CONTROL = /button|textfield|edittext|securetextfield|switch|checkbox|slider|segmented|link/i;
export function a11yFindings(root, { min = 44 } = {}) {
  const found = [];
  const named = (n) => ['text', 'accessibilityText', 'hintText'].some((k) => (n.attributes?.[k] ?? '').trim()) || (n.children ?? []).some(named);
  const walk = (n) => {
    const a = n.attributes ?? {};
    const box = /^\[(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]\[(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]$/.exec(a.bounds ?? '');
    const [w, h] = box ? [box[3] - box[1], box[4] - box[2]] : [0, 0];
    const control = a.clickable === 'true' || CONTROL.test(a.class ?? '') || CONTROL.test(a.elementType ?? '');
    // Off-screen or zero-size nodes are not on the screen a person sees; a disabled one cannot be tapped.
    if (control && w > 0 && h > 0 && a.enabled !== 'false') {
      const where = { id: a['resource-id'] || undefined, class: a.class || undefined, bounds: a.bounds, label: a.accessibilityText || a.text || a.hintText || undefined };
      if (!named(n)) found.push({ kind: 'unlabeled', ...where });
      if (w < min || h < min) found.push({ kind: 'small-target', size: `${w}x${h}`, min, ...where });
    }
    (n.children ?? []).forEach(walk);
  };
  walk(root);
  return found;
}

// The pinned simulator from `xcrun simctl list devices available -j`: the device named `name` on the runtime of iOS
// `os` (such as 26.0), or on the newest iOS runtime that has one when `os` is not given.
export function pickDevice(json, name, os) {
  const rows = [];
  for (const [runtime, devices] of Object.entries(json?.devices ?? {})) {
    const m = /SimRuntime\.iOS-(\d+)-(\d+)(?:-(\d+))?$/.exec(runtime);
    if (!m) continue;
    const version = [m[1], m[2], m[3]].filter((x) => x !== undefined).join('.');
    for (const d of devices) if (d.name === name && d.isAvailable !== false) rows.push({ udid: d.udid, name: d.name, os: version, runtime, state: d.state, key: [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] });
  }
  const want = os === undefined ? rows : rows.filter((r) => r.os === String(os) || r.os === `${os}.0` || `${r.os}.0` === String(os));
  want.sort((a, b) => b.key[0] - a.key[0] || b.key[1] - a.key[1] || b.key[2] - a.key[2]);
  if (!want.length) return null;
  const { key, ...pick } = want[0];
  return pick;
}
