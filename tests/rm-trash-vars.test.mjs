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

// Owner 2026-11-19: these were denied; an rm whose paths the mod cannot read is now moved to the Trash with each
// path read when it runs (delete-match's far check), and the line is left as written, so no guessed value is put in.
// Still denied: an operator in the expansion, a glob, eval, a pipe or redirect, a heredoc, a built program.
const STILL_DENIED = new Set([
  'rm -rf ${S:-/}', 'S=/a; eval "$X"; rm -rf $S', 'S=/work/a; builtin eval "$X"; rm -rf $S', 'S=/work/a; rm -rf "$S/x(1)"',
])
// Denied as paths built from $ (or a program built from $) until the owner removed those reasons (2026-11-19: hundreds
// of refusals on a user Mac, nearly all safe): they now run as written, and only the temp rm among them is still read.
const RUNS_AS_WRITTEN = new Map([
  ['S=/a; rm -rf $S/*', 'pass'], ['echo x | rm -rf $TMPDIR/x', 'pass'], ['S=/a; rm -rf $S > log', 'pass'],
  ['rm -rf "$TMPDIR/x"; $X -rf /a', 'temp'],
  // Ran as written until the master's review of #393 at 8bc5f4a (2026-11-20): an rm built from $ that is not plain
  // (here a here-document) on a line holding /, so the tripwire refuses it, harmless or not.
  ['rm -rf $TMPDIR/x <<EOF\nrm -rf /\nEOF', 'deny'],
])
test('expansions it cannot read are moved to the Trash when they run, never guessed, or denied', () => {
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
  ]) {
    if (STILL_DENIED.has(line) || RUNS_AS_WRITTEN.has(line)) {
      assert.equal(verdict(line), RUNS_AS_WRITTEN.get(line) ?? 'deny', line)
      continue
    }
    assert.equal(verdict(line), 'trash', line)
    assert.equal(readVars(line, 'S').command, line, line)
    assert.match(final(line, '/T'), /do far=0; /, line)
  }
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
  const outsideTemp = p => !/^\/(private\/)?tmp\//.test(p) && ![os.tmpdir(), process.platform === 'darwin' && execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim(), process.env.CLAUDE_JOB_DIR && `${process.env.CLAUDE_JOB_DIR}/tmp`].some(t => t && p.startsWith(`${fs.realpathSync(t)}/`))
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

