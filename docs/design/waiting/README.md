# Your turn, in yolk; and pages with one question

Designed and built 2026-12-25, after the onboarding's nest ([54](../../spec/54-onboarding.md)). The user asked what of its
spirit could come to the rest of the app, and compared mockups
([canvas](https://claude.ai/artifact/NNz82Z3saxsQFcHHW6yVRf), page "Propuesta"). Captures of the built app are in `app/`.

## What the user chose

- **Home stays as it was.** A sky across the window, a nest on the box and a small window with the sky were all drawn and
  turned down: too much colour at once. piopio perches on the box, as before.
- **piopio is only on Home.** Not on the composer, the permission cards or the New conversation page.
- **What waits for your answer is yolk,** and nothing else is.

## Yolk

It replaces the blue dot and Home's orange. Tokens in `DesignTokens.swift`:

| Token | Light | Dark | For |
|---|---|---|---|
| `waiting` | `#FFD75E` | same | the dot (`WaitingDot`) and the counts (`WaitingCount`, ink on yolk) |
| `waitingEdge` | `#1F1F1E` | `#FFD75E` | the dot's 1pt edge: yolk alone is too pale on white |
| `waitingTint`, `waitingLine` | `#FFF4CF` | `#3D3621` | behind what asks: the composer's tray, a chat's card, Home's open row |
| `waitingText`, `waitingWell` | `#6A5C30` | `#CDBF93` | secondary text and the inset on that tint |

- Where Piopio asks doesn't change ([approvals](../approvals/README.md)): the tray in a project, a card in a chat.
- Red is for what failed, blue for links, the caret and an agent that wrote to you without asking anything.

## One question per page

`AskPage`: a 640pt column, left-aligned, a little above the middle, with a 28pt title.

- **New conversation:** three suggestions under the box. Choosing one writes it in the box; nothing is sent. They step
  back once you write your own. The one about your latest project also chooses that project, so Piopio can read it.
- **In a project:** its last three conversations with when, and a line with its linked folders and memory.
- **New project:** "Which folder shall we work in?", with a place to drop one, the folders used lately on this Mac, and
  links to start an empty one or clone.
- **An empty one:** its name and what Piopio should always know (AGENTS.md).

Every New Project opens that page. Naming it in the sidebar ([18 §17](../../spec/18-conversation-first.md), CF15) is gone.
