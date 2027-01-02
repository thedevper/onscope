# Orca mobile pairing: what it opens (#618)

The owner wants to answer a worker's approval from a phone when away from the desk. Orca's mobile app (Orca Mobile)
pairs with the Orca desktop app that runs the master (see `plugins/orca-bridge/README.md`). This page is the check made
before building anything on it: which hosts the phone and the desktop talk to, what a relay can see, what a pairing
grants, and how to take it away.

Checked with Orca 1.4.290 on macOS, 2026-12-05, on the developer Mac. An earlier check on 1.4.273 (desktop to desktop
over Tailscale) is in issue #618. Each line says how it is known:

- **measured**: seen on the machine (`orca` CLI output, `lsof`, Orca's own data files);
- **from code**: read in the app's shipped JavaScript (`Orca.app/Contents/Resources/app.asar`), not seen on the wire.

## Who talks to whom

| Path | Hosts | Encryption | How known |
| --- | --- | --- | --- |
| Phone to desktop, direct (LAN or tailnet) | the desktop's Orca runtime on port 6768 | Orca's own end-to-end layer inside `ws://`; WireGuard too on a tailnet | measured (listener, device record `lastSourceClass: tailnet`); layer from code |
| Phone to desktop, through Orca Relay | `relay.onorca.dev` | the same end-to-end layer; the relay passes sealed frames | from code; in use for the phone checked, on the desktop it paired with (see below) |
| Push notifications to the phone | `push.onorca.dev`, then Apple's push service | HTTPS to Orca's gateway; **title and body are plaintext to the gateway** | from code |
| Sign-in for relay and push | `login.onorca.dev` | HTTPS | from code |

All three Orca hosts resolved to one address on the day of the check.

**The end-to-end layer (from code).** `out/shared/remote-runtime/e2ee/`: an X25519 key exchange with the cipher
XSalsa20-Poly1305 (NaCl box, `tweetnacl`) or AES-256-GCM, a fresh random nonce per frame, and a v2 handshake that
binds both public keys, both nonces, the transport (`direct` or `relay`) and the relay host id into a transcript. The
pairing link (`orca://pair?code=…`, base64url JSON) carries the desktop's public key (`publicKeyB64`), and a relay
offer is refused unless that key is a canonical 32-byte key. So a phone that scanned the code knows the desktop's key
before it dials, and a relay in the middle cannot read or swap the content without breaking the handshake. That is what
the code says; nobody here has captured relay traffic to confirm it.

**Push (from code).** `DesktopPushService` sends `POST /v1/send` to the push gateway with
`{registrationIds, notification: {title, body, agentState, …}}` as plain JSON over HTTPS. The gateway sees the
notification's words. A notification about an agent can name the tool or the command it waits on. A phone has push
only after it registers. The phone paired here had no push registration (measured: no `pushRegistration` in its device
record).

**A phone paired through another desktop (measured here, the far leg from code).** Relay and push need the Orca the
phone pairs with to be signed in to an Orca account. The phone here paired with a second desktop, which is signed in;
that desktop passes the phone on to this host as a delegated phone ("a paired desktop relays each of its phones to this
host", `delegated-mobile-device-contract.js`). So the path is phone → Orca Relay (`relay.onorca.dev`, sealed end to
end) → the second desktop → its own runtime link over the tailnet → this host. This host is signed out
(`orca auth status`) and holds no relay connection: its only outside peers on port 6768 were the second desktop's
tailnet address, and the phone's "last seen" moved with that desktop's. The phone→relay leg was not measured here;
it shows on the second desktop (`lsof -nP -iTCP -a -c Orca` there). A phone paired without `--relay` gets mode
`local-only`; this one has `automatic`, so it uses the relay when it is away from the LAN.

To unpair such a phone fully, revoke it on both desktops: on this host its delegated row (`orca pair revoke <id>`),
and on the desktop it paired with, its own row there. That pairing also grants the same shell on that desktop.

## The desktop's listener (measured)

- The Orca app listens on `*:6768`, every interface, once any device has paired from off the machine. It cannot be
  narrowed to one interface while the app does the serving; only `orca serve --bind <ip>` pins it, and
  `--mobile-pairing` needs `0.0.0.0`.
- It accepts loopback, LAN (10/8, 172.16/12, 192.168/16, link-local, fc00::/7) and tailnet (100.64/10,
  fd7a:115c:a1e0::/48) sources. A public source is accepted only with `--allow-public`, a public `--pairing-address`,
  once a paired device connected from one, or for devices paired before that check existed. `orca serve
  --refuse-public` refuses public sources in every case.
- `ws://`, not `wss://`: transport security is Orca's own layer above, plus WireGuard on a tailnet.

## What a phone pairing grants (from code)

A paired phone is an Orca client of kind `mobile`. The runtime checks each call against a list of methods a phone may
call (`Method '…' is not available to mobile clients` otherwise). That list includes:

- `terminal.create`, `terminal.send`, `terminal.read`, `terminal.close`: open a shell on the desktop and type in it.
  **This is a full shell as the desktop's user.**
- `files.read`, `files.createFile`, `files.writeIfUnchanged`, `files.delete`, `files.rename`, uploads.
- `agent.launch`, `agent.send`, `worktree.create`, `orchestration.approvalAnswer`, `pairedServerAsks.decide`: start
  agents, message them, answer Orca's own agent approvals.
- `browser.*`: drive Orca's embedded browser.

Not granted to a phone: driving the desktop's GUI (`orca computer`; `--grant-desktop-control` applies only to a
desktop access link), and managing pairings when the phone paired through another desktop (`delegated`).