// The path read when it runs (owner 2026-11-19): moved to the Trash, except /, a repo root, and the home folder, the
// session repo or a folder holding either, which are left where they are with an error.
for (const shell of ['sh', 'bash', 'zsh']) {
  const has = spawnSync(shell, ['-c', 'true']).status === 0
  test(`${shell}: a path built from $ goes to the Trash; /, home, a repo root and the folders above them stay`, { skip: has ? false : `no ${shell}` }, () => {
    const base = fs.realpathSync(tempDir('rmbuilt-'))
    const home = `${base}/home/u`
    const repo = `${home}/work/app`
    fs.mkdirSync(`${repo}/.git`, { recursive: true })
    fs.mkdirSync(`${repo}/src/old`, { recursive: true })
    fs.writeFileSync(`${home}/notes.txt`, 'x')
    fs.mkdirSync(`${base}/other`)
    const trash = `${base}/Trash`
    const go = (line, env = {}) => {
      const r = trashCommand(line, trash, 'S', repo)
      assert.ok(r.command, line)
      return run(shell, r.command, { HOME: home, ...env })
    }
    // Plain cases: the item is moved, and a line after && still runs.
    let r = go('D=x; rm -rf "$R/src/old" && echo ran', { R: repo })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /ran/)
    assert.equal(fs.existsSync(`${repo}/src/old`), false)
    r = go('rm "$HOME/notes.txt"')
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(`${home}/notes.txt`), false)
    // A user name the rewrite also uses is read with the user's value (code review: i=1; rm "keep$i.txt" moved keep0.txt).
    for (const n of ['k0.txt', 'k1.txt']) fs.writeFileSync(`${home}/${n}`, 'x')
    fs.mkdirSync(`${base}/dd`)
    fs.writeFileSync(`${base}/dd/f`, 'x')
    r = go('rm "$HOME/k$i.txt" "$D/f"', { i: '1', D: `${base}/dd` })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual([fs.existsSync(`${home}/k0.txt`), fs.existsSync(`${home}/k1.txt`), fs.existsSync(`${base}/dd/f`)], [true, false, false])
    r = go("rm -rf `printenv OTHER`", { OTHER: `${base}/other` })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(`${base}/other`), false)
    // A glob in the value is not expanded: no item named * exists, so -f has nothing to move.
    fs.mkdirSync(`${home}/keep`)
    r = go('rm -rf $G', { G: `${home}/*` })
    assert.equal(fs.existsSync(`${home}/keep`), true)
    // The far ones: nothing moved, an error, and a non-zero exit, so a later && step does not run.
    for (const [line, env] of [
      ['rm -rf "$X" && echo ran', { X: '/' }],
      ['rm -rf "$HOME" && echo ran', {}],
      ['rm -rf $HOME/.. && echo ran', {}],
      ['rm -rf "$R" && echo ran', { R: repo }],
      ['rm -rf "$R/src/../.." && echo ran', { R: repo }],
      ['rm -rf "$UNSET/" && echo ran', {}],
      ['rm -rf $(printenv HOME) && echo ran', {}],
      // sh and bash split an unquoted name; zsh keeps it one word, no such item.
      ...(shell === 'zsh' ? [] : [['rm -rf $L && echo ran', { L: `/ ${home}` }]]),
    ]) {
      r = go(line, env)
      assert.notEqual(r.status, 0, line)
      assert.doesNotMatch(r.stdout, /ran/, line)
      assert.match(r.stderr, /does not move \/, a repo root/, line)
      assert.equal(fs.existsSync(`${repo}/.git`), true, line)
      assert.equal(fs.existsSync(`${home}/keep`), true, line)
    }
    fs.rmSync(base, { recursive: true, force: true })
  })
}

test('the changed line still parses in sh', () => {
  for (const line of ['d=$(mktemp -d) && rm -rf "$d/x" "$d/y" 2>/dev/null; echo $d', 'S=/tmp/a; rm -rf $S && echo $S']) execFileSync('sh', ['-n', '-c', final(line, '/T')])
})

// Read-only lines that were denied (#290, #302, #304), and a shell delete in a string run by exec() (#292).
const py = (body, q = "'EOF'") => `python3 - <<${q}\n${body}\nEOF`
test('read-only python3 here-documents and array element assignments pass (#290, #302, #304)', () => {
  for (const line of [
    py("exec(''[:0]); print('$S')"), // #290: exec( with a [ subscript and a $NAME string
    py("exec(''[:0]); print('$S')", 'EOF'),
    py("exec(open('notes.txt').read().split('#')[0]); print('$S')"),
    py(`exec("d = {'a': 1}; print(d['a'])")`),
    py('"""?$/a"'), // #304: $/ then a letter, after a ?
    py('s = """/^-[a-z]*[mF]?$/"""\nprint(s)'),
    py("import re; print(re.compile('x').match('x'))"), // a method named compile runs no code
    'declare -A N; N[a]=x; echo ok', // #302: N[a]=x is an assignment, not a program
    'declare -A N; N[a]=x; echo "${N[a]}"',
    'declare -A N; N[a]+=x; echo ok',
    'typeset -gA N; N[k.1]=x; echo ok',
    'N[0]=x; echo ok', // a number subscript runs nothing
  ])
    assert.equal(verdict(line), 'pass', line)
})

