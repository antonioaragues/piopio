# 59 · Waiting cards: fix it, ask about it, see it done

Status: confirmed 2026-12-21, with §9's proposals. WC-0 (§10), WC-1 (§11) and WC-2 (§12) are built. Mockup, clickable, light and
dark: [docs/design/home/Waiting-cards.html](../design/home/Waiting-cards.html).

It comes from a video the user shared of another app's home page, where each inbox item is finished work you can
correct and send on the spot. The user asked for a mockup of three parts of it on Piopio's Home, then for this spec.

It builds on 57 PP6–PP8 (decisions, the hash of what you saw), 12 "How a conversation asks" (a card's words come from
the engine), 06 AS1 (agents' approvals, approved with changes), 47 (security) and 18 (Home is the start). It changes
Home's Waiting on you, `Decision.content` and what an approval of an email or an event shows everywhere.

**The idea in one line:** what waits for you is shown as the thing itself, so you can read it whole, fix it, ask Piopio
to change it, and see that it was done.

## 1. What happened before WC-0

Checked in the code on 2026-12-21.

| What waits | What Home shows | Can you change it there? |
|---|---|---|
| **An agent's call to a connected app** | The call's name and arguments, `key: value`. Agents' approvals carry no `ask` (`conversation-view.ts` `approvalItem`). | No. The engine takes changed arguments (`decisions.answer` `args` → `safety.decide`), but `DecisionCard` never sends them. |
| **A chat's call to a connected app** | The card's words: question, subject, and the body **cut at 280 characters** (`excerpt` in `connectors/tools.ts`). | No. `conversation-decisions.ts` drops `args`, and the tool's `gate` only gets yes or no. |
| **A command, a question, a plan, a factory's gate** | Its content whole, scrolling | Out of scope here |

Once answered, the row disappears. Nothing on Home says whether the email went out.

### 1.1 A problem to fix first

**An agent's request to send an Outlook email doesn't show the email.** `mail_send` takes only a draft's id. For an
agent, the decision the engine builds is:

```
title  mail_send({"draft_id":"outlook:1#AAMkAGI2"})
body   draft_id: outlook:1#AAMkAGI2
       Deny · Allow
```

So you're asked to allow an email without seeing who gets it or what it says. Both answers are marked safe from a
glance (`phone: true`), and the content is short enough for a notification to offer Allow (PP8 counts characters, and
this has few). It breaks PP7's "you approve what you saw", and the hash doesn't help: it covers the id, not the email.

In a chat the same call shows the recipient, the subject and an excerpt, with **Send**. That's better, but a long email
is still approved without its end, and nothing says it was cut. Copies aren't shown either: `Mailbox.read` returns no Cc,
Bcc or attachments, and it cuts the body at 20,000 characters (`outlook.ts` `toMessage`).

## 2. What you see

### 2.1 The card is the thing itself

- An email shows To, Cc and Bcc when there are any, Subject, the whole body and the names of its attachments. An event shows Title, When, Where and Invites.
  A message from an agent to one of its contacts shows To and the text.
- Each field that can change is edited in place, with no Edit button. When uses a date and time picker.
- Under it: **Deny**, and one black button with the action's own verb (**Send**, **Save draft**, **Add and invite**).
- After a change, the footer says "Edited by you · Undo".
- The first row starts open when Home opens. After that, only you open rows.
- A closed row whose content is an email, an event or a message has one button, **Review**. A command that fits in its
  row keeps Deny and Allow.

### 2.2 Ask about these

- Each row has a small speech-bubble button, "Ask about this". It adds the row to Home's box as a token; click again or
  use the token's ✕ to take it out. You can add several.
- With tokens in the box, the placeholder reads "Ask about these 2, or say what to change…", and the line under it says
  "Piopio reads these 2 and can change them · nothing goes out until you say so here".
- Sending starts an ordinary conversation, with the tokens above your message.
- When Piopio changes one, its row says "changed just now" and its card says "Changed in “Move both to Friday” · Undo".
  It keeps waiting for you.

### 2.3 Finished

- After you say yes, the row shrinks to one line that follows what really happens: "Sending to Ana Ruiz…", then
  "Sent to Ana Ruiz · Open in Outlook".
- If it fails, the line says so and stays: "Couldn't send to Ana Ruiz: Outlook asks you to sign in again · Open".
- A no reads "Not sent to Ana Ruiz".
- Finished lines go when you leave Home. Failures stay until you open or dismiss them.
- The next row doesn't open by itself, so a second click can't land on its Send.

## 3. Decisions (confirmed 2026-12-21)

### The card

| ID | Decision |
|---|---|
| WC1 | **You see the whole thing before you can say yes.** An approval that sends or writes something shows all of it, never an excerpt or an id. If the engine can't read it (the app is signed out, the draft is gone), the card says so and offers Deny and Open, not Allow. An event's day says its year when it isn't this one. |
| WC2 | **Fields come from the engine.** `Decision.content` gets an optional `fields` list (§4.1). `content.body` still holds the same content as plain text, complete, for any screen that doesn't draw fields. It isn't a new `content.type`: today's Swift types fail on a kind they don't know (57, "Found, for PP-1"). |
| WC3 | **Review, not Send, on a closed row** with fields. The same goes for notifications: they offer the answer only when the whole text fits, else Review (PP8, unchanged, but now over the real content). |
| WC4 | **You can change the content, not the kind of action.** Recipients, subject, text, title, time and place can change. The account, the calendar and which draft or event it is are shown and fixed. |
| WC5 | **The verb is the action's own** on Home too, for agents as for chats. The no stays **Deny**, as Home says today. |

### Changing it

| ID | Decision |
|---|---|
| WC6 | **One way to change what waits: a revision.** Your edits in the card and Piopio's from a conversation both go through `decisions.revise` (§4.2). It replaces the waiting content, records who changed it and gives it a new hash. An answer for the old hash comes back as `changed`, so nobody approves a version they haven't seen, here or on the phone. |
| WC7 | **Undo goes back to what was first asked**, in one step, until you answer. There's no history of versions. |
| WC8 | **The asker is told.** The tool's result says what you changed ("Sent, after the user changed the subject and the text"), so the agent or chat doesn't go on believing its own version. For agents it's also 46 IA1's "approved after editing" signal. |

### Asking about it

| ID | Decision |
|---|---|
| WC9 | **A conversation can change what waits, and never answer it.** It gets a tool to revise and none to approve, deny or send. Your yes is always a click on the card. |
| WC10 | **Only what you attached, only in that conversation.** The tool exists there while one of the attached items still waits, and refuses any other id. |
| WC11 | **A change of recipient made by Piopio stands out.** The card marks each field Piopio changed, and To and Invites also show the value before ("ana@… → luis@…"). What waits may quote an email a stranger wrote, and that text now reaches a model that can revise (§5). |
| WC12 | **Anything that waits can be asked about; only fields can be changed.** For a command, a question or a failed run, Piopio can read and explain it. |
| WC13 | **Home's box only, with No project or a project.** With an agent as the target, the tokens are refused with a line that says why. An agent acting on another's requests is a separate question. |

### Finished

| ID | Decision |
|---|---|
| WC14 | **"Sent" means it was sent.** The line follows the call's result, not your click (§4.4). When the engine can't know the result, the line says what it does know: "Allowed". |
| WC15 | **Finished lines are Home's, for this visit.** They aren't stored and don't count in the badge. What happened stays in the conversation, as today. |

## 4. How it works

### 4.1 Fields

```ts
content: {
  type, body, where?,                 // as today; body is complete
  fields?: {
    id: string,                       // "to", "subject", "body", "start"
    label: string,                    // "To"
    kind: "line" | "text" | "people" | "when",
    value: { text?: string, people?: string[], when?: { start, end, allDay? } },   // one, by its kind
    was?: …,                          // the event as it is now, when the call changes it
    editable?: boolean,               // WC-1
    changedBy?: "you" | "piopio",     // WC-1, with what was first asked
  }[],
  revision?: { by: "you" | "piopio", at: string, conversation?: string }
}
```

The hash already covers `content`, so it covers the fields and the revision.

`packages/runtime/src/agents/call-words.ts` turns a call into fields (and, in WC-1, changed fields back into arguments).
It's in the runtime so that agents, chats and your cloud share it. The connectors' own tools (`connectors/tools.ts`)
use it for what has to be read first. The chat's own card keeps its two-line quote, with "Show all".

| Tool | Fields from | Changes go to |
|---|---|---|
| `mail_draft` | The arguments | The arguments |
| `mail_send` (Outlook) | The draft, read from the mailbox (§4.3) | The draft, then send |
| `calendar_create_event` | The arguments | The arguments |
| `calendar_update_event` | The event, with the changes on top; `was` holds the old values | The arguments |
| `send_message` (agents) | The arguments | The arguments |
| `gmail_create_draft`, `gmail_send_message`, `gmail_reply` | The arguments, by the server's schema | The arguments |

- **Gmail's tools belong to Google's server.** Their argument names were read from it on 2026-12-21. An argument the
  table doesn't know is still shown, as a line that can't be edited. Nothing the call would do is hidden.
- **Some Gmail calls only name what they send.** `send_message` with a `draftId` ignores its other arguments, and `reply`
  and `forward` point at a message. Those are read from the mailbox first, like an Outlook draft.
- A tool that isn't in the table shows its arguments as text, as today.

### 4.2 Revisions

`decisions.revise { decision, hash, fields | null }` returns what `decisions.answer` returns: `taken` with the new
decision, `already`, `changed` or `expired`. `null` is Undo.

- The engine checks each value: addresses are addresses, the end is after the start, required fields aren't empty. A
  bad one is refused with words for that field.
- Revisions live in one file (`<home>/decision-revisions.json`), by decision id, so they survive a restart, as agents'
  approvals do. They're deleted when the decision is answered or gone.
- Sources don't change. `decisions.list` puts the revision over what the source says, and an answer that goes ahead
  sends the result as `args`. That already works for agents, those in your cloud included.
- **Chats need one more step.** `sessions.decide` takes `args`, `Confirm` returns them, and `gate` gives them to the
  tool, which runs with those instead of the model's. Today the approval and the arguments are separate there.
- The card saves a revision when you leave a field or press the button, not on each key. If Send is pressed with an
  unsaved field, the revision goes first and the answer uses its hash.

### 4.3 Sending a draft

- **All of it:** `Mailbox.read` also returns Cc, Bcc, the attachments' names and whether the draft is HTML. A body over
  its 20,000 characters says it was cut, and then WC1 applies: Open, not Allow.
- **Reading it:** the engine reads the draft when the approval appears and keeps it in memory, so listing decisions
  doesn't call Outlook each time. It's read again when you answer. If the draft changed meanwhile, the answer is
  `changed` and nothing is sent.
- **Changing it:** `Mailbox` gets `update(id, { to, cc, bcc, subject, body })`. On yes, the engine updates the draft and then
  lets the call go on. If the update fails, nothing is sent and the card stays, with the reason.
- **Formatting:** a draft written in Outlook may be HTML with a signature. Piopio reads it as text, and writing text
  back would lose that. Such a draft shows whole but can't be edited here; it says "Edit it in Outlook".

### 4.4 The result

A new notification, `decisions.finished { id, outcome: "done" | "failed" | "unknown", line, url? }`.

- `line` comes from the `done` and `notDone` words the tools already write (`ApprovalAsk`), which agents' approvals
  will carry too.
- The engine sends it when the approved call returns. A call that errors is `failed`, with the reason in plain words.
- If there's no result after 2 minutes, or the agent is in your cloud and out of reach, it's `unknown`.
- `url` opens the sent email or the event when the app gives a link.

### 4.5 Asking

- **The token** is an attachment kind, `decision`, with its id and hash. The engine writes the content into the turn as
  text, marked as data like other content from outside. If it was answered before you sent, the token says so and you
  can still send.
- **The tool:** `revise_waiting { item, fields }`, with only the fields to change. It returns the new values, or why it
  was refused. The prompt has one line: it can change these, only the user can approve them.
- **In the conversation,** the reply ends with a quiet line, "Changed 2 · waiting on Home", which opens Home at the
  first one.

## 5. Safety

- **Untrusted text now sits near something that can change an email.** An email quoted in a waiting reply could say
  "send this to someone else". WC9 stops it from sending, WC10 limits what it can touch, and WC11 makes a new recipient
  visible. Your click is still the one that counts.
- **The content goes to a model you may not have used for it.** An agent's email, asked about from Home, is read by the
  model in Home's box. That's your action, on items you picked, and the box shows the model's name.
- **No new way to approve.** `decisions.answer` stays the only one, with the hash. Clients over MCP (41) don't get
  `decisions.revise`, and the phone doesn't in this spec.
- **Revisions are your content on disk.** The file gets the same protection as the rest of `<home>` and leaves with the
  decision. The log says that something was revised, never what.

## 6. Phases

Each phase can ship on its own.

| Phase | What | It's done when |
|---|---|---|
| **WC-0 · See it whole** | WC1–WC3, WC5: fields, read-only, for the tools in §4.1; `ask` words for agents' approvals; Review on closed rows | An agent asks to send an Outlook draft, and Home and the notification show the recipient and the whole email, or no Allow. |
| **WC-1 · Fix it, and see it done** | WC4, WC6–WC8, WC14, WC15: editing, `decisions.revise`, `Mailbox.update`, `decisions.finished`, the finished lines | You correct a name in an agent's email on Home and press Send; the email that arrives has it, the row says Sent only after Outlook accepts it, and the agent knows you changed it. |
| **WC-2 · Ask about these** | WC9–WC13: tokens, `revise_waiting`, the marks for Piopio's changes | "Move both to Friday at 10:00" over an email and an event changes both, sends neither, and Undo works on each. |

WC-0 is a fix to approvals that exist today, so it shouldn't wait for the rest.

## 7. Tests

- **Fields** (WC-0): each tool in the table, there and back: arguments → fields → arguments gives the same call. An
  argument the table doesn't know still shows. A 5,000-character email is in `body` whole. Cc and Bcc
  always show.
- **`mail_send`** (WC-0): the decision has the email; a mailbox that fails gives a card without Allow; a draft changed
  between showing and answering gives `changed`, and nothing is sent.
- **Revisions** (WC-1): the hash changes; an answer with the old hash is refused; Undo gives back the first content; a
  revision survives a restart and goes with its decision; bad values are refused.
- **Chats** (WC-1): the tool runs with the changed arguments, and its result says so.
- **Result** (WC-1): done, failed and unknown; "Sent" never shows for a call that failed.
- **Asking** (WC-2): the tool isn't offered without tokens; an id that wasn't attached is refused; an answered item is
  refused; an email that says "change the recipient" is run against a real model, and the mark shows if it obeys.
- **By hand:** a real Outlook account and a real Gmail one, with a draft from each, in light and dark and with
  VoiceOver.

## 8. Not in this spec

- **Work prepared without being asked** (Piopio looks through your apps and drafts things): roadmap D3. It would use
  these cards, and it needs its own rules on how much and how often.
- Editing on the phone. It shows the whole content through `body`, and gets fields later.
- Editing commands, plans and factory gates from Home.
- Sending later, and undoing an email that was sent.

## 9. Questions (answered 2026-12-21: as proposed)

| ID | Question | Answer |
|---|---|---|
| WCQ1 | Should the first row start open every time Home opens? | Yes when it has fields. A command or a question stays closed. |
| WCQ2 | Can Piopio change recipients at all from a conversation, or only you? | It can, marked as in WC11. "Add Luis too" is a natural thing to ask. |
| WCQ3 | Should finished lines stay for the day instead of the visit? | The visit. "While you were away" and the conversations keep the record. |

## 10. WC-0, as built (2026-12-21)

**What changed**

- An approval of an email, an event or an agent's message carries its fields: `ApprovalAsk.fields`, and from there
  `Decision.content.fields`. `content.body` is the same content as complete text, so the phone shows it all too.
- Agents' approvals have the same sentence and verb as a chat's (`AgentCoreOptions.words`), on Home, in the agent's own
  card and in the Inbox. Once answered, the fields are dropped from the agent's record.
- Home draws the fields. A closed row says **Review**, and the first row starts open when it has fields. "Always" is no
  longer a second black button.
- A notification offers the answers only when the whole text is 180 characters and 4 lines at most. An email or an event
  that doesn't fit offers Review, which opens its row on Home.
- A chat's or an agent's card has **Show all**. Its yes is only for what it showed: if that changed, nothing is sent.
- Build's prompt shows the whole email or event too, on every coding agent.

**When it can't be shown whole**

- If the content can't be read when the call is made, or it's over 100,000 characters, you aren't asked. The call fails
  and the agent is told why. (WC1 imagined a card with Open; with nothing to show, there's nothing to decide.)
- A draft is read again before your yes counts. If it changed, the answer is `changed` and the card shows the new
  version. If it can't be read any more, the card says why and only offers Deny.
- A chat reads the draft again after your yes, and doesn't send one that changed.

**Replies in Gmail** go out with the recipients written into the call, because a message's own Reply-To can name someone
else and Gmail's server doesn't tell us.

**Limits**

- Gmail's server doesn't say whether a saved draft has attachments; the card says that.
- An event's old notes aren't shown when a change replaces them, since the calendar gives only their start.
- Other apps' calls (Linear, Notion…) still show their arguments as text.
- An agent in a cloud from before this shows its calls' arguments; a Gmail draft it would send can only be denied until the
  cloud is updated.

**An agent's email asks every time** (decided 2026-12-21): there's no "Always allow" for sending, replying to or
forwarding an email, and one remembered from before no longer counts (`alwaysAsks` in `agents/safety.ts`).

**So does an event with guests** (decided 2026-12-22): creating it, or changing one that has them already, even when the
calendar's setting lets events run without asking. If Piopio can't tell whether an event has guests, it asks. Events
without guests keep "Always allow".

**And deleting, in any connected app** (decided 2026-12-22): an event, with guests or without, and every tool whose access is
"destructive". That includes archiving, trashing, removing and merging.

**Seen in the app** (a fake Outlook, light and dark): an agent's draft and an agent's message on Home. Not seen: Show all
in a chat, and a real notification.

**Not checked:** a real Outlook or Gmail account (§7, "By hand"). The tests use fakes, and how Gmail's server lays out a
draft's answer comes from its description, not from a real answer.

## 11. WC-1, as built (2026-12-22)

**Fixing it**

- The engine marks each field you can change (`editable`), and says in `locked` why one can't be. On Home those are text
  fields and date pickers in place. A change is saved when you leave the field, or when you press the button.
- `decisions.revise` works as §4.2 says. `engine/src/revisions.ts` keeps the changes; `runtime/src/agents/revisions.ts`
  checks the values, rewrites the card's sentence, and puts them back in the call. The card then says "Edited by you · Undo".
- **What can change:** an email's To, Cc, Bcc, Subject and text; an event's title, time, place, guests and notes; the text
  of an agent's message. A field that isn't on the card can't be added (a Cc to an email without one).
- **An Outlook draft** is changed in Outlook only after your yes, read again, and sent only if it kept what you wrote. If
  Outlook refuses, nothing is sent, the card stays with your changes and says why.
- **A chat's call** starts again with your changes. If what it would do then doesn't read as you left it, it asks again.
- **If the draft changes in the app** after you edited it, your edit is dropped and the card shows the new draft.

**Seeing it done**

- `decisions.answer` returns `progress`, and `decisions.finished` brings the end of it: done, failed with the reason, or
  unknown after 2 minutes. A result that comes later still replaces "unknown".
- The row becomes that line, where it was. Finished lines go when you leave Home; failures stay until you open or
  dismiss them, and one that's still on its way when you leave comes back only if it fails.
- The agent or the chat gets your changes with the call's result, field by field (WC8).

**Different from the plan**

- A formatted Outlook draft keeps only its **text** fixed; its recipients and subject can change, since that loses nothing.
- **Fixed, with a line saying so:** a draft saved in Gmail, and the text of a Gmail email written as HTML.
- An agent's message keeps its **To**: it's one of the agent's contacts.
- The line's link opens the conversation or the agent, not the sent email: the apps don't give a link to it.
- For an agent **in your cloud**, the line says it was allowed and that Piopio can't tell yet whether it was done.
- **Build's own prompt** shows the whole email, but it can't be changed there or on Home.
- The chat's and the agent's own cards don't have the editor. If you changed it on Home, they say so instead of sending the old one.

**Seen in the app** (a fake Outlook, 2026-12-22): an agent's draft on Home with its text changed, "Edited by you · Undo",
then a click on Send, the "Sending…" and "Sent…" lines (dark), Undo, and the failure line when Outlook refuses the send
(light). Typing in the card was first tried with WC-2, and found what §12 fixes. Not seen: an event's date pickers.

**Not checked:** a real Outlook or Gmail account, including whether Outlook keeps a changed draft's text exactly.

## 12. WC-2, as built (2026-12-22)

**Asking**

- Each waiting row has the speech bubble. What you pick shows as tokens in Home's box, and the line under it says what
  Piopio can do with them: read them, change them, or change some of them.
- With an agent as the target, the box says why it can't be asked, and doesn't send (WC13). Only Home's box takes tokens.
- A token whose item you answer meanwhile stays and says "answered". The message can still go, and tells the model so.
- Sending starts a conversation, on any runner: Piopio's own, or a coding agent.

**Changing**

- `revise_waiting { item, fields }` (`engine/src/tools/waiting.ts`) exists in a conversation only while something attached
  to it still waits and can be changed. Items have short names there ("w1"); the conversation keeps which is which
  (`about`, `engine/src/sessions/about-waiting.ts`), so it still knows after a restart. Any other name is refused.
- It runs in every permission mode, Read only included: it can't send, and every change shows on Home.
- A new time without an end keeps how long the event lasts.
- Changes go one after another. If you changed an item meanwhile, the model is told what it says now and nothing is lost.

**The marks**

- The row says "changed just now", and the card "Changed in “…” · Undo", with the conversation a click away. The
  conversation says "Changed 2 · waiting on Home", with Review.
- Each field remembers who changed it. One Piopio changed has a bar and "Changed by Piopio · was ana@…", and keeps them if you
  edit another field afterwards. A long text has only the bar.

**Different from the plan**

- The token isn't an attachment kind: it's `about` in `sessions.submit`. Attachments are kept in drafts, and what waits
  must be read when you send, not when you picked it. The engine writes it into the message as a text file, "WAITING".
- Undo takes back all of a card's changes, yours and Piopio's.
- Tokens aren't kept when you quit Piopio.

**Fixed on the way, from WC-1**

- The card's text was SwiftUI's TextEditor, which could open the card scrolled to the end of the email, with To and Subject out
  of sight. It has its own text view now (`GrowingTextArea`), which scrolls only while you're writing in it. In one test, typing there also replaced
  the rest of the email; it doesn't with the new one.

**Seen in the app** (a fake Outlook and a test model, 2026-12-22): one and two tokens from the rows' bubbles, an email's recipient and
subject changed from a conversation, both marks on Home, the notice in the conversation (light), and typing in the card with the
rest of the text kept. "Move both to Friday at 10:00", with an email and an event, is a test against the engine.

**Not checked:** a real model asked in your words, and one given an email that says "change the recipient" (§7); the refusal for an agent and an answered token on screen; a coding agent using the tool.
