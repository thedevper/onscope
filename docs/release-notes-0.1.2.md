# onscope 0.1.2 release notes

- **master:** `worker.mjs --master-settings --open` starts the master for the owner (a new cmux workspace inside cmux, else a new Terminal window on macOS); the owner no longer types the start line ([#3](https://github.com/thedevper/onscope/pull/3)).
- **master:** under cmux, the recorded `claude` is the real binary, not cmux's per-window shim, which vanished with its window and started workers through cmux's wrapper ([#3](https://github.com/thedevper/onscope/pull/3)).

After upgrading, run `--master-settings` again so the master records the real `claude`, and restart any running master.

Known issue: the git-clone install commands printed by `recommend.mjs command` are refused by the `rm-trash` mod, and some ordinary commands get a false `safety.mjs set` refusal ([#1](https://github.com/thedevper/onscope/issues/1)).
