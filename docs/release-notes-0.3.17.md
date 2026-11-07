# onscope 0.3.17 release notes

**A question the owner already saw keeps its place.** Every `--waiting` write used to give the whole open
question set one new stamp, so rewriting the set after an answer made an unchanged question look new. The
map now keeps one stamp per question. This release also adds the undo of a folder bind, a refusal message
that states the real limits, and a `park --thread` that writes only the card.
**One behaviour change:** the map (#111). The worker brief and the rules wording did not change, so running
workers need no rebrief. Restart the master once after updating so its pane runs 0.3.17.

PRs in this release: #111.

## What you will notice
- **Per-question waiting stamps (#111).** `map.mjs thread … --waiting` writes a new field,
  `waiting_stamps`, one stamp per question in order. A question kept word for word keeps its stamp; a new,
  reworded or re-asked one gets this write's. A thread written by an older version gives its questions its
  `waiting_at`. `waiting_at` still moves on every write, so the pane, which reads only `waiting_at` today,
  behaves as before (a card covers the pane reading the new field).
- **The refusal states the limits (#111).** A `--waiting` question without choices is refused with the
  real limits: a question at most 200 characters, each choice at most 60, the choices at the end in
  `[a | b]`.
- **`map.mjs unbind <domain> --folder <path>` (#111).** The undo of a folder bind. It matches by real path,
  so a folder that was deleted can still be unbound; a folder that is not bound is refused and nothing is
  written.
- **`park --thread` keeps to the card (#111).** `--title`, `--status`, `--waiting`, `--nodes` and the other
  thread edits are no longer passed on to the thread write; park says it dropped them.
- **The map skill says which flags may repeat (#111),** and names `unbind` as the undo of `bind`.

## Card board
- Synced in #111: three cards closed as done in earlier releases, three map cards done here, four added
  (skills never fire in golden runs, golden variance, the branch rule as a constant with a test, the pane
  and `docs/formats.md` reading `waiting_stamps`).

## Evals
- **Not yet measured for #111:** no golden case covers the map; #111 is checked by its unit tests (five new
  map tests fail on the map.mjs before #111 and pass now).
- The golden results for 0.3.16 were not ready when this release was cut and are not in it.

## Known gaps, parked
- **Budget B7 still warns:** script lines 5,247 of 5,000 (5,212 in 0.3.16; #111 added 35), mods TSX
  unchanged at 3,686 of 2,600. Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no
  rule wording changed. B1 and B3-B6 pass.
- `docs/formats.md` does not describe `waiting_stamps` yet, and the pane does not read it (parked).
