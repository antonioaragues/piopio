# New, and Agents beside Home

`proposals.html` holds three mockups (2026-11-15). The user picked **A**, with the per-project permissions from B and
the "Or in" quick picks from C. The decisions are in [spec 18 §16](../../spec/18-conversation-first.md) (CF9–CF13).
`app/` holds captures with the scripted model, taken before the empty-schedule fix: the Agents row now leaves the
schedule column blank, where the capture says "When you message it".

Different from the mockup:
- The start page keeps its kind label and description above the box.
- No greyed This Mac selector. The location waits for the cloud engine (CF7).
- "No project" stays first in the project menu, above Projects (recent first), Folders on this Mac and agents.

## Choosing what to start (2026-12-28)

> **Chosen by the user on 2026-12-28; built.** [Choosing.html](Choosing.html), a working mockup in light and dark,
> shows today and the proposal for six places. From a UX review that found too many kinds of thing (chat, project,
> agent, automation, coordinator, factory) and no help where you pick one.

- **New** says what each one is in a line, grouped by where, who and when: New Conversation and New Temporary Chat;
  New Project…; New Agent and **New Automation…**, which wasn't there (it opens Automations and its New Automation, as
  the page's own button does); New Factory… while factories are on.
- **File › New** has the same groups in the same order, plus what's only there (Open Folder…, Turn Conversation into
  Agent…, Quick Chat), without lines: a menu bar's menus don't have them.
- **Where an agent ends and an automation begins**, under a hairline at the foot of each empty page, in the guide's
  words: no agents yet says an automation is enough for something every Friday; no automations yet says someone who
  follows a subject and learns what you like is an agent. Each links to making the other.
- **A project's menu** has its two ways to organise work side by side under Organise Its Work, each with its line:
  Add Coordinator… (once) and New Factory… (while factories are on), which opens with that project chosen.
- **An agent's icon** ([AgentIcon.html](AgentIcon.html), option A, chosen the same day): a bird had nothing to do with
  Piopio's agents. "An agent" in general (New Agent, the start page, Library's filter, ⌘K, the navigator, tips) is
  the sidebar's draft, a rounded square with a dashed outline (`square.dashed`); a given agent (the start box's picker
  and pill, @ suggestions) is its own tile, as in the sidebar. The bird stays for Piopio's own channel.
- **A menu item's second line** is an image, then two Texts: inside a Label, macOS drops the second Text (tried with a
  small app reading its own menus, 2026-12-28).

Not changed: what each kind is. If people still mix up a coordinator and a factory, the next step is to show them as
two ways a project works rather than two things.
