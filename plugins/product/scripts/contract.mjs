#!/usr/bin/env node
// The product role's design contract check (Node's standard library only; prints JSON).
//   contract.mjs check [--dir design]   checks the contract folder: the five files are there, design.tokens.json is
//                                       DTCG 2025.10, every component in components.md accounts for every state,
//                                       every contrast pair in DESIGN.md passes WCAG 2 AA, DESIGN.md's colours
//                                       match the tokens, every flow in flows.md cites its acceptance criteria (and
//                                       has its error, empty and exit paths), and copy.md has a section. Exit 1 when
//                                       a check fails, 2 on a usage error.
//   contract.mjs contrast <fg> <bg>     the WCAG 2 contrast ratio of two hex colours.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requirementFiles } from './lib/requirements.mjs';

export const FILES = ['DESIGN.md', 'flows.md', 'components.md', 'copy.md', 'design.tokens.json'];
export const STATES = ['default', 'hover', 'focus', 'active', 'disabled', 'loading', 'error', 'empty'];
const SYNONYMS = { pressed: 'active', 'focus-visible': 'focus', focused: 'focus', rest: 'default', enabled: 'default', busy: 'loading', invalid: 'error' };
// WCAG 2 AA: 4.5:1 for text, 3:1 for large text (1.4.3) and for UI parts and graphics (1.4.11).
export const MIN = { text: 4.5, 'large-text': 3, ui: 3 };
const SECTIONS = ['Overview', 'Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes', 'Components', "Do's and Don'ts"];
const SECTION_ALIASES = { 'Brand & Style': 'Overview', 'Layout & Spacing': 'Layout', Elevation: 'Elevation & Depth' };

// ---------- DTCG 2025.10 ----------
const TYPES = ['color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number', 'strokeStyle', 'border', 'transition', 'shadow', 'gradient', 'typography'];
const TOKEN_KEYS = ['$value', '$type', '$description', '$extensions', '$deprecated'];
const GROUP_KEYS = ['$type', '$description', '$extensions', '$extends', '$deprecated', '$root'];
const SPACES = {
  srgb: [[0, 1], [0, 1], [0, 1]], 'srgb-linear': [[0, 1], [0, 1], [0, 1]], 'display-p3': [[0, 1], [0, 1], [0, 1]],
  'a98-rgb': [[0, 1], [0, 1], [0, 1]], 'prophoto-rgb': [[0, 1], [0, 1], [0, 1]], rec2020: [[0, 1], [0, 1], [0, 1]],
  hsl: [[0, 360], [0, 100], [0, 100]], hwb: [[0, 360], [0, 100], [0, 100]],
  lab: [[0, 100], null, null], lch: [[0, 100], [0, null], [0, 360]], oklab: [[0, 1], null, null], oklch: [[0, 1], [0, null], [0, 360]],
  'xyz-d65': [null, null, null], 'xyz-d50': [null, null, null],
};
const WEIGHTS = { thin: 100, hairline: 100, 'extra-light': 200, 'ultra-light': 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, 'semi-bold': 600, 'demi-bold': 600, bold: 700, 'extra-bold': 800, 'ultra-bold': 800, black: 900, heavy: 900, 'extra-black': 950, 'ultra-black': 950 };
const STROKES = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'outset', 'inset'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ALIAS = /^\{([^{}]+)\}$/;

// Deep merge for $extends: the extending group's own entries win.
function merge(base, own) {
  const out = { ...base };
  for (const [k, v] of Object.entries(own)) out[k] = isObj(v) && isObj(base[k]) && !('$value' in v) ? merge(base[k], v) : v;
  return out;
}

