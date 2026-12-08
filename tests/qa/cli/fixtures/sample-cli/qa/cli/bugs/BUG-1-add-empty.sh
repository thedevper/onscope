# qa: BUG-1 AC1.2 add with no text is refused and saves nothing
set -u
$QA_CLI add >out.txt 2>err.txt
code=$?
echo QA-CHECK
[ "$code" = 2 ] && grep -q usage err.txt && [ ! -s "$XDG_DATA_HOME/notes/notes.txt" ]
