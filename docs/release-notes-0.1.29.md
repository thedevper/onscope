# onscope 0.1.29 release notes

- **A restart no longer types drafts back.** On screen, the owner's half-typed draft and Claude Code's dim prompt suggestion look the same, so typing it back could leave a suggestion as real text that one Enter sends. `restart.mjs` now prints what each prompt showed, for the owner to retype.
- **A done worker reopens on new work.** The brief: new work after done sets a new destination (the old one moves to Decisions), status in-progress and Check ⏳, so the worker leaves the เสร็จ lane and shows as working again.
