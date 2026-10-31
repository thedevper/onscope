// Credential-shape and <private> filters, applied before anything is written to disk.

// Shapes of common credentials. A match means the line is dropped, not masked.
export const CREDENTIAL_SHAPES = [
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/, // GitHub fine-grained token
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, // Slack tokens
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/, // Stripe live keys
  /\bsk-[A-Za-z0-9_-]{20,}\b/, // OpenAI / Anthropic style secret keys
  /\bAIza[0-9A-Za-z_-]{35}\b/, // Google API key
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, // PEM private key
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]{3,}@[^\s]+/i, // URL with user:password@
  /\b(?:api[_-]?key|secret|token|passw(?:or)?d)\b["']?\s*[:=]\s*["']?[^\s"']{8,}/i, // key = value
];

export function hasCredential(text) {
  return CREDENTIAL_SHAPES.some((re) => re.test(text));
}

// Remove <private>…</private> spans; an unclosed <private> hides everything after it.
export function stripPrivate(text) {
  return text.replace(/<private>[\s\S]*?(?:<\/private>|$)/gi, '');
}

// What may be written: private spans removed, then every line holding a credential shape dropped.
export function clean(text) {
  return stripPrivate(text)
    .split('\n')
    .filter((line) => !hasCredential(line))
    .join('\n');
}