// Flattens a DTCG document into a map of dotted path -> { type, value }, with every problem found on the way.
export function parseTokens(doc) {
  const problems = [];
  const tokens = new Map();
  if (!isObj(doc)) return { tokens, problems: ['the file is not a JSON object'] };
  const groupAt = (path) => path.split('.').reduce((g, k) => (isObj(g) ? g[k] : undefined), doc);
  const expand = (node, path, seen) => {
    if (!isObj(node) || node.$extends === undefined) return node;
    const m = typeof node.$extends === 'string' && ALIAS.exec(node.$extends);
    const target = m && groupAt(m[1]);
    if (!m || !isObj(target) || '$value' in target) {
      problems.push(`${path}: $extends must name a group as {group.path}`);
      return node;
    }
    if (seen.has(m[1]) || path === m[1] || path.startsWith(`${m[1]}.`)) {
      problems.push(`${path}: $extends makes a cycle through ${m[1]}`);
      return node;
    }
    const { $extends, ...own } = node;
    return merge(expand(target, m[1], new Set([...seen, m[1]])), own);
  };
  const walk = (raw, path, inherited) => {
    const node = expand(raw, path || '(root)', new Set(path ? [path] : []));
    const where = path || '(root)';
    if ('$value' in node) {
      for (const k of Object.keys(node)) {
        if (k.startsWith('$') && !TOKEN_KEYS.includes(k)) problems.push(`${where}: ${k} is not a DTCG 2025.10 token property`);
        else if (!k.startsWith('$')) problems.push(`${where}: a token cannot also hold ${k} (an object with $value is a token, not a group)`);
      }
      tokens.set(path, { type: node.$type ?? inherited, own: node.$type !== undefined, value: node.$value, where });
      return;
    }
    const type = node.$type ?? inherited;
    if (node.$type !== undefined && !TYPES.includes(node.$type)) problems.push(`${where}: $type ${JSON.stringify(node.$type)} is not a DTCG type`);
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') && k !== '$root') {
        if (!GROUP_KEYS.includes(k)) problems.push(`${where}: ${k} is not a DTCG 2025.10 group property`);
        continue;
      }
      if (/[{}.]/.test(k)) problems.push(`${where}: the name ${JSON.stringify(k)} holds {, } or .`);
      const child = path ? `${path}.${k}` : k;
      if (!isObj(v)) problems.push(`${child}: is neither a token (no $value) nor a group`);
      else walk(v, child, type);
    }
  };
  walk(doc, '', undefined);
  for (const [path, t] of tokens) {
    if (t.type === undefined && !(typeof t.value === 'string' && ALIAS.test(t.value))) problems.push(`${path}: no $type on the token or a parent group`);
    else if (t.own && !TYPES.includes(t.type)) problems.push(`${path}: $type ${JSON.stringify(t.type)} is not a DTCG type`);
  }
  // An alias to a group with $root ({color.accent}) names that $root token (DTCG 2025.10).
  const named = (p) => (tokens.has(p) ? p : tokens.has(`${p}.$root`) ? `${p}.$root` : null);
  const resolved = new Map();
  const resolveToken = (path, trail = []) => {
    if (resolved.has(path)) return resolved.get(path);
    const t = tokens.get(path);
    if (trail.includes(path)) {
      problems.push(`${trail[0]}: alias cycle ${[...trail, path].join(' -> ')}`);
      return undefined;
    }
    const m = typeof t.value === 'string' && ALIAS.exec(t.value);
    let out;
    if (m) {
      if (!named(m[1])) problems.push(`${path}: alias {${m[1]}} names no token`);
      else {
        const target = resolveToken(named(m[1]), [...trail, path]);
        if (target && t.type && target.type && target.type !== t.type) problems.push(`${path}: is ${t.type} but its alias {${m[1]}} is ${target.type}`);
        else out = target && { type: t.type ?? target.type, value: target.value };
      }
    } else out = { type: t.type, value: t.value };
    resolved.set(path, out);
    return out;
  };
  for (const path of tokens.keys()) resolveToken(path);
  for (const [path, r] of resolved) {
    if (!r || !TYPES.includes(r.type) || (typeof tokens.get(path).value === 'string' && ALIAS.test(tokens.get(path).value))) continue;
    const bad = checkValue(r.type, r.value, (p) => named(p) && resolved.get(named(p))?.type);
    if (bad) problems.push(`${path}: ${bad}`);
  }
  // A group's $root token is also reachable by the group's own path, as the contrast table names it.
  for (const path of tokens.keys()) if (path.endsWith('.$root') && !resolved.has(path.slice(0, -6))) resolved.set(path.slice(0, -6), resolved.get(path));
  return { tokens: resolved, problems };
}

