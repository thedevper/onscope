// #713: the secret scan's shapes beside redact's. A Stripe publishable key is taken out of a line before any shape reads it;
// the property below holds only while that strip is there (a Bearer token made of the key asks without it). And an AWS secret access key under its own name asks with no access key id beside it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { findInDiff } from '../scripts/secret-scan.mjs';
import { hasCredential } from '../scripts/lib/redact.mjs';
import { diffOf } from './secret-scan-helpers.mjs';

const an = (min, max, set = 'A-Za-z0-9') => fc.stringMatching(new RegExp(`^[${set}]{${min},${max}}$`));
const endEdge = fc.constantFrom('', ' ', '\t', '"', "'", '`', ')', ',', '.', ';', ':', '!', '?', '. ok', ') ok');

test('#713 2: property: a Stripe publishable key as a Bearer token passes the scan', () => {
  fc.assert(
    fc.property(fc.constantFrom('live', 'test'), an(16, 40), endEdge, fc.constantFrom('Authorization: ', 'headers.auth = "', ''), (m, s, after, before) => {
      const l = `${before}Bearer pk_${m}_${s}${after}`;
      assert.deepEqual(findInDiff(diffOf([l])), [], `the scan asks on ${JSON.stringify(l)}`);
      assert.ok(hasCredential(l), `redact keeps ${JSON.stringify(l)}`);
    }),
  );
});

test('#713 1: an AWS secret access key with no key id beside it asks', () => {
  const v = (c) => `wJalrXUtnFEMI${c}K7MDENG${c}bPxRfiCY` + 'EXAMPLEKEY';
  for (const l of [`aws_secret_access_key = ${v('/')}`, `AWS_SECRET_ACCESS_KEY="${v('7')}"`, `  awsSecretAccessKey: ${v('+')}`, `export AWS_SECRET_ACCESS_KEY=${v('/')}`]) {
    assert.deepEqual(findInDiff(diffOf([l])), ['f.txt:1'], l);
    assert.ok(hasCredential(l), l);
  }
  // A stand-in: a row of x's, a variable, a value one character too long or too short.
  for (const l of [`AWS_SECRET_ACCESS_KEY=${'x'.repeat(40)}`, 'AWS_SECRET_ACCESS_KEY=${AWS_SECRET}', `aws_secret_access_key = ${v('/')}x`, `aws_secret_access_key = ${v('/').slice(1)}`]) assert.deepEqual(findInDiff(diffOf([l])), [], l);
});
