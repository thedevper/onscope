# onscope 0.1.22 release notes

- **Every open question of a worker shows at once.** `waiting_on_owner` holds several questions (one `--waiting` each, joined by ` ;; `), and each one gets its own choices in the pane. With several open, the typed answer names its question: `question → choice`.
- **Workers never leave a question only in the chat.** The brief says that before a turn ends, everything waiting on the owner goes into `waiting_on_owner`: merging the PR, Q1…Qn in a plan, proposals, facts to remember.
- **Idle workers are listed.** A worker with no question, no request and an idle or done state shows under the รอคุณ box with its check, its Next and a เปิด session button.
- **A fixed master name.** The master starts with `--name onscope-master`, so workers reach it after a restart too.
- **Fix:** a question saying "PR #1" was cut at `#1`, because it was read as a YAML comment.
