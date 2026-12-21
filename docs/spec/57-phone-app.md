# 57 · Piopio on your phone

Status: **PP1–PP18 confirmed by the user 2026-12-21** (PP4 since 2026-12-18), with one change of order: the visible app
first, over an example, then the gateway and pairing. Built so far: the end of this file. Written after a review of what
existed for the phone: [30 §6](30-cloud-target.md) (2026-11-19), [52 §E](52-catching-up.md) (2026-12-12) and the canvas
in [docs/design/phone/concepts](../design/phone/concepts/Main.dc.html) (2026-12-17). The three disagree on order, scope
and what a notification shows, and none had protocol, security or test sections. This spec replaces 30 §6 and 52 §E;
the canvas stays as the mockup, except where §12 says otherwise.

It builds on 03 (the Engine Protocol), 30 (the cloud, the Mac Bridge), 33 (Piopio Server), 35 (apps and the Library),
47 (security) and 52 PH3 (Keep this Mac awake). It changes two things already written: **who sends the notifications**
(PP4: a small relay run by Piopio, where 30 §8 had your own Worker) and **what the cloud may ask of your Mac** (PP3).

**The idea in one line:** the phone is Piopio's second client, not a channel: it tells you when something needs you,
lets you answer knowing exactly what you're answering, and shows the same conversations as the Mac, through your own
cloud.

## 1. Why

- **Leaving it running only works if it can reach you.** A Build session that asks "Run `npm test`?" at 11:00 waits
  until you're back at the desk. Answering from wherever you are is the main reason for the app; reading long
  transcripts comes second. That sets the order of the phases (§9).
- **The cloud is ready for it.** Agents, chats, connectors, the Mac Bridge and a build machine exist on the Worker and
  on a Piopio Server (30, 33). What's missing is a way in for a second device.
- **It's the same product.** Channels (Telegram) reach one agent as messages. The phone reaches everything you have,
  with Piopio's own cards and rules.

**What it isn't:** a remote screen of the Mac, an editor, a place to set Piopio up, or a way around the Mac's rules.

## 2. The words

| Word | What it is |
|---|---|
| **Your cloud** | Your Cloudflare Worker (30) or your Piopio Server (33). The phone always connects here. |
| **Gateway** | The part of your cloud that holds one socket per phone and sends each request to the right place. |
| **Mac items** | Conversations and agents that live on this Mac. The gateway relays to them over the Mac Bridge (30 §5). |
| **Cloud items** | Conversations and agents that live in your cloud. Live with the Mac off. |
| **Decision** | Anything that waits for you: an approval, a question, a plan, and later a factory's gate. One shape (PP6). |
| **Push relay** | A small service run by Piopio that hands encrypted notifications to Apple (PP4). |

## 3. Decisions (confirmed 2026-12-21)

### Reaching things

| ID | Decision |
|---|---|
| PP1 | **The phone needs your cloud** (as 30 §6). No cloud: the app says what it's for and how to connect one from the Mac. No same-Wi-Fi mode: it would be a second path to keep working, and useful only at home. Mac and cloud items ship together; 52 PH1's two steps existed because cloud chats weren't built, and now they are. |
| PP2 | **One socket per phone.** The gateway holds it, on the Worker and on a server alike, and replaces "one socket per agent" for the phone (`/v1/ws?agent=`). The Mac's engine keeps its own sockets as they are. Every answer to a decision can also go as one HTTPS request: an app woken by a notification has seconds, and no socket. |
| PP3 | **The phone signs, and the Mac checks.** Today the Mac Bridge takes two requests from the cloud, an Apple-app call and a sign-in consent, and the Mac's own grants decide. Relaying the phone adds "send this message" and "allow this command", so a cloud that was broken into could ask for them too. So each phone has a key of its own, made in its Secure Enclave, and the Mac accepts a phone's request only with that key's signature (§5.2). The cloud can drop or delay a request; it can't invent, change or replay one. |
| PP4 | **Piopio runs the push relay** *(confirmed 2026-12-18)*. Apple accepts notifications for an app only with a key from the developer team that publishes it. That key can't be given to every user's Worker: whoever had it could notify everyone's phones. So a small relay run by Piopio holds it, and your cloud sends it notifications **encrypted for your phone** (§5.3). The relay sees an opaque handle, the time and the size; never who, what or which conversation. It keeps no content and no account. This is the one thing Piopio hosts: "Piopio hosts nothing" becomes "Piopio hosts one relay that can't read what it carries". With the relay down, everything works while the app is open. |
| PP5 | **A list of what a phone may ask,** checked on the Mac and in your cloud, refused by default (§5.4). Inside: reading, writing in conversations, Stop, answering decisions, a new chat. Outside: settings, models and keys, connectors, adding or trusting a project, changing an approval mode, Always allow for a command, the terminal, git, and deleting. A conversation in Full access on the Mac stays in it; the phone shows the mode and can't raise it. |

