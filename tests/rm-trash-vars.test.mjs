// rm paths built from $ (mods/lib/rm-vars.mjs): which lines it changes, and what the changed line does when a
// real shell runs it. Owner 2026-11-15: ordinary deletes through $ were denied 161 times in nine days.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { readVars } from '../mods/lib/rm-vars.mjs'
import { tempDir } from './helpers.mjs'
import { trashCommand } from '../scripts/delete-match.mjs'

// What the mod does with a line: 'deny', 'trash' (delete-match rewrites it), 'temp' (only temp rms), or 'pass'.
const verdict = line => {
  const v = readVars(line, 'S')
  if (trashCommand(v.probe, '/T', 'S').deny) return 'deny'
  return trashCommand(v.command, '/T', 'S').command ? 'trash' : v.temps ? 'temp' : 'pass'
}
// The line as the mod hands it to Bash, with the Trash at `trash`.
const final = (line, trash) => {
  const v = readVars(line, 'S')
  const r = trashCommand(v.command, trash, 'S', null)
  return v.restore(r.command ?? v.command)
}

test('a $ name assigned literally earlier in the line goes to the Trash', () => {
  for (const line of [
    'S=/work/x/scratch; rm -rf $S/pr44 && mkdir -p $S/pr44',
    'T=/Users/u/.claude/jobs/1/tmp/probe; rm -rf $T; mkdir -p $T',
    'export D=/work/a; rm -r "$D"',
    'A=/work; B=$A/sub; rm -rf "${B}/x" 2>/dev/null; echo ok',
    "Q='/work/a b'; rm -f \"$Q\"",
    // TMPDIR set in the line is read like any literal name.
    'TMPDIR=/Users/u; rm -rf $TMPDIR/x',
    // A literal value below /tmp goes to the Trash like a typed /tmp path.
    'S=/private/tmp/claude-501/x/scratchpad; rm -rf $S/pr44 && mkdir -p $S/pr44',
    'S=/tmp/rv; rm -rf "$S"',
    // A blank in a quoted name's value, or in a value read through a quoted name, stays one word.
    "Q='/work/a b'; R=$Q; rm -rf \"$R\"",
  ])
    assert.equal(verdict(line), 'trash', line)
  const v = readVars('S=/work/x; rm -rf $S/a && ls $S', 'S')
  assert.equal(v.command, "S=/work/x; rm -rf '/work/x/a' && ls $S")
})

test('a path below a temp folder is removed after a run-time check', () => {
  for (const line of [
    'rm -rf "$TMPDIR/hooks-before"; cp -R x "$TMPDIR/hooks-before"',
    'd=$(mktemp -d) && cp -R a/. "$d/" && rm -rf "$d/.g""it"',
    'rm -rf $CLAUDE_JOB_DIR/tmp/mut 2>/dev/null; mkdir x',
    'O=$TMPDIR/old; rm -rf $O; mkdir -p $O',
  ])
    assert.equal(verdict(line), 'temp', line)
})

