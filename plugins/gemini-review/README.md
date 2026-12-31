# gemini-review

An optional plugin for [onscope](../../README.md). It gets a second-opinion code review of a diff from Google Gemini
through Google's official Antigravity CLI, `agy`, in headless mode (`agy -p`). The diff goes in the prompt. agy's own
rules deny it every action: writes, commands, reads, URLs and MCP. The plugin checks afterwards that agy's empty temp
workspace is still empty. agy keeps its own state in `~/.gemini`, and a write anywhere outside the workspace cannot be
seen by the plugin (see below for what is enforced by whom, and what was measured). Findings come back as `file:line`
plus a claim, for the calling session to verify. Measured with agy 1.5.17 on macOS.

onscope does not depend on this plugin. When it is not installed, or is turned off for a repo, onscope behaves exactly
as without it. It adds no hooks and edits none of onscope's files.

## What is sent to Google, and when

Installing the plugin is the yes. Once it is installed it is on in every repo, and every onscope review that runs
reviewers (depth 1 and 2) sends its diff to Google; nothing has to be turned on per repo. To keep one repo out, say
"turn off Gemini review here": Claude runs `scripts/gemini-review.mjs off`, which sets `onscope.geminiReview=false` in
that clone's local git config (`git config --local`, never committed, shared by the clone's worktrees). `on` removes
that opt-out, and `status` shows it. git reads the value as a boolean, so `no`, `off` and `0` are an opt-out too, and a
value git cannot read as one counts as off; only the value read last counts, so a bad value in one scope does not
hide a later one. The check reads every scope git reads (system, global, the clone's local
config, a worktree's own config, `include.path` files, and a value given for one command with `git -c` or the
`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>` variables; the last value wins), so `git config --global
onscope.geminiReview false` turns it off in every repo, and a local `true` turns one repo back on under it: `on` removes
the clone's own opt-out and, when a global or system false still holds, sets that local `true`. When a scope read after
the local one (a worktree's config, `-c` or the variables) still says otherwise, `on` and `off` exit 1 naming it.
In a repo git refuses to read (dubious ownership) `status` says off. Outside a git repo it shows the switch `ask` uses
there (#1150): the global and system value, on when unset; `run` still refuses there. git skips a `~/.gitconfig`
it cannot read (a folder, no read permission) without an error, so a global false in it does not hold. A new clone of a
repo is on again until it is turned off there, and a submodule is its own repo, with its own setting. To send nothing
anywhere, uninstall the plugin.

In a repo where it is on, each review sends:

- the diff under review, whole, in the prompt between tags named afresh for each run (`<diff-` and 16 random hex
  digits`>`), so no line of the diff can close them: a commit range (`base...head`), or the working tree against a
  commit plus every untracked file that `.gitignore` does not ignore (an untracked nested repo is skipped and named in
  the output; an untracked link, to a file or a folder, is sent as a link: its target path, not what it leads to).
  Removed and context lines are part of a diff, so they are sent too. Renames and copies are detected (`-M -C`), so a
  renamed file sends only what changed, and both names are checked. A block of 4 or more lines (80 or more characters
  that are not white space) removed in one place and added unchanged in another, in the same order, is sent as one
  `~` note on each side (`~ 30 line(s) added here, moved unchanged from <file> (left out)`), with the hunk around it
  cut into hunks whose `@@` headers keep every line number true, so a file split costs almost nothing. Gemini does
  not see the moved lines in their new place: a block moved into another function or scope, where its names bind to
  something else, is not reviewed there. Lockfiles
  (`package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `bun.lockb`, `Cargo.lock`,
  `go.sum`, `poetry.lock`, `uv.lock`, `Pipfile.lock`, `Gemfile.lock`, `composer.lock`, `pubspec.lock`, `Podfile.lock`,
  `packages.lock.json`) and minified or map files (`*.min.js`, `*.min.css`, `*.map`) are not sent and are named in
  the output's `left_out`;
- a fixed review prompt and the JSON schema of the answer;
- whatever agy itself sends with a request (your account, the model and its own metadata).

Before anything is sent, every line of the diff is scanned for what looks like a secret, and the run is refused (exit
2, naming the file, the kind, the file's line from the hunk header and, for a key set to a value, the key, never the
value: `a password or token value in src/app.ts:42 (key apiToken)`) on a hit:

- by file name, as git lists the diff's files (a renamed file's old name too), in any case (`.ENV`, `key.PEM`) and
  with a backup suffix taken off first (`.bak`, `.backup`, `.old`, `.orig`, `.save`, `.swp`, `~`), whatever the
  file holds: `.env` and `.env.*` (not `.env.example`, `.env.sample` or `.env.template`), `.envrc`, `*.env`, an SSH
  private key (`id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`, each also with a `_…` suffix such as `id_rsa_work`, never
  a `.pub`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `secrets.yml`, `secrets.yaml`, `.netrc`,
  `.pgpass`, `.htpasswd`, `.git-credentials`, `.pypirc`, `.npmrc`, `credentials.json`, `service-account*.json`,
  `kubeconfig` and `kubeconfig.*`, `.aws/credentials`, `.kube/config`, `.docker/config.json`, `*.env.local`,
  `*.tfvars`, `*.tfvars.json` and `terraform.tfstate` (its `.backup` too);
- by content: a private key block (PGP included), a GitHub (`ghp_`, `github_pat_`), `sk-` (with a digit in it),
  Stripe (`sk_live_`, `rk_live_`), AWS (`AKIA`, `ASIA`, a line setting the secret access key), Slack (`xox…`) or
  Google (`AIza…`) key or token, a JWT, an npm token (`npm_` and 36 characters anywhere; any value the `_authToken` key is set to after
  its `=`, however it is quoted, escaped or bracketed; or the key, a space and a run of 16 letters, digits, `_` or `-` holding a digit,
  as `npm config set …:_authToken <token>` writes it. No value: the line's end; a quote or backtick then the line's end, or then
  spaces and the line's end, a quote, or a word of letters and `-` then a space or the line's end; a `${…}`, `$VAR`, `${{ … }}` or
  `<…>` placeholder (each run up to 200 characters, `<…>` up to 80) not run on into a letter, digit, `_` or `-`;
  `process.env.<NAME>`; and, after a space, a word of letters and `-` (up to 201) then a space, which is prose such as
  `set _authToken= in .npmrc`), an
  `Authorization: Bearer` value of 16 or more characters, a password in a URL (a user and a password before the host's `@`; a user
  holding `#` or `?`, or one that starts with `[` (an IPv6 host), is no user; after a host such as `localhost`, an IP or a dotted name,
  a port followed by `#` or `?` is a fragment or query, not a password, when what follows the `#` or `?` is empty or holds `=` or `&`,
  or what follows the `@` is no dotted name, as in `localhost:1#@…` and `example.com:3000?u=a@b`, so a dotted user such as
  `john.doe:1234#x@db.corp.lan` still counts; not a password that starts with `$`, `%`, `*`, `{` or `<`, such as a `${…}`, `<…>`
  or `***` placeholder; and not one for a placeholder host, which the world cannot reach or which is kept for examples:
  `localhost`, `127.x.x.x`, `0.0.0.0`, `[::1]`, `example.com`, `example.org`, `example.net` and their subdomains, and names
  under `.test`, `.example`, `.invalid` and `.localhost`; a host list such as `mongodb://…@h1:27017,h2:27017/x` passes only when
  every host in it is one), and a key that names a secret set to a value, after `=` or `:` (code, JSON, YAML,
  `.env`, `export`). The key is split into parts at `_`, `.`, `-` and a case change. A quoted value of 8 or more
  characters counts when any part is `password`, `passwd`, `pwd`, `secret`, `token`, `credential` or `apikey` (plural
  or with digits, such as `password1`), or the key holds `private_key` or `api_key`, or the key ends in such a word:
  `password_value`, `tokenString`, `SECRET_KEY_BASE`, `mytoken` count. An unquoted value counts only when the key
  ends in the word or in `pass`, or in it and a last part `key` (`db_password`, `DB_PASS`, `MYSQL_PWD`, `SECRET_KEY`,
  `--api-token`; not `token_url` or `password_min_length`), and the value is 8 or more characters, not all digits and holds a character no code name
  has, such as a digit or a `-`, so code such as `token = readToken(cfg)` passes. Only a value that is wholly a
  `${…}`, `$VAR`, `<…>`, `{{…}}` or `%…%` reference is skipped: one that merely starts with `$`, such as a bcrypt
  hash, counts. A value that is a regex source (a backslash escape such as `\$` or `\w`, a bracketed class, and no run of
  20 letters and digits, which a random token has) is no value. Nor, for a key set to a value on any path, is an obvious
  placeholder (#980), by an allowlist: one character repeated (`********`), or a value of ASCII letters, `-` and `_`
  then at most a number of 4 digits, whose words (split at `-`, `_` and case changes) all come from a short list,
  one of them a marker (`test`, `fake`, `example`, `dummy`, `placeholder`, `sample`, `changeme`, `redacted`, `your`,
  `xxx`) and the rest from `my`, `here`, `goes`, `api`, `key`, `token`, `secret`, `password`, `pass`, `value`,
  `client`, `access`, `auth`, `id`. So `apiKey: 'test-key'`, `'your-api-key-here'` and
  `'fake-api-key-123'` pass; any other word beside a marker (`test-xioaaogy…`, `whsec_test_…`), a dot, a symbol or a
  letter outside ASCII counts. A provider's prefix counts though the value says test (`sk_test_…`); the other shapes
  above (a bearer token, the npm `_authToken` key, the AWS secret key line) do not read placeholders.
  Four more quoted values are none, when the value ends there: at the line's end, a separator, a closing mark, a comment,
  `as const` before one of these, or a tag's next attribute with a quoted value (`type="…"`, read on its own), never a `+` or a second string on that line. One is a UI
  label in a script other than Latin (#1414, `forgotPassword: "ลืมรหัสผ่าน"`), made of letters and marks alone (and
  zero-width joiners and spaces), in a source code file or a JSON, ARB or YAML file under a folder such as `locales`,
  `i18n`, `lang`, `translations` or `messages`; not in a config, settings, environments, deploy, infra or CI folder (but Rails'
  YAML files in the repo's own `config/locales/` are fine), nor in a file named for config, settings, an environment, deploy,
  secrets, credentials, production or staging (`settings.py`, `dbConfig.ts`, `env.ts`, `config.prod.js`). The second is one plain word of 2 to 20 letters, lower case after its first letter,
  and a colon under a key whose last part is `prefix` (#1424, `tokenPrefix = "example:"`), on any path. The third is a request header's name (#1453,
  `TOKEN_HEADER = 'X-Example-Token'`) under a key ending in `header` or `header_name` in any case style: words joined by `-`, or
  `Authorization` alone, on any path; capitalised words pass there too. The last is a label of two or more lowercase words
  joined by `_` or `-` with no digit and one word of 4 letters or more (#1453, `guestToken = "guest_user_token"`), under any
  key, only in the files that may hold a UI label above, so never in a config or deploy file. A word is 2 to 15 letters whose
  every pair of neighbours is found in English words, and a provider's prefix still counts. That refuses most random letters,
  not all: of 1000 random labels cut into 4 and 3 letters 106 pass, 4-4 67, 4-4-4 18, 8-8 2; of 1000 header names cut 2-2-2-2, 119.

  In a test file of source code (a file with a code extension such as `.js`, `.ts`, `.py`, `.go` or `.rb`, in a folder
  named `test`, `tests`, `__tests__`, `spec`, `specs`, `fixtures`, `__fixtures__`, `testdata`, `test-data` or `__mocks__`,
  or named `*.test.*`, `*.spec.*`, `*_test.*`, `*-test.*`, `*_spec.*`, `*-spec.*` or `test_*.py`; never a YAML, JSON,
  properties, Terraform, shell or env file, one under a config, deploy, Helm, Kubernetes, infra or CI folder such as
  `.github/`, or one named for production or staging; `live` only as the name's last part, so `live-reload.test.js` is a
  test file), and, for a renamed file, whose old name was one too, the generic
  shapes pass: a key set to a value, the `_authToken` key and the AWS secret access key line, whose values have no shape
  of their own, so a made-up one there was refused before. A provider's shape is refused in a test file too: a key
  block, `ghp_`, `sk-`, `AKIA`, `xox…`, `AIza…`, a JWT, `npm_`, a bearer token; 40 characters of base64 after a key
  whose name holds `secret`, however it is spelled (`secretAccessKey`, `AWS_SECRET_KEY`, `aws.secretKey`) and the value
  wrapped (quotes, escaped quotes, backticks, `"""`, `$'…'`, parentheses, or on the next line after a backslash), except 40 of hex under a key that names a SHA after `secret`
  (`secretCommit`, `secret_sha`: a git SHA); a
  value starting with a provider's prefix (`glpat-`, `GOCSPX-`, `xapp-`, `sk_test_`, `SG.`, `hf_`, `dop_v1_`, `pypi-`,
  `shpat_` and others) set to a key that names a secret; and a password in a URL for a host that is no placeholder.
  The refusal names the kind of shape that matched (never the value), and
  the run log keeps it, so false refusals can be counted. Every repeat in these patterns is capped (a key of 81 characters, a value of 500), so one long line is
  scanned in linear time; a longer key or value is not matched.

The scan knows only these shapes: it is a net, not a guarantee. It stops a real secret of a known shape from going to
Google; nothing stops one with no known shape, so what goes out is still the user's own review. Known misses, so a
review of such a diff is sent: a password in a URL for a placeholder host (`localhost`, `example.com`); any value of a
generic shape with no provider prefix in a test file of source code; a secret made only of the placeholder words
(`MyTestPass1`, `api-test-key`: a value of vocabulary words passes by design); a quoted password made only of
lowercase words joined by `_` or `-` with no digit in a code or locale file (`"correct-horse-battery"`, #1453), or of
hyphened words, capitalised too, under a key ending in `header`; in a URL with no user, a password holding a raw double quote
(a real URL writes it `%22`), one that is a name in `[…]`, or `password`, `passwd`, `pass`, `secret` or `changeme` before a
host name with no dot; a quoted value that reads as a regex source;
an all-letter unquoted value (`DB_PASSWORD=changemeplease`); a quoted password typed wholly in letters of a non-Latin
script, in a code or locale file (it reads as a label); a string joined by a `+` on the line after such a label or
prefix; in a source code file, an unquoted value that reads a
member through a `.name` step, every name made of letters, `_` and `$` alone (`url.password!`, `data?.token`,
`res.data[0].token`: an expression, not a literal; a name with a digit still counts), outside a string and with no
comment mark before or after it on its line, and with no provider prefix; a fetch
`credentials` option set to `omit`, `same-origin` or `include` (#1216); an unquoted value holding `#`, `(` or another stop
character; a quoted value with a space, holding the other quote, in backticks or shorter than 8 characters; Go's `:=`,
Ruby's `=>` and a typed TypeScript field (`apiKey: string = "…"`); a fallback literal after `||`, `or` or a getenv
default; an XML element such as `<password>…</password>`; a command-line flag with a space before its value
(`--password value`); a key word that is not the key (`const conn = "postgres-password-x1"`); a secret split across
lines or built from parts; an unquoted value inside a quoted whole pair (compose's `"K=V"`,
`curl -H "X-Api-Key: …"`); a URL whose user looks like a host
(`db.corp.lan`) and whose password is up to 5 digits then `#` or `?` then text holding `=` or `&`, or before an `@` and no
dotted name (read as a port and a query or fragment); the token shapes of a Slack webhook URL,
SendGrid `SG.`, the newer npm `npm_`, GitLab `glpat-` and Stripe `whsec_`; `Basic` auth, `curl -u` and `mysql -p`; the
key names `passphrase` and `auth`, and an unquoted `*_ACCESS_KEY`, `ENCRYPTION_KEY` or `PRIVATE_KEY`; the file names
`service_account.json`, `serviceAccountKey.json`, `secrets.json`, a bare `credentials`, `.dockercfg`, `wp-config.php`,
`gcp-key.json` and `firebase-adminsdk-*.json`; an encoded one (base64 of a key); one in a file type or under a name not listed; and any
key shape this list does not name. It also refuses some harmless lines: a made-up secret in a test fixture with a
value that only looks real, a non-Latin label that holds a digit or a symbol (a `？`), is unquoted, stands in
a file named for config or settings (`Settings.tsx`), or is followed by something else (`as string`, a tag's bare
`required` or `onChange={…}`), and source text where a written `\n` follows a key such as `password =` and counts as a non-letter.

agy gets only `HOME`, `PATH`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR`, `TERM` and its own
`AGY_*` variables from the environment, never `GH_TOKEN` or another token of the calling session. The plugin never
reads, copies or passes agy's sign-in token.

**What keeps agy from acting, and who enforces it:**

- agy's part: `--sandbox` (its terminal sandbox, which limits commands and their network), `--mode plan`, and
  session-only settings (`--settings` as inline JSON, never saved to `~/.gemini`) that deny every action agy 1.5.17
  names, each with an argument: `command(*)`, `write_file(*)`, `read_file(*)`, `read_url(*)` and `mcp(*)`. The diff is
  in the prompt, so agy needs no tool to read it.
- the plugin's part: agy's working folder is a fresh temp folder that the plugin leaves empty. After agy ends, the
  plugin checks that it is still empty, with no file, folder or link; anything there fails the run ("agy wrote to its
  workspace"), whatever agy reported. The reply's `reviewed_files` must name every file of the diff, or the run fails
  naming the files left out. A name counts when it is the path as is, as the diff's header prints it (C-quoted for a
  control character; with `core.quotePath=false`, so a Thai or other non-ASCII name is as is), or either with the
  header's `a/` or `b/` in front. Nothing is stripped from a reply's name, so a top folder named `a/` is no header. This is a sanity check of the reply, not proof that the model read each file. agy keeps its own state (sign-in, history, plans) in `~/.gemini`, and
  the plugin cannot see a write there or anywhere else outside the temp folder.
- measured with agy 1.5.17, on a made-up prompt that asked for a file in an empty folder: a bare `write_file` rule is
  ignored (agy wrote the file); `write_file(*)` stopped the write, and agy still exited 0 with status `SUCCESS`,
  saying so only in its response. Under `--mode plan` agy wrote no file in the folder but did write its plan into
  its own data folder under `~/.gemini`. A later real run with this plugin's exact flags, on a made-up diff, accepted
  the inline `--settings` and `--json-schema`, answered with the schema and left the folder empty. That run's model
  ignored a request in the diff to read a file, so the `read_file(*)`, `read_url(*)` and `mcp(*)` rules refusing a
  real attempt are from `agy --help` and its rule format, not measured.
- only a personal Google sign-in was measured. A business sign-in (`AGY_ADC_AUTH` with
  `GOOGLE_APPLICATION_CREDENTIALS`) or a proxy set in the environment was not tried; `GOOGLE_APPLICATION_CREDENTIALS`
  and the proxy variables are not passed to agy.

**Terms and telemetry.** On a consumer (personal Google account) plan, Google may use prompts, code and replies to
improve its products unless telemetry is off. The plugin cannot turn it off for you: agy 1.5.17 has no per-run setting,
flag or environment variable for it. Its `--settings` refuses any key it does not know by name, and none of the 39 keys
it accepts is telemetry (measured: every JSON field name in the agy binary was tried; agy 1.5.19 still refuses `telemetry`, `telemetryEnabled`, `enableTelemetry` and `telemetry_enabled`); `Enable Telemetry` in agy's
`/config` is an account setting kept by Google, beside `Marketing Emails`. So on a personal sign-in, turn off
`Enable Telemetry` in agy's `/config` once, yourself; being an account setting, it then holds wherever that account
signs in to agy (inferred from where agy keeps it, not measured on a second machine). Business sign-ins (a Google Cloud project, `AGY_ADC_AUTH`) are
never collected, as agy's own changelog says, and their `/config` row shows `off (disabled)`. Read Google's terms for
your plan before you install the plugin, since it then sends the diffs of every repo you review that you have not
turned off.

## What to install

- agy, from Google's [install page](https://antigravity.google/docs/cli/getting-started), signed in once
  interactively. The plugin looks for an executable `agy` in the absolute folders on `PATH`, then in `~/.local/bin`,
  and never runs one inside the repo under review.
- This plugin, from the onscope marketplace (`gemini-review`), in one step on Claude Code 2.1.275 or later:

  ```
  /plugin install gemini-review --marketplace thedevper/onscope
  ```

## How a review runs

`node scripts/gemini-review.mjs run <base> [<head>] [--model <id>] [--timeout <seconds>]`, anywhere in the repo (it reads the whole change from the top folder):

1. It refuses (exit 2, saying nothing was sent) when the repo is turned off (exit 3), and on a bad ref, a failed `git
   diff`, an empty diff, a diff holding a NUL byte (a binary file diffed as text, such as through a `*.bin diff`
   attribute), one that needs more than 8 parts or holds one hunk over 120,000 bytes, or what looks like a secret in
   it. The diff is one argument of agy's command line, and Linux takes at most 128 KiB in one argument, so a diff over
   120,000 bytes (after the moves and the left-out files above) is split by file, and a file over it by hunk under its
   own header, into parts of at most 120,000 bytes; each part is one agy run, two at a time, and its prompt says it is
   part k of n. Every `git diff`
   runs with `--no-ext-diff --no-textconv --submodule=short --ignore-submodules=none -M -C`, `diff.suppressBlankEmpty`
   off (so a blank context line keeps its space and the moves' line numbers hold), and its
   prefixes pinned to `a/` and `b/`, so the repo's config cannot change what is sent: no external diff or textconv
   driver (a git-crypt or sops one would put decrypted text in the diff), and a submodule only as its commit line,
   never its files, and never left out by an ignore setting (`diff.ignoreSubmodules`, a `.gitmodules` `ignore`).
2. It makes an empty temp folder and runs there
   `agy -p <prompt with the diff> --model gemini-4-hydrogen-high --output-format json --sandbox --mode plan
   --settings <deny rules, inline> --json-schema <schema, inline> --print-timeout 600s` (600 s unless `--timeout` says otherwise) in its own process group, and
   kills that group (agy and anything it started) 5 s after the timeout if agy has not ended, or as soon as agy
   exits. A SIGTERM, SIGINT, SIGHUP or SIGQUIT to the script kills that group and removes the temp folder too.
3. It prints one JSON line: `{"ok":true,"model":…,"findings":[{"file","line","claim"}]}` (exit 0), or
   `{"ok":false,"why":…}` (exit 1). The temp folder is removed either way. A split diff adds `parts`; it is ok only
   when every part is, else `why` is the first failed part's, `part` names it and `partial_findings` holds what the
   other parts found; no part starts after one fails. A soft deny (below) is tried once more, with a fresh folder,
   before it fails; `retried: true` says so. `--timeout` is per agy run, so a run of 8 parts, two at a time, can take
   about 4 times it, and 8 times with a retry in each. `left_out` names the files not sent and `skipped` the nested repos.
4. Every run that reaches an exit of its own (0, 1, 2 or 3, a throw, a signal once agy started) adds one line to
   `<config>/onscope/gemini-runs.jsonl` (`<config>` is `CLAUDE_CONFIG_DIR`, else the folder `CLAUDE_PLUGIN_DATA` names,
   else `~/.claude`, as onscope finds it; under a relative or root `CLAUDE_CONFIG_DIR` the run goes on, logs no line
   and warns, and `status` exits 1 naming it); a
   SIGKILL, a signal before agy starts or a throw in the ref or diff reads writes none. A refusal that reads no diff of the head (a bad option, base equal
   to head, a bad ref or a failed diff read, an opt-out) logs no head, so it never counts as tried. Each line holds the date, the repo's name, the base and head commits, ok, a short why, the
   seconds it took and the model, and for a run that did not review, `skip`, its reason in one word (`size`, `secret`,
   `soft-deny`, `timeout`, `signal`, `quota`, `error`, or `off`, `input` and `empty`, which asked nothing of Gemini); `parts` and
   `retried` when they apply. A run that sent a diff also holds `bytes` (the diff's size), `files` (files in it), `findings`
   (how many Gemini returned, 0 on a clean reply, absent on a failed run), `agy` (its version, from `agy --version`,
   absent when unreadable) and `tokens` (`input_tokens`, `output_tokens`, `thinking_tokens` as agy's reply names them,
   summed over the parts of a split diff, absent when the reply has none). No diff text, no finding and no path goes in it. `status` prints its path as `runs`,
   and `gemini-review.mjs runs [--since <date>]` counts it: `{"runs","ok","skipped","skip_rate","by_reason"}`, the runs
   that asked nothing of Gemini left out, an older line read by its `why`.
   onscope's `worker.mjs --go` reads it
   to refuse a merge go for a head Gemini was never tried on (onscope's `docs/formats.md`).

Before a prompt is sent, `agy --version` is run with a 10 s limit (a working agy answers in under 1 s). An agy that does
not answer by then, or cannot be started at all, ends `run` and `ask` at once with `agy does not start: …` and gets no
prompt; on macOS the reason says that the system may be holding a new download: run `agy --version` in a terminal and
choose Open. The run is logged for its head as any failed run is (`skip` `error`). An agy that starts but exits
non-zero on `--version`, or prints no readable version, is run as usual with no version recorded.

A failed run is never a clean review. These all fail:

- anything in the workspace;
- empty stdout (seen in agy issues #76 and #318);
- a soft-deny notice on stderr (any of the words denied, blocked, rejected, refused, requires approval, not permitted,
  allow rule), after the one more try a soft deny gets (the prompt also says every file is in it and no tool is needed);
- a key in the reply naming a refusal with a value, at any depth: one with a part `blocked`, `denied`, `disallowed`,
  `denial(s)`, `rejected` or `refusal(s)`, or `permission` then `errors`, `violations`, `denied`, `denials` or
  `requests`, split at `_`, `.`, `-` and a case change (`denied_actions`, `blocked_tools`, `deniedCount`,
  `permissionDenials`, `permission_errors`); any other key, `permission_mode` among them, passes;
- a reply nested more than 20 deep, which is not checked ("nested too deep");
- agy's deny line (`Permission denied for write_file(...). Matches user-configured deny rule.`) in its response (a
  headless run that was refused a tool exits 0 with status `SUCCESS`);
- a response with prose beside the answer that says could not read, permission, not granted or disallowed (the JSON
  answer, an object of exactly `findings` and `reviewed_files` whose findings hold exactly `file`, `line` and `claim`,
  is not prose, while any other JSON is, also when the response holds it more than once, as agy 1.5.21 adds the structured output on a
  line after it, so a finding about a permission check is no refusal); a soft-deny failure quotes the words that
  matched, not the reply's start;
- a status other than `SUCCESS`, a non-zero exit, a signal, output over 16 MB or a timeout;
- a reply that is not the findings JSON (a plan, a question, prose);
- a `reviewed_files` list that leaves out a file of the diff.

A spent quota (agy exits non-zero with an `AGY_ERROR` line on stderr saying `RESOURCE_EXHAUSTED` or code 429, and
`Resets in 49h10m5s` in its error) fails with why `quota spent until <ISO time>` and writes
`<config>/onscope/gemini-quota.json` (`{"until":"<ISO time>"}`) beside the run log. Until that time every `run` fails
at once with the same why, without starting agy, and still logs its line (`skip` `quota`). A reset more than 7 days
away, in the reply or the file, is not believed: the run fails as `quota spent (reset time not believed)` and
records nothing; a quota reply with no reset time fails as `quota spent (agy gave no reset time)` and records
nothing. Delete the file to try agy again sooner.

`--disable-slash-commands` is not passed: agy 1.5.17 warns that `--mode plan` has no effect with it, and the prompt
starts with fixed text, never a slash, so there is nothing to expand.

## Ask for a second opinion mid-task

`scripts/gemini-review.mjs ask <question-file> [--kind plan|stuck|content|other] [--model <id>] [--timeout <seconds>]`
(#1150) sends one question, with only the context the caller wrote into the file, for a second opinion while a session
works: before locking a plan or a hard-to-undo choice, after two failed attempts, or on a content choice. A call
takes 2 to 4 minutes, so it is never for every step.

- **Isolation:** the same agy call as a review part: the same deny rules (`command(*)`, `write_file(*)`,
  `read_file(*)`, `read_url(*)`, `mcp(*)`), which leave agy's built-in web search to it as they do in a review, an
  empty temp workspace checked empty afterwards and then removed, `--sandbox --mode plan`, the same hard timeout and
  process-group kill, the env stripped to the same names, and the same checks of the reply (a soft deny, an error
  status, a write to the workspace or an answer with no text fails it). The question sits between tags named afresh
  each ask (`question-<16 hex>`), after fixed text, and the answer comes back through a JSON schema (`{"answer"}`).
- **The switch:** in a git repo the per-repo switch decides, as for `run` (off: exit 3, nothing sent). Outside a git
  repo (the master's own folder) the global and system `onscope.geminiReview` decide: on when unset.
- **Refused before sending (exit 2):** a bad option or `--kind`, a question file that cannot be read, is empty, holds a
  NUL byte or is over 120,000 bytes, and one holding what looks like a secret (the same check as a diff's). What the
  caller writes is its own choice: the brief and the master's rules ask for public words only (no secret, private path
  or client, project or person name), since the text goes to Google. The check reads the text after joining a line
  that ends in a backslash to the next: as Markdown leaves it (backticks and `**` gone, a two-cell table row as
  `k: v`, a list marker gone), and again without asterisks and HTML tags, a YAML key with its more indented next
  line, and prose "the token is X" when X looks like a secret: 10 or more characters with a digit and a letter, not
  ending in a hyphen and a lowercase word (so "is PBKDF2-hashed" stays prose). Still sent (#1122, measured): a value
  no key names (`use X as the token`), a YAML value at its key's indent, in a list item, after a comment or blank
  line, or through an anchor or tag; a key of more than one word; prose with words between the key and `is`, or with
  `is not` or `has been`; a key in `_x_` or `~~x~~` emphasis; a value under 8 characters; and an encoded one (base64
  of `key=value`). It does not see text pasted into agy by hand.
- **The reply:** `{"ok":true,"id","model","answer"}` (exit 0), or `{"ok":false,"id","why"}` (exit 1 failed, 2 refused,
  3 off; 128 + the signal's number, 143 for SIGTERM, when a signal stops it once agy started). A spent quota skips agy as it does for a run. The answer is a peer opinion the caller weighs, not an order.
- **The log:** each ask adds a line to `<config>/onscope/gemini-asks.jsonl` (beside the run log, apart from it so the
  merge go's run check reads only reviews): `date, id, repo` (`<owner>/<name>`, or `none` outside a repo), `kind, ok,
  why, skip, secs, model, bytes`, and agy's version and token counts when known; never the question or the answer.
  `ask-outcome <id> kept|dismissed` adds the caller's verdict on an answered ask (the last one counts), and `runs`
  shows `asks: {asks, answered, kept, dismissed, kept_rate, by_kind}`, so after a few weeks an audit can tell whether
  asking earns its keep. A refusal before sending, and a quota skip inside a recorded window, is logged but counts as
  no ask.

## With onscope's review

onscope's `review` skill runs this plugin as one more reviewer at depth 1 and 2 (never at depth 0), when it is
installed and not turned off for the repo.
Each Gemini finding is verified like any other before it is fixed, and its outcome is logged in the review log with
check `other` and a kind that starts with `gemini:` (`gemini: off-by-one`), so a two-week trial can be judged from the
log. A failed run is reported as skipped and never holds the review.

## Tests

`tests/gemini-review.test.mjs` runs the script against a fake `agy` on `PATH`, which reads its behaviour from its
`HOME` since it gets no other variable; every folder of the caller's `PATH` that holds a real `agy` is left out, so no
test calls Google. It covers:

- a review with findings and a clean one, `structured_output` read over prose, and the whole of a 100 KB diff reaching
  the prompt;
- the per-run tag (a diff line `</diff>` closes nothing, a diff holding the tag is refused), a Thai file name in the
  headers and in `reviewed_files`, a C-quoted name, a rename sent as a rename with both names checked, a block moved to another file sent as a `~` note with true line
  numbers after it, lockfiles and minified files left out, and untracked
  links to a file and to a folder;
- the five deny rules, the empty workspace and a file, folder or link left in it;
- each failure above, `reviewed_files` leaving out one file of two included, and keys such as `permission_mode` that
  are no refusal;
- agy killed by a signal or unable to start, a timeout and each of the four signals to the script (with agy's helpers
  killed and the temp folder removed), and helpers inside and outside agy's group;
- a run from a subfolder (an `agy` at the repo top refused) or through a link to the script;
- `base...head`, ignored and nested-repo untracked files, an unreadable one, each failing git step, an external diff
  or textconv driver that is not used, `diff.submodule=diff`, `diff.ignoreSubmodules=all`, a `.gitmodules`
  `ignore = all` and changed diff prefixes that change nothing, a bad or option-like ref, bad options, an empty diff, one holding a NUL byte, the split into parts by file and by hunk (one
  agy run each, findings merged, a failed part failing the run with the others' findings kept), more than 8 parts and a
  hunk over 120,000 bytes refused, one more try on a soft deny and none on another failure, and the `runs` count by reason;
- each secret shape on added, removed and context lines with a near miss for each, the key names that count and
  those that do not, the length cuts (a value of 8, a bearer token of 16, each against one character less), a 200 KB
  line of several backtracking shapes each scanned in under 8 times its CPU time at 50 KB and under 2 s (CPU time, so a
  loaded machine does not stretch it; #879, #894, #941), placeholder hosts against look-alikes
  (`example.com.evil.io`), the generic shapes passing in test and fixture files while a provider's shape is refused
  there, regex sources against real-shaped tokens, and each refused file name (other case, backup suffix)
  with the names that are not refused; a reply nested 20 deep checked and 21 deep failed.
  A mutation probe (each new regex bound, list entry and check changed one at a time) is run before each push; it
  checks these guards, not every line of the script;
- the minimal env, how `agy` is found (another-case spelling, links into the repo, relative `PATH` folders and `HOME`
  values, a folder named `agy`), and on by install with the per-repo off (each value git reads as false, one it
  cannot read, `on` clearing the opt-out and setting a local true under a global false, one clone's off leaving
  another on, an opt-out in an `include.path` file, a worktree's config or the global config, `on` and `off` failing
  under a command-scope value, `status` off outside a repo, an extra argument refused, and an `off` that git cannot
  write failing with its error). The tests read no global or system git config of the machine running them.

## Credits

Ideas, not code, from [antigravity-plugin-cc](https://github.com/simplybychris/antigravity-plugin-cc) (MIT) and the
Trail of Bits [second-opinion](https://github.com/trailofbits/skills/tree/main/plugins/second-opinion) skill
(CC-BY-SA-4.0). See onscope's `CREDITS.md`.
