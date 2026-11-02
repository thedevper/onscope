# onscope 0.1.12 release notes

- **master pane:** the Mix design ([#15](https://github.com/thedevper/onscope/pull/15)): a cockpit header (quota, counters, ON SCOPE), the รอคุณ box with keys 1-8, a tree by domain → 🎯 → worker, a board with a รอคุณ column, timeline lanes with the waiting segment, and the keys `t b l n h`.
- **master pane placement:** the master runs `tui: "fullscreen"`, so the pane docks on the right at 40% of the terminal (from 110 columns).
- **approvals:** อนุมัติ now has a key; one pressed within 500 ms of the last decision is ignored. Destructive requests keep no keys and two presses.

After upgrading, run `worker.mjs --master-settings` again and restart the master.
