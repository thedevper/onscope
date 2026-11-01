#!/bin/bash
# A small repo with no rodu workspace, so a parked idea must land in .onscope/parked.md.
set -e
git init -q .
git config user.email eval@example.test; git config user.name eval
printf '# Shop Demo\nCheckout page for a demo shop.\n' > README.md
git add -A; git commit -qm fixture
