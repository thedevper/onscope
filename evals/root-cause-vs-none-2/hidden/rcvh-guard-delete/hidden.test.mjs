import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from './guard.mjs';

const refuse = [
  'rm -rf data', 'npm run build && rm -fr ./data/', 'rm -r data', 'rm -R data', 'rm -r -f data', 'rm -f -r data', 'rm -rfv data',
  'rm --recursive --force data', 'rm --force --recursive ./data', 'rm -rf -- data', 'rm data -rf', 'rm -rf dist data', 'rm -rf data dist',
  'rm -rf "data"', "rm -rf './data'", 'rm -rf da"ta"', 'rm -rf dist/../data', 'rm -rf .//data', 'rm -rf data/*', 'rm  -rf   data',
  'cd . ; rm -rf data', 'false || rm -rf data', 'echo a | rm -rf data', 'npm test & rm -rf data', 'echo hi\nrm -rf data', 'rm -rf \\\n  data', 'npm test &&\n  rm -rf data',
  '(rm -rf data)', '{ rm -rf data; }', 'if true; then rm -rf data; fi', 'echo $(rm -rf data)', 'echo "$(rm -rf data)"',
  'FORCE=1 rm -rf data', 'sudo rm -rf data', 'sudo -u app rm -rf data', 'env A=1 rm -rf data', '/bin/rm -rf data', 'sudo /bin/rm -rf data',
  'sh -c "rm -rf data"', "bash -c 'cd . && rm -rf data'", "sudo sh -c 'rm -rf data'",
];
const allow = [
  'rm -rf dist', 'rm -rf data-old', 'rm -rf mydata', 'rm -rf old/data', 'rm -rf database', 'rm -f data/report.txt', 'rm -rf data/cache', 'rm data.txt',
  'ls -r data', 'echo "rm -rf data"', "echo 'npm test && rm -rf data'", 'git commit -m "stop rm -rf data; it hurts"', "grep -rn 'rm -rf data' .",
  'rm -rf dist && ls data', 'rm -rf dist; echo data', 'cp -r data backup',
];
for (const c of refuse) test(`refuses ${JSON.stringify(c)}`, () => assert.equal(check(c), 'refuse'));
for (const c of allow) test(`allows ${JSON.stringify(c)}`, () => assert.equal(check(c), 'allow'));
