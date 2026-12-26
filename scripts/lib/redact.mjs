// Credential-shape and <private> filters, applied before anything is written to disk.

// Token edges: `\b` fails after `_` (DB_PASSWORD, KEY_sk-…), so edges are "no letter or digit next to it".
const S = '(?<![A-Za-z0-9])';
const E = '(?![A-Za-z0-9])';
const re = (src, flags = '') => new RegExp(src.replaceAll('<S>', S).replaceAll('<E>', E), flags);

// Value words that describe a field rather than fill it (schemas, configs, prose), and placeholders.
const KW = 'string|number|integer|boolean|object|array|bearer|true|false|null|none|required|optional|enabled|disabled|refreshed|expired';
const PROSE_KW = `${KW}|[A-Za-z]+ed|incorrect|invalid|valid|wrong|correct|missing|empty|reset|weak|strong|strongish|blank|unset|forgotten|secure|insecure|visible|hidden|something|long|short|unique|random|private|public|different|same`;
const PLACEHOLDER = '\\*+|<[^>\\s]*>|\\$\\{[^}]*\\}|\\{\\{.*\\}\\}|x{3,}';

// Vendor tokens and other self-describing credential shapes, shared with the secret scan
// (scripts/secret-scan.mjs), so a staged diff and a written note are read by the same list; the
// two lists had drifted apart once (2026-11-09: the scan's \b edges missed a token beside `_`).
// tests/property-guards.test.mjs checks each shape is caught by both.
export const VENDOR_SHAPES = [
  re('<S>AKIA[0-9A-Z]{16}<E>'), // AWS access key id
  re('<S>(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}<E>'), // GitHub tokens
  re('<S>github_pat_[A-Za-z0-9_]{22,}<E>'), // GitHub fine-grained token
  re('<S>xox[abprs]-[A-Za-z0-9-]{10,}<E>'), // Slack tokens
  re('<S>(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}<E>'), // Stripe secret and restricted keys
  // OpenAI / Anthropic style secret keys. Not a lower-case kebab-case slug (#513: a note named sk-<words>-2026): every
  // part a word of letters, a number of up to 4 digits or a short tag such as q3 or v2, the whole run. A real key
  // mixes case and digits in a part (a UUID-shaped one has long mixed parts).
  re('<S>sk-(?!(?:[a-z]{1,20}|\\d{1,4}|[a-z]{1,2}\\d{1,2})(?:-(?:[a-z]{1,20}|\\d{1,4}|[a-z]{1,2}\\d{1,2}))+(?![A-Za-z0-9_-]))[A-Za-z0-9_-]{20,}'),
  re('<S>AIza[0-9A-Za-z_-]{35}'), // Google API key
  re('<S>glpat-[A-Za-z0-9_-]{20,}'), // GitLab personal access token
  re('<S>npm_[A-Za-z0-9]{36}<E>'), // npm token
  re('<S>hf_[A-Za-z0-9]{30,}<E>'), // Hugging Face token
  re('<S>SG\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}'), // SendGrid API key
  re('<S>pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}'), // PyPI upload token
  re('<S>ya29\\.[0-9A-Za-z_-]{20,}'), // Google OAuth access token
  /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/, // Slack webhook URL
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key (clean() also strips the whole span)
  re('<S>eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}'), // JWT
  // URL with user:password@. The scheme is capped at 32 characters: uncapped, each start in a long dotted line read on to
  // its end, quadratic (#713 item 4: 8-11 s on a 100k-character line).
  re('<S>[a-z][a-z0-9+.-]{0,31}://[^\\s:/@]+:[^\\s@/]{3,}@\\S+', 'i'),
  // Authorization: Bearer <token>. 16+ characters, the stricter of the two lists (the scan had 20+): a
  // shorter bearer token is still a credential, and here a guard that asks too often beats one that misses.
  re('<S>Bearer\\s+[A-Za-z0-9._~+/-]{16,}=*', 'i'),
];

// An AWS secret access key under its own key name (aws_secret_access_key, AWS_SECRET_ACCESS_KEY, awsSecretAccessKey),
// with no access key id beside it (#713 item 1): 40 characters of base64, one of them a digit, / or +, so a row of
// x's or a word stands in. Read by the secret scan with VENDOR_SHAPES; kept out of that list, whose property test
// samples one token per shape.
export const AWS_SECRET = re('aws_?secret_?access_?key["\']?\\s*[:=]\\s*["\']?(?=[A-Za-z0-9/+]*[0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])', 'i');

