# Factories FA-0a: what's built from row D

Built 2026-12-19 in `apps/mac/App/Piopio/Factories/`, from row D of [concepts/](concepts/) (`D-Line`, `D-Ship`,
`D-Setup`), which the user chose on 2026-12-18. Spec 56 §5 is the source; this file says where the app follows the
drawings and where it differs on purpose.

| Screen | File | Follows |
|---|---|---|
| The Factories row | `MainSidebar.swift` `factoriesRow` | `Sidebar`: under Automations once a factory exists; the blue dot and the count of decisions waiting; a ring while a job works |
| Line | `FactoryLine.swift` | `D-Line`: Needs you with "n of 3 · at 3 the line waits for you", a brief in place (Decline · Edit · Approve), other gates as rows with the diff summary; Working with the time, turns and dollar meters; Queue, numbered, with the add box |
| A job's page | `FactoryJobPage.swift` | `D-Ship`: the breadcrumb and spend in the bar, the origin line, the timeline (done ✓ with a link, the current one in full, the rest grey); the Ship card in §5.3's order |
| Setup | `FactorySetup.swift` | `D-Setup`: the sentence whose values scroll to their row, the line with each kind's chips (`edit` and `push` dark), the check on the base, Limits, Where it runs, Always asks; two columns from 900 points |
| Factories, New factory | `FactoryPage.swift` | Spec 56 §5.1's empty state; a list when there are several (All factories is FA-0b) |
| Try one issue | `FactoryTrialViews.swift` | Spec 56 SF21, with no drawing of its own: the start sheet (an eligible issue or a pasted text, what runs, what it may spend, what it can't do), and Setup's row for the trial there is |
| A trial's page, and activating with it | `FactoryJobPage.swift`, `FactoryActivate.swift` | The job's page with a local preview in place of the pull request, Discard Trial and Activate…; the Activate sheet's "Ship what the trial made", which says what changed since and what runs again |

**Deliberate differences**

- **Briefs first** in Needs you, then the other gates oldest first: a brief is answered in place.
- **No CI on the ship row or card**: CI's returns are FA-0b; the card shows the draft pull request and Open on GitHub.
- **A "Finished" list** under the Queue (the last five), so shipped and cancelled jobs stay reachable until History
  (FA-0b).
- **The check on the base** (SF30) is a box under the line: the result on the base commit, Run Again (or Running…),
  each test not covered here with a ··· menu to mark it, and a field to mark a test that can't run in the sandbox. The
  Ship card lists the same tests as "Not covered here", with the command to run yourself.
- **Output per model request** (SF17) is a row of Limits: the cap each request gets, reserved at the model's price
  before it's sent.
- **A station's runtime** is a menu of Piopio's models ("Build model" by default). Coding agents aren't offered: their
  commands aren't confined to Piopio's sandbox, so a station nobody watches can't run on one yet.
- **"Open on GitHub"** is the black action on the Ship card, as drawn; Merge takes its place in FA-0b.