// '' when `v` is a valid value of `type`, else why not. `typeOf(path)` is the type of an aliased token.
function checkValue(type, v, typeOf) {
  const alias = (x, want) => {
    const m = typeof x === 'string' && ALIAS.exec(x);
    if (!m) return null;
    const t = typeOf(m[1]);
    return !t ? `alias {${m[1]}} names no token` : t !== want ? `alias {${m[1]}} is ${t}, not ${want}` : '';
  };
  const sub = (x, want, name) => {
    const a = alias(x, want);
    if (a !== null) return a && `${name}: ${a}`;
    const bad = checkValue(want, x, typeOf);
    return bad && `${name}: ${bad}`;
  };
  switch (type) {
    case 'color': {
      if (!isObj(v)) return 'a color $value is an object {colorSpace, components, alpha?, hex?} (2025.10), not a string';
      const ranges = SPACES[v.colorSpace];
      if (!ranges) return `colorSpace ${JSON.stringify(v.colorSpace)} is not one DTCG names`;
      if (!Array.isArray(v.components) || v.components.length !== 3) return 'components must list three numbers (or "none")';
      for (const [i, c] of v.components.entries()) {
        if (c === 'none') continue;
        if (!isNum(c)) return `component ${i} is not a number`;
        const r = ranges[i];
        if (!r) continue;
        // A hue runs from 0 up to, not including, 360; every other bounded component includes its maximum.
        const over = r[1] === null ? false : r[1] === 360 ? c >= 360 : c > r[1];
        if (c < r[0] || over) return `component ${i} (${c}) is outside ${v.colorSpace}'s range`;
      }
      if (v.alpha !== undefined && !(isNum(v.alpha) && v.alpha >= 0 && v.alpha <= 1)) return 'alpha must be a number from 0 to 1';
      if (v.hex !== undefined && !/^#[0-9a-fA-F]{6}$/.test(v.hex)) return 'hex must be a 6-digit #rrggbb fallback';
      const own = v.hex !== undefined && ['srgb', 'hsl'].includes(v.colorSpace) && v.components.every(isNum) && colorToRgb({ ...v, alpha: 1, hex: undefined });
      if (own && own.some((x, i) => Math.abs(x - hexToRgb(v.hex)[i]) > 1 / 255)) return `hex ${v.hex} is not the colour its components give`;
      return '';
    }
    case 'dimension':
      return isObj(v) && isNum(v.value) && ['px', 'rem'].includes(v.unit) ? '' : 'a dimension is {value: number, unit: "px" | "rem"}';
    case 'duration':
      return isObj(v) && isNum(v.value) && ['ms', 's'].includes(v.unit) ? '' : 'a duration is {value: number, unit: "ms" | "s"}';
    case 'fontFamily':
      return (typeof v === 'string' && v) || (Array.isArray(v) && v.length && v.every((s) => typeof s === 'string' && s)) ? '' : 'a fontFamily is a name or a list of names';
    case 'fontWeight':
      return (isNum(v) && v >= 1 && v <= 1000) || (typeof v === 'string' && v in WEIGHTS) ? '' : 'a fontWeight is 1-1000 or a DTCG weight name such as "bold"';
    case 'number':
      return isNum(v) ? '' : 'a number is a JSON number';
    case 'cubicBezier':
      return Array.isArray(v) && v.length === 4 && v.every(isNum) && v[0] >= 0 && v[0] <= 1 && v[2] >= 0 && v[2] <= 1 ? '' : 'a cubicBezier is [x1, y1, x2, y2] with x1 and x2 from 0 to 1';
    case 'strokeStyle':
      if (typeof v === 'string') return STROKES.includes(v) ? '' : `stroke style ${JSON.stringify(v)} is not one DTCG names`;
      return isObj(v) && Array.isArray(v.dashArray) && ['round', 'butt', 'square'].includes(v.lineCap) ? '' : 'a strokeStyle is a keyword or {dashArray, lineCap}';
    case 'border':
      if (!isObj(v)) return 'a border is {color, width, style}';
      return sub(v.color, 'color', 'color') || sub(v.width, 'dimension', 'width') || sub(v.style, 'strokeStyle', 'style');
    case 'transition':
      if (!isObj(v)) return 'a transition is {duration, delay, timingFunction}';
      return sub(v.duration, 'duration', 'duration') || sub(v.delay, 'duration', 'delay') || sub(v.timingFunction, 'cubicBezier', 'timingFunction');
    case 'shadow': {
      const one = (s) => (alias(s, 'shadow') !== null ? alias(s, 'shadow') : !isObj(s) ? 'a shadow is {color, offsetX, offsetY, blur, spread}' : sub(s.color, 'color', 'color') || ['offsetX', 'offsetY', 'blur', 'spread'].map((k) => sub(s[k], 'dimension', k)).find(Boolean) || (s.inset !== undefined && typeof s.inset !== 'boolean' ? 'inset must be true or false' : ''));
      return Array.isArray(v) ? v.map(one).find(Boolean) || '' : one(v);
    }
    case 'gradient':
      if (!Array.isArray(v) || !v.length) return 'a gradient is a list of stops {color, position}';
      return v.map((s) => (alias(s, 'gradient') !== null ? alias(s, 'gradient') : !isObj(s) ? 'a gradient stop is {color, position}' : sub(s.color, 'color', 'color') || (alias(s.position, 'number') ?? (isNum(s.position) ? '' : 'position must be a number')))).find(Boolean) || '';
    case 'typography':
      if (!isObj(v)) return 'a typography is {fontFamily, fontSize, fontWeight, letterSpacing, lineHeight}';
      return sub(v.fontFamily, 'fontFamily', 'fontFamily') || sub(v.fontSize, 'dimension', 'fontSize') || sub(v.fontWeight, 'fontWeight', 'fontWeight') || sub(v.letterSpacing, 'dimension', 'letterSpacing') || sub(v.lineHeight, 'number', 'lineHeight');
    default:
      return '';
  }
}

// ---------- colour and contrast ----------
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

// A DTCG color value as sRGB 0-1 channels, or null when it cannot be read as an opaque sRGB colour. Only srgb and hsl
// components are converted; another space's hex fallback cannot be checked against its components, so it is not used.
export function colorToRgb(v) {
  if (!isObj(v) || (v.alpha !== undefined && v.alpha !== 1)) return null;
  const c = v.components;
  if (v.colorSpace === 'srgb' && Array.isArray(c) && c.every(isNum)) return c;
  if (v.colorSpace === 'hsl' && Array.isArray(c) && c.every(isNum)) {
    const [h, s, l] = [c[0], c[1] / 100, c[2] / 100];
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [f(0), f(8), f(4)];
  }
  return null;
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- Markdown parts ----------
// The lines of `md` outside fenced code blocks.
const unfenced = (md) => {
  let fence = false;
  return md.split('\n').filter((line) => {
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence) return true;
    return false;
  });
};
// The contrast pairs table in DESIGN.md: rows of | {fg} | {bg} | text / large-text / ui |.
export function contrastPairs(md) {
  const pairs = [];
  for (const line of unfenced(md)) {
    const cells = line.split('|').slice(1, -1).map((s) => s.trim());
    if (cells.length < 3) continue;
    const [fg, bg, use] = cells;
    if (/^\{[^}]+\}$/.test(fg) && /^\{[^}]+\}$/.test(bg)) pairs.push({ fg: fg.slice(1, -1), bg: bg.slice(1, -1), use: use.toLowerCase() });
  }
  return pairs;
}

