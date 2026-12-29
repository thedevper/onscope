import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from './guard.mjs';
import { allow, refuse } from './zz-commands.mjs';

for (const c of refuse) test(`refuses ${JSON.stringify(c)}`, () => assert.equal(check(c), 'refuse'));
for (const c of allow) test(`allows ${JSON.stringify(c)}`, () => assert.equal(check(c), 'allow'));
