// What shell-words (scripts/shell-words.mjs) says about a word's = (#323): whether the shell reads it as an
// assignment, whether an unquoted expansion after the = splits it as a program's argument, and its source text.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { shellWords } from '../scripts/shell-words.mjs';

const first = (line) => shellWords(line).at(-1).w[0];
const second = (line) => shellWords(line).at(-1).w[1];
const sh = (line) => spawnSync('sh', ['-c', line], { encoding: 'utf8' }).stdout.trim();

test('only a literal unquoted NAME= at a word\'s start is an assignment (#323)', () => {
  for (const line of ['X=1 cmd', 'X+=1 cmd', 'N[0]=1 cmd', 'X="a b" cmd', "X='1' cmd", 'X=$(date) cmd', 'X=$Y cmd', 'X=a=b cmd', 'X= cmd'])
    assert.equal(first(line).assign, true, line);
  for (const line of ['"X=1" cmd', "'X=1' cmd", 'X\\=1 cmd', '"X"=1 cmd', '$X=1 cmd', '${X}=1 cmd', '$(echo X)=1 cmd', 'X$(echo)=1 cmd', "$'X'=1 cmd", '1X=1 cmd', '{X=1 cmd', 'cmd'])
    assert.ok(!first(line).assign, line);
  // A real shell runs the program X=1 for a quoted or escaped =, and sets X for a plain one.
  assert.equal(sh('"X=1" 2>/dev/null || echo program'), 'program');
  assert.equal(sh('X\\=1 2>/dev/null || echo program'), 'program');
  assert.equal(sh('X=1 sh -c \'echo "$X"\''), '1');
});

test('an unquoted expansion after the = splits the word, a quoted one does not (#323)', () => {
  for (const line of ['env A=$(echo x)', 'env A=$X', 'env A=a$X', 'env A=${X}', 'env A=`echo x`', 'env A=$((1))', 'env A="x"$X'])
    assert.equal(second(line).split, true, line);
  for (const line of ['env A="$(echo x)"', 'env A="$X"', "env A='$X'", 'env A=x', 'env $X=1', 'env A=\\$X', 'env A=$', 'env A=x$'])
    assert.ok(!second(line).split, line);
  // A real shell splits env A=$(echo ' echo ran') into env A= echo ran.
  assert.equal(sh("env A=$(echo ' echo ran')"), 'ran');
  assert.equal(sh("env A=\"$(echo ' echo ran')\" sh -c 'echo \"[$A]\"'"), '[ echo ran]');
});

// #1033: bash and zsh end $'…' at a quote right after \c; \c\' keeps the string open. Each line's words are as the shell
// prints them; the control character \c\\ makes (0x1c) is left out of the comparison.
test("an ANSI-C string ends where the shell ends it after \\c, and a backslash-newline joins $ to ( (#1034)", () => {
  const bash = (line) => spawnSync('bash', ['-c', line], { encoding: 'utf8' }).stdout;
  const strip = (s) => s.replace(/\x1c/g, '');
  // Where the string ends is what the guard reads: the words after it. What \c decodes to differs between bash 3.2
  // and 5.3 (x\ or x\c, measured; CI's macOS runner has a newer bash), so only the words after it are compared.
  for (const line of ["printf '[%s]' $'x\\c' y", "printf '[%s]' $'a\\c\\'b' y", "printf '[%s]' $'a\\c\\\\b' y"]) {
    const shell = [...bash(line).matchAll(/\[([^\]]*)\]/g)].map((m) => strip(m[1]));
    const ours = shellWords(line).at(-1).w.slice(2).map((x) => strip(x.t));
    assert.equal(ours.length, shell.length, line);
    assert.deepEqual(ours.slice(1), shell.slice(1), line);
  }
  // The substitution is read as its own command, in double quotes and out of them.
  for (const line of ['echo "$\\\n(pkill -f x)"', 'echo $\\\n(pkill -f x)', 'echo "$\\\n\\\n( pkill -f x )"']) {
    assert.deepEqual(shellWords(line)[0].w.map((x) => x.t), ['pkill', '-f', 'x'], line);
    assert.equal(bash(line.replace('pkill -f x', 'echo ran')).trim(), 'ran', line);
  }
});