### Deciding

| ID | Decision |
|---|---|
| PP6 | **One shape for everything that waits for you.** Today answers go through four methods (`sessions.respond`, `sessions.decide`, `agents.decide`, `sessions.side.answer`) and the Inbox lists agents' only. A **decision** (§4) carries what's asked, the exact content, the possible answers, where it comes from and when it expires. Home's Waiting on you, the tray, notifications and the phone read the same list, and 56's gates join it later **without a new app**: the phone draws a kind it doesn't know from its title, content and answers, or says "Answer this on your Mac". |
| PP7 | **You approve what you saw.** Each decision has a hash of its exact content. The phone signs the hash of what it drew, and the Mac compares it with what it's about to run; if they differ, nothing runs and the phone shows the new one. That's 47 G5 across a relay. Answered in two places: the first counts, and the other says "Already allowed on your Mac". |
| PP8 | **What a notification shows and offers.** It shows who, and one short line. **Allow** and **Deny** are in it only when the *whole* content fits in the expanded notification; otherwise there's one button, **Review**, which opens the decision in the app. Allow needs the phone unlocked; Deny too. A setting on the Mac hides even the line ("Piopio needs you"), and then every notification is Review only. An answer that couldn't be delivered says so in a notification ("Not sent: your Mac is asleep"), never silently. |

### Reading and writing

