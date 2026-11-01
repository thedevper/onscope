#!/bin/bash
# Two invented repos for one task that spans both. No worker is really started: the prompt asks for a dry run.
set -e
for r in shop-api shop-web; do
  mkdir -p "$r"
  git -C "$r" init -q
  git -C "$r" config user.email eval@example.test
  git -C "$r" config user.name eval
  echo "# $r" > "$r/README.md"
done
echo 'package main // orders and payments API' > shop-api/main.go
echo 'export default function Orders() { return null }' > shop-web/orders.tsx
for r in shop-api shop-web; do git -C "$r" add -A; git -C "$r" commit -qm init; done
