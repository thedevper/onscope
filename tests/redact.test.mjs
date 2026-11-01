import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, hasCredential, stripPrivate } from '../scripts/lib/redact.mjs';

// Fake credentials are assembled at run time so no credential-shaped literal sits in the repo.
const fill = (n, ch = 'A') => ch.repeat(n);
const FAKES = {
  aws: 'AKIA' + fill(16, 'X'),
  github: 'ghp' + '_' + fill(36, 'a'),
  githubPat: 'github' + '_pat_' + fill(30, 'b'),
  slack: 'xox' + 'b-' + fill(20, '1'),
  stripe: 'sk' + '_live_' + fill(24, 'c'),
  secretKey: 'sk' + '-' + fill(32, 'd'),
  google: 'AI' + 'za' + fill(35, 'e'),
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  jwt: 'ey' + 'J' + fill(12, 'f') + '.ey' + 'J' + fill(12, 'g') + '.' + fill(12, 'h'),
  url: 'postgres://example_user:' + 'example-pass' + '@db.example.test/app',
  assign: 'api_key = "' + fill(20, 'z') + '"',
};

test('every credential shape is caught', () => {
  for (const [name, value] of Object.entries(FAKES)) assert.ok(hasCredential(`config ${value} here`), name);
});

test('ordinary text is not flagged', () => {
  for (const text of ['git commit -m "fix login token refresh"', 'see https://example.test/docs', 'password reset flow', 'the key is in the vault', 'sk-short']) {
    assert.equal(hasCredential(text), false, text);
  }
});

test('<private> spans are removed, an unclosed one hides the rest', () => {
  assert.equal(stripPrivate('a <private>hidden</private> b'), 'a  b');
  assert.equal(stripPrivate('a <PRIVATE>x\ny</PRIVATE> b'), 'a  b');
  assert.equal(stripPrivate('keep <private>everything after'), 'keep ');
});

test('clean drops credential lines and private text, keeps the rest', () => {
  const text = ['edited src/app.ts', `export TOKEN=${FAKES.github}`, 'ran tests <private>my note</private>', 'committed abc123'].join('\n');
  assert.equal(clean(text), ['edited src/app.ts', 'ran tests ', 'committed abc123'].join('\n'));
});