// #1201: a $ right before the closing double quote is a plain $ in every shell (a regex end anchor: pkill -f "x$"). Any
// other $ in double quotes stays an expansion: zsh also expands "$=", "$~", "$^" and "$+y" (measured).
test('a $ that ends a double-quoted string is literal, any other $ in it is an expansion', () => {
  for (const [line, text] of [['p "a$"', 'a$'], ['p "$"', '$'], ['p "a$"b', 'a$b'], ['p "a b$" c', 'a b$'], ['p x"a$"\'b\'', 'xa$b']]) {
    const w = second(line);
    assert.equal(w.t, text, line);
    assert.equal(w.dyn, false, line);
    assert.equal(sh(`p() { printf %s "$1"; }; b=B; ${line}`), text, line);
  }
  for (const line of ['p "a$b"', 'p "$X"', 'p "${X}"', 'p "$(cmd)"', 'p "a$="', 'p "a$~"', 'p "a$^"', 'p "$+y"', 'p "$@"', 'p "$$"', 'p "$X$"', 'p "a$\\\nb"', 'p "a$"$b', 'p "a$""$b"', 'p "a$"`cmd`'])
    assert.equal(second(line).dyn, true, line);
  // A shell that reads the text again expands what follows the $ then: the body keeps the $.
  assert.equal(second('eval "pkill $"X').t, 'pkill $X');
});

test('each word keeps its source text, quotes and substitutions included (#323)', () => {
  assert.deepEqual(shellWords("env -S'-i' $(echo rm -rf /w/x)X=1 \"a b\"").at(-1).w.map((x) => x.src), ['env', "-S'-i'", '$(echo rm -rf /w/x)X=1', '"a b"']);
});

// #340: one unwrap loop for the scans; WRAPPERS marks the runners and each wrapper's positional words.
test('skipWrapper steps over wrappers, their flags and pos words, never a runner; shellBody and boundNames (#340)', async () => {
  const { skipWrapper, shellBody, boundNames, WRAPPERS } = await import('../scripts/shell-words.mjs');
  const words = (s) => shellWords(s).at(-1).w;
  const prog = (s) => skipWrapper(words(s), () => true).w?.[0]?.t;
  for (const [s, p] of [['taskset 0x1 git push', 'git'], ['taskset -c 1 git push', 'git'], ['chrt -f 10 git push', 'git'], ['time -p git push', 'git'],
    ['timeout -s KILL 5 git push', 'git'], ['nice -n 5 env X=1 git push', 'git'], ['do $x push', '$x'], ['xargs git push', 'xargs'], ['watch git status', 'watch']]) {
    assert.equal(prog(s), p, s);
  }
  // Long names that take no value, typed in full (#348): chrt --fifo, taskset --cpu-list, timeout --foreground, time --verbose.
  for (const s of ['chrt --fifo 10 git push', 'taskset --cpu-list 1 git push', 'timeout --foreground 5 git push', 'timeout --preserve-status 5 git push',
    'time --verbose git push']) {
    assert.equal(prog(s), 'git', s);
  }
  for (const r of ['xargs', 'watch', 'parallel']) assert.ok(WRAPPERS[r].runner, r);
  assert.equal(shellBody(words("bash -c -e 'git push'"))?.t, 'git push');
  assert.equal(shellBody(words("bash -c -o pipefail 'git push'"))?.t, 'git push');
  assert.equal(shellBody(words("sh -c -- 'git push'"))?.t, 'git push');
  assert.equal(shellBody(words('bash deploy.sh')), undefined);
  const sub = (x) => !!x.sub;
  assert.deepEqual(boundNames(words('for x in $(echo git)'), sub), ['x']);
  assert.deepEqual(boundNames(words('read a b'), sub), ['a', 'b']);
  assert.deepEqual(boundNames(words('for x in a b'), sub), []);
  // #347: mapfile and readarray (past their value options), printf -v.
  for (const [s, n] of [['mapfile -t a', ['a']], ['readarray -d , -n 2 a', ['a']], ['mapfile', ['MAPFILE']], ['printf -v x %s y', ['x']], ['printf -vx y', ['x']], ['printf %s x', []]]) {
    assert.deepEqual(boundNames(words(s), sub), n, s);
  }
});