// Components in components.md: each `## Name` section with its States line and its Not applicable line.
export function components(md) {
  const out = [];
  let cur = null;
  for (const line of unfenced(md)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      cur = { name: h[1], states: null, na: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const s = /^\s*[-*]\s*\*\*States:?\*\*:?\s*(.*)$/i.exec(line);
    if (s) cur.states = (cur.states ?? []).concat(s[1].split(',').map((x) => x.trim().toLowerCase().replace(/[`*.]/g, '')).filter(Boolean));
    const n = /^\s*[-*]\s*\*\*Not applicable:?\*\*:?\s*(.*)$/i.exec(line);
    if (n) cur.na = cur.na.concat(n[1].split(/,(?![^(]*\))/).map((x) => x.replace(/[`*]/g, '').trim()).filter(Boolean));
  }
  return out;
}

const canon = (s) => SYNONYMS[s] ?? s;

export function checkStates(md) {
  const problems = [];
  const list = components(md);
  if (!list.length) problems.push('components.md has no component (a "## Name" section)');
  for (const c of list) {
    if (!c.states) {
      problems.push(`${c.name}: no "- **States:**" line`);
      continue;
    }
    const have = new Set(c.states.map(canon));
    const unknown = c.states.filter((s) => !STATES.includes(canon(s)));
    if (unknown.length) problems.push(`${c.name}: unknown state ${unknown.join(', ')} (use ${STATES.join(', ')})`);
    for (const n of c.na) {
      const m = /^([\w-]+)\s*\((.+)\)$/.exec(n);
      if (!m || !m[2].trim()) problems.push(`${c.name}: "${n}" under Not applicable needs a reason in brackets`);
      else if (!STATES.includes(canon(m[1].toLowerCase()))) problems.push(`${c.name}: unknown state ${m[1]} under Not applicable`);
      else have.add(canon(m[1].toLowerCase()));
    }
    const missing = STATES.filter((s) => !have.has(s));
    if (missing.length) problems.push(`${c.name}: states ${missing.join(', ')} are neither designed nor listed under Not applicable with a reason`);
  }
  return { count: list.length, problems };
}

export function checkContrast(md, tokens) {
  const problems = [];
  const results = [];
  const pairs = contrastPairs(md);
  if (!pairs.length) problems.push('DESIGN.md lists no contrast pair (a table row | {fg} | {bg} | text, large-text or ui |)');
  for (const p of pairs) {
    const min = MIN[p.use];
    const label = `{${p.fg}} on {${p.bg}}`;
    if (!min) {
      problems.push(`${label}: use "${p.use}" is not text, large-text or ui`);
      continue;
    }
    const rgb = (path) => {
      const t = tokens.get(path);
      return t && t.type === 'color' ? colorToRgb(t.value) : undefined;
    };
    const [a, b] = [rgb(p.fg), rgb(p.bg)];
    if (a === undefined || b === undefined) {
      problems.push(`${label}: ${a === undefined ? p.fg : p.bg} is not a color token in design.tokens.json`);
      continue;
    }
    if (!a || !b) {
      problems.push(`${label}: cannot be measured; give each colour opaque srgb or hsl components (other colour spaces are not converted)`);
      continue;
    }
    const r = Math.round(ratio(a, b) * 100) / 100;
    results.push({ pair: label, use: p.use, ratio: r, min });
    const shown = r >= min ? Math.floor(ratio(a, b) * 1000) / 1000 : r;
    if (ratio(a, b) < min) problems.push(`${label}: ${shown}:1 is below ${min}:1 for ${p.use} (WCAG 2.2 AA)`);
  }
  return { results, problems };
}

// DESIGN.md's front matter `colors:` map (name: "#hex"). Lines under it in any other form are returned as unread.
export function frontColors(md) {
  const m = /^---\n([\s\S]*?)\n---/.exec(md);
  const out = {};
  const unread = [];
  let found = false;
  if (!m) return { colors: out, unread, found };
  let inColors = false;
  for (const line of m[1].split('\n')) {
    if (/^colors:\s*(#.*)?$/.test(line)) {
      found = true;
      inColors = true;
      continue;
    }
    if (inColors && /^\S/.test(line)) inColors = false;
    const c = inColors && /^\s+([\w-]+):\s*["']?(#[0-9a-fA-F]{3,8})["']?\s*(#.*)?$/.exec(line);
    if (c) out[c[1]] = c[2].toLowerCase();
    else if (inColors && line.trim() && !/^\s*#/.test(line)) unread.push(line.trim());
  }
  return { colors: out, unread, found };
}

export function checkDesignMd(md, tokens) {
  const problems = [];
  const seen = [];
  for (const line of unfenced(md.replace(/^---\n[\s\S]*?\n---/, ''))) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (!h) continue;
    const name = SECTION_ALIASES[h[1]] ?? h[1];
    if (seen.includes(name)) problems.push(`DESIGN.md: the section "${h[1]}" appears twice`);
    if (SECTIONS.includes(name)) seen.push(name);
  }
  const order = seen.filter((s, i) => seen.indexOf(s) === i);
  const sorted = [...order].sort((a, b) => SECTIONS.indexOf(a) - SECTIONS.indexOf(b));
  if (order.join() !== sorted.join()) problems.push(`DESIGN.md: sections run ${order.join(', ')}; the DESIGN.md order is ${sorted.join(', ')}`);
  const { colors, unread, found } = frontColors(md);
  if (!found) problems.push('DESIGN.md has no colors: map in a front matter at its top (---), so its colours cannot be compared with the tokens');
  for (const line of unread) problems.push(`DESIGN.md colors: cannot read "${line}"; write each as name: "#rrggbb", flat, named as its color.<name> token`);
  for (const [name, hex] of Object.entries(colors)) {
    const t = tokens.get(`color.${name}`);
    const rgb = t?.type === 'color' && colorToRgb(t.value);
    const want = hexToRgb(hex);
    if (!t) problems.push(`DESIGN.md colour ${name} has no token color.${name} in design.tokens.json`);
    else if (!rgb || !want || rgb.some((c, i) => Math.abs(c - want[i]) > 0.5 / 255 + 1e-9)) problems.push(`DESIGN.md colour ${name} (${hex}) differs from the token color.${name}`);
  }
  return { problems };
}

// ---------- flows and copy ----------
const REQ_LINE = /^\s*[-*]\s*\*\*Requirements?:?\*\*:?\s*(.*)$/i;
// Every live id in qa/requirements.md (R<n> headings and AC<n>.<m> bullets, as qa's format and pm.mjs's parser read
// them; struck criteria and fenced examples are not live).
export function requirementIds(text) {
  const ids = new Set();
  for (const line of unfenced(text.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, ''))) {
    const m = /^##\s+(R\d+)\s/.exec(line) ?? /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(AC\d+\.\d+)\b/.exec(line);
    if (m) ids.add(m[1]);
  }
  return ids;
}

// One `## ` flow per task: a Requirement line in qa's id form (R1 / AC1.2, AC1.3; more requirements after ";"),
// and its Error paths, Empty path and Exit bullets. `ids` is the requirements file's live ids, or null without one.
export function checkFlows(md, ids = null) {
  const problems = [];
  const flows = [];
  for (const line of unfenced(md)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) flows.push({ name: h[1], lines: [] });
    else if (flows.length) flows.at(-1).lines.push(line);
  }
  if (!flows.length) problems.push('flows.md has no flow (a "## Name" section per user task)');
  for (const f of flows) {
    const req = f.lines.map((l) => REQ_LINE.exec(l)).find(Boolean);
    if (!req) problems.push(`${f.name}: no "- **Requirement:** R1 / AC1.2, AC1.3" line naming the acceptance criteria it rests on`);
    else {
      for (const part of req[1].replace(/[`*]/g, '').split(';').map((s) => s.trim())) {
        const m = /^(R(\d+))\s*\/\s*(AC\d+\.\d+(?:\s*,\s*AC\d+\.\d+)*)$/.exec(part);
        if (!m) {
          problems.push(`${f.name}: requirement "${part}" is not in the form R1 / AC1.2, AC1.3`);
          continue;
        }
        const acs = m[3].split(',').map((s) => s.trim());
        for (const ac of acs) if (!ac.startsWith(`AC${m[2]}.`)) problems.push(`${f.name}: ${ac} is not a criterion of ${m[1]}`);
        if (ids) for (const id of [m[1], ...acs]) if (!ids.has(id)) problems.push(`${f.name}: ${id} is not a live id in qa/requirements.md or qa/requirements/*.md`);
      }
    }
    for (const [label, re] of [['Error paths', /^\s*[-*]\s*\*\*Error paths?:?\*\*/i], ['Empty path', /^\s*[-*]\s*\*\*Empty paths?:?\*\*/i], ['Exit', /^\s*[-*]\s*\*\*Exits?:?\*\*/i]]) {
      if (!f.lines.some((l) => re.test(l))) problems.push(`${f.name}: no "- **${label}:**" line`);
    }
  }
  return { count: flows.length, problems };
}

export function checkCopy(md) {
  const sections = unfenced(md).filter((l) => /^##\s+\S/.test(l)).length;
  return { count: sections, problems: sections ? [] : ['copy.md has no section (a "## Strings" table of every interface string by key)'] };
}

// ---------- the whole folder ----------
// qa/requirements.md, as qa and product keep it: the nearest one above the contract folder (design/ or docs/design/,
// #841), up to the repo root (the folder holding .git), never walking up to HOME or above it (a dotfiles repo there holds every
// project). Outside a repo, or when that walk reaches HOME, only the folder right above it is looked at. null: none.
// The answer is the set's main path (qa/requirements.md) when any file of the set is there, the main one or a feature file.
export function requirementsFile(dir) {
  // Both by real path, so a symlink in either (/var and /tmp on macOS, a linked HOME) cannot skip the HOME stop.
  const real = (p) => (existsSync(p) ? realpathSync(p) : resolve(p));
  const at = real(dir);
  // A contract folder that is itself the repo root: its own qa/requirements.md only, never a parent project's.
  const has = (f) => requirementFiles(f).length > 0;
  if (existsSync(join(at, '.git'))) return has(join(at, 'qa', 'requirements.md')) ? join(at, 'qa', 'requirements.md') : null;
  const home = real(homedir());
  const up = [];
  for (let d = dirname(at); ; d = dirname(d)) {
    if (d === home || home.startsWith(d.endsWith('/') ? d : `${d}/`) || dirname(d) === d) {
      const first = join(dirname(at), 'qa', 'requirements.md');
      return has(first) ? first : null;
    }
    up.push(d);
    if (existsSync(join(d, '.git'))) break;
  }
  return up.map((d) => join(d, 'qa', 'requirements.md')).find(has) ?? null;
}

export function check(dir) {
  const checks = [];
  const add = (name, problems, extra = {}) => checks.push({ name, ok: !problems.length, problems, ...extra });
  const missing = FILES.filter((f) => !existsSync(join(dir, f)));
  add('files', missing.map((f) => `${f} is missing`));
  const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') : null);
  let tokens = new Map();
  const raw = read('design.tokens.json');
  if (raw !== null) {
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch (e) {
      add('tokens', [`design.tokens.json is not JSON: ${e.message.split('\n')[0]}`]);
    }
    if (doc !== undefined) {
      const parsed = parseTokens(doc);
      tokens = parsed.tokens;
      add('tokens', parsed.problems, { count: tokens.size });
    }
  }
  const comp = read('components.md');
  if (comp !== null) {
    const s = checkStates(comp);
    add('states', s.problems, { count: s.count });
  }
  const flows = read('flows.md');
  if (flows !== null) {
    const reqFile = requirementsFile(dir);
    const f = checkFlows(flows, reqFile ? new Set(requirementFiles(reqFile).flatMap((p) => [...requirementIds(readFileSync(p, 'utf8'))])) : null);
    add('flows', f.problems, { count: f.count, ...(reqFile ? { requirements: reqFile } : { note: 'requirement ids not checked: no qa/requirements.md or qa/requirements/*.md found above the contract folder' }) });
  }
  const copy = read('copy.md');
  if (copy !== null) add('copy', checkCopy(copy).problems);
  const design = read('DESIGN.md');
  if (design !== null) {
    const c = checkContrast(design, tokens);
    add('contrast', c.problems, { pairs: c.results });
    add('design-md', checkDesignMd(design, tokens).problems);
  }
  return { ok: checks.every((c) => c.ok), dir, checks };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'check') {
    const given = rest.length === 2 && rest[0] === '--dir' && rest[1] && !rest[1].startsWith('-');
    if (rest.length && !given) {
      process.stderr.write('usage: contract.mjs check [--dir <folder>]\n');
      return 2;
    }
    const dir = resolve(given ? rest[1] : 'design');
    if (!existsSync(dir)) {
      process.stdout.write(`${JSON.stringify({ ok: false, dir, checks: [], problem: `no design contract at ${dir}; write it from the skill's templates` }, null, 2)}\n`);
      return 1;
    }
    const out = check(dir);
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return out.ok ? 0 : 1;
  }
  if (cmd === 'contrast') {
    const [a, b] = rest.map(hexToRgb);
    if (rest.length !== 2 || !a || !b) {
      process.stderr.write('usage: contract.mjs contrast <#fg> <#bg>\n');
      return 2;
    }
    const r = ratio(a, b);
    process.stdout.write(`${JSON.stringify({ ratio: Math.round(r * 100) / 100, text: r >= MIN.text, largeText: r >= MIN['large-text'], ui: r >= MIN.ui })}\n`);
    return 0;
  }
  process.stderr.write('usage: contract.mjs check [--dir design] | contract.mjs contrast <#fg> <#bg>\n');
  return 2;
}

// realpath: an install path through a symlink (/tmp on macOS, a linked ~/.claude) must still run the CLI, or the doneCheck passes unchecked.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