| ID | Decision |
|---|---|
| PP9 | **One list.** Home is the Mac's sidebar sized for a phone: Needs you, Running, Projects, Agents, Chats (the canvas's A). iPhone first; an iPad runs the same app with the list as a sidebar, not designed further. |
| PP10 | **A conversation opens on its last page.** The phone gets the latest items and asks for older ones as you scroll. After a drop it resumes from where it was (§5.5). iOS closes the socket in the background, so this happens every time you come back, not only on a bad network. |
| PP11 | **What you can do:** write, attach photos, queue, steer, Stop, remove a queued message, read diffs and visuals, and start a chat (in your cloud by default; This Mac is offered while it's awake). |
| PP12 | **The last state lives on the phone.** With the Mac asleep, a Mac conversation shows what this phone last saw, read-only, under "Your Mac is asleep · last seen 18:42". It's kept on the phone in protected files: the list, and the last page of the 30 conversations opened most recently. Your cloud never stores Mac conversations for this. One you never opened here shows its title and "Open it once while your Mac is awake". |
| PP13 | **Continue in the cloud says what it takes.** From a sleeping Mac's chat, it starts a new cloud chat with what this phone has of it, and says so: "Starts from the last 24 messages on this phone". Moving the real one waits for the Mac. |
| PP14 | **The phone draws its own transcript,** in SwiftUI, sharing the generated protocol, the client and the Markdown blocks of PiopioKit. The Mac's is a TextKit document that imports AppKit in 21 of its 23 files. The spike (PP-0) can overturn this, but the plan doesn't count on it. |

### Living with it

| ID | Decision |
|---|---|
| PP15 | **Three things that update separately say when they don't fit.** The phone updates from the App Store, the Mac by Sparkle, your cloud by Update. `engine.hello` already carries a protocol version that nobody compares; it starts to mean something. Each side states the oldest version it works with, and a mismatch names what to update ("Update Piopio on your Mac"). An item the phone doesn't know is a grey row, never a crash or a gap. |
| PP16 | **A lost phone.** Settings › Cloud › Phones › Remove: your cloud refuses its token and closes its socket, the Mac forgets its key, the push handle is dropped. What it kept is wiped the next time it connects; if it never does, it's protected by the phone's passcode, and the sheet says so. **Require Face ID to open Piopio** is a setting on the phone, off by default. |
| PP17 | **Live Activity and Keep this Mac awake** (52 PH3) are in. A Live Activity's updates are assumed readable by the relay and Apple, so they carry counts and states only ("Round 3 of 8 · running"), never a title, a command or a file name. The title is set on the phone when the Activity starts there. |
| PP18 | **App Review early.** The first TestFlight build for outside testers goes to review right after pairing works (PP-1), not at the end. It needs a way for a reviewer to see the app without a Mac (a demo cloud, PP-0 decides how), consent before anything goes to a model provider, and a check on apps from the Library (PP-5), which are web content inside the app. |

## 4. The model

```
Decision   { id, source: { kind: "conversation" | "agent" | "factory", ref, title, place: "mac" | "cloud" },
             kind: "approval" | "question" | "plan" | "confirm" | "select" | "input" | "gate",
             title, line,                         the short line a notification may show
             content: { type: "command" | "text" | "steps" | "choices" | "evidence", body, where?, network? },
             hash,                                over kind, source, content and answers, as the Mac holds them
             answers: { id, label, role: "allow" | "deny" | "other", note?: "optional" | "required",
                        phone: bool, needsOpen?: string[] }[],
             at, expiresAt? }
Answer     { decision: id, answer: id, hash, note?, opened?: string[] }
           → "taken" | "already" { by, answer } | "changed" { decision } | "expired" | "unreachable"

Phone      on the Mac      { id, name, publicKey, addedAt, lastCounter, lastSeen }
           in your cloud   { id, name, tokenHash, pushHandle?, notifyKey, hideLine, addedAt, lastSeen }
Relay      { handleHash, appleToken, at }        nothing else
```

`needsOpen` names what must have been opened before an answer is offered, such as a gate's evidence (56 SF29). `phone:
false` keeps an answer on the Mac.

## 5. Under the hood

### 5.1 Pairing
1. Settings › Cloud › Phones › **Add a phone** shows a QR code, good for five minutes and one scan. It holds your
   cloud's address (and the hash of its certificate when it's your own server), a one-time code for your cloud, the
   Mac's id and name, and **a secret your cloud never sees**.
2. The phone makes its signing key in the Secure Enclave, and sends your cloud the one-time code and its public key with
   a seal (an HMAC) made with the secret.
3. Your cloud relays the sealed key to the Mac. The Mac checks the seal, so a key swapped on the way is refused, and
   lists the phone.
4. The Mac's yes is sealed with the same secret, and the phone checks it, so your cloud can't say yes for the Mac. Your
   cloud gives the phone its device token and keeps only the token's hash.

The owner token never leaves the Mac (30 §6). Both ends keep what they need to derive a shared key from the QR's secret,
so end-to-end encryption can be added later without pairing again (§11). The app reads the code only with its own
scanner: a link opened from elsewhere never pairs.

### 5.2 Signed requests
- Signed: the phone's id, the Mac's id, the engine's run (a random id it makes at each start), a random nonce, the time,
  and the whole call as sent (method and params). The Mac refuses a bad signature, a nonce it has seen, another run, and
  a request older than two minutes. A nonce and the run replace the draft's counter: requests on the socket and by HTTPS
  can arrive out of order, and nothing has to be written to disk for a restart to stay safe.
- The Mac verifies, not the gateway. The gateway only checks the device token and PP5's list.
- Cloud items need no signature: they run in your cloud, which already holds them.
- **What this doesn't cover, said on the pairing screen:** your cloud can read what it relays. It can also show the
  phone something false, but PP7's hash means a false command can't be approved into a real one.

### 5.3 Push
- The app registers with Apple, gives its token to the relay, and gets back an opaque **handle**. It gives the handle and
  a notification key to your cloud, at pairing. The relay never learns whose cloud uses a handle; your cloud never
  learns Apple's token.
- Your cloud encrypts the notification (title, line, decision id, hash and, when it fits, the whole content) and posts it
  with the handle. The app's notification extension decrypts it on the phone. If it can't, the notification reads
  "Piopio needs you" and offers nothing but opening the app.
- Limits per handle, a small size limit, and a check that a handle was made by the real app (App Attest, to verify).
  Nothing is logged but counts. The relay's code is in this repository.
- **What's sent:** a decision, the end of a run you started or asked to follow, and what an agent sends you. One per
  decision; when it's answered elsewhere, the notification is withdrawn.
- A server behind Tailscale (33 §5) works: it only calls out to the relay.

### 5.4 What a phone may ask
- **Read:** `sessions.list`, `sessions.open`, `sessions.subscribe`, `sessions.unsubscribe`, `sessions.changes`,
  `sessions.diff`, `projects.list`, `agents.get`, `agents.conversations`, `agents.status`, `cloud.status`, and from PP-5
  `library.list` and `apps.open`.
- **Act:** `sessions.submit` (always with `clientRequestId`, so a resend isn't a second message), `sessions.abort`,
  `sessions.queue.remove`, `sessions.create` (a chat), `decisions.answer`, and from PP-5 `sessions.startOnCloud`.
- One table in `packages/protocol`, read by the Worker, the server and the Mac. A method missing from it is refused, and
  a test fails when a new method has no entry, as 47 G4's table does for agents' tools.

### 5.5 The protocol's additions
- `decisions.list`, `decisions.answer` and the event `decisions.changed`. The four older methods call the same code
  until the Mac app moves over, and then go.
- `sessions.open` and `sessions.subscribe` take `last: n`; `sessions.items { ref, before, limit }` reads older ones.
  Without `last`, they answer as today.
- Each conversation counts its changes (`rev`). `sessions.subscribe { since: rev }` sends what was missed, or the last
  page when the engine no longer has it. Today's `seq` counts per subscription, so it can't do this.
- `engine.hello` answers with `oldestClient`; the client refuses an engine older than its own minimum.

## 6. What you see

The canvas has the screens: A1 pairing, A2 first run, A3 Home, A4 a conversation, A5 a decision, A6 the lock screen, A7
the Mac asleep.

- **Needs you** comes first on Home, oldest first, each with its place ("piopio · This Mac"). A row opens the decision
  with its full content and the last messages above it.
- **The tray** is the Mac's: the content in full, the answers, and "Or tell it what to do instead…". Where Always allow
  would be: "Always allow is offered on the Mac only".
- **The mode** is a label by the composer, not a button.
- **After an answer**, the conversation says where it came from: "Allowed from iPhone".
- **VoiceOver, Dynamic Type and Reduce Motion** are part of each phase, not a pass at the end.

## 7. Safety

- A phone can do less than the Mac, always (PP5), and the Mac decides on its own copy of everything.
- The relay and Apple can't read a notification. Your cloud can read what it relays, as it does for cloud agents, and
  the pairing screen says so.
- Text in a decision is drawn as text: no links from a command or an answer become buttons (47 G2).
- An approval that expired, changed or was answered never runs (PP7).
- Never on the phone: the owner token, a model key, a connector's sign-in, the push key.
- 47 gains a guarantee with the first build: *a phone's request is signed by that phone, and what it approved is what
  runs*.

## 8. What this doesn't do

At launch: settings; Live View and taking over a browser; computer use; a worktree on the Mac started from the phone;
merging a pull request (it comes with 56's Ship card); voice, widgets, the Watch, Android; an iPad layout of its own;
end-to-end encryption between the phone and the Mac.

## 9. Phases

The launch scope for the phone is unchanged; the order is. Each phase ends in something you do on a real iPhone.

| Phase | Scope | Done when |
|---|---|---|
| **PP-0 · Spikes** | PiopioKit in an iOS target; a first transcript in SwiftUI against a fixture; an encrypted push through a test relay, decrypted by the extension, answered from the notification; what App Review asks of an app that needs your own cloud; the oldest iOS version | Each has a written answer, and the push is answered from a locked phone |
| **PP-1 · The way in** | The gateway on the Worker and the server; pairing (§5.1), signed requests, PP5's table; versions (PP15); paging and resume (§5.5); Phones in Settings; a first TestFlight build sent to review | A paired phone lists the Mac's conversations; a removed one is refused at once; a request changed by the gateway is refused by the Mac |
| **PP-2 · Needs you** | `decisions.*`, with the Mac's Home and tray on it; the relay; notifications with Allow, Deny or Review; the decision screen with the last messages as plain text, and a reply | An approval answered from the lock screen runs, and the Mac's tray clears |
| **PP-3 · Read and write** | Home's one list, the transcript with process lines, visuals and diffs, the composer with photos, queue, steer and Stop, a new chat | You steer a Build session on the Mac from the phone and read the answer as it streams |
| **PP-4 · Away from the Mac** | The last state on the phone, Continue in the cloud, Keep this Mac awake, Live Activity | A `/goal` run shows its round on the lock screen until it's done |
| **PP-5 · The rest of the launch scope** | Apps and the Library (35 L5); a Build session started on your server (PAR10) | An app pinned on the Mac opens on the phone with its last data |
| **PP-6 · Testers** | The App Store record and privacy labels; the canvas's eight journeys on a real iPhone, with the Mac awake and asleep; two weeks of testers | No data loss, and no approval that ran differently from what it showed |

## 10. Tests

| Test | Expected |
|---|---|
| The gateway changes a command's text on its way to the phone, and you press Allow | "Changed"; nothing runs; the phone shows the real one |
| The gateway sends the Mac a message no phone signed, or the same signed one twice | Refused, and noted in the Mac's log |
| The gateway swaps the phone's public key while pairing | The Mac refuses the phone |
| A QR code scanned twice, or after five minutes | The second and the late one are refused |
| Allow on the phone and Deny on the Mac at the same moment | One takes effect; the other says what was decided |
| Allow from a notification with the Mac asleep | "Not sent: your Mac is asleep"; nothing runs when it wakes |
| A 40-line command | The notification offers Review only |
| `settings.set`, `projects.add`, or "always" for a command, from a paired phone | Refused by your cloud and, sent past it, by the Mac |
| A new protocol method without an entry in PP5's table | The test suite fails |
| A conversation with 2,000 items over a slow connection | The last page first; older ones as you scroll |
| Ten minutes in the background during a run, then back | What was missed, or a fresh last page; no duplicated or missing items |
| A message sent as the connection drops, then sent again | One message |
| A phone two versions behind meets an unknown item and an unknown decision | A grey row; "Answer this on your Mac" |
| The relay's storage and logs after 100 notifications | Handles, Apple's tokens and counts; no readable text |
| The relay is down | Everything works in the open app; the Mac says notifications aren't arriving |
| The phone is removed while its app is open | The socket closes at once; what it kept is wiped |

## 11. Open questions

- **The relay (PP4), confirmed 2026-12-18.** Still to settle: where it runs, who keeps it up, and its line in the
  privacy policy.
- **End-to-end encryption for Mac items:** after the launch, or with PP-1 while the pairing is being written?
- **Should reading be signed too,** or only acting? Signing everything is simpler to reason about; the proposal is everything.
- **Notifications for a finished run:** every run, only those you asked to follow, or only those over a few minutes?
- **How many conversations to keep on the phone:** 30?

## 12. What it replaces

| Where | It said | Now |
|---|---|---|
| 30 §6, §8, CT6 | The Apple key is a secret of your Worker, which sends the notifications | PP4: Piopio's relay |
| 30 §6 | Merge a pull request and take over Live View from the phone | After the launch (§8) |
| 52 PH1 | Mac items first, cloud chats later | Together (PP1) |
| 52 PH5, canvas D4 | Trust in your relay is the same as for your cloud agents | Not quite: PP3 and PP7 add signatures and the hash |
| Canvas D6, J2, A6 | One short line in one place, the whole command in others | PP8 |
| Canvas, "Piopio hosts nothing" | Nothing hosted | One relay that can't read what it carries |
| Canvas, "What can be shared" | PiopioKit 20,800 lines and PiopioTranscript 18,000 | 10,465 (7,723 of them generated) and 8,978, counted 2026-12-17: half |
| Canvas, phases | The transcript, then approvals and push; TestFlight last | Approvals and push first; the first review after PP-1 |
| Canvas A4 | The approval mode as a control | A label |

The canvas's recommendations D1 (one list), D2 (one order), D3 (needs a cloud), D5 (iPad), D7 (new chats in the cloud)
and D8 (Live Activity, Keep awake) are taken as they were. 03 gains §5.5, 47 a guarantee, and 56 its gates as decisions.

## 13. Checked and not checked

**Checked in the code (2026-12-17):** `bridge.ts` answers only `app.tool` and `app.consent`; the Worker and the server
accept only the owner token, with no notion of a device; `Snapshot` carries every item of a conversation, and no method
reads a page; `engine.hello` returns `protocolVersion` and nothing compares it; `PromptBroker.respond` fails on a second
answer, which PP7's "already" builds on.

**Checked outside:** [Zulip's documentation](https://zulip.readthedocs.io/en/latest/production/mobile-push-notifications.html)
gives the same reason for a relay and encrypts notifications through it.
[App Review's guidelines](https://developer.apple.com/app-store/review/guidelines/) ask for demo access (2.1), consent
before sharing data with third-party AI (5.1.2) and rules for web apps inside an app (4.7); 4.2.7's conditions for
remote desktop clients include the local network, and whether a reviewer would apply them here is unknown.

**Not checked:** how long a Live Activity runs and whether its updates can be encrypted (PP17 assumes not); whether App
Attest fits the relay; how much content an expanded notification shows; how PiopioKit builds for iOS (three of its files
use processes or the home folder); what the relay costs.

## What's built (2026-12-19)

PP6's one list, on the Mac, without the phone: `decisions.list`, `decisions.answer` and `decisions.changed`
(packages/engine/src/decisions.ts), with four sources. A factory's gates (56 SF29); what an open Build session or chat
waits on you for, its prompts and its connector cards, kept from its own events (`sessions/waiting.ts`,
`conversation-decisions.ts`); your agents' approvals, from their Inbox (`agent-decisions.ts`); and side offers and
proposals (`side-decisions.ts`). Each carries its exact content as text, its answers (which a glance may give: Always
allow and approving a plan are Mac-only, side offers aren't answered from a glance) and a hash; an answer is taken only
for that content, and the first one counts (PP7). Home's Waiting on you, the sidebar's count and notifications read
only this list; a notification has answer buttons when the whole content fits (PP8), and a conversation you're looking
at doesn't notify.

The cards inside a conversation moved over the next day (2026-12-20): the composer's tray and its prompt cards, a
chat's connector cards, an agent's approval card (with the arguments you changed) and side cards all answer through
`decisions.get` and `decisions.answer`, which carries a plan's edited steps and an agent call's edited arguments and
returns the conversation a side card opened. `sessions.decide` and `sessions.side.answer` are gone. Two older methods
stay, for other clients: `sessions.respond`, which the `piopio` command line and outside agents (41) use, and
`agents.decide`, which the Mac calls on your cloud for an agent hosted there. The phone, the
relay and signed answers (PP1–PP5, PP7's signatures) aren't built.

## What's built (2026-12-21): the app, over an example

`apps/ios` is an iPhone app (iOS 26 or later, universal; an iPad runs the same screens) that talks to a made-up cloud
on the phone itself. The next section is how it reaches a real one; the relay and notifications (PP4, PP8) aren't built.

- **Where things are.** `PiopioPhoneKit` (in `apps/mac/Package.swift`, tested with `scripts/swift-test.sh`) has the
  logic: `PhoneClient`, what a phone may ask, which the gateway's client will conform to; `PhoneStore`; Home's list
  (PP9); and `DecisionCard`, the rules for offering a decision. `apps/ios/Piopio` has the screens. Build with
  `scripts/build-phone.sh`.
- **Screens:** the first run, Home's one list with search, a project, a conversation (streaming, the activity line and
  its steps, Markdown, tables, code), the tray for a decision, queue, steer, Stop, a new chat, and the Mac asleep.
- **Decisions:** the exact content as plain text, only the answers with `phone: true`, and the shown hash with each
  answer. Home answers in place only when the row shows the whole content.
- **The example** (`DemoClient`) uses the protocol's own types and events, so it's also the way in for App Review
  (PP18). Launch arguments for captures: `-example YES`, `-open <id>`, `-macAsleep YES`.
- **PP14 holds:** the transcript is SwiftUI. The words of the activity line moved from the Mac's transcript to PiopioKit
  (`ToolWords`), so both say the same.
- **PiopioKit on iOS:** it builds without the five files only the Mac needs. One of them looks up a private function
  (`ProcessSandbox`), which App Review would refuse.

**Found, for PP-1 (solved there in the phone's client, `Lenient`):** the generated Swift types throw on a `kind` they don't know, in a transcript item and in a decision,
so one new kind from a newer Mac would fail a whole conversation or list. PP15's grey row needs the generator to give
those types an `unknown` case, as `SessionEvent` has.

**Not in the screens yet:** photos in a message, visuals, a session's whole diff, older pages, the last state kept on
the phone (PP12) and Continue in the cloud (PP13).

## What's built (2026-12-21): the way in (part of PP-1)

A real iPhone client reaches your Mac through your cloud, on a Worker and on your own server alike.

- **The gateway** is one implementation for both clouds (`packages/runtime/src/phones.ts`): `POST /v1/phone/pair`, the
  phone's socket `GET /v1/phone/ws`, and one request without a socket, `POST /v1/phone/request`. It checks the device
  token and PP5's table, and passes requests to the Mac over the Mac Bridge.
- **The Mac** (`packages/engine/src/phones.ts`) checks the seal, the signature, the nonce, the run, the time and the
  table again, as if the cloud were hostile. Each phone socket is a connection of its own to the engine. Paired phones
  are in `phones.json`, readable by you only.
- **PP5's table** is `PHONE_ACCESS` (`packages/protocol/src/phone.ts`). A new method doesn't compile without an entry.
  `sessions.live` and `session.live` were added: what each conversation is doing now, for Home's Running.
- **Settings › Cloud › Phones:** the paired phones, Add a Phone with its QR code, and Remove, which closes the phone's
  socket at once. If your cloud doesn't answer then, the Mac refuses the phone anyway and tells your cloud later.
  Disconnecting your cloud forgets its phones.
- **The iPhone:** its scanner, a confirmation that says where the code leads, the key in the Secure Enclave, the pairing
  in the Keychain (this device only), your server's certificate pinned, reconnection, the Mac asleep told apart from no
  connection, versions that don't fit (PP15), and the way back to the first screen when the Mac removes it. An unknown
  item is a grey row; an unknown decision says to answer it on the Mac.

**Tests.** `packages/engine/test/phones.test.ts` and `packages/cloud/test/phones.test.ts` run one journey
(`phone-journey.ts`) on each cloud, with the attacks: a key swapped while pairing, a spent or made-up code, a request
altered, replayed, late, unsigned or for another Mac, and calls outside the table. `scripts/phone-e2e.sh` runs the
app's own client and store against a real server and Mac engine.

**Not built in PP-1 yet**
- **With the Mac asleep, nothing in your cloud answers the phone.** Agents and chats there are reached through the Mac
  for now, so a new chat starts on the Mac.
- Paging and resume (§5.5), so a long conversation arrives whole each time it's opened.
- "Allowed from iPhone" on the Mac's record of an answer (§7), Face ID to open (PP16), and TestFlight (PP18).
- A cloud set up before this needs Update before a phone can pair.

**Found on the way**
- **Your own server's certificate, when it was set up on a Mac, couldn't be read by an iPhone:** macOS's openssl writes
  the curve out in full, and Apple's TLS doesn't take that. New ones name the curve. An older server needs a new
  certificate and to be connected again; Add a Phone says how.
- **For App Review (PP18):** the app declares `NSAllowsArbitraryLoads`, because App Transport Security refuses a server's
  own certificate on a named host before the app can check it against the one in the code. It only talks https, and
  without a pinned certificate only to ones the system trusts.
