# onscope 0.1.5 release notes

- **master:** `master-settings.json` turns the sandbox off by name (`sandbox.enabled: false`). Under cmux, which merges `--settings` onto its earlier copy, 0.1.4 still kept the old sandbox on ([#6](https://github.com/thedevper/onscope/pull/6)).

After upgrading, run `worker.mjs --master-settings` again and restart the master.