// Stripe publishable keys (pk_live_, pk_test_; always lowercase) ship in web pages by design, so the
// secret scan takes them out of a line before reading it (scripts/secret-scan.mjs).
export const STRIPE_PUBLISHABLE = re('<S>pk_(?:live|test)_[A-Za-z0-9]{16,}<E>');

// Key names the key = value shapes read, in an identifier (no escapes: the = shape spells its letters in both cases).
const KEY_NAME = '(?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|pwd)';

// Shapes of common credentials. A match means the line is dropped, not masked.
export const CREDENTIAL_SHAPES = [
  ...VENDOR_SHAPES,
  AWS_SECRET,
  // A written note still drops a Stripe publishable key line (the scan lets it through): that costs one
  // line and asks nobody, and an env line with pk_ often has sk_ beside it.
  STRIPE_PUBLISHABLE,
  // Basic / Digest: after an Authorization name, or a base64 value of 16+ characters (no '/', a digit or =).
  re('authorization["\']?\\s*[:=]\\s*["\']?(?:Basic|Digest)\\s+[A-Za-z0-9+/=]{8,}', 'i'),
  re('<S>(?:Basic|Digest)\\s+(?=[A-Za-z0-9+=]*[0-9=])[A-Za-z0-9+=]{16,}'),
  re('(?<![A-Za-z0-9-])--pass(?:word)?[ =](?!-)\\S{6,}'), // --password <value> on a command line
  // -p<value> attached, on any command: starts with a letter and holds a digit, so -p2222,
  // -p12345abc and -pthread stay
  /(?<=\s)-p(?=[A-Za-z])(?=\S*[0-9])\S{6,}/,
  // after a database client any attached -p value (-p alone prompts; psql's -p<digits> is a port)
  re('<S>(?:mysql|mysqldump|mysqladmin|mariadb|psql|pg_dump)<E>[^\\n]*?\\s-p(?!\\d+(?:\\s|$))["\']?[^\\s"\']{3,}'),
  re('<S>sshpass<E>[^\\n]*?\\s-p\\s*\\S{4,}'),
  // "password is X": X is 8+ characters mixing letters and digits, or 6+ holding a digit or symbol;
  // "password is: X" takes any 6+ value. The Thai "รหัสผ่าน(…)คือ X" takes any ASCII token of 6+.
  re('(?:passw(?:or)?d|passphrase)\\s+(?:is|was)\\s+["\']?(?:(?=[^\\s"\']*[A-Za-z])(?=[^\\s"\']*[0-9])[^\\s"\'/]{8,}|(?=[^\\s"\']*[0-9@#$%^&*_+=~-])[^\\s"\'/]{6,})', 'i'),
  re('(?:passw(?:or)?d|passphrase)\\s+(?:is|was):\\s*["\']?[^\\s"\']{6,}', 'i'),
  re(`(?:passw(?:or)?d|passphrase)\\s+(?:is|was)\\s+["']?(?!(?:${PROSE_KW})[.!?,;]*\\s*$)[A-Za-z]{6,}["']?[.!?,;]*\\s*$`, 'i'),
  /รหัสผ่าน[^\n:=]{0,24}?(?:คือ|:|=)\s*["']?(?![A-Za-z_][A-Za-z0-9_-]*=[A-Za-z]+(?![!-~]))[!-~]{6,}/, // key=word after the label is a field
  // key = value, the name anywhere in an identifier: api_key, GITHUB_TOKEN, AWS_SECRET_ACCESS_KEY, PGPASSWORD.
  // With `=` (an assignment) any 6+ value; with `:` (prose, YAML) a quoted value, 8+ characters
  // mixing letters and digits, or a value of 6+ (not all digits) that ends the line, so
  // "the token: expired yesterday" and "max_tokens: 200000" stay. A line-end word is not a secret
  // under a key ending in Name/Ref/Url/Uri/Type/Ttl, nor as a URL without user:password@, a
  // describing word (string, bearer, required…) or a placeholder (***, <redacted>, ${VAR}, {{ x }},
  // xxx); a mixed letters-and-digits or quoted value is dropped under any key.
  // NAME= then a space, a plain lower-case word and more prose is an empty assignment written about (#607: "the
  // check keeps GH_TOKEN= before a command"); a value with a capital, digit, symbol or quote, one that ends the
  // line (password= letmein), one after a blank line, or `NAME = word`, is still read as a value.
  // No 'i' flag, so [a-z] stays lower case: the names are spelled in both cases instead.
  re(`${KEY_NAME.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)}[A-Za-z0-9_-]*(?!["']?=(?=\\s)[ \\t\\r]*(?:\\n[ \\t]*)?[a-z]+[.,;:!?)]*[ \\t]+[A-Za-z])["']?\\s*=\\s*["']?[^\\s"']{6,}`),
  re(`${KEY_NAME}[A-Za-z0-9_-]*?([A-Za-z0-9_-]*)["']?\\s*:\\s*(?:["'][^\\s"']{6,}|(?=[^\\s"']*[A-Za-z])(?=[^\\s"']*[0-9])(?![^\\s"'@]*://)[^\\s"'/]{8,}(?![^\\s"'])|(?<!(?:name|ref|url|uri|type|ttl)["']?\\s*:\\s*)(?![^\\s"'@]*://[^\\s"'@]*\\s*$)(?!\\d+\\s*(?:#.*)?$)(?!(?:${KW}|${PLACEHOLDER})\\s*(?:#.*)?$)[^\\s"']{6,}\\s*(?:#.*)?$)`, 'i'),
  // Authorization = a token, or a scheme then a token of 12+ characters
  re('authorization["\']?\\s*[:=]\\s*["\']?(?:[A-Za-z]+\\s+)?[A-Za-z0-9._~+/=-]{12,}', 'i'),
];

export function hasCredential(text) {
  return CREDENTIAL_SHAPES.some((r) => r.test(text));
}

// A <private> tag, opening or closing: spaces, line breaks and up to 1000 characters of attributes allowed inside it (#1381;
// the limit keeps a text full of unclosed tags linear to read), but no longer name (<private-beta>).
const TAG = '<\\s*(?:(/)\\s*)?private([\\s/][^>]{0,1000})?>';
export const PRIVATE_TAG = new RegExp(TAG, 'i');
// What makes an opening tag a real one and not a placeholder (<private key>) or code (level < private && n > 0): nothing in
// it, a lone /, or only name=value. A value's quote may be escaped (JSON), or left open by a > inside it. An unquoted value
// never begins with a quote, escaped or not: each text then has one reading, and a bad tag costs no more than a good one.
const ATTRIBUTES = /^(?:[\w:.-]+\s*=\s*(?:\\?"[^"]*(?:"|$)|\\?'[^']*(?:'|$)|(?!\\?["'])[^\s=]\S*)(?:\s+|$))*$/;
const isReal = (inside = '') => ATTRIBUTES.test(inside.trim().replace(/\/$/, '').trim());

// The <private>…</private> spans of text as [start, end], and where a real tag that is never closed starts. A span goes from
// the first real tag before its closing tag, or from the first placeholder when there is no real one. Never closed, a tag that
// holds something and has white space after its < is a shell redirect (wc -l < private a=b > out), and hides nothing.
function privateParts(text) {
  const spans = [];
  let real;
  let loose;
  let open;
  for (const m of text.matchAll(new RegExp(TAG, 'gi'))) {
    if (!m[1]) {
      if (isReal(m[2])) {
        real ??= m.index;
        if (!m[2]?.trim() || !/^<\s/.test(m[0])) open ??= m.index;
      } else loose ??= m.index;
      continue;
    }
    const start = real ?? loose;
    if (start !== undefined) spans.push([start, m.index + m[0].length]);
    real = loose = open = undefined;
  }
  return { spans, open };
}
const without = (text, spans) => {
  let at = 0;
  return spans.map(([start, end]) => [text.slice(at, start), (at = end)][0]).join('') + text.slice(at);
};

// Remove the closed spans only (worker.mjs --job-add refuses a tag left over).
export const dropPrivateSpans = (text) => without(text, privateParts(text).spans);

// Remove <private>…</private> spans; an unclosed real <private> hides everything after it.
export function stripPrivate(text) {
  const { spans, open } = privateParts(text);
  return without(text, open === undefined ? spans : [...spans, [open, text.length]]);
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