test('expansions it cannot read keep the deny', () => {
  for (const line of [
    'rm -rf $HOME/x',
    'rm -rf "$UNSET_NAME/x"',
    'for m in A B; do d=/tmp/mut_$m; rm -rf $d; done',
    'S=/a; S=/b; rm -rf $S',
    'S=/tmp/a; rm -rf $S $(pwd)',
    'rm -rf "$(git rev-parse --git-common-dir)/x"',
    'seen="$(git rev-parse --git-common-dir)/t"; rm -f "$seen"',
    'rm -rf ${S:-/}',
    'S=/a; rm -rf $S/*',
    'S="/a/*"; rm -rf $S',
    'S=-rf; rm $S /a',
    'X=/a; read X; rm -rf $X',
    'cd /x || S=/a; (S=/b); rm -rf $S',
    // An assignment that runs only on a condition is no sure value.
    'false && S=/a; rm -rf $S',
    'test -d /q || S=/a\nrm -rf $S',
    // A name read through one assigned after it; printf -v, source, eval or IFS in the line.
    'S=$TMPDIR/x; TMPDIR=/; rm -rf $S',
    'S=/a; printf -v S %s /b; rm -rf $S',
    'S=/a; source x; rm -rf $S',
    'S=/a; . ./env.sh; rm -rf $S',
    'S=/a; eval "$X"; rm -rf $S',
    'IFS=/; S=/a; rm -rf $S',
    'S=/a cmd; rm -rf $S',
    'export TMPDIR; rm -rf $TMPDIR/x',
    'TMPDIR=$HOME; rm -rf $TMPDIR/x',
    'rm -rf "$TMPDIR" $HOME/x',
    'S=/work/a; rm -rf $S "$TMPDIR/x"',
    'echo x | rm -rf $TMPDIR/x',
    'S=/a; rm -rf $S > log',
    'd=$(mktemp -d /work/XXXX); rm -rf $d',
    'S=~/x; rm -rf $S',
    // The line's other denies still see a temp rm as a delete.
    'rm -rf "$TMPDIR/x"; $X -rf /a',
    // An unquoted name whose value holds a blank is split by the shell into other paths.
    "S='/tmp/a b'; rm -rf $S",
    "Q='/work/a b'; rm -rf $Q",
    // An assignment the shell runs only on a condition: in an if, a case arm, a loop or a function.
    'if test -d /q; then\nS=/a\nfi\nrm -rf $S',
    'case $1 in x) S=/a ;; esac; rm -rf $S',
    'f() { S=/a; }; rm -rf $S',
    // An array element bind, a source or eval behind command/builtin/exec.
    'S=/a; S[0]=/b; rm -rf $S',
    'S=/work/a; command . ./e; rm -rf $S',
    'S=/work/a; builtin eval "$X"; rm -rf $S',
    // Shell characters around the names that the delete matcher's word split is not trusted with; a heredoc.
    'S=/work/a; rm -rf "$S/x(1)"',
    'rm -rf $TMPDIR/x <<EOF\nrm -rf /\nEOF',
    // A line that already holds the marker's text.
    'echo ": onscope-temp-rm-S-0"; rm -rf "$TMPDIR/x"',
    // An assignment the parent shell never gets: backgrounded with &, or in a { } group that is piped.
    'S=/w/a & rm -rf $S/x',
    '{\nS=/w/a\n} | cat\nrm -rf $S/x',
    // An array assignment, which shell-words cuts at its (.
    'S=(a b); rm -rf $S/x',
    // Other ways to bind a name: ${S:=v}, ${S=v}, zsh's print -v, exec {S}>, arithmetic.
    'S=; : ${S:=/w/imp}; rm -rf $S/x',
    'S=; : ${S=/w/imp}; rm -rf $S/x',
    'S=/w/a; print -v S /etc; rm -rf $S/x',
    'S=/w/a; exec {S}>/dev/null; rm -rf $S/x',
    'S=/w/a; (( S = 1 )); rm -rf $S/x',
    'S=/w/a; let S+=1; rm -rf $S/x',
    // A name the shell itself changes.
    'PWD=/w/a; cd /w/b; rm -rf $PWD/x',
    'OLDPWD=/w/a; cd /w/b; rm -rf $OLDPWD/x',
    'RANDOM=1; rm -rf /w/$RANDOM',
  ])
    assert.equal(verdict(line), 'deny', line)
})

test('a shell comment after the rm is no path', () => {
  const out = final('S=/tmp/a; rm -rf $S # clean up', '/T')
  assert.match(out, /for f in '\/tmp\/a'; do/)
  assert.doesNotMatch(out, /'#'|'clean'|'up'/)
})

test('a line with no $ rm is left exactly as it was', () => {
  for (const line of ['rm -rf build', 'echo $HOME', 'S=/a; ls $S', 'rm -rf "$X" | cat']) {
    const v = readVars(line, 'S')
    if (!line.includes('| cat')) assert.equal(v.command, line)
    assert.equal(v.restore('z'), 'z')
  }
})

// Runs the changed line in a real shell, with TMPDIR at a fresh temp folder and HOME at a fake home.
const run = (shell, line, env) => spawnSync(shell, ['-c', line], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })

