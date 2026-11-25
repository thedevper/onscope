# Guard inputs

Read when the diff adds or changes a check, guard, matcher, regex, filter, allowlist or exception (lens 5, `guards`). Run every class that fits what it reads and list each input with its result in `Runs:`; a class not run is named `unchecked`.

Mark each bypass `inside` or `outside` the destination's `Threat model:` line and judge it as lens 5's **Threat model** rule says (#658): outside is a documented limit, never a must-fix. Judge each input by how it would arise, not by its heading: a command defined at run time often needs a steered worker, while a name set earlier or indirection can come from a copied snippet too.

## Every guard
- The plain bad case, and the read-only look-alike that must pass.
- Multi-line: its own line after another command, a backslash-continued line, an expression left open at the line end, a string joined to the next line.
- Wrapped: after `&&` or `;`, inside `sh -c '…'`, inside `while`/`for`/`if`/`{ }`.
- Quoted, option first (`git -C x push`), empty, too short or cut off.
- A name that extends the matched one (`Dockerfile.dockerignore`, `Dockerfile.md`), a separator inside quotes, a list in its block form (YAML `- item` lines), a flagged word inside a quoted literal (a UI label, "slow 3G"), and inside a comment or a string.
- For a CLI: a flag with no value and an unknown argument, each refused.
- A fix that closes one bypass: rerun every case the guard denied before the change (a `while read S; do $S -rf *; done` denied before a rewrite ran after it), then try the sibling forms of the reported input, not only the input itself.

## A guard that reads a shell command
- Expansions that trim or replace (`${X%suffix}`, `${X//a/b}`).
- A name set earlier on the line or several commands before, for the program (`X=rm; …; $X -rf`) or the target (`T=/; rm -rf $T/*`); a program named at run time (`$(which rm)`, `$SHELL -c`, a built shell's `-c` string after `--` or an option word).
- A shell fed its script by a pipe or stdin (`curl … | sh`, `printf … | sh`, `sh < <(…)`), by process substitution as a file (`bash <(…)`), a file, a here-document or a here-string.
- Another language's code doing the same thing (`shutil.rmtree('/')`, `os.system('rm -rf ~')`, `find . -delete`).
- Every spelling of the target: the repo root by its literal path, `$PWD`, `$(pwd)`, `git rev-parse --show-toplevel`, `getcwd`, `process.cwd()`, `__dirname`; home by `~`, `$HOME`, `Dir.home`, `getent passwd`, `eval echo ~`; `.`, `*` or `.??*` after `cd ~` or `cd /`; the cwd alone, since a session starts in the repo root.
- An exempted program or form (a `tr -d` exemption) holds only where none of these makes or reaches it: indirection (`${!v}`, `declare -n`, `local -n`, `typeset -n`); a command defined at run time (`eval`, `source`, `.`, a copied `declare -f` function, also inside `bash -c "$(…)"`); another program by the same name found through `PATH=`, `env PATH=` or `hash -p`; a wrapper's inner command (`env -S'sh -c …'`); the guarded text printed into a pipe (`set -x`, `2>&1`, `|&`).
- A backslash before the word (`\git`, `\rm`) and the word inside a path (a repo under a folder named for it, `rm` of a hooks folder): a rewrite leaves the first whole and must not trip on the second.
- A word list the guard matches (a list of delete calls): each word the change adds elsewhere (`remove_dir`, `remove_tree`) joins that list, with a case per word.
- Refuse what it cannot parse (a name from `$( )`, a script from a file); a guard that leaked in two review rounds in a row without that rule is a design finding, not one more spelling.
- The look-alikes that must still run: `grep -r`, `cp -r`, `rsync -r`, `npm` with no `cd` to a hard target.

## An exception or leniency rule (a test-file rule, a SQL or language fallback)
- Case: `Tests/Config.cs`, `TESTS/`.
- Every path segment, not only the last: `tests/config/prod.js`, setup, config, seed and settings modules under `tests/`.
- File kinds named or placed like tests that are not tests: YAML, JSON, `.tfvars`, CI workflows, deploy scripts, a name merely containing `test`.
- A real test whose name holds a word the rule denies, which must still get the exception.
- The trigger word inside a comment or a string, and at a line start in any file.
- Each string form of the language after the operator: single, double and backtick quotes, `E'…'`, dollar quotes, `CONCAT(…)`, a later assignment on the same line, a long digit or mixed token; the JS, Python and Ruby `||`/`or` fallbacks; a whole lowercase password.

## A match on identity or text
- An id or name matched as a substring anywhere in the text (a question about another worker that names this one) is a finding: match the exact field.
- A process found by its base name (any `worker.mjs`, a worktree copy, `./worker.mjs`) is a finding: match the full path.
- Output cut by `head` or `tail` counted as the whole list.
- A reworded text compared after normalising: case outside code spans and after an unclosed backtick, Unicode spaces (U+FEFF, no-break space) collapsed into a plain space by `\s`.

## A heuristic over another language's code
- Every spelling of the bad case there (no way back: a `down` that only raises, `reverse_code=None`, a raw-SQL `change`, `remove_column` without its type).
