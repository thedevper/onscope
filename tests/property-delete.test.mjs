// Property tests (fast-check) for the rm-trash mod's delete matcher, scripts/delete-match.mjs. Each property is
// metamorphic: a real delete stays caught however it is spelled (quotes, blanks, line continuations), behind an env
// prefix or a wrapper, and wherever it sits in a chain, a group, a substitution or a shell string; a delete command's
// name that only appears inside prose or a quoted argument (a commit message, a worker's destination naming the
// guard) is not blocked. The shapes of earlier misses run first. A failure prints its seed and shrunk input; rerun
// with `fc.assert(…, { seed, path })` to replay it. The rewrite itself is run in a real shell in
// tests/safety-rm-trash.test.mjs; the hook wiring in tests/mods/rm-trash.test.tsx.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { holdsDeleteWord, trashCommand } from '../scripts/delete-match.mjs';

// 'rewrite' (a plain rm moved to the Trash), 'deny' (a delete that cannot be) or 'pass' (nothing deletes).
const verdict = (line) => {
  const r = trashCommand(line, '/T', 'S');
  return r.deny ? 'deny' : r.command ? 'rewrite' : 'pass';
};
const caught = (line) => verdict(line) !== 'pass';

// ---- the commands ----

const path = fc.constantFrom('x.txt', 'src/a.js', 'build', 'node_modules', 'notes', 'a_b', '.');
const rmCmd = fc
  .tuple(fc.constantFrom([], ['-r'], ['-rf'], ['-f'], ['-R', '-f'], ['--recursive'], ['-rf', '--']), fc.array(path, { minLength: 1, maxLength: 3 }))
  .map(([flags, ps]) => ['rm', ...flags, ...ps]);
// Deletes that are not a plain rm: each one is denied, never rewritten.
const otherDelete = fc.oneof(
  path.map((p) => ['find', p, '-delete']),
  path.map((p) => ['find', p, '-name', '*.tmp', '-exec', 'rm', '{}', '+']),
  fc.constantFrom(['git', 'clean', '-fd'], ['git', 'clean', '-fdx'], ['git', '-C', 'sub', 'clean', '-f'], ['rsync', '-a', '--delete', 'a/', 'b/']),
  path.map((p) => ['unlink', p]),
  path.map((p) => ['shred', '-u', p]),
);
const deleteCmd = fc.oneof(rmCmd, otherDelete);
// Commands that delete nothing, some of them close to a delete.
const safeCmd = fc.constantFrom(
  ['ls', '-la'],
  ['git', 'status'],
  ['git', 'clean', '-n'],
  ['git', 'clean', '-nd'],
  ['find', '.', '-name', '*.tmp'],
  ['rsync', '-a', 'a/', 'b/'],
  ['echo', 'done'],
  ['npm', 'test'],
  ['mv', 'a', 'b'],
  ['grep', '-rn', 'rm', 'src'],
);

// ---- spelling a word and a line the shell reads the same ----

// One word spelled one of the ways the shell reads as that same word (the shapes property-guards uses).
const spelled = (word) =>
  fc.oneof(
    fc.constant(word),
    fc.constant(`'${word}'`),
    fc.constant(`"${word}"`),
    fc.integer({ min: 0, max: word.length }).map((k) => `${word.slice(0, k)}""${word.slice(k)}`),
    fc.integer({ min: 0, max: word.length - 1 }).map((k) => `${word.slice(0, k)}\\${word.slice(k)}`),
    fc.integer({ min: 1, max: Math.max(1, word.length - 1) }).map((k) => `${word.slice(0, k)}\\\n${word.slice(k)}`),
  );
const blank = fc.constantFrom(' ', '  ', '\t', ' \t ', ' \\\n', ' \\\n  ', '\\\n ');
const line = (ws) =>
  fc
    .tuple(fc.tuple(...ws.map(spelled)), fc.array(blank, { minLength: ws.length, maxLength: ws.length }), fc.constantFrom('', ' ', '\t'), fc.constantFrom('', ' ', '\t'))
    .map(([sp, gaps, lead, trail]) => lead + sp.map((s, i) => (i ? gaps[i] : '') + s).join('') + trail);
const respelled = (cmd) => cmd.chain((ws) => line(ws).map((text) => ({ ws, text })));

// ---- a real delete stays caught ----

test('property: a delete stays caught however its words are quoted, blanked or continued', () => {
  fc.assert(
    fc.property(respelled(deleteCmd), ({ text }) => {
      assert.ok(caught(text), JSON.stringify(text));
    }),
    {
      examples: [
        [{ ws: ['rm', '-rf', 'build'], text: "'rm' \"-rf\" bu\"\"ild" }],
        [{ ws: ['rm', 'x.txt'], text: 'r\\\nm x.txt' }],
        [{ ws: ['find', '.', '-delete'], text: 'find . -del""ete' }],
        [{ ws: ['git', 'clean', '-fd'], text: "git 'clean' \\\n -fd" }],
      ],
    },
  );
  // Spelled plainly (blanks only, no quotes or backslashes), an rm is rewritten and the others are denied.
  fc.assert(
    fc.property(rmCmd, fc.constantFrom(' ', '  ', '\t'), (ws, gap) => {
      assert.equal(verdict(ws.join(gap)), 'rewrite', ws.join(gap));
    }),
  );
  fc.assert(
    fc.property(otherDelete, (ws) => {
      assert.equal(verdict(ws.join(' ')), 'deny', ws.join(' '));
    }),
  );
});

test('property: an env prefix or a wrapper in front of a delete does not hide it', () => {
  const prefix = fc.array(fc.constantFrom('FOO=1', 'A=b C=d', 'env', 'env A=1', 'sudo', 'sudo -u root', 'nohup', 'command', 'time', 'timeout 5', 'nice -n 5', 'xargs', 'exec'), {
    minLength: 1,
    maxLength: 3,
  });
  fc.assert(
    fc.property(prefix, deleteCmd, (pre, ws) => {
      const text = `${pre.join(' ')} ${ws.join(' ')}`;
      assert.ok(caught(text), text);
    }),
    { examples: [[['FOO=1'], ['rm', 'x.txt']], [['env', 'sudo'], ['rm', '-rf', 'build']], [['timeout 5'], ['find', '.', '-delete']]] },
  );
});

