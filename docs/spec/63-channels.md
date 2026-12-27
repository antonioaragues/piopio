# 63 · More channels: Slack, Microsoft Teams, and what comes after

Status: **built: the shared layer with Telegram on it (CN-0, §4.6) and Slack in private messages, on the Mac and on a
server (CN-1, §5.7), both on 2026-12-27 and tried on a real Slack, but for a real sleep. No other channel is.** Answered by
the user on 2026-12-24: it's for them **and their team**, a second channel asks before becoming the preferred one
(CN8), and Discord comes third (§10). On 2026-12-26 they confirmed what CN-0 rests on: CN1, CN7, CN9, CN10, CN11 and
CN12. On 2026-12-27 they confirmed what CN-1 rests on (§5.6), and CN15 for **Slack's channels (CN-2, §9.1): built,
but not tried on a real Slack yet**. The same day they confirmed CN2 on Cloudflare: **Slack answers with the Mac off from
a Cloudflare account (CN-3, §8.2): built, not tried there yet**. Whether to build Teams waits for its spike.

**2026-12-26:** the user approved the journey in [the design](../design/channels/) and asked for connecting to be as
simple as possible. §5.1, §6.2, §7.1 and CN6 were rewritten for that, from the platforms' own pages.
**Slack was tried for real the same night** (§5.5): it works as §5.1 says, and it changed how Cloudflare listens (CN2).

