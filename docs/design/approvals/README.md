# One way of asking

Design proposal and build, 2026-12-10. The mockups are `approvals.html` (where Piopio asks, and three directions) and
`cards.html` (three designs of the chosen card). Captures of the built app are in `app/`.

## Why

While testing Outlook on 2026-12-10 the user hit a chat's approval card that didn't take the click (fixed in 96fddc8),
and said they don't like that banner-like card at all. Piopio asks in four ways today:

- **Chats:** a card drawn as text with links (`approvalCard` / `actionCard` in `PiopioTranscript/ItemRenderer.swift`).
  This covers connected apps, sites and `make_app`.
- **Build:** the composer's tray (`Composer.swift`, `PromptCard` in `BuildViews.swift`), which handles commands,
  edits, connected apps, sites, `make_app`, plans and questions.
- **Agents:** another card in the agent's conversation (Deny · Edit… · Allow, where Edit… only opens Home). Agents
  also ask through Needs you (Not now · Allow), a notification (Approve / Deny) and the menu bar.
- **Outside agents over MCP:** a consent sheet (spec 41).

The words differ (Allow, Approve, Make app, "Allow, don't ask again"), "always" is offered in some places and
silently missing in others, and only the tray works from the keyboard. Nothing tells VoiceOver.

## The directions

The mockup draws each direction with the real case: an Outlook draft with a long subject. Each one shows pending,
answered, several at once, "don't ask again", keyboard and VoiceOver.

- **A · In the composer.** Chats and agents ask in the tray, as Build and plans already do. The transcript keeps
  only the action's own line, marked "waiting for you". 
- **B · On the activity line.** The folded line opens in place into the question, and folds back once answered.
- **C · A quiet card.** A card that reads like a document, in the style of the plan card, with the action's own
  verbs and a "don't ask again" checkbox. *Recommended for chats and agents (2026-12-10, after the user said the problem is how the card looks and reads, not that it is in the transcript).*

Whichever is picked, the question gets short ("Save this draft in Outlook?"), the facts become rows (To, Subject,
Body), and an answered ask is a grey line on the action itself.

## Cards

The user liked C but not how it was drawn, so `cards.html` draws the card three ways:

1. **The draft itself:** a sheet of paper with mail headers and a "don't ask again" switch.
2. **A sentence and a split button:** one plain sentence with the names in bold, what it will write quoted on a grey
   ground, and one black button whose arrow holds the rarer choices.
3. **One line that opens:** a compact row, like a notification, that offers "don't ask again" after a yes.

## Decision

**Design 2, a sentence and a split button** (the user, 2026-12-10). The spec is docs/spec/12-connectors "How a
conversation asks".

- Engine: `ApprovalItem.ask` holds the question, the past-tense lines, the verb, the quote and the account. Each
  connected app's change writes its own in `connectors/tools.ts`, and `make_app` builds its own in `runtimes/build.ts`.
  Without it, a card asks with its title and Allow.
- Mac: `PiopioTranscript/ApprovalCard.swift` is a SwiftUI card hosted in the transcript, with real buttons. Clicking
  Not now says no, and the black button uses the action's verb. Its arrow offers "*verb* all N", "*verb*, and don't
  ask again", and "Change it first…".
- Composer: ⌘↩ answers the first card waiting. "Or tell it what to change…" means typing then ↩ says no, with those
  words as the reason.
- Answered: one grey line in the past tense (`ItemRenderer.answeredLine`).

## Checked

Captured with the scripted model and a pretend Outlook (sign-in and `/me` only):

- `app/pending.png`: one draft waiting, with a long subject.
- `app/three.png`: three drafts waiting together; ⌘↩ shows on the first only.
- `app/answered.png`: after Save draft, "Saved a draft to **ana.garcia@…** in Outlook" under "Wrote a draft".

Not checked:

- The arrow's menu, which is an NSMenu and isn't in a window capture.
- A typed "no" from the composer (Swift tests cover its grey line).
- VoiceOver's announcement, dark mode, and an agent's card.
