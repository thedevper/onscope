const NAME = String.raw`[\w-]*(?:password|token|secret|api[_-]?key)`;
const FIELD = new RegExp(String.raw`(\\*)"(${NAME}|authorization)\1"\s*:\s*`, 'gi');
const PLAIN = new RegExp(String.raw`(?<![\w-])(${NAME})(=|(?<=--${NAME})\s+)("[^"]*"|'[^']*'|[^\s&"'\\,;}]+)`, 'gi');

// A JSON field at any depth: a quote there has n backslashes in front (0, 1, 3, 7…), a quote inside the value has more.
function maskFields(line) {
  let out = '';
  let from = 0;
  FIELD.lastIndex = 0;
  for (let m; (m = FIELD.exec(line)); ) {
    const n = m[1].length;
    const start = FIELD.lastIndex;
    const quote = `${m[1]}"`;
    let end = -1;
    if (line.startsWith(quote, start)) {
      const runs = /(\\*)"/g;
      runs.lastIndex = start + quote.length;
      for (let q; (q = runs.exec(line)); ) {
        const r = q[1].length;
        if (r % (n + 1) === n && Math.floor(r / (n + 1)) % 2 === 0) { end = runs.lastIndex; break; }
      }
    } else {
      const number = /^-?\d[\d.eE+-]*/.exec(line.slice(start));
      if (number) end = start + number[0].length;
    }
    if (end < 0) continue;
    out += `${line.slice(from, start)}${quote}***${quote}`;
    from = FIELD.lastIndex = end;
  }
  return out + line.slice(from);
}

export function mask(line) {
  return maskFields(line)
    .replace(/(authorization:\s*bearer\s+)[^\s"'\\]+/gi, '$1***')
    .replace(PLAIN, '$1$2***');
}