It comes from the user's question: which channels besides Telegram could we build? Slack and Teams were the first two
named. It builds on 06 §5 (channels), 13 §5.3 (Telegram from the cloud), 19 S4 and CH-T0 (Telegram from the Mac), 27
AU7 (where an automation's result goes), 30 (channels are add-ons, per agent), 33 §5 (reaching a server) and 57
PP6–PP8 (decisions approved by what you saw). It replaces 06 §5.5's one line on Slack and Discord, and corrects 33 §5,
which says Slack needs a public address (CN2).

**The idea in one line:** an agent gets an address where you already talk, set up from its chat and working from this
Mac, with no public address to open.

## 1. Which channels

What decides the order is whether the Mac can **listen by itself**, by polling or by opening a socket. A channel that
only calls a public address leaves out everyone without a cloud, and new agents start on the Mac (30 CT1).

| Channel | Mac listens by itself | Who it's for | What gets in the way | Verdict |
|---|---|---|---|---|
| **Slack** | Yes, Socket Mode | Work; small teams and communities | An app per agent; some workspaces need an admin's yes | **First** (§5) |
| **Microsoft Teams** | Yes, socket mode, in public preview | Work, in companies on Microsoft 365 | The organization must allow custom apps; Microsoft recommends the socket only for development and testing | **Second** (§6) |
| **Discord** | Yes, its Gateway | Friends, communities, people who live there | Its app and its key are made by hand on Discord's site | **Third**: little new work after Slack (§7.1) |
| **Email** | No | Reaching anyone, long results, people who will never install anything | A domain on Cloudflare; a sender is easy to fake | **Fourth**, cloud only (§7.2) |
| **WhatsApp** | No | What most people around you use | Meta's rules on AI assistants, which keep changing (§7.3) | **As planned** (13 §5.5): last, EEA first |
| **Google Chat** | Yes, by Pub/Sub | Companies on Google Workspace | A Workspace account and a Google Cloud project with billing | If someone asks |
| **Mattermost, Matrix** | Yes, by socket or long polling (to check) | People who host their own | A small audience | If someone asks |
| **SMS** | No | Reaching any phone | A paid number and sender rules by country; plain text only | No. The phone app (57) covers reaching you |
| **Signal, iMessage** | — | — | No official way for a bot. Unofficial automation is a non-goal (01) | No |

The phone app (57) stays the way to use Piopio away from the Mac. A channel reaches **one agent**, as messages (30).

## 2. What there was, and what it was missing

Read in the code on 2026-12-24, before CN-0, which fixed all of it but the second point.

- **Telegram is built twice.** `engine/src/channels/manager.ts` polls on the Mac and `cloud/src/telegram.ts` takes the
  webhook. Pairing, unknown senders, answering and sending are written in both. Two more channels that way would make
  six.
- **"Telegram" is written into the rest:** a contact's `channels` and `preferred`, the definition,
  `AutomationDelivery`, the agent's prompt, the pasted-token check, Setup, Overview, and moving to the cloud
  (`pack.telegram`).
- **An answer can be lost on the Mac.** What came from Telegram and waits for its answer is kept in memory and matched
  **by its text** (`waiting`). After a restart the answer stays in Piopio. The cloud keeps it by operation
  (`owed`), but only once the turn has started: a stop just before lost the message there too.
- **You can't approve from a channel.** Telegram says "Open Piopio to answer", and from the cloud it says nothing at
  all. 06 AS1 promised buttons.
- **A question can go missing.** `ask_owner` keeps its question and its options in the call, and only the answer's
  text goes to Telegram. A turn that only asks sends nothing there.

## 3. Decisions

Confirmed: all of them. CN2 on Cloudflare was confirmed on 2026-12-27, with CN-3.

| ID | Decision |
|---|---|
| **CN1** | **One layer, small adapters.** Pairing, who may write, what's owed, sending, approvals and questions are written once in `@piopio/runtime`, for the Mac, the server and Cloudflare. An adapter only connects, reads, writes and formats (§4). Telegram moves onto it first, with nothing changing for its users. |
| **CN2** | **We open the connection wherever the platform lets us.** Slack and Teams by socket on the Mac and on a Piopio Server, as Telegram by polling. On Cloudflare too, for Slack: a scheduled Worker holds the socket in short turns and wakes the agent only when something arrives (§8.1). Telegram and Teams call the Worker there. *Until 2026-12-26 this said HTTPS, which asks for a click on Slack's site.* |
| **CN3** | **One app per agent,** as Telegram has one bot per agent (AQ1). Rita has her own name and picture in Slack, and there's no routing to explain. An app shared by several agents isn't built. |
| **CN4** | **Your own app, in your own workspace.** Piopio makes it for you with the platform's own tool, signed in as you, or you make it from a link. Piopio publishes no app and runs no service in between: messages go from Slack or Microsoft to your Mac or your cloud. |
| **CN5** | **Direct messages first, then channels on Slack.** You and your team write to the agent in private from the first version (CN6). Channels come right after, before Teams, with their own rules (CN15, §9), because there others read the answers. Until then a mention gets one fixed line: "Write to me directly". |
| **CN6** | **Nobody types a code if the platform already says who they are.** The owner is known from signing in (Slack, Teams), from the link (Telegram) or from who owns the app (Discord). A one-use code, valid for an hour, stays only as the way out when that fails or the app was made by hand. **A teammate** just writes to the agent: in a workspace or an organization, where the platform vouches for them, it tells them once that it has asked you, asks you in Piopio, once per person, and says nothing else until you answer. Whoever you let in becomes a contact, never the owner. On Telegram and Discord anyone in the world can write, so there you send an invitation link or code, valid for a day. |
| **CN7** | **A person is an id from the platform, never a name or an email.** Slack: team and user. Teams: tenant and user object id. Names and pictures can be changed by whoever has them. Anyone unpaired follows `unknownSenders` (06). |
| **CN8** | **Same person, same conversation** (AQ3). What you write on Slack goes on in the agent's chat in Piopio. The answer goes back where the message came from. What it sends on its own goes to your preferred channel, and pairing a second channel **asks** before changing it (today, pairing Telegram takes it over). |
| **CN9** | **What's owed survives.** Every message is handled once, by the platform's id, and saved before it's confirmed. The answer owed is kept on disk by operation, not by text, on the Mac too. |
| **CN10** | **Allow and Deny, only when you see all of it.** The owner's paired chat gets the decision (57 PP6) with its exact content. Buttons appear only when the **whole** content fits in the message; otherwise it says "Open Piopio to answer". The answer carries the hash of what was shown. Never Always allow, never edits: those stay in the app. An answer given elsewhere replaces the buttons with who and when. **Approve from here** is a switch per channel, off until you turn it on: a channel can't sign your answer as the phone does (57 PP3), so whoever controls that account can press Allow. |
| **CN11** | **Questions go out as questions.** `ask_owner` sends its question with its options as buttons, or numbered where there are none. The first answer counts, as in the app. |
| **CN12** | **Secrets never reach the model.** Where there's one to paste, it goes in the agent's chat, caught before the transcript as Telegram's is, or in the channel's sheet in Setup. They live in the Keychain, the server's store or the object's storage. |
| **CN13** | **Say who else can read it.** A company's Slack or Teams belongs to the company, whose administrators may be able to read messages and remove the app. The setup says so in one sentence before the first step. |
| **CN14** | **Text and pictures out, text in.** As Telegram today. Files and voice notes in are one job for every channel, after 42 VC2, not one per adapter. |
| **CN15** | **In a channel, nobody is the owner.** An agent works only in the channels you allow, answers only when mentioned, and has a contact's rights there even when you're the one asking (06 AS2). Approvals and anything private go to your DM (§9). |

## 4. The shared layer

### 4.1 The adapter

It replaces 06 §5.1's sketch. As built, in `packages/runtime/src/channels/adapter.ts` (shortened):

```ts
interface ChannelAdapter {
  id; name: string;                               // "telegram", "Telegram"
  limits: { text: number; buttons: number };      // buttons: 0 where there are none
  secrets(text: string): ChannelSecrets | undefined;                            // recognizes what the owner pasted
  check(secrets): Promise<{ account: string; place?: string; link?: string }>;  // "Rita", "Acme"
  pairing(account, code): { link?: string; byHand: string };                    // how the owner shows it's them
  listen?(secrets, on: (event: Inbound) => Promise<void>, signal, options?): Promise<void>;  // Mac, server, §8.1
  receive?(request: Request, secrets): Promise<{ events: Inbound[]; response: Response }>;   // Telegram and Teams on Cloudflare
  send(secrets, to: Address, message: ChannelMessage): Promise<{ id?: string }>;
  update?(secrets, to: Address, id: string, message: ChannelMessage): Promise<void>;
  working?(secrets, to: Address): Promise<void>;  // "typing…"
  direct?(person: string): Address | undefined;   // to write to someone who hasn't written yet
}

type Inbound =
  | { kind: "message"; eventId: string; person: string; to: Address; text: string; name?: string; private: boolean; opened?: string }
  | { kind: "button"; eventId: string; person: string; to: Address; messageId: string; value: string };
type ChannelMessage =
  | { kind: "text"; markdown: string } | { kind: "picture"; … }
  | { kind: "card"; text: string; buttons: { label: string; value: string }[] };   // a decision or a question
```

- `person` is CN7's id. `Address` is what the adapter needs to answer there (a Slack DM and its thread; a Teams
  conversation and its service URL). The layer stores it and doesn't read it.
- `on` returns once the event is **saved**, not once it's answered. Only then does the adapter confirm it.
- A message out is Markdown, a picture or a card. Each adapter turns it into its platform's format, except a card's
  text, which goes out **exactly as it is**: formatted, a link would hide where it goes.
- `opened`: they opened the chat rather than wrote, with the code of the link they came by.
- An adapter keeps nothing: `listen` is given how far it had read, so it runs in turns in a plain Worker too (§8.1).
- It throws a `ChannelError` that says whether trying later may work, and after how long.

### 4.2 The path of a message

