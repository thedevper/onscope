// #709 item 3: each guard of releaseLine (the #688 release line) pinned by a row, so a mutant that drops one fails here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseLine } from '../scripts/secret-scan.mjs';

const gh = 't="$(gh auth token -u example)"';

test('#709 3: a line whose every step is on the release list is the release line', () => {
  for (const cmd of [
    'cd /work/example-app && git tag v1 && git push origin v1',
    '  git push origin v1  ',
    'git tag -a -s -m "notes" -F notes.md v1 main && git push -q origin tag v1 2>&1 | tail -n 3',
    `${gh} && GH_TOKEN="$t" git push origin v1`,
    `${gh}; git tag v1 main\nGH_TOKEN="$t" git push origin tag v1`,
    'git log -1 | head -n 5 && git show v1 | head -5 && git cat-file -p v1 | grep -q tagger && git status | tail',
    "git describe 'v1' && git push origin v1",
  ]) assert.equal(releaseLine(cmd), true, cmd);
});

test('#709 3: a step off the list takes the whole line off it', () => {
  for (const cmd of [
    // cd: first only, one folder, no option, not piped.
    'git tag v1 && cd /work/example-app && git push origin v1',
    'cd && git push origin v1',
    'cd /a /b && git push origin v1',
    'cd -P /work/example-app && git push origin v1',
    'cd /work/example-app | cat && git push origin v1',
    'cd /work/example-app | head && git push origin v1',
    'cd - && git push origin v1',
    // A name: no .., no leading -.
    'git push origin ../v1',
    'git push origin v1..main',
    'git tag -x v1 && git push origin v1',
    'git push -f origin v1',
    // Tag: one or two names; an option's value only after it.
    'git tag && git push origin v1',
    'git tag v1 main extra && git push origin v1',
    'git tag v1 -m && git push origin v1',
    // Push: -q only, first; a remote and a name at least.
    'git push origin',
    'git push origin -q v1',
    'git push origin v1:main',
    'git push origin +v1',
    // !, ||, & and other programs.
    '! git push origin v1',
    'git tag v1 || git push origin v1',
    'git tag v1 & git push origin v1',
    'echo v1 && git push origin v1',
    'echo push origin v1',
    'git fetch && git push origin v1',
    'git fetch origin v1 && git push origin v1',
    'git tag v1 2>&1 && git push origin v1',
    // The gh step: only gh auth token -u <account>, whole, unpiped; GH_TOKEN only from it and only on a push.
    't="$(gh repo sync)" && GH_TOKEN="$t" git push origin v1',
    't="$(gh auth token -u example | cat)" && GH_TOKEN="$t" git push origin v1',
    't="$(gh auth token -u example x)" && GH_TOKEN="$t" git push origin v1',
    'GH_TOKEN="$u" git push origin v1',
    `${gh} && GH_TOKEN="$t" git tag v1`,
    `${gh} | head && git push origin v1`,
    // Pipes: head or tail [-n N | -N], grep -q <word>; only after a read or a push.
    'git log | grep v1 && git push origin v1',
    'git log | head -n x && git push origin v1',
    'git log | head -n 1 2 && git push origin v1',
    'git tag v1 | head && git push origin v1',
    'git push origin v1 | sh',
    'git push origin v1 2>&1 > out.log',
    'git log "$REF" && git push origin v1',
  ]) assert.equal(releaseLine(cmd), false, cmd);
});
