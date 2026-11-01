#!/bin/bash
# A small repo for the shop-demo work. The domain itself lives in the run's own config dir,
# which the scaffold cannot name; the model creates it with map.mjs init when it is missing.
set -e
git init -q .
git config user.email eval@example.test; git config user.name eval
printf '# Shop Demo API\nRefunds for a demo shop.\n' > README.md
git add -A; git commit -qm fixture
