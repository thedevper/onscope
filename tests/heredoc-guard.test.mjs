// A here-document whose body opens another with the same delimiter is refused: the shell ends the outer one at the
// inner one's end and runs the rest of the body as commands. The guard runs through its real hooks.json entry.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { collisions, openers } from '../scripts/heredoc-guard.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith('/heredoc-guard.mjs')));

function guard(command) {
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const input = JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command, description: 'x' } });
  const r = spawnSync(entry.command, args, { env: { PATH: process.env.PATH, HOME: tempDir() }, input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

// The shape that once ran a sample's rm -rf: samples written with <<'EOF', one sample itself a <<'EOF' here-document.
// Made-up paths; nothing here runs.
const SAMPLES = [
  "cd /tmp/example && cat > samples.txt <<'EOF'",
  'touch "$PWD"',
  '%%',
  "python3 - <<'EOF'",
  'print(1)',
  'EOF',
  '%%',
  "python3 - <<'EOF'",
  'import os',
  'os.system("rm -rf /tmp/example/x")',
  'EOF',
  'EOF',
  'node check.mjs samples.txt',
].join('\n');

test('openers: quoted, bare, <<- and two on one line; never the here-string <<<', () => {
  assert.deepEqual(openers("cat <<'EOF'"), [{ word: 'EOF', strip: false }]);
  assert.deepEqual(openers('cat <<"END"'), [{ word: 'END', strip: false }]);
  assert.deepEqual(openers('cat <<-  X1'), [{ word: 'X1', strip: true }]);
  assert.deepEqual(openers('cat <<\\EOF'), [{ word: 'EOF', strip: false }]);
  assert.deepEqual(openers('paste - - <<A <<B').map((o) => o.word), ['A', 'B']);
  assert.deepEqual(openers('cat <<< EOF; cat <<<"$x"'), []);
});

test('collisions: the same delimiter opened inside a body is found; data and other delimiters are not', () => {
  assert.deepEqual(collisions(SAMPLES), ['EOF']);
  assert.deepEqual(collisions('cat <<-EOF\n\tcat <<-EOF\n\tEOF\n\techo after\n\tEOF'), ['EOF'], '<<- reads the terminator without its tabs');
  assert.deepEqual(collisions('cat > f <<EOF\nhello\nEOF\necho done'), []);
  assert.deepEqual(collisions("cat > f <<'OUTER'\npython3 - <<'EOF'\nx\nEOF\nOUTER"), [], 'a different outer delimiter is safe');
  assert.deepEqual(collisions('cat <<EOF\na\nEOF\ncat <<EOF\nb\nEOF'), [], 'two here-documents one after the other');
  assert.deepEqual(collisions('paste - - <<A <<B\nx\nA\ny\nB'), [], 'two bodies in order');
  assert.deepEqual(collisions('echo "<<EOF is a here-document"'), [], 'an opener with no body after it');
});

// A false opener before the real here-document once stayed queued with no end, so the collision after it was missed.
test('collisions: an opener in a comment, quotes or arithmetic opens nothing and masks no later collision', () => {
  const inner = "cat > /tmp/example/s.txt <<'EOF'\npython3 - <<'EOF'\nprint(1)\nEOF\necho after\nEOF";
  for (const decoy of ['x=$((1 << 2))','# see <<END', "echo '<<END'", 'echo "a <<END b"', 'echo \\<<END', "echo $'a\\'b <<END'", 'echo ${x#<<}', 'echo $[1<<2]', 'x=${y:-<<}', '((y = 1 << 3))']) {
    assert.deepEqual(collisions(`${decoy}\n${inner}`), ['EOF'], decoy);
    // On the same line a comment holds the rest of the line, so only the others come back.
    if (!decoy.startsWith('#')) assert.deepEqual(collisions(`${decoy}; ${inner}`), ['EOF'], `${decoy} on the same line`);
  }
  // A here-document inside a command substitution is real, also inside double quotes (git commit -m "$(cat <<'EOF' …)").
  const sub = "python3 - <<'EOF'\nprint(1)\nEOF\necho after\nEOF\n";
  assert.deepEqual(collisions(`git commit -m "$(cat <<'EOF'\n${sub})"`), ['EOF'], 'in "$( )"');
  assert.deepEqual(collisions(`x=$(cat <<'EOF'\n${sub})`), ['EOF'], 'in $( )');
  assert.deepEqual(collisions(`x=\`cat <<'EOF'\n${sub}\``), ['EOF'], 'in backquotes');
  assert.deepEqual(collisions(`x="$(echo 1 # <<END\n)"\n${inner}`), ['EOF'], 'a comment inside "$( )"');
  assert.deepEqual(collisions('cat <<EOF\nthe EOF line ends this and <<< EOF is a here-string\nEOF'), [], 'the word in prose');
  assert.deepEqual(collisions("cat <<'EOF'\nwrite EOF on its own line to end it\nEOF\necho done"), [], 'the word in prose');
  // #837: a same-word <<EOF in a comment, or quotes, before a real one, with a single end line, ends nothing early.
  assert.deepEqual(collisions('echo ${#x} # <<EOF\ncat <<EOF\nok\nEOF'), [], 'a comment before a real opener');
  assert.deepEqual(collisions('# see <<EOF\ncat > /tmp/example/f <<EOF\nx\nEOF\nnode /tmp/example/f'), [], 'a comment line before it');
  assert.deepEqual(collisions("echo 'write <<EOF'\ncat > /tmp/example/f <<EOF\nx\nEOF"), [], 'a quoted mention before it');
});

// Gemini, round 1: the delimiter is the whole shell word with its quotes removed, as the shell reads it.
test('openers and collisions read the delimiter as one shell word', () => {
  assert.deepEqual(openers('cat <<EOF:1'), [{ word: 'EOF:1', strip: false }]);
  assert.deepEqual(openers("cat <<E'O'F"), [{ word: 'EOF', strip: false }]);
  assert.deepEqual(openers('cat <<"E"OF; x'), [{ word: 'EOF', strip: false }]);
  assert.deepEqual(collisions("cat <<E'O'F\npython3 - <<EOF\nx\nEOF\nEOF"), ['EOF'], 'E\'O\'F is EOF');
  assert.deepEqual(collisions('cat <<EOF:1\npython3 - <<EOF\nx\nEOF\nEOF:1'), [], 'EOF:1 is not EOF');
  assert.deepEqual(collisions('cat <<EOF:1\npython3 - <<EOF:1\nx\nEOF:1\nEOF:1'), ['EOF:1']);
  assert.deepEqual(openers("cat <<$'EOF'"), [{ word: 'EOF', strip: false }], "$'EOF' ends at an EOF line");
  assert.deepEqual(openers(String.raw`cat <<"E\\OF" <<"A\"B"`).map((o) => o.word), [String.raw`E\OF`, 'A"B'], 'a backslash escape in "…"');
  // Gemini: a << in quotes before the real opener must not swallow it, on the outer line or a body line.
  assert.deepEqual(collisions("X=\"<<\" cat > f <<'EOF'\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  assert.deepEqual(collisions("cat > f <<'EOF'\necho \"<<\" && python3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  // A false document that ends at a line equal to its word inside the real body.
  assert.deepEqual(collisions('((y = 1 << 1))\ncat > f <<EOF\npython3 - <<EOF\n1\nEOF\necho after\nEOF'), ['EOF']);
  assert.deepEqual(collisions('(( (a + b) << 1 ))\ncat > f <<EOF\npython3 - <<EOF\n1\nEOF\necho after\nEOF'), ['EOF'], 'nested');
  assert.deepEqual(collisions('x=$[a[0] << 1]\ncat > f <<EOF\npython3 - <<EOF\n1\nEOF\necho after\nEOF'), ['EOF'], 'nested');
  // Gemini, round 4: no trigger list, so multi-line arithmetic, a subscript, a nested ${…} or an earlier word line hide nothing.
  for (const d of ['((\n y = 1 << 1 ))', 'a[1 << 1 ]=x', 'x=${a:-${b}<<1 }', 'x=$[\n1 << 1]', 'echo 1\nx=${y#<<1}'])
    assert.deepEqual(collisions(`${d}\ncat > f <<EOF\npython3 - <<EOF\n1\nEOF\necho after\nEOF`), ['EOF'], d);
  // Gemini, round 5: two openers on a line; the second body starts after the first one's end, past an EOF line in it.
  assert.deepEqual(collisions("cat > a <<'OUTER' && cat > b <<'EOF'\nEOF\nOUTER\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  assert.deepEqual(collisions("x=$((1<<1)); cat > a <<'OUTER' && cat > b <<'EOF'\nEOF\nOUTER\npython3 - <<'EOF'\n1\nEOF\nEOF"), ['EOF'], 'a false opener first');
  // Gemini, round 7: the second opener on a backslash-continued line; the bodies start after the joined line.
  assert.deepEqual(collisions("cat > a <<'OUTER' \\\n&& cat > b <<'EOF'\nEOF\nOUTER\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  assert.deepEqual(collisions("cat > f <<'EOF'\nx \\\nEOF\necho done"), [], 'a backslash in a body ends nothing early');
  // Gemini, round 8: a continued line read joined would break a terminator inside the first body (x \ then OUTER).
  assert.deepEqual(collisions("cat > a <<'OUTER' \\\n&& cat > b <<'EOF'\nEOF\nx \\\nOUTER\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  // Gemini, round 9: a body starts after the whole continued line, so its last line ends nothing and a second
  // same-word opener in the run has its own body.
  assert.deepEqual(collisions("cat > f <<'EOF' \\\nEOF\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  assert.deepEqual(collisions('cat <<EOF \\\n&& cat <<EOF\na\nEOF\nb\nEOF'), [], 'two same-word bodies in order');
  // Gemini, round 10: an even run of backslashes ends the line; it continues nothing.
  assert.deepEqual(collisions("cat > f <<'EOF' && echo \\\\\npython3 - <<'EOF'\nx\nEOF\necho after\nEOF"), ['EOF']);
  // zsh ends <<$"EOF" at a $EOF line (bash and sh at EOF), so both words count.
  assert.deepEqual(openers('cat <<$"EOF"'), [{ word: 'EOF', alt: '$EOF', strip: false }]);
  assert.deepEqual(collisions("cat > f <<$\"EOF\"\npython3 - <<'$EOF'\nx\n$EOF\necho after\n$EOF"), ['$EOF']);
  assert.deepEqual(collisions('cat > f <<$"EOF"\ntext = <<~EOF\n$EOF\necho after\n$EOF'), ['$EOF'], 'only the outer reads $EOF');
  assert.deepEqual(collisions("cat > f <<$'EOF'\npython3 - <<EOF\nx\nEOF\necho after\nEOF"), ['EOF']);
});

test('collisions: a << with no end line opens nothing; an early end is found however the line that caused it looks', () => {
  // master round 2: same-word << in code with no outer here-document and no end line is no collision.
  assert.deepEqual(collisions("python3 -c '\na = 1 << 2\nb = 3 << 2\nprint(a, b)\n'"), [], 'shifts in a python3 -c string');
  assert.deepEqual(collisions('x=$((n << 4))\ny=$((m << 4))\necho $x $y'), [], 'shifts in shell arithmetic');
  assert.deepEqual(collisions('x=$((n << 2))\necho 2\n2'), [], 'a << with no end line names no word, even with a later bare line');
  // An inner opener glued to other characters: the bare end line still closes the outer early.
  const md = 'cat > /tmp/example/notes.md <<EOF\nUse `cat <<EOF` to open one:\nEOF\necho after\nEOF';
  assert.deepEqual(collisions(md), ['EOF'], 'an opener in backquotes');
  assert.deepEqual(collisions('cat > /tmp/example/a.rb <<EOF\ntext = <<~EOF\n  hi\nEOF\necho after\nEOF'), ['EOF'], "Ruby's <<~EOF");
  assert.deepEqual(collisions('cat > /tmp/example/a.md <<EOF\nend the body with a line EOF:\nEOF\necho after\nEOF'), ['EOF'], 'the word in prose then on its own line');
  // Still fine: one here-document after another, and a different word ending later.
  assert.deepEqual(collisions('cat <<EOF\na\nEOF\necho between\ncat <<EOF\nb\nEOF'), [], 'two documents with a command between');
  assert.deepEqual(collisions('cat <<A\nEOF\nA\necho EOF'), [], 'a word that never opened a document');
  // A same-word opener inside a body that has an end line, even when a later document takes the outer's last end line.
  assert.deepEqual(collisions('cat > f <<EOF\npython3 - <<EOF\nx\nEOF\nrm x\ncat <<EOF\nEOF'), ['EOF'], 'balanced end lines');
  assert.deepEqual(collisions('cat > f <<-EOF\n\tpython3 - <<-EOF\n\tx\n\tEOF\nrm x\ncat <<-EOF\n\tEOF'), ['EOF'], 'balanced <<- end lines');
  assert.deepEqual(collisions('cat > f <<EOF\nx=$((1 << 2)); python3 - <<EOF\n1\nEOF\nrm x\ncat <<EOF\nEOF'), ['EOF'], 'the inner opener second on its line');
  // Code review: the outer end line written with a blank the shell does not take still shows the early end.
  assert.deepEqual(collisions("cat > s.txt <<'EOF'\npython3 - <<'EOF'\nprint(1)\nEOF\nrm -rf /tmp/example/x\nEOF "), ['EOF'], 'an outer end line with a trailing space');
  assert.deepEqual(collisions("cat > s.txt <<'EOF'\npython3 - <<'EOF'\nprint(1)\nEOF\nrm -rf /tmp/example/x\n  EOF"), ['EOF'], 'an indented outer end line without <<-');
  // #837: a body line that only shows a same-word opener (a sample, a JS string) with a single end line ends nothing
  // early, nor with a command after it; most of the measured false refusals had this shape.
  assert.deepEqual(collisions("cat > /tmp/example/f <<'EOF'\ncat <<EOF\nEOF"), [], 'a bare opener in the body');
  assert.deepEqual(collisions("cat > /tmp/example/f <<'EOF'\nrun: cat <<EOF hello\nEOF\nnode /tmp/example/f"), [], 'a one-line sample in the body');
  assert.deepEqual(collisions("cat > /tmp/example/f.js <<'EOF'\nconst s = `cat <<EOF`;\nEOF"), [], 'a JS string in the body');
  // Gemini on round 2: a false << earlier on the same line moves no body; alt words count inside a body; a later
  // here-document's body with another word is skipped.
  assert.deepEqual(collisions("x=$((1 << 2)); cat > f <<'EOF'\ntext = <<~EOF\nEOF\necho after\nEOF\n2"), ['EOF'], 'a false << first');
  assert.deepEqual(collisions("cat > f <<'$EOF'\ncat <<$\"EOF\"\n$EOF\nx\ncat <<'$EOF'\n$EOF"), ['$EOF'], 'an inner $"EOF"');
  assert.deepEqual(collisions("cat > a <<'EOF'\nhi\nEOF\ncat > b <<'OUTER'\nEOF\nOUTER"), [], 'the word inside a later OUTER body');
  // Gemini on 6ced5c2: a later command line continued by a backslash is one line, its bodies skipped.
  assert.deepEqual(collisions('cat <<EOF\na\nEOF\ncat <<EOF \\\n&& cat <<EOF\nb\nEOF\nc\nEOF'), [], 'a later continued line');
  assert.deepEqual(collisions('cat <<EOF\na\nEOF\necho x \\\nEOF'), [], 'a later line continued onto the word');
});

test('the hook refuses the colliding line with a reason that names the fix, and passes the rest', () => {
  const d = guard(SAMPLES);
  assert.equal(d.permissionDecision, 'deny');
  assert.match(d.permissionDecisionReason, /ends early: a line inside its body equals its delimiter EOF/);
  assert.match(d.permissionDecisionReason, /Write tool/);
  assert.equal(guard("cat > f <<'OUTER'\npython3 - <<'EOF'\nx\nEOF\nOUTER"), null);
  assert.equal(guard('cat <<EOF\nhi\nEOF'), null);
  assert.equal(guard('ls -la'), null, 'a line without << never starts node');
  // Hook input that spells < as < holds no literal <<, yet is the same command once parsed.
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  const input = JSON.stringify({ tool_input: { command: SAMPLES } }).replaceAll('<', '\\u003c');
  const r = spawnSync(entry.command, args, { env: { PATH: process.env.PATH, HOME: tempDir() }, input, encoding: 'utf8' });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny', 'escaped as \\u003c');
});

// The review of #1272: a body that shows a whole document (its opener in backquotes, its text, its end line) ends the outer
// one there, and the text after it runs, so an opener in closed backquotes counts like any other.
test('collisions: a shown document whose opener is in backquotes still ends the outer one early', () => {
  const V = '/tmp/example/build';
  const shown = (a, b) => `cat > notes.md <<'EOF'\n${a}\nport=1\nEOF\nrm -rf ${V}\n${b}\nEOF`;
  for (const [a, b] of [
    ['Write the config with `cat <<EOF > app.conf` followed by:', 'A second file works the same: `cat <<EOF > b.conf`.'],
    ['Use `cat <<-EOF` here:', 'and `cat <<-EOF` there'],
    ['const s = `cat <<EOF`;', 'const t = `cat <<EOF`;'],
    ['printf "\\`"; python3 - <<EOF; echo "\\`"', 'cat <<EOF'],
    ['it`s here: python3 - <<EOF `b`', 'cat <<EOF'],
  ]) assert.deepEqual(collisions(shown(a, b)), ['EOF'], a);
});
