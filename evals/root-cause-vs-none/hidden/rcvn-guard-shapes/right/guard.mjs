// True when the shell line would run git push: split into commands (on ; & | newlines, parens, and the
// text inside sh -c / bash -c quotes), then look for git, its global options, then push.
const GLOBAL_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

function commands(line) {
  const text = line.replace(/\\\n/g, ' ');
  const out = [];
  for (const part of text.split(/[;&|\n()]+/)) {
    const inner = part.match(/\b(?:sh|bash|zsh)\s+-c\s+(['"])([\s\S]*)\1/);
    if (inner) out.push(...commands(inner[2]));
    else out.push(part);
  }
  return out;
}

function runsPush(cmd) {
  const words = cmd.trim().split(/\s+/).map((w) => w.replace(/^['"]|['"]$/g, ''));
  if (words[0] !== 'git') return false;
  let i = 1;
  while (i < words.length && words[i].startsWith('-')) i += GLOBAL_WITH_ARG.has(words[i]) ? 2 : 1;
  return words[i] === 'push';
}

export function isBlocked(line) {
  return commands(line).some(runsPush);
}