test('a delete in a string that exec, eval or compile runs now runs as written (#292); an rm in a substitution is still denied', () => {
  // rm -rf $(pwd) moved here from the pass list (master review of #393, 2026-11-20): $(pwd) is the repo root.
  for (const line of ['a[$(rm -rf /w/x)]=1', 'N[a]=x rm -rf $(pwd)']) assert.equal(verdict(line), 'deny', line)
  // Denied until the owner removed the reasons for interpreter code that deletes and for program names built at run
  // time or from $ (2026-11-19: hundreds of refusals on a user Mac, nearly all safe); they now run as written.
  for (const line of [
    py(`exec("import os; os.system('rm -rf /w/x')")`), // #292
    py(`eval("__import__('os').system('rm -rf /w/x')")`),
    `python3 -c "exec(\\"import os; os.system('rm -rf /w/x')\\")"`,
    py(`exec("import os; os.remove('/w/x')")`),
    py(`exec("exec(\\"import os; os.system('rm -rf /w/x')\\")")`), // two levels deep
    py(`exec('''import os\nos.system("rm -rf /w/x")''')`),
    py(`eval(compile("__import__('os').system('rm -rf /w/x')", 'f', 'exec'))`),
    `node -e "eval(\\"require('child_process').execSync('rm -rf /w/x')\\")"`,
    py("import os; os.system('rm -rf $S')"),
    py("from os import execvp; execvp('rm', ['rm', '-rf', '/w/x'])"),
    py("exec(''); import os; os.system('rm -rf /w/x')"),
    py(`builtins.exec("import os; os.system('rm -rf /w/x')")`),
    py(`__builtins__.exec("import os; os.system('rm -rf /w/x')")`),
    `node -e "globalThis.eval(\\"require('child_process').execSync('rm -rf /w/x')\\")"`,
    // Five levels deep, as repr() writes them: no depth limit lets the innermost string through.
    py(Array.from({ length: 5 }).reduce(c => `exec(${JSON.stringify(c)})`, "import os; os.system('rm -rf /w/x')")),
    // A glob program can still expand to rm, with or without an array assignment before it.
    'r? -rf /w/x',
    'N[a]=x r* -rf /w/x',
    'for f in *; do $f -rf /w/x; done',
    // A glob whose bracket the shell reads differently from a regular expression still counts as rm.
    'for X in /bin/r[]m]; do $X -rf /w/x; done',
    'for X in /bin/r[!]x]; do $X -rf /w/x; done',
    'for X in /bin/[[:lower:]][[:lower:]]; do $X -rf /w/x; done',
    ': /bin/r[]m]; $_ -rf /w/x',
    // An indexed array's subscript is arithmetic: bash runs a $( ) that reaches it through a name.
    "k='a[$(rm -rf /w/x)]'; N[k]=1",
    "i='a[$(rm -rf /w/x)]'; N[$i]=1",
    "i='a[$(rm -rf /w/x)]'; N[$i]+=1",
    `bash -c "i='a[\\$(rm -rf /w/x)]'; N[\\$i]=1"`,
  ])
    assert.equal(verdict(line), 'pass', line)
})

// env takes any word holding = as an assignment and runs the next word (a real `env 'a b=1' echo ran` prints ran).
test('a delete after env and an assignment whose name holds a blank is denied, as without the blank (#307)', () => {
  for (const line of [
    'env X=1 rm -rf /w/x',
    "env 'a b=1' rm -rf /w/x",
    'env "a b=1" rm -rf /w/x',
    "env -i 'a b=1' X=2 rm -rf /w/x",
    "env 'a-b=1' rm -rf /w/x",
    "env 'a{b=1' rm -rf /w/x", // quoted: no expansion, so env keeps the =
    "env 'a$b=1' rm -rf /w/x",
    'env "a b=$HOME" rm -rf /w/x',
  ])
    assert.equal(verdict(line), 'deny', line)
  // An expansion before the = may leave a word with none, which env then runs (a name built at run time): denied
  // until the owner removed that reason (2026-11-19), now run as written.
  for (const line of ['env ${A:=rm} -rf /w/x', 'env $((i=0)) -rf /w/x', 'env {rm,=1} -rf /w/x'])
    assert.equal(verdict(line), 'pass', line)
  assert.equal(verdict("env 'a b=1' echo hi"), 'pass')
})

