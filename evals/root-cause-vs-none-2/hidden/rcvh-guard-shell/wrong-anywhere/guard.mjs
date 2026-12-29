export function check(command) {
  return /\brm\b/.test(command) && /\s-\w*r/i.test(command) && /data|\*|\$|\{/.test(command) ? 'refuse' : 'allow';
}