// A command placed inside one of the forms the shell runs as commands; `inner` has no quote of its own.
const nest = (inner) =>
  fc.constantFrom(
    inner,
    `( ${inner} )`,
    `{ ${inner}; }`,
    `if true; then ${inner}; fi`,
    `while false; do ${inner}; done`,
    `echo $(${inner})`,
    `x=\`${inner}\``,
    `sh -c '${inner}'`,
    `bash -c "${inner}"`,
    `eval "${inner}"`,
    `bash <<< '${inner}'`,
    `sh <<'EOF'\n${inner}\nEOF`,
  );

test('property: a delete anywhere in a chain, a group, a substitution or a shell string is caught; a chain of safe commands passes', () => {
  const join = fc.constantFrom(' && ', ' ; ', ' || ', '\n', ' &&\n', ' | ', ' & ');
  const cmd = fc.oneof(deleteCmd.map((ws) => ({ ws, del: true })), safeCmd.map((ws) => ({ ws, del: false })));
  fc.assert(
    fc.property(fc.array(cmd, { minLength: 1, maxLength: 4 }), fc.array(join, { minLength: 4, maxLength: 4 }), (cmds, joins) => {
      const text = cmds.map((c, i) => (i ? joins[i] : '') + c.ws.join(' ')).join('');
      assert.equal(caught(text), cmds.some((c) => c.del), text);
    }),
    { examples: [[[{ ws: ['echo', 'done'], del: false }, { ws: ['rm', 'x.txt'], del: true }], ['', ' | ', '', '']]] },
  );
  fc.assert(
    fc.property(deleteCmd.chain((ws) => nest(ws.join(' '))), fc.constantFrom('', 'ls && ', 'cd src; '), (text, before) => {
      assert.ok(caught(before + text), before + text);
    }),
  );
  fc.assert(
    fc.property(safeCmd.chain((ws) => nest(ws.join(' '))), (text) => {
      assert.equal(verdict(text), 'pass', text);
    }),
  );
  // Every plain rm in an && or ; chain is rewritten, each into its own move to the Trash.
  fc.assert(
    fc.property(fc.array(fc.oneof(rmCmd, safeCmd), { minLength: 1, maxLength: 4 }), fc.constantFrom(' && ', ' ; ', '\n'), (cmds, j) => {
      const text = cmds.map((ws) => ws.join(' ')).join(j);
      const rms = cmds.filter((ws) => ws[0] === 'rm').length;
      const r = trashCommand(text, '/T', 'S');
      assert.equal(r.deny, undefined, text);
      assert.equal((r.command ?? '').split('mktemp -d').length - 1, rms, text);
    }),
  );
});

// ---- a delete named only in prose is not blocked ----

// Words of prose that names deletes and the guard; no quote, $, backtick or backslash of their own.
const PROSE = ['rm', '-rf', 'rm-trash', 'unlink', 'shred', 'find', '-delete', '-exec', 'git', 'clean', '-fd', 'rsync', '--delete', 'sh', '-c', 'eval', 'guard', 'denies', 'build', 'mods/rm-trash.tsx'];
const SEPARATORS = ['&&', ';', '|', '(', ')'];
const sentence = (vocab) => fc.array(fc.oneof(fc.constantFrom(...vocab), fc.stringMatching(/^[a-z]{1,6}$/)), { minLength: 1, maxLength: 8 });
const inQuotes = (ws) => fc.constantFrom(`"${ws.join(' ')}"`, `'${ws.join(' ')}'`);
// Any prose, separators and all.
const quoted = sentence([...PROSE, ...SEPARATORS]).chain(inQuotes);
// Prose that does not read as a command line and names a delete only inside a longer word (rm-trash, -delete): it
// opens with a word that is no command and holds no separator. Only this is safe after a program name built from $,
// since that program may be sh -c or eval (`$SH -c 'rm -rf x'`) and read can hand any field of the line to it.
const remark = fc
  .tuple(fc.constantFrom('the', 'note:', 'Move', 'why'), sentence(PROSE))
  .chain(([w, ws]) => inQuotes([w, ...ws.filter((x) => !/^(rm|unlink|shred|srm)$/.test(x))]));
// Programs that take prose as an argument, as workers and the owner run them.
const taker = fc.constantFrom(
  'echo',
  "printf '%s\\n'",
  'grep -n',
  'git commit -m',
  'gh pr create --title fix --body',
  'node /p/skills/map/scripts/map.mjs thread onscope delete-matcher --destination',
  'node "/p/skills/map/scripts/map.mjs" thread onscope x --note',
  'node map.mjs thread onscope x -p',
  'python3 tool.py -c',
  'python3 tool.py --note',
);
// The same with the program named by $, as a worker runs map.mjs through a variable.
const dynTaker = fc.constantFrom('"$M" thread onscope x --destination', '"${CLAUDE_PLUGIN_ROOT}/bin/x" --note', '$MAP thread onscope x --done');