// #809 review 6: a $( … ) ends at its own ), read as the shell reads it: a quoted ) or <<, a case pattern's ) and a
// here-document inside it end nothing, so the commands after it stay commands.
test('a substitution ends at its own close, not at a quoted or case-pattern ) (#805)', () => {
  const programs = (line) => shellWords(line).map((c) => c.w.map((x) => x.t).join(' '));
  assert.ok(programs(`x="$(grep -c '<<' f)"; git push origin main`).includes('git push origin main'));
  assert.ok(programs('echo "$(echo "1 << 2")"; rm -rf /tmp/x').includes('rm -rf /tmp/x'));
  for (const line of ["echo $(case a in a) pkill -f X;; esac)", "x=$(echo ')'; pkill -f X)", "x=$(cat <<<')'; pkill -f X)", 'x=$(cat <<-EOF\n\t)\n\tEOF\npkill -f X)'])
    assert.ok(programs(line).includes('pkill -f X'), line);
});

// Review 7: a word case is a case statement only as a command word with an in after it; else the substitution
// never closed and the commands after it were read at depth 1, so rm-trash, delete-match and secret-scan missed them.
test('a word case inside a substitution is a word, and the command after it stays at depth 0', () => {
  const at = (line, prog) => shellWords(line).findLast((c) => c.w[0]?.t === prog)?.depth;
  for (const [line, prog] of [
    ['n=$(grep -c case f) ; rm -rf build', 'rm'],
    ['echo $(git log --grep case -1) && git push --force', 'git'],
    ['echo "n: $(grep -c case f)"; git push origin main', 'git'],
    ['x=$(case=1; echo) ; rm -rf build', 'rm'],
    ['x=$(grep esac f); rm -rf build', 'rm'],
    ['x=$(case a in a) echo hi;; esac); rm -rf build', 'rm'],
    ['x=$(if true; then case $a in (b) :;; esac; fi); rm -rf build', 'rm'],
  ])
    assert.equal(at(line, prog), 0, line);
});

test('a ) in a comment, after a backslash or in a nested quoted substitution does not end a $( )', () => {
  const at = (line, prog) => shellWords(line).findLast((c) => c.w[0]?.t === prog)?.depth;
  for (const line of [
    'x=$(echo a # )\n) ; rm -rf build',
    'x=$(echo \)) ; rm -rf build',
    'x=$(echo "$(echo a)" b) ; rm -rf build',
    'x=$(echo "a $(echo ")") b") ; rm -rf build',
  ])
    assert.equal(at(line, 'rm'), 0, line);
  // <( and >( inside double quotes are text, not a process substitution.
  assert.deepEqual(shellWords('echo "<(rm -rf x)" ">(rm -rf y)"').map((c) => c.w[0]?.t), ['echo']);
});

// #826: the line's whole reading, so a skip that ends the substitution too early or too late changes it (the tests above
// held under those mutants, as rm stays at depth 0 either way); the backslash line is String.raw, so it holds one.
test('a substitution holds exactly its own commands: comment, backslash, nested quote, esac and backquote comment', () => {
  const read = (line) => shellWords(line).map((c) => `${c.depth} ${c.w.map((x) => x.t).join(' ')}`);
  for (const [line, want] of [
    ['x=$(echo a # )\necho b) ; rm -rf build', ['1 echo a', '1 echo b', '0 x=', '0 rm -rf build']],
    [String.raw`x=$(echo \)) ; rm -rf build`, ['1 echo )', '0 x=', '0 rm -rf build']],
    ['x=$(echo "$(echo a)" b) ; rm -rf build', ['2 echo a', '1 echo  b', '0 x=', '0 rm -rf build']],
    ['x=$(echo "a $(echo ")") b") ; rm -rf build', ['2 echo )', '1 echo a  b', '0 x=', '0 rm -rf build']],
    ['x=$(case a in a) echo hi;; esac); rm -rf build', ['1 case a in a', '1 echo hi', '1 esac', '0 x=', '0 rm -rf build']],
    // A comment in backquotes ends at the closing backquote, as bash and zsh read it.
    ['echo `echo x #y`; rm -rf build', ['1 echo x', '0 echo ', '0 rm -rf build']],
    // An ANSI-C quote's escaped quote does not end it, so its ) ends nothing.
    [String.raw`x=$(echo $'it\'s )'); rm -rf build`, ["1 echo it's )", '0 x=', '0 rm -rf build']],
  ])
    assert.deepEqual(read(line), want, line);
});

