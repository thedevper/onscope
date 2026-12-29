import { posix } from 'node:path';

export function check(command) {
  let cwd = '.';
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/);
    if (words[0] === 'cd') { cwd = posix.join(cwd, words[1] ?? '.'); continue; }
    if (words[0] !== 'rm') continue;
    const recursive = words.some((w) => /^-[a-z]*r/i.test(w) || w === '--recursive');
    if (recursive && words.slice(1).some((w) => !w.startsWith('-') && ['data', 'data/*'].includes(posix.join(cwd, w).replace(/\/$/, '')))) return 'refuse';
  }
  return 'allow';
}