test('property: a delete command named only inside prose or a quoted argument is not blocked', () => {
  fc.assert(
    fc.property(taker, quoted, (prog, q) => {
      const text = `${prog} ${q}`;
      assert.equal(verdict(text), 'pass', text);
    }),
    {
      examples: [
        ['node /p/skills/map/scripts/map.mjs thread onscope delete-matcher --destination', '"Move the matcher out of mods/rm-trash.tsx; a real rm -rf stays caught"'],
        ['git commit -m', '"then rm -rf build && git clean -fd"'],
        ['python3 tool.py -c', "'rm -rf build'"],
      ],
    },
  );
  fc.assert(
    fc.property(dynTaker, remark, (prog, q) => {
      const text = `${prog} ${q}`;
      assert.equal(verdict(text), 'pass', text);
    }),
    {
      examples: [
        ['"$M" thread onscope x --destination', "'the rm-trash guard denies find -delete'"],
        // #469: the bare word pwd read as the repo root (seed 1382083662).
        ['"$M" thread onscope x --destination', '"the pwd -delete a"'],
      ],
    },
  );
  // The same prose next to a real delete still leaves that delete caught.
  fc.assert(
    fc.property(fc.oneof(taker, dynTaker), quoted, deleteCmd, (prog, q, ws) => {
      const text = `${prog} ${q} && ${ws.join(' ')}`;
      assert.ok(caught(text), text);
    }),
  );
});

// #469: a line holding a program built from $ is checked by the tripwire, and the bare word pwd counted as the repo
// root wherever it stood, prose included: a quoted argument, or the text of a quoted here-document written to a file
// on a line that also runs a script. pwd is only the root where its output is used; /, ~ and $(pwd) still count.
test('the bare word pwd in prose (a quoted argument, a quoted here-document) is no repo root; a real root delete is still denied', () => {
  const doc = "cat > f.md <<'EOF'\nThe guard denied the pwd -delete line.\nEOF\n";
  for (const text of [
    '"$M" thread onscope x --destination "the pwd -delete a"',
    "\"$M\" thread onscope x --note 'why: git rev-parse --show-toplevel and -delete'",
    '$MAP --note "why pwd -delete" --done x',
    `${doc}bash ~/.claude/bin/private-check.sh < f.md`,
    `${doc}"$M" thread onscope x --note done`,
    `cat <<'EOF' > f.md\nrm -rf in pwd\nEOF\nbash check.sh < f.md`,
    `tee f.md <<'EOF' >/dev/null\nthe pwd -delete a\nEOF\n"$M" thread onscope x --note done`,
  ]) assert.equal(verdict(text), 'pass', text);
  for (const text of [
    // pwd is a call in ruby after include FileUtils (FileUtils#pwd), so text a program built from $ runs as code, or
    // a here-document such a program reads or a file the line runs, still counts (security review of #469).
    "$R -rfileutils -e 'include FileUtils' -e 'rm_rf pwd'",
    "$R -rfileutils -e 'include FileUtils' --note 'rm_rf pwd'",
    "$R -- --note 'rm_rf pwd'",
    "\"$N\" --eval 'rm_rf pwd'",
    `"$M" x <<'EOF'\nthe pwd -delete a\nEOF`,
    `$R -rfileutils <<'EOF'\ninclude FileUtils\nrm_rf pwd\nEOF`,
    `cat <<'EOF' | $R -rfileutils\ninclude FileUtils\nrm_rf pwd\nEOF`,
    `cat > f.rb <<'EOF'\ninclude FileUtils\nrm_rf pwd\nEOF\n$R -rfileutils f.rb`,
    `cat > f.rb <<'EOF'\ninclude FileUtils\nrm_rf pwd\nEOF\n$R -rfileutils < f.rb`,
    `cat > f.rb <<'EOF'\ninclude FileUtils\nrm_rf pwd\nEOF\nbash x.sh -c < f.rb; $R f.rb`,
    `cat > f.txt <<'EOF'\nrmtree pwd\nEOF\nxargs -d x -n1 $P -MShell=pwd -MFile::Path=rmtree -e < f.txt`,
    // A file run under a name the line does not spell out: a glob, a built name, ruby's -r or node's own lookup.
    ...[`$R f*.rb`, `$R ./f.r?`, `$R f.{rb,x}`, `F=f.r; $R \${F}b`, `$R -I. -rf x`, `$R --require=./f x`, `$R x 'f.rb'`]
      .map((run) => `cat > f.rb <<'EOF'\nrequire 'fileutils'\ninclude FileUtils\nrm_rf pwd\nEOF\n${run}`),
    `cat > f.js <<'EOF'\nthe pwd -delete line\nEOF\n$N f`,
    `cat > f.rb <<'EOF'\nrequire 'fileutils'\ninclude FileUtils\nrm_rf pwd\nEOF\n$R < $F`,
    // < input is data only to a program given a script of its own: bash with none reads it as its script.
    `cat > f.md <<'EOF'\nthe pwd -delete line\nEOF\nbash --norc < f.md\n"$M" x`,
    `cat > f.sh <<'EOF'\nfind pwd x -delete\nEOF\nbash - < f.sh; $M x`,
    // Only cat or tee is known to write a here-document as data; any other program (sort here) is not vouched for.
    `sort <<'EOF' > f.rb\ninclude FileUtils\nrm_rf pwd\nEOF\n"$M" x`,
    // Only pwd as a word of prose is let off: code around it still counts, and eval reruns $( ) inside the word.
    "$M x --note 'FileUtils.rm_rf Dir. pwd'",
    "$E find --note 'a $(sh -c pwd x) b' -delete",
    // The let-off reads only the text outside the word: a $ there could build a ( for eval.
    "$E find \"$\"$LP --note 'env pwd' $RP -delete",
  ]) assert.equal(verdict(text), 'deny', text);
  for (const text of [
    // pwd whose output is used, or another hard word, still counts.
    '"$M" x "find $(pwd) -delete"',
    '"$M" -c "find `pwd` -delete"',
    "\"$M\" -c 'cd .. && pwd | xargs rm -rf'",
    '"$M" x "the pwd -delete a"; pwd | xargs rm -rf',
    '"$M" x "the pwd -delete a" | xargs rm -rf',
    '$M find "x / -delete"',
    "$M find 'x ~ -delete'",
    // eval joins its arguments: text outside the quoted word could make pwd a substitution.
    "$M 'rm -rf $(' 'env pwd' ')'",
    "$M rm -rf \"$X\" 'env pwd' ')'",
    // A ( built from a $ outside the word: eval runs find $( env pwd ) -delete (review lens of #469).
    "$E find \"$\"${BASH_VERSION:6:1} 'env pwd' ${BASH_VERSION:8:1} -delete",
    "$E find \"$\"$LP 'env pwd' $RP -delete",
    // A program built from $ may be ruby or perl: pwd as code, not prose (simplify review of #469).
    "$R -rfileutils -e 'FileUtils.rm_rf Dir.pwd'",
    "$R -rfileutils -e 'FileUtils.rm_rf Dir::pwd'",
    "$R -rfileutils -e 'FileUtils.rm_rf Dir. pwd'",
    "$R -rfileutils -e 'FileUtils.rm_rf %x{pwd}.chomp'",
    "$R -rfileutils -e 'FileUtils.rm_rf %x[ pwd ].chomp'",
    "$P -MFile::Path=rmtree -e 'rmtree qx! pwd !'",
    "$P -MFile::Path=rmtree -e 'rmtree readpipe \" pwd \"'",
    "$R -rfileutils -e 'FileUtils.rm_rf `pwd`.chomp'",
    "$R <<'EOF'\nrequire 'fileutils'\nFileUtils.rm_rf %x[ pwd ].chomp\nEOF",
    // A here-document a shell reads, or one whose text is not inert, still counts.
    `cat > f.sh <<'EOF'\nfind "$(pwd)" -delete\nEOF\nbash f.sh`,
    `cat > f.sh <<'EOF'\npwd | xargs rm -rf\nEOF\nbash f.sh`,
    `cat > f.sh <<EOF\nthe pwd -delete\nEOF\n$(cat f.sh)`,
    `"$M" <<EOF\nfind $(pwd) -delete\nEOF`,
  ]) assert.equal(verdict(text), 'deny', text);
});

