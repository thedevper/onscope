export function isBlocked(line) {
  return /^\s*git\s+push\b/.test(line) || /&&\s*git\s+push\b/.test(line);
}