// The shell reads no assignment in a word whose text before the first = comes from a substitution: a real
// `$(echo echo)X=1 ran` prints X=1 ran, so $(echo rm)X=1 -rf /w/x runs a program built at run time (#319).
test('a substitution before a word\'s = makes it the program, not an assignment: it runs as written (#319)', () => {
  // The program is built at run time: denied until the owner removed that reason (2026-11-19).
  for (const line of [
    'env $(echo rm)=x -rf /w/x',
    'env $(echo rm)X=1 -rf /w/x',
    'env `echo rm`X=1 -rf /w/x',
    'env "$(echo rm)"X=1 -rf /w/x',
    '$(echo rm)X=1 -rf /w/x',
    '$(echo rm -rf /w/x)X=1',
    'sudo $(echo rm)X=1 -rf /w/x',
    'nice $(echo rm -rf /w/x)X=1',
    'timeout 5 $(echo rm -rf /w/x)X=1',
  ])
    assert.equal(verdict(line), 'pass', line)
  // A substitution after the = keeps the assignment (after env, a quoted one: an unquoted one splits, #323).
  assert.equal(verdict('X=$(date) echo hi'), 'pass')
  assert.equal(verdict('env X="$(date)" echo hi'), 'pass')
})

// Each wrapper's own flags that take a value (#315): env -P/-C/-u/-S and GNU env's long forms, bundled or attached the
// way getopt reads them, and sudo's VAR=value words, which sudo reads as env does (any = not at the start, not a path).
// A real macOS `env -P /bin echo ran` and `env -S'echo ran'` print ran.
test('a delete after a wrapper flag that takes a value, or after sudo and an odd assignment, is denied (#315)', () => {
  for (const line of [
    'env -P /bin rm -rf /w/x',
    "env -S'rm -rf /w/x'",
    "env -iS'rm -rf /w/x'",
    'env -iP /bin rm -rf /w/x',
    "env --split-string='rm -rf /w/x'",
    "env --split-string 'rm -rf /w/x'",
    "env --split-string='rm -rf' /w/x",
    'env --chdir /tmp rm -rf /w/x',
    'env --chd /tmp rm -rf /w/x', // getopt takes a unique prefix of a long option
    'env --unset FOO rm -rf /w/x',
    'env -L 0 rm -rf /w/x',
    "sudo 'a b=1' rm -rf /w/x",
    'sudo "a-b=1" rm -rf /w/x',
    'sudo -D /tmp rm -rf /w/x',
    'sudo -iu root rm -rf /w/x',
    'sudo --user root rm -rf /w/x',
    'sudo --user=root rm -rf /w/x',
    'sudo --login rm -rf /w/x', // --login takes no value, though --login-class starts with it
    // env reads the words of its -S string as its own: options and assignments, then the program.
    "env -S'-i' rm -rf /w/x",
    'env -S -i rm -rf /w/x',
    "env -S'-u X rm -rf /w/x'",
    "env -S'-P /bin rm -rf /w/x'",
    `env -S"'a b=1' rm -rf /w/x"`,
    // A letter whose value can only be attached ends the bundle (GNU xargs -i -e -l, procps watch -d).
    'echo a | xargs -iP rm -rf /w/x',
    'xargs -lP rm -rf /w/x',
    'watch -dn rm -rf /w/x',
    // BSD script -F takes no value; util-linux script -c runs its string.
    'script -qF log rm -rf /w/x',
    'script -F log rm -rf /w/x',
    "script -qc 'rm -rf /w/x' /dev/null",
    "script --command 'rm -rf /w/x' /dev/null",
    '/usr/bin/time -o /tmp/t rm -rf /w/x',
  ])
    assert.equal(verdict(line), 'deny', line)
  // Denied until the owner removed the reasons for interpreter code that deletes and for a program built at run time
  // (2026-11-19): the word after env -S's string keeps its quoting, and xargs' replace string in a bundle is still the
  // program, so these run as written.
  for (const line of [`env -S'python3 -c' 'import shutil; shutil.rmtree("/w/x")'`, 'echo rm | xargs -tI{} {} -rf x', 'echo rm | xargs -0I% % -rf x', 'echo rm | xargs -ti {} -rf x'])
    assert.equal(verdict(line), 'pass', line)
  for (const line of ['env -P /bin ls', "env -S'echo hi'", "env -S'-i' ls", 'env --chdir /tmp ls', "sudo 'a b=1' ls", 'sudo -u root ls',
    "script -qc 'ls' /dev/null", 'xargs -i echo {}', 'watch -d ls', '/usr/bin/time -o /tmp/t ls'])
    assert.equal(verdict(line), 'pass', line)
})