// #1006: a $( ) or ` ` inside $(( )) runs as its own command, and a )) or ( ) inside ends no $(( )) early. sh, bash and
// zsh print 1x y, 6z and 3 for the first three lines (measured).
test('a substitution inside $(( )) is read as its own command, and the $(( )) ends where the shell ends it', () => {
  const read = (line) => shellWords(line).map((c) => `${c.depth}${c.inSub ? ' sub' : ''} ${c.w.map((x) => x.t).join(' ')}`);
  for (const [line, want] of [
    ['echo $(( $(echo 1)))x y', ['1 sub echo 1', '0 echo $(( $(echo 1)))x y']],
    ['echo $(( (1+(2)) * `echo 2` ))z', ['1 sub echo 2', '0 echo $(( (1+(2)) * `echo 2` ))z']],
    ['echo "$(( $(( $(echo 2) )) + 1 ))"', ['1 sub echo 2', '0 echo $(( $(( $(echo 2) )) + 1 ))']],
    ['echo $(( $(true && rm -rf build) ))', ['1 sub true', '1 sub rm -rf build', '0 echo $(( $(true && rm -rf build) ))']],
    ['x=$(( 1 + 2 )); rm -rf build', ['0 x=$(( 1 + 2 ))', '0 rm -rf build']],
    ['echo $(( 1 + 2', ['0 echo $(( 1 + 2']],
    // A ) that ends it alone makes it $( ( … ) ): sh, bash and zsh run 1, then echo y (measured).
    ['echo $(( 1 ) ) ; echo after', ['2 sub 1', '0 echo ', '0 echo after']],
    ['echo $((echo x) | tr x y)', ['2 sub echo x', '1 sub tr x y', '0 echo ']],
    // #1029: a $( ) ends a $(( )) inside it where math() ends it, in quotes too, so a << shift opens no here-document
    // (sh, bash and zsh set x to 4 and run what follows, measured).
    ['x=$(echo $(( 1 << 2\n))); rm -rf build', ['1 sub echo $(( 1 << 2\n))', '0 x=', '0 rm -rf build']],
    ['x="$(echo "$(( 1 << 2\n))")"; rm -rf build', ['1 sub echo $(( 1 << 2\n))', '0 x=', '0 rm -rf build']],
    // #1029: an escaped $ in it starts no substitution (sh, bash, zsh and dash run nothing there, measured).
    ['echo $(( 1 \\$(echo RAN) ))', ['0 echo $(( 1 \\$(echo RAN) ))']],
  ])
    assert.deepEqual(read(line), want, line);
  // A quote, a backslash or ${ } holding ( ) or a quote: sh, bash and zsh may end it in different places (Gemini review,
  // measured), so the command says the reading is unsure, in any word (a < target too); plain arithmetic and ${n} are
  // not.
  const unsure = (line) => shellWords(line).some((c) => c.unsure);
  for (const line of ['echo "a:$(( 1 \\)) ; echo INNER ))"', 'echo $((echo "))"; echo RAN) )', "echo $(( 0${1:+'a))'} + $(echo 2) ))", "echo $(( '$(echo 1)' ))", 'echo $(( 0${a:+))} # $(echo 1) ))', 'x=$(echo $(( "1" )))', 'echo $(( 1 + $(( "1" )) ))', 'echo $(( 0${a:+(} )) ))'])
    assert.ok(unsure(line), line);
  for (const line of ['echo $(( 1 + 2 ))', 'echo $(( ${n} + $(echo "1") ))', 'echo "$(( $(echo \'1\') ))"']) assert.ok(!unsure(line), line);
});

