# onscope 0.1.20 release notes

- **Every answer is typed in the worker's own session.** Claude Code labels a message sent across sessions as a peer's, so workers refused or second-guessed answers the pane sent that way. Now a pressed choice switches cmux to the worker, types the choice in its prompt box and presses Enter. The worker takes it as the owner's own message. This covers approvals (`[อนุมัติ]`) too, by the owner's decision. If the worker's prompt holds a draft, nothing is sent: the choice is copied and the toast says so.
- **อื่นๆ** now switches to the worker so the owner can type there.
- The pane sends nothing across sessions any more (`$.session.send` is gone).