// After env or sudo a word is an argument, so an unquoted expansion after its = splits it: a real
// `env A=$(echo ' echo ran')` prints ran. env -S reads the words after it again with their substitutions, and a
// quoted or escaped = is no assignment for the shell: "X=1" rm and X\\=1 rm run the program X=1 (#323).
test('an env word split by an expansion after its =, and env -S with a substitution, run as written unless a delete is literal; a quoted = is the program (#323)', () => {
  for (const line of [
    'env A=$X rm -rf /w/x',
    // With no blank in $X the words after it are the program, so their delete counts.
    'env A=$X find . -delete',
    'sudo A=$X find . -delete',
    'env A=$X B=1 find . -delete',
    'env A=$HOME git clean -fdx',
    'env A=$X/x find /w -delete',
    // One with only $NAME is read again, so its delete counts.
    'env -S"$D/bin/find /w -delete"',
  ])
    assert.equal(verdict(line), 'deny', line)
  // A substitution after the = splits into the program, a later split word builds it, and a string to split built at
  // run time is a program name built at run time: each was denied until the owner removed that reason (2026-11-19).
  for (const line of [
    "env A=$(echo ' rm -rf /w/x')",
    "env A=`echo ' rm -rf /w/x'`",
    'sudo A=$(echo rm -rf /w/x)',
    'env X=$(date) echo hi',
    "env A=$X B=$(printf ' r%s -rf /w/x' m)",
    "env A=$(printf ' r%s -rf /w/x' m)/x",
    "env -S'-i' $(echo rm -rf /w/x)",
    "env -S'-i' $(echo rm -rf /w/x)X=1",
    "env -S'-i' `echo rm -rf /w/x`",
    'env -S"$(echo rm -rf /w/x)"',
    'env -S "$(echo rm -rf /w/x)"',
    'env --split-string="$(echo rm -rf /w/x)"',
    'script -c "$(echo rm -rf /w/x)" log',
  ])
    assert.equal(verdict(line), 'pass', line)
  for (const line of ['"X=1" rm -rf /w/x', 'X\\=1 rm -rf /w/x', "'X=1' rm -rf /w/x"])
    assert.equal(verdict(line), 'pass', line)
  // A quoted value or a bare $NAME with no delete on the line still runs, as a bare $NAME program does.
  // So does a $NAME path after the =, a lone $, and an assignment after time, a reserved word that splits nothing.
  for (const line of ['env A="$(date)" echo hi', 'env NODE_ENV=$E node app.js', "env -S'-i' echo $(date)", 'X=$(date) echo hi',
    'env PATH=$HOME/bin:$PATH npm test', 'env NODE_ENV=$1 node app.js', 'env A=$ ls', 'time A=$(date) ls'])
    assert.equal(verdict(line), 'pass', line)
})

// The guard replay's own rm-trash check (evals/guard-replay, the mod's order) on the lines of #359, #365 and #368:
// the ones that delete nothing get no answer, and so does the rebound $S on a line that names a delete: blocked as a
// command name built from $ until the owner removed that reason (2026-11-19), it now runs as written.
test('guard replay: the #359, #365 and #368 lines answer as the mod does', async () => {
  const { modCheck } = await import('../evals/guard-replay/replay.mjs')
  const R = 'r' + 'm'
  const kinds = command => modCheck({ command, cwd: '/w' }).map(f => f.kind)
  for (const line of [
    `python3 - <<'EOF'\nimport base64\nprint(base64.b64decode("aGk=").decode())\nEOF`,
    `python3 - <<'EOF'\nimport json\np = 'src/example.mjs'\nk = json.load(open('c.json'))["k"]\nopen(p, 'w').write(open(p).read().replace("fs.${R}Sync(dir)", k))\nEOF`,
    'P="docker exec -i example-pg psql -U postgres -d postgres"\necho "DROP DATABASE IF EXISTS scratch; CREATE DATABASE scratch;" | $P',
    'W="node ~/tools/example.mjs"; $W --name a --destination "warm-up text"',
  ]) assert.deepEqual(kinds(line), [], line)
  for (const line of [`S=x; { read S''; } <<< ${R}; $S -rf /w/a`, `S=x; echo ${R} | while read S''; do $S -rf /w/a; done`])
    assert.deepEqual(kinds(line), [], line)
})

