# onscope 0.1.11 release notes

- **master:** a master session now knows it is the master. At start it gets `rules/master.md` and the repos registered for workers: every change to a registered repo goes to a worker, whatever its size; a target that is not a registered repo is named and offered for registration ([#14](https://github.com/thedevper/onscope/pull/14)).
- **master pane:** keeps its header, quota and Sessions when nothing is waiting.
- **workers:** keep their thread's Next line current on every step; the pane shows it as ถัดไป.

After upgrading, restart the master (no need to rerun `--master-settings`).
