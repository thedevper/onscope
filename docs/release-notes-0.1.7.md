# onscope 0.1.7 release notes

- **master:** the master starts in `bypassPermissions` (owner decision; auto mode asked too often). Workers are unchanged ([#8](https://github.com/thedevper/onscope/pull/8)).
- **rm-trash:** a shell given a script file (`x | bash script.sh`) passes; a shell here-document is denied only when its text deletes ([#8](https://github.com/thedevper/onscope/pull/8)).

After upgrading, run `worker.mjs --master-settings` again and restart the master and any open sessions.