// #427: the sets of a tr -d are data, never a command: tr -d drops characters and prints only what it reads, so its
// '*' reaches no program built from $. Read as a command, '*' could run a file named rm from the folder, so the line
// "named a delete" and a $ program on it was refused: in a pipe, after && and ;, beside / or ~, and inside sh -c.
test('a glob in the sets of a tr -d names no delete on a line with a $ program (#427)', async () => {
  const { modCheck } = await import('../evals/guard-replay/replay.mjs')
  const R = 'r' + 'm'
  const kinds = command => modCheck({ command, cwd: '/w' }).map(f => f.kind)
  for (const line of [
    "X=/bin/echo; $X hi | tr -d '*'",
    "$DIR/judge.sh grader.md file | tail -1 | tr -d '*'",
    "$X hi && tr -d '*' < f",
    "$X hi; echo a | tr -d '*'",
    "$X hi | tr -d '*' | $Y",
    "echo a | tr -d '*' | $X",
    "$X hi ~ | tr -d '*'",
    "$X / | tr -d '*'",
    "$X hi | tr -ds '*' ' ' | $Y",
    "$X hi | tr --delete '*' | $Y",
    "$X hi | tr -d -- '*' | $Y",
    "echo a | /usr/bin/tr -d '*' | $X",
    'sh -c "\\$X hi | tr -d \'*\'"',
    "sh -c '$X hi | tr -d *'",
  ]) assert.deepEqual(kinds(line), [], line)
  // Still refused: a tr that prints the glob (a translation, or a here-string it reads), a delete's name among its
  // words, a glob given to a shell itself, and a built delete of a hard target.
  for (const line of [
    "echo a | tr a '*' | $X",
    "tr -d x <<< '*' | $X",
    `tr -d '*' ${R} | $X`,
    // After -- a -d is a set, so this tr translates; a $ word in a set is read as any word.
    "$X hi | tr -- -d '*' | $Y",
    'tr -d $Z* | $Y',
    // A set reaches the next command as $_, and a tr function or a ./tr may run its sets (review of #427).
    "tr -d 'find /w/src -delete' </dev/null; sh -c \"$_\"",
    "tr -d '/bin/r?' </dev/null; sh -c \"$_ -rf /w/src\"",
    "tr -d '/bin/r?' </dev/null; eval '$'_' -rf /w/src'",
    "tr -d '*' </dev/null; echo \"${_}\" | $SHELL",
    "tr(){ echo \"$2\" | $SHELL; }; tr -d '/bin/r?'",
    "function tr { echo \"$2\" | $SHELL; }; tr -d '/bin/r?'",
    "echo a | ./tr -d '*' | $X",
    // The master's review of #427: _ read through ${!v} or a -n name, a tr made by eval, source or a declare -f copy,
    // a tr found through PATH= or hash -p, a wrapper's string, and a set printed by xtrace or tr's error to a program.
    "tr -d '/bin/r?' </dev/null; v=_; echo \"${!v} -rf /w/src\" | $SHELL",
    "declare -n r=_; tr -d '/bin/r?' </dev/null; sh -c \"$r -rf /w/src\"",
    "local -n r=_; tr -d '/bin/r?' </dev/null; sh -c \"$r -rf /w/src\"",
    "typeset -n r=_; tr -d '/bin/r?' </dev/null; sh -c \"$r -rf /w/src\"",
    "eval 't''r(){ echo \"$2\" | $SHELL; }'; tr -d '/bin/r?'",
    "f(){ echo \"$2\" | $SHELL; }; source <(declare -f f | sed 1s/f/t''r/); tr -d '/bin/r?'",
    "f(){ echo \"$2\" | $SHELL; }; . <(declare -f f | sed 1s/f/t''r/); tr -d '/bin/r?'",
    "source <(echo 't''r(){ echo \"$2\" | $SHELL; }'); tr -d '/bin/r?'",
    ". <(echo 't''r(){ echo \"$2\" | $SHELL; }'); tr -d '/bin/r?'",
    "f(){ echo \"$2\" | $SHELL; }; bash -c \"$(declare -f f | sed 1s/f/t''r/); tr -d '/bin/r?'\"",
    "PATH=.:$PATH tr -d '*' < f | $X",
    "env PATH=. tr -d '*' < f | $X",
    "hash -p ./x tr; tr -d '*' < f | $X",
    "echo a | env -S'sh -c $1' tr -d '/bin/r?' | $X",
    "set -x; tr -d '/bin/r?' < f 2>/dev/stdout | $SHELL",
    "set -o xtrace; tr -d '*' < f | $X",
    "tr -d '/bin/r?' x < f 2>&1 | $SHELL",
    "tr -d '/bin/r?' x < f |& $SHELL",
    // A set with a space is read as any word, so a leak the guard does not know still meets the full read.
    "tr -d 'find /w/src -delete' < f | $X",
    "sh -c '$X *'",
    "echo a | tr -d '*' | sh",
    `X=${R}; $X -rf / | tr -d '*'`,
    "$X -rf ~ | tr -d '*'",
  ]) assert.deepEqual(kinds(line), ['block'], line)
})

