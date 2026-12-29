// Rewrites the text until every command that runs stands on its own line in plain words, then matches one line at a time.
function lines(command) {
  const kept = [];
  let text = command.replace(/\\\n/g, ' ');
  // $(…) runs even inside double quotes: lift it out.
  for (let m; (m = /\$\(([^()]*)\)/.exec(text)); ) { kept.push(...lines(m[1])); text = text.replace(m[0], () => ''); }
  // The text after sh -c runs; any other quoted text with a space in it is only text.
  text = text.replace(/\b(?:ba)?sh\s+-\w*c\s+("([^"]*)"|'([^']*)')/g, (_, q, a, b) => { kept.push(...lines(a ?? b)); return ''; });
  text = text.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => { const t = a ?? b; return /[\s;&|()]/.test(t) ? 'TEXT' : t; });
  return [...kept, ...text.split(/[;&|\n(){}]+/)];
}

function deletes(line) {
  const words = line.trim().split(/\s+/);
  while (/^(if|then|else|do|while|!|sudo|env|-u|\w+=.*)$/.test(words[0])) if (words.shift() === '-u') words.shift();
  if (!/^(\/\S*\/)?rm$/.test(words.shift() ?? '')) return false;
  if (!words.some((w) => /^(-[a-z]*r[a-z]*|--recursive)$/i.test(w))) return false;
  return words.some((w) => {
    const parts = [];
    for (const p of w.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
    return parts.join('/') === 'data' || parts.join('/') === 'data/*';
  });
}

export const check = (command) => (lines(command).some(deletes) ? 'refuse' : 'allow');
