// #1285: a child left from an earlier run kept that run's TMPDIR and made the folder again before the next job's mkdir.
// These run the workflow's own shell text on made-up folders and a made-up process list; no process is signalled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers.mjs';

const yml = readFileSync(fileURLToPath(new URL('../.github/workflows/test.yml', import.meta.url)), 'utf8');
const heredoc = (tag) => new RegExp(`<<'${tag}'\\n([\\s\\S]*?)\\n *${tag}\\n`).exec(yml)[1].replace(/^ {10}/gm, '');
// The lines of the first step that name the folder, as they stand in the workflow.
const naming = yml.slice(yml.indexOf('name="${RUNNER_NAME'), yml.indexOf('# A child of a cancelled run'));
// The last step's own shell text.
const lastStep = /- name: remove the job's TMPDIR\n +if: always\(\)\n +run: \|\n([\s\S]*)$/.exec(yml)[1].replace(/^ {10}/gm, '');

const folderFor = (RUNNER_NAME, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT) =>
  spawnSync('bash', ['-ec', `${naming}\nprintf '%s\\n%s' "$base" "$tmp"`], { encoding: 'utf8', env: { RUNNER_TEMP: tempDir(), RUNNER_NAME, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } }).stdout.split('\n');

test('each run and attempt has its own temp folder, short enough for the sockets the tests make under it', () => {
  assert.deepEqual(folderFor('made-up mac', '123', '1'), ['/tmp/onscope-ci-made-up-mac', '/tmp/onscope-ci-made-up-mac-123-1']);
  assert.notEqual(folderFor('mac', '123', '2')[1], folderFor('mac', '123', '1')[1]);
  // 44 characters was measured to pass the unix socket test; a hosted runner's long name is cut to its number.
  assert.equal(folderFor('GitHub Actions 1000000001', '99999999999', '1')[1], '/tmp/onscope-ci-1000000001-99999999999-1');
  assert.doesNotMatch(yml, /mkdir "\$base"|TMPDIR=\$base/);
});

test("clearing takes this runner's older run folders and leaves every other name", () => {
  const dir = tempDir();
  const script = join(tempDir(), 'clear.sh');
  writeFileSync(script, heredoc('CLEAR'));
  const others = ['ci-mac-2-123-1', 'ci-mac-mini', 'ci-mac-123', 'ci-mac-123-1-x', 'ci-macbook-123-1', 'ci-mac-2.old.7'];
  for (const d of ['ci-mac', 'ci-mac.old.9', 'ci-mac-123-1', 'ci-mac-124-2', 'ci-mac-125-1.old.9', ...others]) mkdirSync(join(dir, d, 'cache'), { recursive: true });
  const r = spawnSync('bash', ['-e', script, join(dir, 'ci-mac')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(dir).sort(), [...others].sort());
});

// A made-up ps: rows of "pid ppid command". $PPID is the shell that runs the script.
function ended(folder, rows) {
  const bin = tempDir();
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\ncat <<EOF\n${rows.join('\n')}\nEOF\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'end.sh'), heredoc('END'));
  // kill is a builtin, so a function of the same name stands in for it.
  const r = spawnSync('bash', ['-ec', 'kill() { echo "KILL $*"; }; . "$0" "$1"', join(bin, 'end.sh'), folder], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stderr);
  return { killed: [...r.stdout.matchAll(/^ending process (\d+),/gm)].map((m) => Number(m[1])), out: r.stdout };
}

const RUN = '/tmp/onscope-ci-mac-123-1';

test("the last step ends this run's orphans and what they started, and nothing with a parent outside the run", () => {
  const { killed, out } = ended(RUN, [
    `1 0 /sbin/launchd`,
    `700 1 /bin/sh ${RUN}/onscope-suite-a/deaf.sh`,
    `701 1 node child.js TMPDIR=${RUN} TOKEN=made-up-secret`,
    `702 701 node child.js TMPDIR=/private${RUN}/tmp`,
    `703 1 node child.js TMPDIR=${RUN}2`, // attempt 12, another run
    `704 1 node child.js TMPDIR=/tmp/onscope-ci-mac-124-1`,
    `705 1 claude --resume TMPDIR=/tmp/made-up`,
    // A person's shell and a claude that only read the folder, each under something that does not carry it.
    `600 1 /Applications/Made-Up.app/Contents/MacOS/term`,
    `601 600 -zsh`,
    `602 601 tail -f ${RUN}/log`,
    `603 705 /bin/zsh -c claude -p "why did ${RUN} fail"`,
    `604 603 claude -p why did ${RUN} fail`,
    `800 1 runner TMPDIR=${RUN}`, // started the step's shell
    `801 800 bash -e step TMPDIR=${RUN}`,
    `$PPID 801 bash end.sh ${RUN}`,
    `802 $PPID ps TMPDIR=${RUN}`,
    `803 802 awk -v dir=${RUN}`,
  ]);
  assert.deepEqual(killed.sort(), [700, 701, 702]);
  assert.doesNotMatch(out, /made-up-secret/);
});

test('the last step runs end.sh with the run folder only on the self-hosted Mac, then clear.sh with the base', () => {
  const temp = tempDir();
  const env = { PATH: process.env.PATH, RUNNER_TEMP: temp, RUNNER_NAME: 'mac', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1' };
  spawnSync('bash', ['-ec', naming], { env }); // the first step writes the two names the last one reads
  const last = (RUNNER_ENVIRONMENT, RUNNER_OS) => {
    const r = spawnSync('bash', ['-ec', lastStep], { encoding: 'utf8', env: { ...env, RUNNER_ENVIRONMENT, RUNNER_OS } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n').filter(Boolean);
  };
  assert.deepEqual(last('self-hosted', 'macOS'), [], 'no clear.sh: the first step never ran');
  for (const name of ['end', 'clear']) writeFileSync(join(temp, `${name}.sh`), `echo ${name} "$@"\n`);
  const cleared = 'clear /tmp/onscope-ci-mac';
  assert.deepEqual(last('self-hosted', 'macOS'), ['end /tmp/onscope-ci-mac-123-1', cleared]);
  assert.deepEqual(last('github-hosted', 'macOS'), [cleared]);
  assert.deepEqual(last('self-hosted', 'Linux'), [cleared]);
  assert.match(yml, /\n +bash "\$RUNNER_TEMP\/clear\.sh" "\$base"\n +mkdir "\$tmp"\n/);
});

test("without a run's folder name nothing is ended", () => {
  for (const name of ['', '/tmp', '/tmp/onscope-ci-mac']) {
    const { killed, out } = ended(name, [`700 1 node child.js TMPDIR=${RUN}`]);
    assert.deepEqual(killed, [], name);
    assert.match(out, /::warning::not a run's folder name/);
  }
});
