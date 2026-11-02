# onscope 0.1.17 release notes

- **Approvals are answered in the worker's session.** Claude Code labels a message sent across sessions as a peer's, so a worker rightly refused "push เลย" sent from the pane. A worker now marks an approval (money, push, production, a permanent delete) as `[อนุมัติ] question [a | b]`; the pane shows its choices and one button, ไปอนุมัติใน session, and sends nothing. Other questions are still answered from the pane.
- **Buttons look like the Mix design:** a rounded frame, the first choice filled in amber, choices side by side; อื่นๆ and เปิด session are plain links.
- **A hairline between requests and questions** in the รอคุณ box.

Workers started before 0.1.17 keep their old brief: tell them to mark approvals, or answer approvals in their session.
