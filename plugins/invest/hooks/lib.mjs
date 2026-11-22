// What the hooks share: read the hook's JSON from stdin, and answer a PreToolUse with a deny.
import { readFileSync } from 'node:fs';

// null when stdin is not valid JSON: a guard then denies, since it cannot see what the call would send.
export function input() {
  try {
    const ev = JSON.parse(readFileSync(0, 'utf8') || '{}');
    return ev && typeof ev === 'object' ? ev : null;
  } catch {
    return null;
  }
}

export function deny(reason) {
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })}\n`);
  process.exit(0);
}

// URL-decodes each run of %XX on its own, so one stray % sign elsewhere never leaves the rest encoded.
export const decodeUrl = (s) => s.replace(/(?:%[0-9a-f]{2})+/gi, (m) => {
  try {
    return decodeURIComponent(m);
  } catch {
    return m;
  }
});
