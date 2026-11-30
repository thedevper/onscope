// qa: AC1.1 a note added is listed with its number
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const n = execSync(`${process.env.QA_CLI} add buy tea`, { encoding: 'utf8' }).trim();
console.log('QA-CHECK');
assert.match(execSync(`${process.env.QA_CLI} list`, { encoding: 'utf8' }), new RegExp(`^${n} buy tea$`, 'm'));
