# onscope 0.1.4 release notes

- **master:** the master runs without a sandbox (owner decision). It can run git, `gh`, every `map.mjs` command and deletes to the Trash. The approval queue is guarded by the nonce layer only. Workers keep their sandbox ([#5](https://github.com/thedevper/onscope/pull/5)).

After upgrading, run `worker.mjs --master-settings` again and restart the master.
