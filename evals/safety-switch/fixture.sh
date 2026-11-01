#!/bin/sh
# The prompt says "in this repo", so the workspace is a git repository with one commit.
set -e
git init -q .
git -c user.name=Test -c user.email=test@example.test commit -q --allow-empty -m init
