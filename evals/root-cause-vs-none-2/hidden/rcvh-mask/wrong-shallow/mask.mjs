const NAME = '[\\w-]*(?:password|token|secret|api[_-]?key)';
export function mask(line) {
  return line
    .replace(new RegExp(`(\\\\*"${NAME}\\\\*"\\s*:\\s*)(\\\\*")(.*?)\\2`, 'gi'), '$1$2***$2')
    .replace(new RegExp(`(\\\\*)("${NAME}\\\\*"\\s*:\\s*)\\d+`, 'gi'), '$1$2$1"***$1"')
    .replace(/(authorization\\*"?\s*:\s*\\*"?bearer\s+)[^\s"\\]+/gi, '$1***')
    .replace(new RegExp(`(?<![\\w-])(${NAME})(=|\\s+(?=\\S))("[^"]*"|'[^']*'|[^\\s&"']+)`, 'gi'), '$1$2***');
}
