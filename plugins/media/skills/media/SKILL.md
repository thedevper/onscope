---
name: media
description: Make images and short videos through provider APIs (Google Gemini - Nano Banana images, Gemini Omni Flash video) as durable jobs - estimate, ask the owner, submit, poll, fetch, review on a contact sheet - with a money gate that refuses any paid call the owner did not approve or that passes the budget cap. Every generation costs money. Use to generate, render or create an image, picture, illustration, thumbnail, video or clip; สร้างภาพ, เจนรูป, ทำวิดีโอ, สร้างคลิป.
---

# media

Every generation is a paid API call. The script is `${CLAUDE_PLUGIN_ROOT}/scripts/gen.mjs`, run from the repo the media is for; every command prints one JSON object (exit 0 ok, 2 usage, 3 no key, 4 refused by the money gate). Prices, model ids and their sources are in the plugin's [README](../../README.md).

## The flow

1. **Plan the batch.** One batch per piece of work, named in lowercase with dashes (`hero-shots`). One job: flags (`--kind image|video --prompt "…"`, image `--aspect 16:9 --size 1K|2K|4K`, video `--seconds 3-15 --resolution 360p|720p|1080p|4k --aspect 16:9|9:16`). Several: a spec file, `{"batch": "hero-shots", "jobs": [{"kind": "image", "prompt": "…", "params": {"aspectRatio": "16:9", "imageSize": "2K"}}]}`. Start cheap: 1K images, 360p or 720p and short clips for drafts.
2. **Estimate.** `node gen.mjs submit --spec shots.json --worker <your worker name> --dry-run`. It sends nothing and needs no key. It prints each job's estimate, the total `estUsd`, `needUsd` (the estimate x 1.5, the "up to" the yes is asked for), your budget left, and `ask`: the owner's question, word for word.
3. **Ask.** Put the `ask` line in your thread's `waiting_on_owner` exactly as printed (it names the batch, its hash and the USD; one yes covers the whole batch). Change nothing in the batch after asking: a changed prompt or parameter is a new hash and needs a new yes. Wait for the owner's press, then run `worker.mjs --approved <you> <id>` and go on only on `APPROVED`.
4. **Submit.** The same command without `--dry-run`, with `--approval <id>`. `gen.mjs` reads the owner's recorded answer itself: it refuses (exit 4, with the reason and the question to ask) when there is no allow by the owner for your worker and that id within the hour, when the approved question names another batch or less money than its "up to", when the approval's money is spent, or when the batch would pass your cap. A refusal is final for that run: ask again, never work around it. Images come back at once; videos run in the background.
5. **Poll.** `node gen.mjs status --batch <name> --wait 600` polls running jobs until they are ready (or the wait ends). Every job is a line in `~/media-assets/<repo>/jobs.jsonl`, so after a restart `status <job id>` carries on where it stopped; the same submit run again sends only jobs never sent.
6. **Fetch.** `node gen.mjs fetch --batch <name>` saves each file as `~/media-assets/<repo>/<job id>.<ext>` (outside git; `--assets` or `MEDIA_ASSETS_DIR` moves it) and adds it to `media/manifest.json` in the repo: prompt, model, parameters, cost, sha256 and the approval id. Commit the manifest, never the files.
7. **Review.** `node gen.mjs sheet --batch <name>` writes an HTML contact sheet next to the files; give its path to the owner. Look at each output yourself (Read the image) before saying it is good.
8. **Report the cost.** `node gen.mjs cost --batch <name>` against the approved estimate.

## Keys and budget

- The Gemini key comes from `GEMINI_API_KEY`, else the macOS Keychain item `onscope-media-gemini` (`security add-generic-password -s onscope-media-gemini -a media -w`, which prompts for it). It goes in the `x-goog-api-key` header only. If it is missing (exit 3), tell the owner the one line printed; never ask for the key in chat.
- The cap is `~/.claude/onscope/media/budget.json` (onscope's data folder, not the assets folder): `{"defaultUsd": 5, "workers": {"<worker>": 10}}` (default $5 per worker). It counts each job's actual cost when the reply gives usage, else its estimate, and holds a job still running or submitting at its estimate x 1.5, over every repo and assets folder. A batch stops before any job unless what is left of the approved USD and of the cap each covers that job's estimate x 1.5; the rest needs a new yes. A job the provider refused with a 4xx is sent again once, then is failed for good; a 408 or 429 (try later) and a 401 (the key) are not counted against the job. Raising the cap is the owner's decision.
- Spend made outside `gen.mjs` (the provider console, another tool) is not counted here: the provider's own budget alert covers that.
