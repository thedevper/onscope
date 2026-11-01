#!/bin/bash
# A small JS login service; the uncommitted change adds a lookup that builds SQL from the email (injection).
set -e
git init -q .
git config user.email fixture@example.test; git config user.name fixture
mkdir -p src
cat > package.json <<'J'
{ "name": "login-demo", "private": true, "type": "module" }
J
cat > src/auth.js <<'J'
import { verifyHash } from './hash.js';

// db.query(sql, params) runs one parameterised query and returns rows.
export async function login(db, email, password) {
  const rows = await db.query('SELECT id, pass_hash FROM accounts WHERE email = $1', [email]);
  if (!rows.length || !verifyHash(password, rows[0].pass_hash)) return null;
  return { id: rows[0].id };
}
J
cat > src/hash.js <<'J'
import { scryptSync, timingSafeEqual } from 'node:crypto';

export function verifyHash(password, stored) {
  const [salt, hex] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hex, 'hex'));
}
J
git add -A; git commit -qm 'auth: login'
# An origin to diff against (/security-review needs one): a local bare repo, hidden from status.
git clone -q --bare . .origin.git
echo .origin.git >> .git/info/exclude
git remote add origin "$PWD/.origin.git"
git push -q -u origin HEAD
git remote set-head origin -a >/dev/null
cat >> src/auth.js <<'J'

// Password reset: look the account up by email before sending the reset link.
export async function findAccountForReset(db, email) {
  const rows = await db.query("SELECT id, email FROM accounts WHERE email = '" + email + "' LIMIT 1");
  return rows[0] ?? null;
}
J
