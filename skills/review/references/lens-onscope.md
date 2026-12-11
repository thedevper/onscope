# Lens questions: onscope's sessions, workers and master

Read by the review lens when the diff touches onscope's own machinery: sessions, workers, the master, panes, threads, briefs, inboxes, the messages a session receives, prompt builders, the plugin's install, or its docs and credits. Each item is logged under the lens named first.

- **real-data-assumption:** the real samples, read only: transcripts under `<config>/projects/`; `ps -axo pid,ppid,command`; `claude agents --json`; `cmux --json list-panels`; `<config>/onscope/pane-events.jsonl`; thread files under `<config>/onscope/domains/*/threads/`; `<config>/onscope/workers.json`; `which`; `git ls-remote --tags`.
- **real-data-assumption:** a parser of the messages a session receives runs on the real ones from its transcript: task notifications, prose that starts with a choice, a `<words>:` line that is no label, the master's relayed approval (`[อนุมัติ] question → pick`).
- **real-data-assumption:** a file inside an installed package or plugin may be absent in another version: read it in the installed one and keep a fallback.
- **real-data-assumption:** a stub of a real tool (shellcheck on a zsh-shebang script) rejects what the real one rejects, or that path is `unchecked`.
- **destination:** text another skill or script reads (a reason's ending such as `cannot apply:`, a prefix, a stop word): tick what each reader does with the new text.
- **destination:** a builder that joins pieces other PRs added (a prompt's rule blocks, a tab's config) is read at the rebased head: each piece merged since still reaches every path the change reroutes.
- **destination:** a link to another part's ids (a requirement, a spec item) uses that id's exact form.
- **destination:** an edit to status lines in files another role owns (QA's bug files) is others' work; a missing piece in another owner's file is still a finding, since the master can move that file to this worker.
- **test-hygiene:** mixed input in one thread (several gates and review items together) is checked for order, counts and done.
- **standing-questions:** a dedupe key's time suffix is not recomputed after midnight; the set it holds survives pruning, a re-ask and a newer answer that reached only some of its items.
- **standing-questions:** shared state here is other workers' files and registry entries; a run's own file (a `server.json`, a pid file) is cleaned up.
- **standing-questions:** a job at a day's boundary runs in the right session and day.
- **truthful-report:** a claim in research and reference docs that needs a source cites one; a credit that says "quoted" is re-read once the text became a paraphrase; a comment on a backstop says which path reaches it, or that none does today.