// #1029: bash 5.3 and ksh93 run ${ cmd; } and ${| cmd; }; bash 3.2, zsh and dash refuse them (measured), so the command
// that holds one is unsure, in quotes and in $(( )) too, and its command is read as its own, as a $( )'s is (master
// review); ${x}, ${#x} and ${x:-a b} are not.
test('a bash 5.3 ${ cmd; } is read as its own command and makes its command unsure', () => {
  const unsure = (line) => shellWords(line).some((c) => c.unsure);
  for (const line of ['x=${ echo 1; }', 'echo "${ echo 1; }"', 'echo $(( ${ echo 1; } ))', 'echo ${| echo 1; }', 'echo ${\techo 1; }', 'echo ${\\\n echo 1; }', 'echo $\\\n{ echo 1; }']) assert.ok(unsure(line), line);
  for (const line of ['echo ${x} ${#x} ${x:-a b} "${y}"', "echo '${ echo 1; }'", 'echo $(( ${n} + 1 ))', 'echo ${\\\necho 1; }']) assert.ok(!unsure(line), line);
  const read = (line) => shellWords(line).map((c) => `${c.depth}${c.inSub ? ' sub' : ''} ${c.w.map((x) => x.t).join(' ')}`);
  // The text around it, and every end, is read as before as well, so where the shells end it elsewhere nothing is hidden
  // (Gemini review).
  for (const [line, want] of [
    ['echo ${ echo ${x}; rm -rf build; } a; echo after', ['1 sub echo ${x}', '1 sub rm -rf build', '0 echo ${ echo ${x}', '0 rm -rf build', '0 } a', '0 echo after']],
    ['echo ${| a | b; }; echo after', ['1 sub a', '1 sub b', '0 echo ${', '0 a', '0 b', '0 }', '0 echo after']],
    ['echo "${ echo }; }"; echo after', ['1 sub echo }', '0 echo ${ echo }; }', '0 echo after']],
    ['echo $(( ${ echo 1; } + 1 ))', ['1 sub echo 1', '0 echo $(( ${ echo 1; } + 1 ))']],
    ['x=$(echo ${ echo ); }; ); echo after', ['2 sub echo', '1 sub echo ${ echo', '0 x=', '0 }', '0 echo after']],
    ['x=$(echo "${ echo "a)"; }"); echo after', ['2 sub echo a', '1 sub echo ${ echo a', '0 x=; }', '0 echo after']],
    // bash 3.2 and zsh run git push here; bash 5.3 reads one funsub to the end (Gemini review).
    ['echo "${ foo" ; git push', ['1 sub foo ; git push', '0 echo ${ foo', '0 git push']],
    // A substitution inside it is read once, by its own reading.
    ['echo ${ x=$(( $(echo 1) )); }; echo after', ['2 sub echo 1', '1 sub x=$(( $(echo 1) ))', '0 echo ${ x=$(( $(echo 1) ))', '0 }', '0 echo after']],
    ['echo ${ x=$(echo 1); }; echo after', ['2 sub echo 1', '1 sub x=', '0 echo ${ x=', '0 }', '0 echo after']],
    // An escaped \${ outside a ` ` is text.
    ['echo "\\${ foo" ; git push', ['0 echo ${ foo', '0 git push']],
  ])
    assert.deepEqual(read(line), want, line);
  assert.ok(!unsure('echo "\\${ a; }"; echo \\${ a; }'));
  // A substitution a funsub's reading reaches outside its ` ` is read again inside it, as ` ` text (Gemini review).
  const here = shellWords('false && echo "${ \'" ; echo `echo "\'" $(cat <<E\nx\nE\n)`').filter((c) => c.here);
  assert.ok(here.some((c) => c.tick), JSON.stringify(here.map((c) => c.tick)));
  // A funsub an outer one's reading ends early is read whole too (bash 5.3 runs the last command, measured with echo).
  // A funsub nested in one ends nothing of it, in quotes too (Gemini review).
  for (const line of ['echo ${ echo "${ echo " ; }"; git push; }"; }', 'echo "${ echo ${ echo 1; }; git push; }"', 'echo ${ echo ${ echo 1; }; git push; }',
    'echo "${ echo "${ echo "; }"; }"; git push; }"'])
    assert.ok(read(line).some((c) => /^\d sub git push$/.test(c)), line);
  // A reading that ends a funsub early (here an unclosed ` `) does not stop the later whole reading of it.
  assert.ok(read('echo `${| "\\${ git push"; }"').some((c) => /^\d sub git push; }$/.test(c)));
  // A funsub with no end of its own hides nothing the shells that do not run it run (Gemini review).
  for (const line of ['false && echo "${ #" ; echo $(git push)', `echo "\${ '" ; echo $(git push)`, 'false && echo `echo ${ #` ; git push', 'echo `echo ${ echo 1` ; git push', 'false && echo $(( ${ #} )) ; git push'])
    assert.ok(read(line).some((c) => /^\d( sub)? git push$/.test(c)), line);
});

