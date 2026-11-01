// Credential-shape and <private> filters, applied before anything is written to disk.

// Token edges: `\b` fails after `_` (DB_PASSWORD, KEY_sk-…), so edges are "no letter or digit next to it".
const S = '(?<![A-Za-z0-9])';
const E = '(?![A-Za-z0-9])';
const re = (src, flags = '') => new RegExp(src.replaceAll('<S>', S).replaceAll('<E>', E), flags);

// Shapes of common credentials. A match means the line is dropped, not masked.
export const CREDENTIAL_SHAPES = [
  re('<S>AKIA[0-9A-Z]{16}<E>'), // AWS access key id
  re('<S>(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}<E>'), // GitHub tokens
  re('<S>github_pat_[A-Za-z0-9_]{22,}<E>'), // GitHub fine-grained token
  re('<S>xox[abprs]-[A-Za-z0-9-]{10,}<E>'), // Slack tokens
  re('<S>(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}<E>'), // Stripe keys
  re('<S>sk-[A-Za-z0-9_-]{20,}'), // OpenAI / Anthropic style secret keys
  re('<S>AIza[0-9A-Za-z_-]{35}'), // Google API key
  re('<S>glpat-[A-Za-z0-9_-]{20,}'), // GitLab personal access token
  re('<S>npm_[A-Za-z0-9]{36}<E>'), // npm token
  re('<S>hf_[A-Za-z0-9]{30,}<E>'), // Hugging Face token
  // Basic / Digest: after an Authorization name, or a base64 value of 16+ characters (no '/', a digit or =).
  re('authorization["\']?\\s*[:=]\\s*["\']?(?:Basic|Digest)\\s+[A-Za-z0-9+/=]{8,}', 'i'),
  re('<S>(?:Basic|Digest)\\s+(?=[A-Za-z0-9+=]*[0-9=])[A-Za-z0-9+=]{16,}'),
  re('(?<![A-Za-z0-9-])--pass(?:word)?[ =](?!-)\\S{6,}'), // --password <value> on a command line
  // -p<value> attached, on any command (mysql -pSecret1): starts with a letter and holds a digit,
  // so -p2222, -p12345abc and -pthread stay
  /(?<=\s)-p(?=[A-Za-z])(?=\S*[0-9])\S{6,}/,
  // "password is X" ending its clause, and the Thai "รหัสผ่านคือ X": X is 8+ ASCII characters mixing
  // letters and digits, not a path
  re('(?:passw(?:or)?d|passphrase)\\s+(?:is|was)\\s*:?\\s*["\']?(?=[^\\s"\']*[A-Za-z])(?=[^\\s"\']*[0-9])[!-&(-.0-~]{8,}["\']?\\s*(?:[.,;!)]|$)', 'i'),
  /รหัสผ่าน\s*(?:คือ|:|=)\s*(?=[!-~]*[A-Za-z])(?=[!-~]*[0-9])[!-~]{8,}(?!\S)/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key (clean() also strips the whole span)
  re('<S>eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}'), // JWT
  re('<S>[a-z][a-z0-9+.-]*://[^\\s:/@]+:[^\\s@/]{3,}@\\S+', 'i'), // URL with user:password@
  re('<S>Bearer\\s+[A-Za-z0-9._~+/-]{16,}=*', 'i'), // Authorization: Bearer <token>
  // key = value, the name anywhere in an identifier: api_key, GITHUB_TOKEN, AWS_SECRET_ACCESS_KEY, PGPASSWORD.
  // With `=` (an assignment) any 6+ value; with `:` (prose, YAML) a quoted value, or 8+ characters
  // mixing letters and digits, so "the token: expired" and "max_tokens: 200000" stay.
  re('(?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|pwd)[A-Za-z0-9_-]*["\']?\\s*=\\s*["\']?[^\\s"\']{6,}', 'i'),
  re('(?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|pwd)[A-Za-z0-9_-]*["\']?\\s*:\\s*(?:["\'][^\\s"\']{6,}|(?=[^\\s"\']*[A-Za-z])(?=[^\\s"\']*[0-9])[^\\s"\'/]{8,}(?![^\\s"\']))', 'i'),
  // Authorization = a token, or a scheme then a token of 16+ characters
  re('authorization["\']?\\s*[:=]\\s*["\']?(?:[A-Za-z]+\\s+)?[A-Za-z0-9._~+/=-]{16,}', 'i'),
];

export function hasCredential(text) {
  return CREDENTIAL_SHAPES.some((r) => r.test(text));
}

// Remove <private>…</private> spans (spaces and line breaks allowed inside the tags);
// an unclosed <private> hides everything after it.
export function stripPrivate(text) {
  return text.replace(/<\s*private\s*>[\s\S]*?(?:<\s*\/\s*private\s*>|$)/gi, '');
}

// A PEM private key spans many lines: drop BEGIN…END as one span, an unclosed one hides the rest.
const PEM_SPAN = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

// What may be written: private spans and PEM keys removed, then every line holding a credential shape dropped.
// A key and its value split across two lines (YAML `token:` then the value) drop both lines; if the
// result as a whole still reads as a credential, nothing is kept.
export function clean(text) {
  const lines = stripPrivate(text)
    .replace(PEM_SPAN, '')
    .split('\n')
    .filter((line) => !hasCredential(line));
  for (let i = 0; i + 1 < lines.length; i++) {
    if (hasCredential(`${lines[i]} ${lines[i + 1]}`)) {
      lines.splice(i, 2);
      i = Math.max(-1, i - 2);
    }
  }
  const out = lines.join('\n');
  return hasCredential(out) ? '' : out;
}
