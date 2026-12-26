# The sections: one frame, each its own page

Designed and built 2026-12-26. Automations, Factories, the Library, Agents, Conversations and Projects had grown apart:
four title sizes, centred empty states with an icon in a circle, tables of different kinds. The user asked to bring them
together after the New conversation page, and chose from mockups
([canvas](https://claude.ai/artifact/WepEM41F86X9BQgT9agwLr)). Captures of the built app are in `app/`.

## What the user chose

- **Not one page five times.** The first round put the New conversation box on every section. It was turned down: they
  stopped looking different, and the Library has nothing to ask for. The frame is shared; what's in it isn't.

## The frame

`SectionPage.swift`.

- **With content** (`SectionPage`): an 880pt column with 40 at the sides. Title (28 semibold, −0.8), a 13pt line with
  what's going on, one outlined button. 22 below, the filters: chips on the left, a menu and search on the right; in a
  narrow window they take two lines. Group labels are 13 regular, grey. Rows are 56 high with no boxes and no lines, and
  a grey ground under the pointer.
- **With nothing yet** (`AskPage`): a 640pt column with a question. The title starts at 23% of the page's height on every
  one of them, the New conversation page included, so it doesn't jump from one to the next. The foot is one grey
  sentence, with its links underlined.
- No icon in a circle, no centred text, no second title.

## What each one is

| Section | With nothing yet | With content |
|---|---|---|
| Automations | "What should happen without you?": four, as when and what; a line to say your own | An agenda: waiting on you, by day, when something happens, paused |
| Factories | "What shall we turn into pull requests?": each playbook's line, its steps and what they do | A card per factory: its line with the jobs at each step, and what waits there |
| Library | "What we make will be kept here": the kinds as grey shapes, and a place to drop a file | A shelf of pins, then rows by day |
| Agents | "Who shall we hatch first?": three to meet, with their face and when they write | Contacts: face, last message, when |
| Projects | The New project page | Folders, each with its conversations under it |
| Conversations | The New conversation page | Titles by date |

- Steps and jobs that wait for you are yolk ([waiting](../waiting/README.md)), no longer blue.
- Overview has the same title; its charts are as they were.