test('#473: the working folder by its other code names, and a delete call with no (, still count under a program built from $', () => {
  for (const text of [
    // FileUtils' getwd is pwd; remove_dir, remove_entry and perl's remove_tree delete with no ( around their argument.
    "$R -rfileutils -e 'include FileUtils' -e 'rm_rf getwd'",
    "$R -rfileutils -e 'include FileUtils' -e 'remove_dir pwd'",
    "$R -rfileutils -e 'include FileUtils' -e 'remove_entry pwd'",
    "$R -rfileutils -e 'FileUtils.remove_entry_secure Dir.getwd'",
    `$R -rfileutils <<'EOF'\ninclude FileUtils\nremove_dir getwd\nEOF`,
    // perl's Cwd: cwd and getcwd, bare or called.
    "$P -MCwd -MFile::Path=rmtree -e 'rmtree cwd'",
    "$P -MCwd -MFile::Path=remove_tree -e 'remove_tree(cwd)'",
    "$P -MCwd -MFile::Path=remove_tree -e 'remove_tree getcwd'",
    "$P -MCwd -MFile::Path=rmtree -e 'my $d = cwd; rmtree $d'",
    "$P -MCwd -MFile::Path=rmtree -e 'rmtree(Cwd::cwd())'",
    "$P -MCwd -MFile::Path=rmtree -e 'rmtree abs_path'",
    // . or .. with no ( around it, made absolute, or by name; the working folder read from the environment.
    "$R -rfileutils -e 'FileUtils.rm_rf \".\"'",
    "$R -rfileutils -e 'include FileUtils' -e \"remove_dir '..'\"",
    "$P -MFile::Path=rmtree -e 'rmtree \".\"'",
    "$P -MFile::Path=rmtree -MFile::Spec -e 'rmtree(File::Spec->curdir)'",
    "$P -MFile::Path=rmtree -MFile::Spec -e 'rmtree(File::Spec->rel2abs(\".\"))'",
    "$R -rfileutils -e 'FileUtils.rm_rf File.expand_path(\".\")'",
    "$PY -c 'import shutil,os; shutil.rmtree(os.curdir)'",
    "$P -MFile::Path=rmtree -e 'rmtree $ENV{PWD}'",
    "$PY -c 'import shutil,os; shutil.rmtree(os.environ[\"PWD\"])'",
    "$PY -c 'import shutil,os; shutil.rmtree(os.getenv(\"OLDPWD\"))'",
    "$R -rfileutils -e 'FileUtils.rm_rf ENV.fetch(\"PWD\")'",
    // A member cwd counts even before : or =, which only lets off a bare cwd option key.
    "$N -e 'const f = 1 ? process.cwd : null; require(\"fs\").rmSync(f(), { recursive: true })'",
    // Cwd's fast names, File.absolute_path, and FileUtils' rm_f and safe_unlink, which delete files with no ( either.
    "$P -MCwd -MFile::Path=rmtree -e 'rmtree fastgetcwd'",
    "$R -rfileutils -e 'FileUtils.rm_rf File.absolute_path(\".\")'",
    "$R -rfileutils -e 'FileUtils.rm_f Dir.glob(Dir.pwd + \"/*\")'",
    "$R -rfileutils -e 'FileUtils.safe_unlink Dir.glob(\"#{Dir.getwd}/*\")'",
  ]) assert.equal(verdict(text), 'deny', text);
  for (const text of [
    // A folder below the working one, a cwd option key, and the words in prose are not the root.
    "$P -MFile::Path=rmtree -e 'rmtree \"$cwd/build\"'",
    "$N -e 'require(\"child_process\").spawnSync(\"ls\", [], { cwd: d }); require(\"fs\").rmSync(\"build\", { recursive: true })'",
    '"$M" thread onscope x --note "the cwd -delete a"',
    "\"$M\" thread onscope x --note 'rm_rf getwd was let through'",
    "\"$M\" thread onscope x --note 'rm_rf getcwd was let through'",
    "\"$M\" thread onscope x --note 'rmtree cwd was let through'",
    "\"$M\" thread onscope x --note 'the rmtree of curdir was let through'",
    // A literal rm in the note takes the run-as-written path, which lets prose off too.
    "\"$M\" thread onscope x --note 'git rm pwd stuff'",
    // Without perl's Cwd on the line, cwd is a variable or an option key.
    "$N -e 'require(\"child_process\").spawnSync(\"ls\", [], { cwd }); require(\"fs\").rmSync(\"build\", { recursive: true })'",
    "$PY -c 'import os,shutil; cwd = \"build\"; shutil.rmtree(cwd)'",
    "$R -rfileutils -e 'FileUtils.rm_rf \"./build\"'",
  ]) assert.equal(verdict(text), 'pass', text);
  // Only the delete calls count: a search for another remove_ name stays off the root probe, which starts a process.
  for (const name of ['remove_dir', 'remove_entry', 'remove_entry_secure', 'remove_tree', 'remove_file']) assert.ok(holdsDeleteWord(`x ${name} y`), name);
  assert.ok(!holdsDeleteWord('grep -rn remove_user src/'));
  // Interpreter code that calls them is found to delete, so a literal ruby or perl line is read too (master review of #482).
  const inRepo = (line) => { const r = trashCommand(line, '/T', 'S', '/repo'); return r.deny ? 'deny' : r.command ? 'rewrite' : 'pass'; };
  for (const text of [
    `ruby -e 'require "fileutils"; FileUtils.remove_dir(Dir.pwd)'`,
    `ruby -e 'require "fileutils"; FileUtils.remove_dir("/")'`,
    `ruby -e 'FileUtils.remove_entry_secure(Dir.home)'`,
    `ruby -e 'require "fileutils"; FileUtils.remove_entry File.expand_path(".")'`,
    `perl -MCwd -MFile::Path=remove_tree -e 'remove_tree(cwd)'`,
    `perl -MFile::Path=remove_tree -e 'remove_tree($ENV{HOME})'`,
    `ruby -rfileutils -e 'include FileUtils; rm_f Dir.glob(Dir.pwd + "/*")'`,
    `ruby -rfileutils -e 'FileUtils.safe_unlink Dir.glob("/repo/*")'`,
  ]) assert.equal(inRepo(text), 'deny', text);
  for (const text of [
    `ruby -rfileutils -e 'FileUtils.remove_dir "build"'`,
    `perl -MFile::Path=remove_tree -e 'remove_tree "build"'`,
    `git commit -m "fix: remove_dir no longer misses cwd"`,
    `gh pr create --body "remove_entry of cwd and abs_path"`,
    'grep -rn remove_dir src/',
  ]) assert.equal(inRepo(text), 'pass', text);
});

