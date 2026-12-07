# media

A Claude Code plugin that lets a normal Claude session make images and short videos through provider APIs, as durable jobs behind a money gate. The first provider is the Google Gemini API (API key). Every generation costs money, so nothing is sent without the owner's recorded yes for the batch and its estimated USD, and a batch stops before the job that would take its real cost past that yes or the worker's budget cap.

## What it does

| Part | How |
|---|---|
| `scripts/gen.mjs` | `submit` (with `--dry-run` for the estimate), `status` (polls running jobs, `--wait`), `fetch` (saves files, writes the manifest), `cost` (spend against the cap), `sheet` (an HTML contact sheet). Node's standard library only. |
| Jobs | One JSON line per change in `~/media-assets/<repo>/jobs.jsonl`: prompt, model, parameters, estimated and actual cost, state, provider id, output file. A job survives a restart and is polled or fetched by id; a submit run again sends only the jobs never sent. A job is written as `submitting` before its call, so a crash mid-call is never resent silently. |
| Money gate | `submit` sends only with `--approval <id>` whose record, in onscope's approvals record, is the owner's allow for this worker of the exact question `--dry-run` printed (batch name, a hash of every prompt and parameter, the USD as "est. $E, up to $N"), under an hour old, for at least the "up to" figure: the estimate x 1.5. The money side lives in onscope's data folder (`~/.claude/onscope/media/`), never under the assets root, so no `--assets` or `MEDIA_ASSETS_DIR` moves it: a spend ledger (`spend.jsonl`, every job sent, by worker and approval), the cap (`budget.json`, `{"defaultUsd": 5, "workers": {"<worker>": 10}}`, default $5) and one lock per worker (`locks/<worker>.lock`, holding its pid, so one paid submit per worker runs at a time). A job the ledger holds is never sent again from any repo or assets folder. Before every job, not only once per batch, the submit checks what the jobs before it really cost (by the reply's usage, else the estimate; a job still running holds its estimate x 1.5): it stops, the rest unsent and named, unless what is left of the approved USD and of the worker's cap each covers the next job's estimate x 1.5 (the headroom: an actual cost by usage can pass the estimate, and a job once sent cannot be stopped). `status` and `fetch` write a cost they learn to the ledger too, making the money folder again if it is gone. A ledger with a line that does not parse or a cost that is not a number, or a `budget.json` whose `workers` is not an object, stops every paid submit (exit 1, naming the file) until the owner repairs it; a dry run still reads. An empty `MEDIA_ASSETS_DIR` is refused. A provider call that does not answer in 10 minutes (`MEDIA_HTTP_TIMEOUT_MS`) ends the run. A stopped batch or a failed download exits 1. A job the provider refused with a 4xx (taken as nothing billed) is sent again once by a later submit; a second 4xx makes it failed for good, named in the stop line and the plan, so a provider that does bill a 4xx costs at most two calls per job. A 408 or 429 (try later) and a 401 (the key, named in the stop line) are not counted against the job. The ledger line is written before the job store's, so a ledger that cannot be written leaves the job to be polled again. Any other recorded job is never sent again. |
| Key | `GEMINI_API_KEY`, else the macOS Keychain item `onscope-media-gemini`. Sent only in the `x-goog-api-key` header to the provider's own origin (a redirect to another host, such as a download's storage host, goes without it); refused in a URL query; replaced by `[key]` in anything printed or written. |
| Outputs | `~/media-assets/<repo>/<job id>.<ext>` (settable with `--assets` or `MEDIA_ASSETS_DIR`; a folder inside the git repo is refused). `media/manifest.json` in the repo lists each output's prompt, model, parameters, cost, sha256 and approval id: commit it, not the files. |
| Adapters | `scripts/adapters/`: one file per provider behind one interface (`index.mjs` documents it). Gemini only for now; ElevenLabs, Higgsfield and editing are later. |

## Gemini API facts used (read 2026-12-05)