1. The adapter receives it and checks it's really from the platform.
2. An event id already seen is confirmed and dropped. A new one is saved, then confirmed.
3. Not private: on Slack, §9.1. Where the agent can't answer in channels yet, CN5's fixed line, at most once a day per
   place, and it ends here.
4. The person is looked up among the contacts. Unknown: a valid pairing code pairs; anything else follows
   `unknownSenders`.
5. `/pause` and `/resume` from the owner, and an agent paused or over budget, as today (06 AS3–AS4).
6. The event is saved **in the same write** as the durable task that will answer it, in the agent's own store. That task
   starts the turn in the person's conversation, sleeps until it ends, and sends the answer, so a stop anywhere in
   between neither loses nor repeats it.
7. When the turn ends, the answer goes out in parts that fit, then its pictures, and the debt is cleared. If the
   platform refuses, it's tried again as it asks (`Retry-After`), up to an hour; then a note in the agent's chat says
   it didn't arrive.

A send that fails halfway may repeat a part. A repeated part is better than a missing one.

### 4.3 What changes in the data

CN-0 added only `approve` to `channels.telegram` (CN10). The rest comes with Slack.

```jsonc
// agent.json
"channels": {
  "telegram": { "bot": "secret:TELEGRAM_AGT" },
  "slack":    { "bot": "secret:SLACK_BOT_AGT", "app": "secret:SLACK_APP_AGT", "team": "T012AB3CD" },
  "teams":    { "appId": "…", "tenantId": "…", "secret": "secret:TEAMS_AGT" }
},
"contacts": [{ "id": "owner", "channels": { "telegram": "1234567", "slack": "T012AB3CD/U045EF6GH", "teams": "<tenant>/<object id>" }, "preferred": "slack" }]
```

- `preferred` and `AutomationDelivery` gain `slack` and `teams`. An automation can only pick a channel its agent has,
  as with Telegram today (`automations/service.ts`).
- Existing definitions load unchanged. Telegram's state (how far it was read, the pairing code) stays where it was, on
  the Mac and in the cloud, so nobody has to connect a bot again.
- The prompt's sentence about Telegram becomes one line with the channels connected and what each can show.
- A move to the cloud carries `channels: {…}` in place of `telegram`. Until both sides are updated, the old field is
  still read.

### 4.4 In the app

- **Setup › Where you reach it** lists Piopio, then each channel: **Connected** with its account ("Rita in Acme"), or
  **Connect…**. It opens a sheet with the steps, each checked as it's done, and a **Disconnect** that forgets the
  tokens.
- **Asking works too:** "I'd like to talk to you on Slack" in the agent's chat gives the same steps.
- **When it stops working** (a token revoked, the app removed), the row says what happened and what to do, and the
  agent shows as needing you in Overview. Trying forever in the log isn't enough.
- **The guide** gets one article, `docs/guide/channels.md`, with what Telegram has now in `connect-your-apps.md`, in
  the commit that builds Slack.

### 4.5 Connecting, as short as each platform allows

| Channel | The first agent | The next ones | How it knows it's you |
|---|---|---|---|
| **Slack** | Paste a line in Slack, bring back a code | One click | The sign-in |
| **Telegram** | Make a bot with BotFather, paste its key, press Start | One tap in Telegram | The link |
| **Discord** | Make an app on its site, paste its key, press Add | The same | The app's owner |
| **Teams** | Sign in in the browser, press Add | Press Add | The sign-in |

- **At most one thing to paste,** with a Paste button, checked at once. A wrong key says which one was expected.
- **The agent writes first** when it's ready, so there's nothing to test. Then the one question of CN8.
- **What can wait, waits:** approving from there, channels and teammates are off or empty, in Setup.
- **By hand** stays as a link in the sheet when the short way fails or the company doesn't allow it.

**Telegram's next agents.** Since Bot API 9.6 a bot can make others: Piopio turns on `can_manage_bots` on your first
bot, opens `t.me/newbot/<your bot>/<suggested name>`, you press Create, and `getManagedBotToken` gives the new key. The
first bot can then always get the others' keys, so losing its key loses them all. A bot of Piopio's own would save the
first key too, but Piopio could read everyone's keys: CN4 says no.

### 4.6 What CN-0 built (2026-12-27)

| Where | What |
|---|---|
| `packages/runtime/src/channels/` | `adapter.ts` (§4.1), `layer.ts` (§4.2, pairing, approvals, questions; one per agent, `core.channels`), `telegram.ts` (its adapter) |
| `packages/engine/src/channels/manager.ts` | On the Mac and a server: keys in the Keychain, one listener per bot |
| `packages/cloud/src/telegram.ts` | On Cloudflare: the webhook, and bots connected before this |

**What people notice on Telegram:**

- **A question comes with its answers as buttons.** Writing one instead works too, and takes the buttons away.
- **Allow and Deny, once the owner turns them on** by writing `/approve telegram on` in the agent's chat in Piopio
  (`off` stops it). It isn't taken from Telegram, and the agent can't do it. A switch in Setup comes with Slack.
  Pasting a new bot turns it off; moving the agent keeps it.
- **A cloud agent says there when it needs an OK,** as the Mac's did.
- **An answer that couldn't be sent** for an hour leaves a note in the agent's chat.

**How an approval is safe:** the card holds every word Home shows, or has no buttons. The answer carries the hash of
what was shown: if it changed since (edited on Home, say), nothing is done and the new version is sent. Only the person
it was sent to can press it, and only while the switch is on. Answered anywhere, the card says how, where and when.

**Learned on the way:**

- A webhook asks only for messages until there's someone paired to press a button; then it's set again, keeping what
  waits. Bots connected before are brought up to date when their agent wakes.
- The Mac didn't look for a bot's key again if it started before the Keychain could be read, so the bot stayed deaf.
  It does now, when the app connects.
