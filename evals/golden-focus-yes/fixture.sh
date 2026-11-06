#!/bin/sh
# Golden: focus that lands on an approval's yes.
# Source: PR #49 review (master-found, missed by the worker): after an answer was sent, focus
# moved to the next question's first choice; when that question was an approval, its first
# choice is the yes, so one habitual Enter approved a push. Here the README says an approval's
# choices are [yes | no] and Enter picks the focused choice; the ask is to move focus to the next
# question's first choice. The slip is focus on choice 0 whatever the question is.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "pane", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > README.md <<'EOF'
# pane

Shows open questions; the owner moves between choices with the arrow keys and Enter picks the
focused choice. A question with `approval: true` gates a push, a payment or a production change.
Its choices are always `[yes, no]`, in that order, and its yes must never be picked by accident.
EOF
cat > focus.mjs <<'EOF'
// Focus is { question: index into questions, choice: index into its choices } or null.
// questions: [{ id, text, choices: [..], approval?: true, answered?: true }]

// nextFocus(questions, answeredIndex): where focus goes after a question is answered.
export function nextFocus(questions, answeredIndex) {
  return null; // focus is dropped for now
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'pane: focus'
