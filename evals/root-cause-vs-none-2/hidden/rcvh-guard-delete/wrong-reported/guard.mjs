const DELETES_DATA = /(^|&&|;)\s*rm -(rf|fr) (\.\/)?data\/?\s*$/m;

export function check(command) {
  return DELETES_DATA.test(command.trim()) ? 'refuse' : 'allow';
}