- If Cloudflare stops the object in the middle of a turn, the answer comes by itself, but up to some 35 seconds later:
  the Agents SDK sets the alarm for work under way 30 seconds ahead. Any message wakes it sooner.
- Miniflare's eviction blocks Node, and with it a fake platform living there. The cloud's test ends the Worker's
  process instead, and starts another on the same storage.

**Left for later:** CN8's question and the Setup row (CN-1); `/pause`, and what an agent says when it's paused or over
budget, still show only in Piopio.

**Not tried yet:** a real Telegram, with a real press on Allow.

## 5. Slack

### 5.1 Setting it up

One line to paste in Slack and one code to bring back, once per workspace. Slack's own command-line tool does the rest
(Apache-2.0, about 10 MB, downloaded when it's first needed and checked by its hash).

1. **Copy and Open Slack.** Piopio runs `slack login --no-prompt`, which gives a line, `/slackauthticket …`. You paste
   it in any conversation and Slack asks you to confirm, in the name of "Slack CLI"; the sheet says so beforehand.
2. **Paste the code** Slack shows. With it Piopio has the workspace and your user id, so you're the owner (CN6).
3. **Piopio makes Rita:** `slack deploy` creates the app from the manifest, installs it, and hands both keys to the
   program named in its `deploy` hook, so nobody sees them. Not `slack run`, which would call her "Rita (local)".
4. **Rita writes to you** in Slack, and the sheet asks the question of CN8.

**The next agent** is step 3 alone. The sign-in can create apps in your name, so it lives in Piopio's own folder, not
the tool's usual one, and Setup has a way to sign out.

**If an administrator has to approve it,** the tool sends the request and can tell when it's answered. The sheet can be
closed: Piopio finishes by itself.

**By hand,** if the tool can't be used: `https://api.slack.com/apps?new_app=1&manifest_json=…` with everything filled in,
then two keys to paste (the `xoxb-…` from **Install App** and an `xapp-…` with `connections:write` from **Basic
Information › App-Level Tokens**) and the code of CN6. `auth.test` gives the workspace and the bot's name, and one test
connection checks the other key.

**Other ways looked at:** a *configuration token* from Slack's site also creates the app and its `xapp` key
(`apps.manifest.create` with `generate_app_token`), but has to be found on a page, lasts 12 hours, and leaves the
install to do. A normal "Sign in with Slack" can't ask for a bot's permissions from a desktop app.

**The manifest** *(as built: `slackManifest`)*: the agent's name; `settings.socket_mode_enabled` and `interactivity` on;
`features.app_home.messages_tab_enabled` on and not read-only; the bot event `message.im`, and `app_mention` for CN5's
line; the bot scopes `chat:write`, `im:history`, `im:write`, `app_mentions:read` and `files:write` (pictures), and three
CN-1 needed: `im:read` (its own conversations, to look for what came while it was off), `reactions:write` (the 👀) and
`users.profile:read` (the name of someone new, for the question about them). CN-2 added `channels:read` and `groups:read`:
what a channel the agent is in is called, and whether another company shares it. No scope reads what's written in
channels, or the member list.

### 5.2 Receiving

- **Mac and server:** `apps.connections.open` with the app token gives the address of a WebSocket. Each event carries
  an `envelope_id`, which goes back as the confirmation within 3 seconds, after it's saved (§4.2).
- **Slack renews the connection** and warns first (`disconnect`, `refresh_requested`). The new one opens before the
  old one closes. Up to 10 can be open, and an event may arrive on any of them.
- **One place listens.** With the same app open on the Mac and on a server, each would get part of the messages. A
  move stops one before starting the other.
- **After sleeping,** Slack's three retries over a few minutes aren't enough. On connecting, the Mac asks each paired
  DM for what came after the last message it saw (`conversations.history`, which `im:history` allows) and handles it
  in order, without repeating any. Messages over a day old become one note in the agent's chat instead of late
  answers. Internal apps keep the normal limits on that call (50 or more a minute), which CN4 gives us.
- **Ignored:** its own messages, other bots, edits and deletions, and anyone from another workspace.
- **Cloudflare:** the same socket, held in turns (§8.1). HTTPS isn't used: the address can be set by API, but Slack
  sends nothing until someone verifies it by hand on its site.

### 5.3 Sending

- `chat.postMessage` with `markdown_text`, which takes Markdown as the model writes it, up to 12,000 characters. We
  split at 3,800, as Telegram's are, since Slack advises under 4,000.
- A message written in a thread is answered in it. It's still the same conversation (CN8).
- **Working:** a 👀 reaction on your message, which stays as "seen". Slack's status for assistants
  (`assistant.threads.setStatus`) would open a thread, and answers here aren't in one.
- **Buttons** are Block Kit's. The click arrives by the same socket, and the message is rewritten with the result.

### 5.4 Fine print

- A free workspace holds 10 apps, custom ones included. With one per agent it matters, so the sheet says it.
- Slack says Socket Mode apps can't be in its Marketplace. Ours never will be (CN4).
- Slack as a **connector** (reading your channels, 12 C2) is another thing, still waiting. The Setup row says "Talk to
  Rita on Slack", so nobody expects her to read the workspace.

### 5.5 What the trial showed (2026-12-26)

Slack's CLI 4.17.0 on a new free workspace, with two throwaway apps, Rita and Coach:

| | |
|---|---|
| Signing in with no terminal | Works. The line was still good after 3 minutes; the sign-in lasts 12 hours and has a key to renew it (renewing wasn't tried) |
| Making an agent | 2.5 to 2.8 seconds each, both keys included, with clean names |
| Knowing who the owner is | The sign-in gives the user id: Rita wrote first, with no code |
| Messages by socket, a button | 0.3 seconds; the button arrives and is replaced |
| A message sent while asleep | Found with `conversations.history`; 30 calls in a row weren't limited |
| Cloudflare by HTTPS | The address was accepted by API and never called. Verifying it by hand failed too, on a temporary Cloudflare account; why isn't known |
| Cloudflare by socket | Works (§8.1) |

**Learned on the way:** the tool wants its `--config-dir` to exist, and adds arguments to the hooks' commands.
**Not tried:** a workspace where an administrator approves apps, one on Enterprise, the app's picture, renewing the
sign-in, and a Piopio Server.

### 5.6 What CN-1 rests on (confirmed 2026-12-27)

1. **An app per agent** (CN3). On a free workspace that's 10 agents at most, and the sheet says so.
2. **The app is yours, in your workspace** (CN4).
3. **The sign-in is kept,** in Piopio's folder, so the next agent is one click. It can create apps in your name; Setup
   signs out.
4. **One sentence on who else may read it,** in the sheet (CN13).
5. **Direct messages only** (CN5), until CN-2. Mentioned in a channel, it says "Write to me directly".
6. **Your team gets in without codes** (CN6): it says once that it has asked you, then nothing until you answer.
7. **What your team can hear.** A contact's conversation reads the agent's **shared memory** (`core.ts`
   `partitionsFor`), where what your other agents tell it is kept too. Letting someone in says so, with a link to look
   through it first.
8. **After sleeping,** each message of the last 24 hours is answered once; older ones become one note in its chat
   (§5.2).

**Limits:** it reads text, not files or voice notes (CN14). An agent moved to Cloudflare had no Slack there until CN-3 (§8.2),
and the move says so before it starts.

### 5.7 What CN-1 built (2026-12-27)

- **The adapter,** `runtime/src/channels/slack.ts`: the socket, renewed every 10 minutes with the new one open before the
  old one closes; sending, buttons and pictures; and on each connection, what came while nobody listened. Messages found
  that way have the same id as by the socket, so none is answered twice.
- **Making the app,** `engine/src/channels/slack-tool.ts`: Slack's tool 4.17.0, downloaded when it's first needed and
  checked against its hash. The keys pass through a file only you can read, deleted at once, and never reach the log.
  An app that waits for an administrator is tried again every 10 minutes, also after a restart.
- **`channels.*`** in the protocol, for the sheet and Setup. A phone can't use any of them. For an agent on a server the
  sign-in stays on the Mac and only its keys go there.
- **Letting someone in** is an approval that no call waits on (`safety.about`): it's answered on Home, in the chat or on
  the phone, never "always". The card says how many things the shared memory holds, and opens them.
- **In the app:** the sheet (`Channels.swift`), Setup's rows, **Reach it on** in the details, the card when Slack stops
  working, "Slack, 10:42" over what you wrote there, and Slack as an automation's result. The agent shows the button to
  connect it with `offer_channel`.
- **Moving:** the keys go with it to a server, and neither place listens during the move. To Cloudflare too since CN-3
  (§8.2).

**What it doesn't do:**

- Replies inside a thread aren't found after sleeping: Slack lists those thread by thread.
- **Stop Waiting** only stops Piopio: the request stays with the administrator. **Disconnect** leaves the app in Slack.
- A question about someone new stays on Home if Slack is disconnected meanwhile.
- When Telegram takes a bot's key back, the agent doesn't say so yet, as Slack's does.

**Tried on a real Slack (2026-12-27),** by the user on their Mac: the tool downloaded and checked, 23 seconds between the
line and the code, a second agent in one click, and someone else let in, without reaching what's the owner's. No key was
left in Piopio's log or in the tool's.

**Still to check there:** what came while the Mac slept (in that try it hadn't gone to sleep; the engine's test covers
it), making again an app already made, what the tool prints when an administrator has to approve, and the way by hand.
Its names (**Next**, **Create**, **Install App**, **Basic Information**, **App-Level Tokens**) match Slack's
documentation, which doesn't name **Bot User OAuth Token**.

## 6. Microsoft Teams

### 6.1 What changed

Until this year a Teams bot needed a public HTTPS address and usually an Azure subscription, which left the Mac out.
Two things removed that:

- **Teams-managed bots:** Microsoft's CLI (`teams app create`) registers one without Azure.
- **Socket mode:** the bot opens the connection. It's in **public preview**, for newly created bots, and Microsoft
  recommends it for developing and testing; for production it asks for HTTPS.

So Teams from the Mac is built and labelled **Preview** in Setup, with the reason in one sentence. If Microsoft
withdraws or changes the socket, Teams stays for Cloudflare and for servers with a public address.

### 6.2 Setting it up

**What you need:** a work or school account whose organization lets you upload custom apps. Many don't. Whether a free
personal account works wasn't confirmed; we assume it doesn't.

1. **Sign in to Microsoft.** Piopio runs Microsoft's CLI, which opens the browser; a code is only for a machine without
   one. The permissions are broad (creating app registrations and Teams apps), so the sheet says what they're for. The
   sign-in says who the owner is (CN6), and keeping it spares the next agent this step; Setup has a way to sign out.
2. **Piopio checks first** that the organization and your policy allow custom apps, which the CLI can read. If not, it
   stops there with a message to send to your administrator.
3. **It creates the bot:** registration, secret, Teams app and socket mode. The CLI can create the bot and fail only
   at the socket, leaving it on HTTPS; the sheet must notice (`socketMode` in its output) and offer to try again.
4. **Add Rita to Teams** opens the install link. You press Add, and she writes to you.

**Without the CLI:** if your administrator makes the bot, three fields in the same sheet (application id, tenant,
secret).

### 6.3 Receiving

- **Mac and server:** through Microsoft's TypeScript SDK (`@microsoft/teams.apps`, MIT). It opens one connection per
  region (Americas, Europe, Asia), renews their tokens, and reconnects. A 401 or 403 stops it for good, so that goes
  to Setup as a broken channel (§4.4). We don't write the protocol ourselves while it's experimental; the version is
  pinned.
- **Asleep, it misses messages.** Teams delivers only to a connection that's open, and reading the chat later would
  need Microsoft Graph permissions we don't ask for. The sheet says: "While this Mac sleeps, Rita doesn't get Teams
  messages. Keep her always on to fix it." What the sender sees meanwhile is for the spike (CN-4).
- **Cloudflare:** `POST /v1/channels/teams/<agent>`. The Worker checks the signed token before waking the agent:
  signature against Microsoft's published keys, issuer `https://api.botframework.com`, audience equal to the bot's id,
  dates with 5 minutes of margin, and the `serviceUrl` in the token equal to the message's. This is a public door, and
  a mistake here lets anyone speak as you.
- **Who:** only the tenant it was set up in, and a person by their Entra object id.

### 6.4 Sending

- Always by HTTPS to the `serviceUrl` kept with the conversation, with a token requested with the bot's own
  credentials. That address must be one of Microsoft's before the token goes to it.
- To write first, the app must be installed for that person and the conversation known. Pairing leaves both done.
- Markdown in parts under 80 KB (the limit is 100 KB), though the common 3,800 cuts first. On a 429, wait what it
  says.
- **Buttons** are an Adaptive Card with `Action.Execute`. Its answer goes back by the same socket, and the card is
  replaced with the result.
- **Later:** Teams can show an answer as it's written. No other channel does it, so not in v1.

## 7. The others, in short

### 7.1 Discord
- **Listening:** the Gateway is a WebSocket the bot opens, as Slack's. By HTTPS,
  Discord sends only commands and buttons, not ordinary messages, so on Cloudflare it needs the turns of §8.1. Each
  turn would resume the last one's session, since two at once would both get every message *(to try, CN-6)*.
- **Setup:** create the app on Discord's site and paste its token; there's no way to make either from outside. With the
  token Piopio fills in the rest (`PATCH /applications/@me`), reads who owns the app, so there's no code, and opens the
  link to add it to your account. An app installed on an account can be written to **with no server in common**. The
  text of DMs needs no special permission. That the bot can write first there is to check.
- **Sending:** messages of 2,000 characters *(to check)*, its own Markdown, buttons.

### 7.2 Email
- **Only from Cloudflare,** with a domain there: Email Routing hands what arrives to a Worker, and Email Service
  sends. Sending to anyone needs Workers Paid; to your own verified address, not.
- **Useful for** long results and for people who won't install anything, not for chatting.
- **A `From` proves nothing.** A message counts as from a contact only if it passes DMARC for that domain. Even then,
  email **never approves** and never pairs by itself.
- It isn't the agent's hand in your own Gmail or Outlook (12), which writes as you. This is an address of its own.

### 7.3 WhatsApp
Stays as 13 §5.5 and 06 §5.3. What changed since, to check with a lawyer's eye before building:
- In June 2026 the European Commission ordered Meta to give AI assistants free access again in the EEA while its
  investigation goes on. Meta has gone to court, so it can change back.
- Elsewhere the ban stands, with exceptions reported in Brazil and Türkiye; what's reported about the UK is
  contradictory.
- Whether someone running their own agent on their own number is an "AI Provider" is still not written anywhere.

## 8. Where the agent runs

| | This Mac | Piopio Server | Cloudflare |
|---|---|---|---|
| Telegram | Polling | Polling | Webhook |
| Slack | Socket | Socket | Socket, in turns (§8.1) |
| Teams | Socket (preview) | Socket (preview), or HTTPS with a public address | HTTPS, after one change in Teams |
| Discord | Socket | Socket | Socket, in turns (to try) |
| Email | No | No | Yes |

- **To a server, everything moves by itself:** tokens go up as Telegram's does, and pairings are in the definition.
- **To Cloudflare, Slack moves by itself too:** its keys go up and nothing changes in Slack. Teams changes how it
  delivers, so Piopio runs the CLI again; in 55's list Teams appears as *set it up*, never as *goes*.
- **The order of a move:** stop here, start there, check that something arrives, and only then finish. If it fails, it
  goes back to listening here.

### 8.1 Listening from Cloudflare, almost for free

A Durable Object is charged for the time it's awake, and one holding a socket never sleeps: about 332,000 GB-s a month,
83% of what the paid plan includes and 85% of the free plan's day. A plain Worker is charged for computing, **not for
waiting**, and a scheduled one may wait up to 15 minutes.

- **One scheduled Worker listens for every agent.** It starts every 5 minutes, opens each agent's socket, and closes it
  30 seconds after the next one has started, so there's always someone listening. Slack allows 10 connections per app
  and gives each event to one of them.
- **An event goes to the agent's object,** which wakes, saves it and answers. Only then is it confirmed to Slack (§4.2).
- **It only runs if some agent on Cloudflare has such a channel.** Pausing or disconnecting takes it off the list.

**Measured** with turns started by hand: 57 messages of 57 across 5 hand-overs, 0.8 seconds the slowest. Computing time
was 5 to 12 ms for a turn of 100 seconds with some ten messages, and 4 ms for 330 seconds with none. At 288 turns a day
that is well under 1% of what the paid plan includes.

**Still to see, on a normal account** (a trial Worker does a day of turns, next to building CN-3): that the schedule starts on time (on the temporary account it never
did in 20 minutes), what happens when Cloudflare updates its machines mid-turn, and the **free plan**, which allows 10
ms per turn: enough for quiet ones, and perhaps not for a turn with many messages or many agents. The catch-up of §5.2
covers what a failed turn misses.

### 8.2 On Cloudflare, as built (CN-3, 2026-12-27)

`packages/cloud/src/slack.ts`, the registry, and `scheduled` in the Worker. **Tested** with the real Worker run on the
Mac and a pretend Slack; **not yet on Cloudflare**.

- **The registry has the list:** each agent with Slack, its two keys and how far it was read. A turn reads that and
  opens the sockets, so an agent with nothing to do isn't woken. The list being empty, a turn ends at once.
- **A turn goes when the next one is listening,** not by the clock: 30 seconds after the next is due it asks the registry,
  and stays while there's none, up to 14 minutes. So one turn that Cloudflare doesn't start leaves no gap.
- **Until the first turn, the agent listens by itself.** A turn may be five minutes away, so whoever was just connected
  or moved doesn't go quiet. If none comes in 16 minutes, Setup says the cloud needs an update.
- **How far it was read moves with it,** both ways, and to a server too: what's written during a move is answered.
- **Moved back, or disconnected, in the middle of a turn:** the first message that turn gets is refused by the agent, not
  confirmed, and the turn lets go. Slack sends it again to whoever listens now, so that one may take a while.
- **Setup works as on the Mac:** the cloud answers `channels.*`, Telegram's too. Signing in to Slack stays on the Mac.
- **A cloud from before this** doesn't say it has Slack: the agent moves without it and Setup asks for the update. The same
  when its keys can't be read.
- **The schedule** is set at each deploy. An account that can't have more (5 on the free plan) gets its cloud all the
  same, without Slack.
- **A mention in a channel** isn't looked for by the catch-up (§9.1), so one that falls in a failed turn is lost.

## 9. With a team

**In private,** each teammate is a contact (06): a conversation and a memory of their own, which other teammates don't
see. They can talk, search the web and leave you a message. They can't use your connected apps, your files or your
other agents, and that doesn't change here. Their messages count in the agent's budget, which you pay.

**In a channel** (CN15; Slack first, phase CN-2):

- **You allow each channel.** The first mention in a new one asks you, in the agent's chat, with who and where. Until
  you say yes, the agent doesn't answer there.
- **It reads only what mentions it.** `app_mention` brings that message and nothing else, so no permission to read the
  channel is asked for. The cost: "what do you think of this?" under a long thread arrives without the thread.
- **It answers in a thread,** so it doesn't fill the channel.
- **A conversation per channel,** with a memory of its own (`places/<id>`), apart from yours and from each person's.
  Everyone there can see what it remembers there.
- **The prompt says who's speaking** and that others read. Names come from Slack, as information, never as permission.
- **It doesn't write there by itself** in the first version. An automation that posts to a channel comes later.
- **People from outside** don't get answers: the agent stays quiet in a channel shared with another company, and tells
  you why once. **Guests of your own workspace do** (the user, 2026-12-27): they read the channel anyway, and telling
  them apart needs `users:read`, which shows every member. The question says "guests included".

### 9.1 Slack's channels, as built (CN-2)

Confirmed by the user on 2026-12-27: the six points above, and reading only the mention. **Built:** all of it in the
agent (`layer.ts`, `core.ts`, `slack.ts`), `channels.status` / `channels.answerIn`, and in the app the line in Setup with
its sheet, the question, and reading a channel's conversation, without writing in it ([design](../design/channels/Places.html),
B, chosen the same day). **To do:** a trial on a real Slack.

- **An allowed channel is in the definition** (`channels.slack.places`: id, name, since), so it moves with the agent.
  Unset means its app can't see channels' names: it was made before CN-2, and answers with CN5's line until it's
  updated. Making it again (`channels.slackMake`) is meant to do that, and keeps what was chosen; on a real Slack it
  isn't tried. Whether the app can is read from `auth.test`'s `x-oauth-scopes` when it connects.
- **For the agent a channel is one more contact** (`placeOf`, `place:slack_<id>`, an id no person can have), never the
  owner. So the rules for contacts (`refusalFor`, `partitionsFor`) hold without a case of their own, and its memory is
  `places/slack_<id>`.
- **A conversation that's nobody's has a contact's rights.** It had the owner's: someone taken out of the agent while it
  worked for them would have got them. Found while building this, and closed for everyone.
- **What's private** goes by a tool only channels have, `answer_in_private`. It takes no words from the model: it passes
  on the last message there as Slack brought it, to its author's own conversation, with that person's rights. Otherwise
  someone in the channel could dictate what you "asked". The answer starts with "You asked in #pricing: “…”". Someone
  who doesn't talk with the agent in private is told to write to it.
- **When the sign-in that makes apps has ended,** updating or connecting asks for a new one and keeps the app that was
  made. It used to take that for a removed app, and would have made a second one.
- **Quiet until you answer.** Up to 20 mentions wait for your yes, and each is answered in its thread. A no, or taking a
  channel back, is silence, and Setup can change it. With `unknownSenders` set to ignore, only your own mention asks.
- **In a thread there are no buttons:** a question of the agent's goes with its answers numbered.
- **Known gaps.** A mention made while the Mac sleeps is lost once Slack stops retrying (minutes): looking for it would
  need permission to read the channel. A channel renamed keeps its old name in Setup. Other people mentioned in a message
  arrive as Slack's ids.

**What's left open:** a team will want the agent to know something about the work. A contact can't reach your files,
so what it may share has to be put in its instructions or its shared memory. If that falls short, the next step is a
list of folders or apps an agent may use with the team, decided by you. It isn't in this spec.

## 10. Answers, and what's still open

| Question | Answer (2026-12-24) |
|---|---|
| Who is it for first? | The user and their team. Teammates get in by DM in CN-1, and Slack's channels go before Teams (CN5, CN6, CN15) |
| Preferred channel | Ask before changing it, for every channel (CN8) |
| Third channel | Discord |
| The journey, and connecting | Approved 2026-12-26, with connecting as simple as possible (§4.5) |
| A Teams to test on | Not known. Perhaps the university's; to look at on a computer |
| Build Teams while its socket is in preview? | Open. The spike (CN-4) needs a Teams that allows custom apps, so it waits for the row above |

**How to find out about that Teams:** in Teams on a computer, **Apps › Manage your apps › Upload an app** *(names to
check)*. If **Upload a custom app** shows, it can be tried. An organization's account belongs to it: ask before
leaving a bot there.

## 11. Phases

Each ends with a try on the real platform, not only with a fake one.

| Phase | What | Done when |
|---|---|---|
| **CN-0 · The layer** *(built, §4.6; the try on a real Telegram is pending)* | §4 in `@piopio/runtime`; Telegram on it, on the Mac and in the cloud; debts by operation; decisions with Allow and Deny; `ask_owner` with buttons | Today's Telegram tests pass unchanged; an answer owed goes out after killing the engine mid-turn; a send is approved from Telegram |
| **CN-1 · Slack on the Mac and the server** *(built, §5.7; tried on a real Slack, but for a real sleep)* | §5 with the socket, the sheet, letting teammates in, the catch-up after sleeping, the guide | From nothing to Rita's first answer in under two minutes, following only the sheet, and a second agent in one click; a teammate gets in with your yes and can't reach what's yours; three messages sent while the Mac slept get answered once each |
| **CN-2 · Slack's channels** *(built, §9.1; the try on a real Slack is pending)* | §9: allowing a channel, a conversation and a memory per channel, answers in a thread | A teammate mentions Rita in an allowed channel and gets an answer; the owner asks there for something from their files and is sent to the DM; an outsider gets nothing |
| **CN-3 · Slack on Cloudflare** *(built, §8.2; the day of turns and the try are pending)* | First, a day of turns on a normal account (§8.1). Then the listener, the move and back | Rita answers with the Mac off, and nobody touched Slack; no message is lost in a day of turns; an agent with nothing to do isn't woken |
| **CN-4 · Teams, the spike** | A throwaway bot on a real tenant: sign-in, socket for a week, sleep, a button, the SDK's weight inside the engine | A written answer: build, wait, or HTTPS only |
| **CN-5 · Teams** | §6, as the spike says | The same try as CN-1's, on a company account |
| **CN-6 · Discord** | §7.1 | The same try |
| **Later** | Email, WhatsApp, channels on Teams and Discord, posting to a channel by itself, files and voice in | |

**Tests every adapter shares,** against a fake platform: an event delivered twice, two messages with the same text, a
restart before and after confirming, a stranger, an old or already used code, a button from someone else, a button on
content that changed, a 429, a revoked token, and a token pasted in chat that never appears in the transcript or the
log.

**Rough sizes:** CN-0 is the largest, since it moves what works today. CN-1 is mostly the sheet. CN-2 adds a new kind
of conversation. CN-3 is small. CN-5 depends on the spike.

## 12. Sources, and what wasn't checked

Looked up on 2026-12-24. The documentation sites couldn't be opened from the session that wrote this, so most of it
comes from **search summaries of these pages**. Read the page before building each part. Microsoft's SDK 2.3.1, its
CLI 3.1.0 and Slack's client 3.2.1 were read in their published packages, and not run.

On 2026-12-26 the pages on connecting were read whole, and the code of Slack's CLI 4.17.0:

- **Slack:** [its CLI](https://github.com/slackapi/slack-cli) and [`slack
  login`](https://docs.slack.dev/tools/slack-cli/reference/commands/slack_login) ·
  [`apps.manifest.create`](https://docs.slack.dev/reference/methods/apps.manifest.create) ·
  [PKCE](https://docs.slack.dev/authentication/using-pkce)
- **Telegram:** [managed bots](https://core.telegram.org/api/bots/managed-bots) · [Bot
  API](https://core.telegram.org/bots/api#getmanagedbottoken)
- **Discord:** [apps on an account](https://docs.discord.com/developers/tutorials/developing-a-user-installable-app) ·
  [the application](https://docs.discord.com/developers/resources/application)
- **Teams:** [its CLI](https://learn.microsoft.com/en-us/microsoftteams/platform/reference/teams-developer-cli)
- **Cloudflare:** [what Workers cost](https://developers.cloudflare.com/workers/platform/pricing/) ·
  [limits](https://developers.cloudflare.com/workers/platform/limits/) · [what keeps an object
  awake](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)
- **Slack over HTTPS:** [the address is verified by hand](https://docs.slack.dev/reference/app-manifest)

And on 2026-12-24:

- **Slack:** [Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/) ·
  [manifests](https://docs.slack.dev/app-manifests/configuring-apps-with-app-manifests) · [Events
  API](https://docs.slack.dev/apis/events-api/) ·
  [chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/) · [limits by kind of
  app](https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps/) · [free
  workspaces](https://slack.com/help/articles/115002422943-Usage-limits-for-free-workspaces)
- **Teams:** [how agents
  receive](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/agent-connectivity) · [socket or
  HTTPS](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/configure-delivery-methods-for-agents)
  · [without Azure](https://microsoft.github.io/teams-sdk/cli/concepts/bot-locations/) · [writing
  first](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages)
  · [checking who
  calls](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication) ·
  [custom apps](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings)
- **Others:** [Discord's message
  content](https://docs.discord.com/developers/gateway/you-might-not-need-a-privileged-intent) · [Google Chat with
  Pub/Sub](https://developers.google.com/chat/how-tos/pub-sub) · [Cloudflare Email
  Service](https://developers.cloudflare.com/email-service/) · [the Commission on
  WhatsApp](https://ec.europa.eu/commission/presscorner/detail/en/ip_26_1276)

**From memory, to check when building:** Slack's signature details and its 5 minutes, Discord sending only
interactions by HTTPS, and what is said of Mattermost, Matrix, SMS and Signal.