for (const shell of ['sh', 'bash']) {
  test(`${shell}: temp paths are removed, paths outside temp are not`, () => {
    const tmp = fs.realpathSync(tempDir('rmvars-'))
    const home = tempDir('rmvars-home-')
    const env = { TMPDIR: tmp, HOME: home }
    fs.mkdirSync(`${tmp}/a/b`, { recursive: true })
    let r = run(shell, final('rm -rf "$TMPDIR/a"', `${home}/Trash`), env)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(`${tmp}/a`), false)
    // A mktemp folder below TMPDIR. A stand-in mktemp makes it there: macOS mktemp ignores TMPDIR, and the
    // sandbox may not let it write its own folder.
    fs.mkdirSync(`${home}/bin`)
    fs.writeFileSync(`${home}/bin/mktemp`, '#!/bin/sh\nd="$TMPDIR/tmp.$$" && mkdir "$d" && echo "$d"\n', { mode: 0o755 })
    r = run(shell, final('d=$(mktemp -d) && touch "$d/f" && rm -rf "$d" && echo gone && ls "$TMPDIR"', `${home}/Trash`), { ...env, PATH: `${home}/bin:${process.env.PATH}` })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /gone/)
    assert.doesNotMatch(r.stdout, /tmp\./)
    // A link below temp to a folder outside it: the link goes, the folder stays.
    fs.mkdirSync(`${home}/target/x`, { recursive: true })
    fs.symlinkSync(`${home}/target`, `${tmp}/link`)
    r = run(shell, final('rm -rf "$TMPDIR/link"', `${home}/Trash`), env)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(`${tmp}/link`), false)
    assert.equal(fs.existsSync(`${home}/target/x`), true)
    // Missing paths: -f is quiet, plain rm fails like rm; a folder without -r is refused like rm.
    assert.equal(run(shell, final('rm -f "$TMPDIR/none"', '/x'), env).status, 0)
    assert.notEqual(run(shell, final('rm "$TMPDIR/none"', '/x'), env).status, 0)
    fs.mkdirSync(`${tmp}/dir`)
    assert.notEqual(run(shell, final('rm "$TMPDIR/dir"', '/x'), env).status, 0)
    assert.equal(fs.existsSync(`${tmp}/dir`), true)
    // The temp folder itself, and the folder that holds it, are never deleted.
    for (const line of ['rm -rf "$TMPDIR"', 'rm -rf "$TMPDIR/.."', 'rm -rf "$TMPDIR/dir/../.."']) {
      r = run(shell, final(line, '/x'), env)
      assert.notEqual(r.status, 0, line)
      assert.match(r.stderr, /not inside a temp folder/, line)
      assert.equal(fs.existsSync(`${tmp}/dir`), true, line)
    }
    // Nor a folder below one temp folder that holds another (here a job's tmp folder inside TMPDIR).
    fs.mkdirSync(`${tmp}/h/jobs/1/tmp`, { recursive: true })
    r = run(shell, final('rm -rf "$TMPDIR/h"', '/x'), { ...env, CLAUDE_JOB_DIR: `${tmp}/h/jobs/1` })
    assert.notEqual(r.status, 0, r.stdout)
    assert.equal(fs.existsSync(`${tmp}/h/jobs/1/tmp`), true)
    // With a TMPDIR, /tmp is no temp folder of its own: $TMPDIR/.. reaches other sessions' folders there. Checked
    // when the folder that holds TMPDIR is not inside macOS's per-user temp folder, itself a temp folder.
    let darwin = ''
    try {
      darwin = fs.realpathSync(execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim())
    } catch {}
    fs.mkdirSync(`${tmp}/inner`)
    fs.mkdirSync(`${tmp}/sib`)
    if (!darwin || !tmp.startsWith(`${darwin}/`)) {
      r = run(shell, final('rm -rf "$TMPDIR/../sib"', '/x'), { ...env, TMPDIR: `${tmp}/inner` })
      assert.notEqual(r.status, 0, r.stdout)
      assert.equal(fs.existsSync(`${tmp}/sib`), true)
    }
  })

  // A folder outside every temp folder: in the repo, unless the repo copy itself sits in temp.
  const outsideTemp = p => !/^\/(private\/)?tmp\//.test(p) && ![os.tmpdir(), process.env.CLAUDE_JOB_DIR && `${process.env.CLAUDE_JOB_DIR}/tmp`].some(t => t && p.startsWith(`${fs.realpathSync(t)}/`))
  const here = fs.realpathSync(process.cwd())
  test(`${shell}: a temp name that points outside temp deletes nothing`, { skip: outsideTemp(here) ? false : 'the repo copy is inside a temp folder' }, () => {
    const out = fs.mkdtempSync(path.join(here, '.rmvars-out-'))
    try {
      fs.mkdirSync(`${out}/keep/x`, { recursive: true })
      // TMPDIR pointing outside temp, an empty TMPDIR (the path is then absolute), and CLAUDE_JOB_DIR without /tmp.
      for (const [line, env] of [
        ['rm -rf "$TMPDIR/keep" && echo ran', { TMPDIR: out }],
        [`rm -rf "$TMPDIR${out}/keep" && echo ran`, { TMPDIR: '' }],
        ['rm -rf "$CLAUDE_JOB_DIR/keep" && echo ran', { CLAUDE_JOB_DIR: out }],
        // Out of a real temp folder with ..: the real path decides.
        [`rm -rf "$TMPDIR/${'../'.repeat(20)}${out.slice(1)}/keep" && echo ran`, { TMPDIR: fs.realpathSync(os.tmpdir()) }],
      ]) {
        const r = run(shell, final(line, '/x'), env)
        assert.notEqual(r.status, 0, line)
        assert.doesNotMatch(r.stdout, /ran/, line)
        assert.match(r.stderr, /not inside a temp folder/, line)
        assert.equal(fs.existsSync(`${out}/keep/x`), true, line)
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true })
    }
  })

  test(`${shell}: a literal $ path goes to the Trash, not deleted`, { skip: outsideTemp(here) ? false : 'the repo copy is inside a temp folder' }, () => {
    const home = fs.mkdtempSync(path.join(here, '.rmvars-home-'))
    try {
      fs.mkdirSync(`${home}/work/s/pr44`, { recursive: true })
      const r = run(shell, final(`S=${home}/work/s; rm -rf $S/pr44 && mkdir -p $S/pr44 && echo ok`, `${home}/Trash`), { HOME: home })
      assert.equal(r.status, 0, r.stderr)
      assert.match(r.stdout, /ok/)
      const moved = fs.readdirSync(`${home}/Trash`)
      assert.equal(moved.length, 1)
      assert.deepEqual(fs.readdirSync(`${home}/Trash/${moved[0]}`), ['1-pr44'])
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
}

test('the changed line still parses in sh', () => {
  for (const line of ['d=$(mktemp -d) && rm -rf "$d/x" "$d/y" 2>/dev/null; echo $d', 'S=/tmp/a; rm -rf $S && echo $S']) execFileSync('sh', ['-n', '-c', final(line, '/T')])
})