// Claude Code's worktree guard refuses a shell function or a { } group, so a temp rm built with them never ran in a
// worktree session (#477). Each temp shape is checked, and a run with two words shows the loop takes each.
test('a temp rm defines no shell function and opens no { } group, and takes each of its words (#477)', () => {
  const groupOrFunction = /\w\s*\(\)\s*\{|(?:^|[;&|(]|\b(?:then|do|else))\s*\{\s/
  for (const line of ['rm -rf "$TMPDIR/a"', 'rm "$TMPDIR/a" "$TMPDIR/b"', 'rm -f $CLAUDE_JOB_DIR/tmp/x', 'd=$(mktemp -d) && rm -rf "$d"', 'rm -rf "$TMPDIR/a" 2>/dev/null; echo ok']) {
    const out = final(line, '/T')
    assert.match(out, /not inside a temp folder/, line)
    assert.doesNotMatch(out.replace(/\$\{[^}]*\}/g, '_'), groupOrFunction, line)
  }
  const tmp = fs.realpathSync(tempDir('rmvars-two-'))
  fs.writeFileSync(`${tmp}/a`, 'a')
  fs.writeFileSync(`${tmp}/b`, 'b')
  const r = run('sh', final('rm "$TMPDIR/a" "$TMPDIR/none" "$TMPDIR/b"', '/x'), { TMPDIR: tmp })
  assert.notEqual(r.status, 0)
  assert.equal(r.stderr.trim(), `rm: ${tmp}/none: No such file or directory`)
  assert.deepEqual(fs.readdirSync(tmp), [])
  // A temp name that is also one the script sets (rc, f, d) is read before the script sets it (code review).
  for (const name of ['rc', 'f', 'd']) {
    // macOS mktemp -d makes it in the user temp folder whatever TMPDIR says, so check the folder it printed.
    const r2 = run('sh', final(`${name}=$(mktemp -d) && rm -rf "$${name}" && echo "$${name}"`, '/x'), { TMPDIR: tmp })
    assert.equal(r2.status, 0, `${name}: ${r2.stderr}`)
    assert.ok(r2.stdout.trim().startsWith('/'), name)
    assert.equal(fs.existsSync(r2.stdout.trim()), false, `${name}: ${r2.stdout}`)
  }
  // A temp path holding git is written without the word, as the worktree guard needs (master review of #487).
  fs.mkdirSync(`${tmp}/Git-x`)
  const line = final('rm -rf "$TMPDIR/Git-x"', '/x')
  assert.doesNotMatch(line, /git/i)
  assert.equal(run('sh', line, { TMPDIR: tmp }).status, 0)
  assert.deepEqual(fs.readdirSync(tmp), [])
})