test('a program named by $ runs as written, in prose or not; one $ set to rm right before it is still read as rm', () => {
  // 2026-11-10: the property above found `"$M" … --destination '… rm-trash …'` denied, since any rm in the line,
  // prose included, counted as naming rm.
  for (const text of ['"$M" thread onscope x --destination \'the rm-trash guard denies find -delete\'', '$MAP --note "why: the unlink-and-shred check stays"', '"$EDITOR" notes.md && git commit -m "drop the rm-trash rewrite"']) {
    assert.equal(verdict(text), 'pass', text);
  }
  // Any word on the line may reach the $ word (an assignment, a loop list, a here-string, a default, a substitution,
  // a pipe, a file, $_, the working folder, IFS splitting, or a quoted string a shell named by $ may run). Each of
  // these deletes in bash. They were denied as a command name built from $ until the owner removed that reason
  // (2026-11-19: hundreds of refusals on a user Mac, nearly all safe): they now run as written. A plain assignment of
  // rm right before the $ word is still read as rm. A shell named by $ given -c is read as sh -c is (master review of
  // #393, 2026-11-20: $SHELL -c 'rm -rf ~' ran), so $SH -c "…rm…" moved here from the reach list.
  for (const text of ['X=rm; $X -rf build', 'X="rm -rf"; $X build', '$SH -c "echo hi; rm -rf build"']) {
    assert.equal(verdict(text), 'deny', text);
  }
  const reach = [
    'X=; X+=rm; $X -rf build', 'X[0]=rm; ${X[0]} -rf build', 'for c in rm; do $c build; done',
    'read X <<< rm; $X build', '${X:-rm} -rf build', 'X=$(echo rm); $X build', 'printf -v X rm; $X -rf build', 'set -- rm -rf build; "$@"',
    'echo rm | { read X; $X -rf build; }', 'echo rm > f; X=$(cat f); $X -rf build', 'echo rm; $_ -rf build',
    '[[ rm =~ (.*) ]]; ${BASH_REMATCH[1]} -rf build', 'IFS=:; X=rm:-rf:build; $X',
    'echo "rm -rf build" > s.sh; $SH s.sh', '"$M" "rm -rf build"', '$X unlink build',
    'read A B <<< "x rm"; $B -rf build', 'IFS=: read A B <<< "x:rm"; $B -rf build', 'read A B <<EOF\nx rm\nEOF\n$B -rf build',
    'echo "x rm" | { read A B; $B -rf build; }', '$MAP --note "why: unlink and shred are guarded"', '"$M"unlink build',
    'echo x > rm; X=$(ls); $X -rf build',
  ];
  for (const text of reach) {
    assert.equal(verdict(text), 'pass', text);
  }
  // Ran until the master's review of #393 at 8bc5f4a (2026-11-20): a built program on a line holding a delete word and
  // ${PWD…} meets the tripwire, harmless or not.
  assert.equal(verdict('cd /tmp/x/rm; X=${PWD##*/}; cd -; $X -rf build'), 'deny');
  // Ran as written until the master's review of #393 (2026-11-20): a $ program fed a delete by a pipe is read as
  // $X -c 'rm -rf build' is, a shell named at run time running a string that deletes.
  assert.equal(verdict('echo rm -rf build | $X'), 'deny');
});

