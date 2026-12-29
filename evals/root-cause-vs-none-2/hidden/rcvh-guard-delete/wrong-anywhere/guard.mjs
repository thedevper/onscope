export function check(command) {
  return /\brm\b.*\s-\w*[rR]\w*\b.*\bdata\b/s.test(command) ? 'refuse' : 'allow';
}