So the pairing code, and the unlocked phone that holds it, are worth as much as an open terminal on the desktop. The
phone's lock is the guard; onscope adds nothing in front of a shell the phone opens.

## Pairing and unpairing

- **Pair over the tailnet only, no relay:** `orca pair --mobile --address <the desktop's tailnet address>`. Without
  `--relay` the device gets mode `local-only`. Treat the link and QR code like a password; an unused offer expires
  and `--rotate` replaces it.
- **List what is paired:** `orca pair devices` (id, name, kind `Mobile` or `Remote Orca`, paired and last seen times).
- **Unpair one lost phone:** `orca pair devices` to find its id, then `orca pair revoke <id>`. It disconnects the
  device at once and revokes any links made from terminals it opened. Run it as the desktop's user in a shell on the
  desktop (a paired client cannot manage access). A phone paired through another desktop (delegated, above) is
  revoked on both desktops: the same two commands on that desktop too, or it keeps a shell there. From the master,
  say "unpair the phone" and Claude runs them on this host and says what is left for the other desktop.
- **Drop every pairing:** `orca serve reset-identity`.

On 1.4.273 there was no per-device revoke; 1.4.290 has one.

**What was paired on the day (measured, `orca pair devices` and Orca's `orca-devices.json`):** one phone, kind
`Mobile`, paired through another desktop (delegated, so it cannot manage pairings), reaching this host through that desktop's tailnet link, mode
`automatic`, no push registration; and two desktop access links (`Remote Orca`), one of them never used. Read this list
before going away, and revoke what is not in use.

## What this means for approving from the phone

A yes or no typed at the master goes through `worker.mjs --approve`. Typed from the phone is not tested. A button's one
writer of a decision is the master pane's `decide()`, called only from its `onPress` (`mods/master-pane.tsx`); `/master-pane` opens the pane. When the master runs in an Orca terminal, Orca Mobile shows that terminal and sends keys into
it, taps included. A tap on a pane button from the phone, or its hotkey, is then a press in the pane itself: the same `pressAllow`, the same
nonce and expiry read again from the request file, the same decision file for the broker (`approvals.jsonl` stays for
answers given in the master chat, `docs/formats.md`). A button has no second path: no message typed in the
pane's place is taken as its press.

What that does not give:

- **No shortcut for a destructive request.** Its card keeps the full layout on the phone too, with no hotkey, and
  needs a second press on `ยืนยันอนุมัติ`. Both presses are taps, so the phone can still allow one.
- **The record cannot tell the phone from the desk.** A press is a press; Orca's own device list says when the phone
  was last seen.

### The phone test (three steps, written before the phone card was built)

1. On the phone, in Orca Mobile, open the desktop's `onscope master` tab, type `/master-pane` and check that the master
   pane shows there, with its numbered hotkeys.
2. Ask Claude in the master for a harmless test request (a worker asking to run `true` in its own worktree). When its
   card shows, tap the card's อนุมัติ chip on the phone (or press its hotkey).
3. On the desktop, check that the card is gone, and that the worker ran its step, as after a press at the desk.
   A press that does nothing, or a card that stays, is a no.

Measured on 2026-12-05 (Orca 1.4.290, the phone paired through the relaying desktop): passed. A test request (a dry-run
push) drawn as a card at 12:49:08 was allowed by a tap on the card's อนุมัติ chip in Orca Mobile at 12:49:26 (the
record has no key field, so it shows a press, not which key), the card went
away and the worker's step ran, as after a press at the desk. The record does not say which device pressed: the owner
confirmed it was the phone. Usable, but hard to use on a phone's narrow screen.

Threat model, as #618 sets it: this stops an answer the owner did not give (a replay, another device, a stale nonce),
since the nonce and expiry checks are the pane's own. It does not stop a stolen unlocked phone, which holds a shell
anyway.

## Bot templates (#1046)

`plugins/orca-bridge/bots/` holds three read-only templates: the morning report, unreviewed agent work and a
weekly workspace cleanup. They install as scheduled automations (`orca automations create`), so they show on Orca's
Automations page, not in Orca's sidebar Bots list. Each is a schedule and one `sh` command that reads `<config>/onscope/morning-report.md`
(the morning report bot shows the whole file, the other two one section of it) and shows it as it is. No template acts:
none merges, reviews, deletes or moves anything to the Trash, and a removal of a worktree goes through the master and
the owner. Nothing installs or runs a bot until the owner says yes to `orca.mjs bot install <template>`. What each one
reads, its schedule and its gaps are in the plugin's README.