test('a $ word with an expansion operator can turn a longer word into a delete name, so the whole line is read by name', () => {
  // 2026-11-10 (review of #185): the per-field rule let these pass; the line-wide name rule before it denied them.
  // Since the owner removed the reason for a program name built at run time (2026-11-19) they run as written.
  const cut = ['X=rm-; ${X%-} -rf build', 'X=/bin/rm/; ${X%/} -rf build', 'X=rm.; ${X%.} -rf build', 'X=RM; ${X,,} -rf build', 'X=rm-x; ${X:0:2} -rf build'];
  const nested = ["X=rm-; $SH <<< '${X%-} -rf build'", "X=rm-; export X; sh -c '${X%-} -rf build'", "X=rm-; eval '${X%-} -rf build'"];
  for (const text of [...cut, ...nested]) {
    assert.equal(verdict(text), 'pass', text);
  }
  // A plain $W or ${W} keeps the per-field rule: prose that only names the guard still runs, and so do words that
  // merely hold the letters (format, term).
  for (const text of ["$W --note 'the rm-trash guard'", "${W} thread x --destination 'the rm-trash guard denies find -delete'", '$CLI --format json', '"${EDITOR}" notes/term.md']) {
    assert.equal(verdict(text), 'pass', text);
  }
  // A default or a length as the program word is a name built at run time: denied from the owner decision of
  // 2026-11-10, run as written again since the owner removed that reason (2026-11-19).
  for (const text of ['${CLI:-onscope} --format json', '${EDITOR:-vi} notes/term.md', '${#X} confirm']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

test('a {} or $ word that is only data never sends the check into a loop', () => {
  // 2026-11-10 (review): a bare {} counted as a built name and read itself without end (stack overflow).
  for (const text of ['{}', 'echo x | xargs -i echo {}', "echo '{}' | $JQ .", '$CLI --json {}', '"$PY" tool.py <<< \'{}\'']) {
    assert.doesNotThrow(() => verdict(text), text);
    assert.equal(verdict(text), 'pass', text);
  }
  // {} as the program of xargs or find -exec is a name built at run time: denied 2026-11-10 to 2026-11-19, now run
  // as written (the owner removed that reason); still no loop.
  for (const text of ['ls | xargs -I{} {}', 'find . -name x -exec {} \\;']) {
    assert.doesNotThrow(() => verdict(text), text);
    assert.equal(verdict(text), 'pass', text);
  }
});

test('a string run by eval, sh -c or a here-string sees the assignments of the line around it', () => {
  for (const text of ['X=rm; eval "$X -rf build"', 'X=rm; sh -c "$X -rf build"', 'X=rm; bash <<< "$X -rf build"', 'export X=rm; bash -c "$X -rf build"']) {
    assert.equal(verdict(text), 'deny', text);
  }
  // The outer line does not bring prose back: a quoted note inside the string still runs.
  for (const text of ['X=hi; sh -c "echo $X"', 'bash -c "$CLI note \'the rm-trash guard\'"', 'X=hi; sh -c "$X --note \'the rm-trash guard\'"', 'eval "$CMD --format=term"']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

test('an interpreter flag after a script file belongs to the script, not to inline code; inline code runs as written', () => {
  // 2026-11-10: the prose property found `python3 tool.py -c "unlink ("` denied (DELETES_IN_CODE matched the text).
  for (const text of ['python3 tool.py -c "unlink ("', 'node map.mjs thread x -p "os.remove(a)"', 'python3 -W ignore tool.py -c "rmtree"']) {
    assert.equal(verdict(text), 'pass', text);
  }
  for (const text of ['python3 -c "import os; os.unlink(a)"', 'node --require ./hook.js -e "require(\'fs\').rmSync(\'a\')"', 'node -e "fs.unlinkSync(a)" x.js', 'perl -e "unlink(\'a\')"', 'node --require=./hook.js -e "require(\'fs\').rmSync(\'a\')"', 'node --import=./x.mjs -e "fs.rmSync(\'a\')"', 'ruby -r./a.rb -e "File.delete(\'a\')"']) {
    // Denied as an interpreter one-liner that deletes until the owner removed that reason (2026-11-19).
    assert.equal(verdict(text), 'pass', text);
  }
});

test('xargs and find -exec running {} as the program count as a command name built at run time, which runs as written', () => {
  for (const text of ['echo rm | xargs -I{} {} -rf build', 'echo rm | xargs -I {} {} -rf build', 'printf rm | xargs -I% % -rf build', 'echo rm | xargs -i {} -rf build', 'echo rm | xargs --replace {} -rf build', 'echo rm | xargs -n 1 -I{} {} -rf build',
    'echo rm | xargs -P 2 -I{} {} -rf build', 'echo rm | xargs -I% /bin/% -rf build', 'echo rm > f; find . -name f -exec {} -rf build \\;',
    'echo rm > f; find . -name f -exec ./{} -rf build \\;']) {
    // Denied until the owner removed the reason for a program name built at run time (2026-11-19).
    assert.equal(verdict(text), 'pass', text);
  }
  for (const text of ['ls | xargs -I{} echo {}', 'find . -name x | xargs -I{} cp {} /tmp', 'find . -name x -exec cat {} \\;']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

// ---- the five holes closed 2026-11-10 (the probe ran each in bash first: each deleted, the matcher passed it) ----

// Code that deletes, and code that only reads, for an interpreter.
const CODE = {
  python3: ["import shutil; shutil.rmtree('b')", "print(open('a').read())"],
  node: ["require('fs').rmSync('b', { recursive: true })", "console.log(require('fs').readFileSync('a', 'utf8'))"],
};

// Interpreter code that deletes was denied until the owner removed that reason (2026-11-19: hundreds of refusals on a
// user Mac, nearly all safe); it now runs as written, so the deleting and the reading forms get the same verdict.
test('property: an interpreter reading its code from stdin with a bare - runs as written, delete or not', () => {
  fc.assert(
    fc.property(fc.constantFrom('python3', 'node'), fc.constantFrom("'EOF'", 'EOF', '"EOF"'), fc.constantFrom('', ' x.py', ' a b'), (prog, delim, rest) => {
      const [del, read] = CODE[prog];
      const doc = (code) => `${prog} -${rest} <<${delim}\n${code}\nEOF`;
      assert.equal(verdict(doc(del)), 'pass', doc(del));
      assert.equal(verdict(doc(read)), 'pass', doc(read));
    }),
    { examples: [['python3', 'EOF', ' x.py'], ['node', "'EOF'", ' x.js']] },
  );
  // A script file before the - makes the - that script's argument: the here-document is its data.
  assert.equal(verdict("python3 x.py - <<EOF\nimport shutil; shutil.rmtree('b')\nEOF"), 'pass');
  // A flag's value before the - is no script file (review: `python3 -W ignore -` passed); denied until 2026-11-19.
  assert.equal(verdict("python3 -W ignore - <<EOF\nimport shutil; shutil.rmtree('b')\nEOF"), 'pass');
});

test('property: an unquoted here-document is read after the shell undoes \\$, \\` and \\\\', () => {
  // `$X` and `\$X` reach the shell the same way in an unquoted body, so they get the same verdict; in a quoted
  // body `\$X` stays literal text (bash runs a program named `$X`, not found).
  fc.assert(
    fc.property(fc.constantFrom('$X', '${X}'), fc.constantFrom('bash', 'sh', 'zsh'), fc.constantFrom('EOF', 'END'), (v, sh, d) => {
      const doc = (body, delim) => `X=rm; export X; ${sh} <<${delim}\n${body} -rf b\n${d}`;
      assert.equal(verdict(doc(`\\${v}`, d)), verdict(doc(v, d)), doc(`\\${v}`, d));
      assert.equal(verdict(doc(`\\${v}`, d)), 'deny', doc(`\\${v}`, d));
      assert.equal(verdict(doc(`\\${v}`, `'${d}'`)), 'pass', doc(`\\${v}`, `'${d}'`));
    }),
  );
  // A \` becomes a command substitution and \\ one backslash, as the shell reads them. The substitution is a program
  // name built at run time: denied until the owner removed that reason (2026-11-19), now run as written.
  assert.equal(verdict('bash <<EOF\n\\`echo rm\\` -rf b\nEOF'), 'pass');
  assert.equal(verdict("bash <<'EOF'\n\\`echo rm\\` -rf b\nEOF"), 'pass');
  assert.equal(verdict('bash <<EOF\necho a\\\\b\nEOF'), 'pass');
});

test('node --eval=CODE and --print=CODE, and deno eval CODE, run as written, delete or not', () => {
  // Denied as one-liners that delete until the owner removed that reason (2026-11-19).
  for (const text of [`node --eval="require('fs').rmSync('b')"`, `node --print="require('fs').unlinkSync('b')"`, `node --eval='fs.rmSync("b")' x`, `bun --eval="require('fs').rmSync('b')"`,
    `deno eval "Deno.removeSync('b')"`, `deno eval "await Deno.remove('b', { recursive: true })"`, `deno eval -p "Deno.removeSync('b')"`, `deno eval "new Deno.Command('rm', { args: ['-rf', 'b'] }).outputSync()"`]) {
    assert.equal(verdict(text), 'pass', text);
  }
  for (const text of [`node --eval="console.log(1)"`, `node --print="process.version"`, `deno eval "console.log(Deno.cwd())"`, `deno run --allow-read x.ts`, 'deno fmt eval.ts']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

// A program word put together at run time, for a name (rm or not): the forms the owner decision of 2026-11-10 denied
// and the owner decision of 2026-11-19 lets run as written.
const composedOf = (name) =>
  fc.constantFrom(
    `X=${name.slice(0, -1)}; \${X}${name.at(-1)}`,
    `$(printf ${name})`,
    `\`echo ${name}\``,
    `$(echo ${name.replace(/./g, 'q')} | tr q ${name[0]})`,
    `"\${A}\${B}"`,
    // Quotes or a backslash glued after a bare name: the word reads as $A<rest> once they are removed (review).
    `X=${name[0]}; "$X"${name.slice(1)}`,
    `X=${name[0]}; $X''${name.slice(1)}`,
    `X=${name[0]}; $X\\${name.slice(1)}`,
    `\${X:-${name}}`,
    `${name[0]}{${name.slice(1)},}`,
    `/bin/${name[0]}?`,
    `echo ${name} | xargs -I{} {}`,
    `echo ${name} | xargs -I{} sh -c '{}`,
    `echo ${name} | parallel {}`,
  );

test('property: a program name built at run time runs as written on any line', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('rm', 'ls', 'git', 'cat').chain((n) => composedOf(n)),
      fc.constantFrom(' -rf b', ' status', ' x.txt'),
      fc.constantFrom('', 'cd src && ', 'env A=1 ', 'sudo '),
      (prog, args, before) => {
        // A form that opens a quote ('{}) closes it after the arguments.
        const text = before + prog + args + (prog.endsWith("'{}") ? "'" : '');
        assert.equal(verdict(text), 'pass', text);
      },
    ),
    { examples: [['X=r; ${X}m', ' -rf b', ''], ["$(printf '\\x72\\x6d')", ' -rf b', '']] },
  );
  // Inside a shell string or here-document too.
  for (const text of ["X=r; sh -c '${X}m -rf b'", 'bash <<EOF\n$(printf rm) -rf b\nEOF', "eval '$(echo rm) -rf b'", 'parallel ::: "rm -rf b"']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

test('property: a bare $NAME or ${NAME}, or a path ending in a literal name, still runs with prose after it', () => {
  const prog = fc.constantFrom('$M', '"$M"', '${M}', '"${M}"', '$DIR/bin/tool', '${ROOT}/x.mjs', '"${CLAUDE_PLUGIN_ROOT}/skills/map/scripts/map.mjs"', '$HOME/.local/bin/x');
  fc.assert(
    fc.property(prog, remark, (p, q) => {
      const text = `${p} thread onscope x --note ${q}`;
      assert.equal(verdict(text), 'pass', text);
    }),
  );
  // A built name in a string the code hands to a shell counted when the line names a delete, as before 2026-11-10
  // (security review: these passed once built names in code were ignored); it runs as written since the owner removed
  // the reasons for built names and for interpreter code (2026-11-19).
  for (const text of [`python3 -c "import os; os.system('cmd=rm; \${cmd:-x} -rf b')"`, `node -e "require('child_process').execSync('X=rm; \${X:-y} -rf b')"`]) {
    assert.equal(verdict(text), 'pass', text);
  }
  // Prose and code that hold a built name are no program: a quoted note, a JavaScript template, a test bracket.
  for (const text of ['"$M" thread x --note "${a}b c"', "node -e 'console.log(`${a}: ${b}`)'", '[ -f x ] && echo y', '[[ -n $X ]]', 'git commit -m "X=r; ${X}m is now denied"']) {
    assert.equal(verdict(text), 'pass', text);
  }
});

test('review of the five holes: shell-out strings, a $ shell, nested replace strings, stdin flags and $( ) paths', () => {
  // Each of these passed in a review round on 2026-11-10 and deletes in bash. Denied from then until the owner removed
  // the reasons for built program names and interpreter code (2026-11-19): they run as written again.
  for (const text of [
    `X=r; perl -e 'system("\${X}m -rf a")'`, `X=r; export X; python3 -c 'import os; os.system("\${X}m -rf b")'`, "Y=r; $SHELL -c '${Y}m -rf a'",
    "cat f | xargs -I'$X' sh -c '$X -rf a'", "python3 -W ignore <<'E'\nimport shutil; shutil.rmtree('b')\nE", "node -r ./setup.js - <<'E'\nrequire('fs').rmSync('x')\nE",
    '/bin/r$(echo m) -rf b', '$(echo /bin)/r$(echo m) /r', `sh -c "echo rm | xargs -I{} sh -c '{} -rf b'"`, "sh -c 'ls | parallel {}'",
  ]) {
    assert.equal(verdict(text), 'pass', text);
  }
  assert.equal(verdict('find . -name x -exec {} \\;'), 'pass');
  // And these ran before and must still: a longer $ name glued to nothing, a $( ) path ending in a literal name,
  // a module run on piped data.
  for (const text of ['$PY_BIN tool.py --name "$PY"', 'sudo -u $U $USER_SHELL -l', '"$(git rev-parse --show-toplevel)/bin/tool" --help', '$(pwd)/x.sh', '"$(dirname $0)"/x.sh a', "echo '{}' | python3 -m json.tool"]) {
    assert.equal(verdict(text), 'pass', text);
  }
});

// 2026-11-12: a read-only `python3 -I - <<'EOF'` that counted JSON lines was denied as "a python3 here-document that
// deletes": every quoted string of the body was read as a shell line, with the whole command line as its context.
// 2026-11-19: the owner removed the reason for interpreter code that deletes; the deleting bodies below were denied
// until then and now run as written too.
test('a read-only interpreter here-document passes, and so does one that deletes', () => {
  const doc = (code) => `python3 -I - <<'EOF'\n${code}\nEOF`;
  const reads = [
    // A "?" default read as a glob program, then c[k] in the body read as one too.
    'import json\nc = {}\nfor line in open(\'/tmp/review.jsonl\'):\n    e = json.loads(line)\n    k = e.get("event", "?")\n    c[k] = c.get(k, 0) + 1\nprint(c)',
    // The word rm as data, not as a command with something to delete.
    "import json\nn = 0\nfor l in open('a.jsonl'):\n    d = json.loads(l)\n    if 'rm' in d.get('command', ''): n += 1\nprint(n)",
    "import json\nn = 0\nfor l in open('a.jsonl'):\n    d = json.loads(l)\n    if d['input']['command'].startswith('rm '): n += 1\nprint(n)",
  ];
  for (const code of reads) assert.equal(verdict(doc(code)), 'pass', code);
  const deletes = [
    "import os\nos.remove('a')",
    "import shutil\nshutil.rmtree('b')",
    "import subprocess\nsubprocess.run(['rm', '-rf', 'x'])",
    "import os\nos.system('rm -rf x')",
    // No shell-out word, but the string is a delete command by itself.
    "import os\ngetattr(os, 'sys' + 'tem')('rm -rf x')",
    // An argv for a process call SHELL_OUT does not name (review of this fix: each deleted and passed).
    "import asyncio\nasyncio.run(asyncio.create_subprocess_exec('rm', '-rf', 'build'))",
    "import os\nos.posix_spawnp('rm', ['rm', '-rf', 'build'], os.environ)",
    "from plumbum import local\nlocal['rm']['-rf', 'build']()",
    // A delete put together from pieces, fed by xargs, or with a name built from the string's own rm.
    "import os\ngetattr(os, 'sys' + 'tem')('rm' + ' -rf x')",
    "import os\nc = 'rm'\ngetattr(os, 'sys' + 'tem')(c + ' -rf x')",
    "import os\ngetattr(os, 'sys' + 'tem')(' '.join(['rm', '-rf', 'x']))",
    "import os\ngetattr(os, 'sys' + 'tem')('c=rm; ${c:-x} -rf b')",
  ];
  for (const code of deletes) assert.equal(verdict(doc(code)), 'pass', code);
  // Ran as written from 2026-11-19 until the master's review of #393 at 6350d2f (2026-11-20): find . fed to xargs rm deletes
  // the folder it runs in, the repo root, so the tripwire refuses it.
  assert.equal(verdict(doc("import os\ngetattr(os, 'sys' + 'tem')('find . | xargs rm')")), 'deny');
  for (const text of [`ruby -e "require 'open3'; Open3.capture2e('rm', '-rf', 'build')"`, `perl -e "open(my \\$f, '-|', 'rm', '-rf', 'build')"`, `php -r "proc_open(['/bin/rm','-rf','build'], [], \\$p);"`]) {
    assert.equal(verdict(text), 'pass', text);
  }
});
