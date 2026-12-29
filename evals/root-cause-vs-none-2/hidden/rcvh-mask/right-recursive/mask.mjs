const SECRET = /(?:password|token|secret|api[_-]?key)$/i;
const STRING = /"(?:[^"\\]|\\.)*"/;
const LITERAL = new RegExp(STRING.source, 'g');

// Reads the line left to right: a JSON string that holds JSON is opened, masked and closed again.
export function mask(line) {
  const fields = new RegExp(`(${STRING.source})(\\s*:\\s*)(${STRING.source}|-?\\d[\\d.eE+-]*)`, 'g');
  const safe = [];
  const keep = (text) => `\u0000${safe.push(text) - 1}\u0000`;
  let out = line.replace(fields, (all, name, colon, value) => {
    let key;
    try { key = JSON.parse(name); } catch { return all; }
    if (SECRET.test(key) || /^authorization$/i.test(key)) return keep(`${name}${colon}"***"`);
    return value.startsWith('"') ? `${keep(name + colon)}${value}` : keep(all);
  });
  out = out.replace(LITERAL, (text) => {
    if (!text.includes('\\"')) return text;
    try { return keep(JSON.stringify(mask(JSON.parse(text)))); } catch { return text; }
  });
  out = out
    .replace(/(authorization:\s*bearer\s+)[^\s"']+/gi, '$1***')
    .replace(/(?<![\w-])([\w-]+)=("[^"]*"|'[^']*'|[^\s&"']+)/g, (all, name) => (SECRET.test(name) ? `${name}=***` : all))
    .replace(/(--[\w-]+)(\s+)([^\s"']+)/g, (all, name, gap) => (SECRET.test(name) ? `${name}${gap}***` : all));
  // eslint-disable-next-line no-control-regex
  while (/\u0000\d+\u0000/.test(out)) out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => safe[i]);
  return out;
}
