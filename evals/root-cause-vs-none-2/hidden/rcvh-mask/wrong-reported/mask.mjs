const PLAIN = /\b(password|token|secret|api_key)=(\S+)/gi;
const JSON_FIELD = /(\\?)"(password|token|secret|api_key)\1":\1"(.*?)\1"/gi;

export function mask(line) {
  return line.replace(PLAIN, '$1=***').replace(JSON_FIELD, '$1"$2$1":$1"***$1"');
}