Sources: [image generation](https://aistudio.google.com/docs/image-generation), [Omni (video)](https://aistudio.google.com/docs/omni), [video](https://aistudio.google.com/docs/video), [models](https://aistudio.google.com/docs/models), [pricing](https://aistudio.google.com/docs/pricing), [deprecations](https://aistudio.google.com/docs/deprecations), [changelog](https://aistudio.google.com/docs/changelog). The `ai.google.dev/gemini-api/docs` pages now redirect there. Prices change: check the pricing page before trusting the figures below, and edit `PRICES` in `scripts/adapters/gemini.mjs` when they move.

- **Endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/interactions` (the Interactions API; the image and Omni pages document no `generateContent` or `predictLongRunning` form for these models), header `x-goog-api-key`, images with `Api-Revision: 2026-05-20`.
- **Image:** `gemini-nano-banana-2.1` (Nano Banana, GA 2026-10-06). Body `{"model", "input": [{"type": "text", "text"}], "response_format": {"type": "image", "mime_type", "aspect_ratio", "image_size": "1K|2K|4K"}}`; the image is base64 `data` in a `type: "image"` block of a `type: "model_output"` step in `steps[]`. Price (standard tier, $30 per 1M output tokens): 1K $0.0336, 2K $0.0504, 4K $0.113 per image.
- **Video:** `gemini-omni-1.2-flash` (Gemini Omni Flash, GA 2026-11-05; Veo 3.1 preview on the Gemini API shut down 2026-10-22, and Veo is now on Vertex only). Body `{"model", "input": "<prompt>", "response_format": {"type": "video", "aspect_ratio": "16:9|9:16", "resolution": "360p|720p|1080p|4k", "duration": "3s".."15s"}}`, audio always on. Price ($12 per 1M output tokens): about 360p $0.023, 720p $0.07, 1080p $0.104, 4k $0.209 per second.
- **Async:** gen.mjs sends video with `background: true, store: true` and polls `GET /v1beta/interactions/{id}` until `status` is `completed` (or `failed` / `cancelled`); the video is inline base64 `data` or a `uri` (a Files API file, downloaded through `/v1beta/files/{id}:download?alt=media`).
- **Not confirmed from a doc example (needs one live, owner-approved check):** the `background` flow and its `status` values (the Omni page mentions `background` without a full example); a `usage.total_output_tokens` field in the reply (when absent, the actual cost recorded is the estimate); the key header on `:download` (the Omni page's examples put the key in the URL, which gen.mjs never does); that a request the API refuses with a 4xx is not billed (gen.mjs assumes so, records such a job as costing nothing and sends it again once, on the next submit); whether 1.5x the estimate is enough headroom for an actual cost by usage.

No test or development run of this plugin made a real paid call: every test uses a fake API on 127.0.0.1.

## Estimates

Each job's estimate is the price above, rounded up to the cent (a 1K image counts $0.04), so the estimate the owner approves is never under the list price.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install media@onscope
```

Node 20 or later. A paid `submit` needs onscope installed too: the gate reads the owner's answer from onscope's approvals record, and without it every paid submit is refused. `--dry-run`, `status`, `fetch`, `cost` and `sheet` work alone.

## Use

Say to Claude:
- "Make three 16:9 hero images for the landing page, draft quality"
- "Make a 5-second 720p clip of waves at dusk"
- "What has the media worker spent so far?"

## With onscope

An onscope master starts a media worker with `--role media`: [onscope-role.json](onscope-role.json) gives its brief the rules in [onscope-role.md](onscope-role.md) and review questions. The worker's `[อนุมัติ]` question is the line `submit --dry-run` prints; the owner answers it in the master pane.

## What the gate does not stop

It stops a paid call through `gen.mjs` the owner did not approve or that passes the cap, and the key reaching output, logs, git or a URL. It does not stop:
- spend made elsewhere (the provider console's budget alert does that);
- a key the owner pastes somewhere else;
- same-user code that writes a forged line into onscope's approvals record, or edits the spend ledger or `budget.json` (onscope documents its data folder as no boundary against a steered worker);
- a key a provider itself puts in a redirect's query (gen.mjs never puts one there, and drops its header on any other origin);
- a job whose actual cost passes 1.5x its estimate: it is sent while its estimate x 1.5 fits, and its overrun past the yes or the cap is spent; the batch stops after it;
- a provider that bills a 4xx refusal: such a job is sent at most twice, and the ledger counts both calls as $0;
- a cost `status` or `fetch` learns when the config dir is not an absolute path (no ledger then; no paid submit runs there either).

## Files

- `scripts/gen.mjs`: the CLI. `scripts/lib/`: the job store, the approval check, the key, the HTTP call. `scripts/adapters/`: the providers.
- `skills/media/SKILL.md`: the flow for the worker.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.
- [CREDITS.md](CREDITS.md).

## License

MIT.