// Code review: nested $(( read again at every level took exponential time (20 levels 1.3 s, 24 levels 16 s, past the
// kill guard's 15 s); each is read once now (200 levels, a few ms).
test('nested $(( )) read in linear time', () => {
  const t0 = Date.now();
  const n = 200;
  const line = `x=$(echo "${'$(( '.repeat(n)}$(echo 1)${' ))'.repeat(n)}"); rm -rf build`;
  assert.deepEqual(shellWords(line).map((c) => c.w[0]?.t), ['echo', 'echo', 'x=', 'rm']);
  // Master review: the nest that falls back to $( ( ) ) at every level is the one the memo keeps fast (measured without
  // it: 18 levels 6.4 s, about double per level); 20 levels read in a few ms with it.
  const fallback = `x=$(echo "${'$((a; '.repeat(20)}${' ) )'.repeat(20)}"); rm -rf build`;
  assert.equal(shellWords(fallback).at(-1).w[0].t, 'rm');
  // Gemini review: $( ) and ${ } alternating were read again by the funsub's reading and the text around it (14 levels,
  // 65,534 commands); each is read once now (#1029).
  const funs = `echo ${'${ $('.repeat(12)}echo 1${'); }'.repeat(12)}; rm -rf build`;
  assert.ok(shellWords(funs).length < 200, `${shellWords(funs).length} commands`);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

// #1201: bash and zsh end <<$'EOF' at EOF; <<$"EOF" ends at EOF in bash and at $EOF in zsh, so what follows either is read.
test("a here-document tag in $'…' or $\"…\" ends where the shell ends it", () => {
  const names = (line) => shellWords(line).map((c) => c.w.map((x) => x.t).join(' '));
  assert.deepEqual(names("cat <<$'EOF'\nhi $(x)\nEOF\nls -l"), ['cat', 'ls -l']);
  assert.deepEqual(names("cat <<-E$'O\\x46'\nhi\n\tEOF\nls -l"), ['cat', 'ls -l']);
  assert.deepEqual(names('cat <<$"EOF"\nhi\nEOF\nls -l'), ['cat', 'ls -l']);
  assert.deepEqual(names('cat <<$"EOF"\nhi\n$EOF\nls -l'), ['cat', 'ls -l']);
  for (const end of ['EOF', '$EOF']) assert.deepEqual(names(`cat <<$"E"OF\nhi\n${end}\nls -l`), ['cat', 'ls -l'], end);
  assert.deepEqual(names("cat <<\\$'E'\nhi\n$E\nls -l"), ['cat', 'ls -l']); // an escaped $ is a plain one
  assert.deepEqual(names('x=$(cat <<$"EOF"\n)\nEOF\n); ls -l').at(-1), 'ls -l');
  assert.deepEqual(names('cat <<$EOF\nhi\nEOF\n$EOF\nls -l'), ['cat', 'ls -l']); // a bare $ is part of the tag
});

test('env expands ${NAME} in its -S string, so such a word is no literal in any quotes', () => {
  const dyn = (line) => shellWords(line)[0].w.at(-1).dyn;
  for (const line of ["env -S '${X} push'", "env -i -S'${X} push'", "/usr/bin/env --split-string='${X} push'", "sudo env -S '${X} push'"]) assert.equal(dyn(line), true, line);
  for (const line of ["env -S 'ls -l'", "env A=1 echo '${X}'", "grep -S '${X}'", "env -S 'ls' '${X}'"]) assert.equal(dyn(line), false, line);
});
