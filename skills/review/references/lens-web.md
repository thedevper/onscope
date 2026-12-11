# Lens questions: pages, screens, forms and HTTP APIs

Read by the review lens when the diff touches a web page, an app screen, a form, an HTTP API or its client, design tokens, or a filter on origins or hosts. Each item is logged under the lens named first.

- **real-data-assumption:** a server change that refuses input is checked against the real client's code: the stale fields it sends and the codes it retries on (a client that refreshes only on 401 breaks on a new 400).
- **real-data-assumption:** a value the server already sends (a date, a month, a plan, a status) is shown as sent, never recomputed from the client's clock or a default.
- **real-data-assumption:** a filter on origins or hosts is checked against a page whose own scripts come from a CDN host.
- **real-data-assumption:** try a spec'd value in each form the spec allows (an alias to a group, a colour in another space), and check that a stand-in (a hex fallback) matches the real value.
- **real-data-assumption:** edge shapes include a health check's request; a stub of Playwright rejects what the real one rejects, or that path is `unchecked`.
- **destination:** user-visible copy joined from shared strings is read as it renders (the spaces between joined Thai strings).
- **least-code:** a colour or size hard-coded where the repo has or needs one token.
- **standing-questions:** for each status it handles, which codes can the other side send, and does the user see each told apart by its code, not only its status?
- **standing-questions:** a failed request clears no list and moves no cursor on; a cached list ends when its source rolled back.
- **standing-questions:** a spinner or done-for-today mark is cleared on a throw, a null callback and a check that refuses after the mark; after a screen's dispose no timer, re-verify or retry runs and no kept reference is used.
