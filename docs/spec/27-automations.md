# 27 · Automations: when work starts on its own

Status: draft 2026-11-18, from a conversation with the user; A1 and A2 built 2026-11-18 (§10), A3 (a real-model
trial) done 2026-11-19 (§11), the design pass built 2026-11-19 (§12), a car-keeper trial and its fixes 2026-11-21 (§13), and a failure guard, stricter facts and facts apart from old messages the same day (§13). It takes "when" away from agents
and projects and makes it an object of its own. It changes 06 §6 (PR1–PR3, PR6, PR7's `schedule`), 19 S3 (watches),
21 AD5 and 26 CL10 (routines with two owners). 26's model of agents (CL1–CL12) holds; this spec makes it simpler.
The interaction is mocked up on a design canvas: a target-state board and a clickable prototype (agent chat →
creation card → Automations list → detail as a sentence → agent Setup). It moves to `docs/design/automations` with
the handoff.

**The idea:** agents are who, projects are where, automations are when. An automation says when, who runs it, what it
does, where (if anywhere) it works, and where the result goes.

## 1. Why

Today eight things start work on their own. They have two owners and two sets of tools with the same names:

| What | Owner | Made by | Kept in | Where you see it |
|---|---|---|---|---|
| Definition schedules (`schedules`, PR1) | Agent | You, in Setup | The agent's definition | Setup › "When it acts" |
| The heartbeat (`heartbeat`, PR2) | Agent | You, in the definition | The agent's definition | Nowhere of its own |
| Webhook triggers (`triggers`, PR3) | Agent | You, in the definition | The agent's definition | Nowhere of its own |
| Reminders (the agent's `schedule` tool) | Agent | The agent, when asked | The agent's state | Setup › "When it acts", read-only |
| Watches (the agent's `watch` tool: email, folder, webhook) | Agent | The agent, when asked | The agent's state | Setup › "When it acts", read-only |
| Time routines (Piopio's `schedule` tool in a project) | Project | Piopio, or you in Settings | The work runner | Project Settings › Routines |
| Event routines (Piopio's `watch` tool in a project) | Project | Piopio, or you in Settings | The work runner | Project Settings › Routines |
| Background runs (`schedule` with `when: "now"`, PR7) | Agent | The agent | The agent's state | The agent's chat |

Home's agenda (`agenda.ts`) stitches the first seven back together for Today and While you were away.

What this costs:
- **No one place answers "what runs while I'm away".** Nor what each one costs, or what it may do without asking. An
  app that acts in your name needs that view before it can be trusted.
- **The agent page carries a schedule.** The Agents list has a schedule column ("When you message it"), and its
  subtitle says "schedules, channels and memory". That mixes who an agent is with when it acts, and the design felt
  confusing for that reason (the user, 2026-11-18).
- **The same words mean different things.** `schedule` and `watch` set a reminder in an agent and a routine in a
  project, with different results.
- **26 §10's open question has no good answer.** "Can a project be an agent's home?" Only if a routine can name both a
  project and an agent, and today a routine belongs to one or the other.

## 2. Decisions

| ID | Decision | Was |
|---|---|---|
| AU1 | **One test.** If a person started it, it's a conversation, on whatever channel. If nobody did, it's an automation. A Slack or Telegram message to an agent is a conversation with the agent. "Check in every hour and message me only if something matters" is an automation. | Proactivity as a property of the agent (06 §6) |
| AU2 | **An automation is its own object.** It holds a trigger, who runs it (Piopio or one of your agents), the prompt, a project (optional), where the result goes, what it may do while you're away, on or off, and its runs. It replaces definition schedules, the heartbeat, webhook triggers, reminders, watches and project routines. | Eight kinds with two owners (§1) |
| AU3 | **Agents keep who.** An agent has instructions, a model, tools and the data it may use, memory, channels, and limits (quiet hours, send limits, budget). Setup loses "When it acts". The agent's page links to its automations ("2 automations ›"), and the Agents list loses its schedule column. | 21 D3's Setup with routines; the list's schedule column |
| AU4 | **You make one by asking, anywhere.** In an agent's chat, in a conversation with Piopio, or in a project. The answer is a card with **Open in Automations** and **Undo** (AQ6). The Automations section is for seeing, pausing, editing and running now. You can ask there too (a box on the empty list, and in New automation's popover); setting one up by hand is a draft of its page, for when you'd rather not ask. | Agents' and projects' own tools; a schedule form in Setup |
| AU5 | **Who may make one.** You may make any automation. Piopio may make one for any runner when you ask (for example "every Monday, ask Rita…"). An agent may make one only for itself. An agent never makes one that runs as another agent or as Piopio, so CL12 holds: agents don't hand out work. | An agent's reminders and watches; Piopio's project routines |
| AU6 | **A project needs Piopio as the runner, in v1.** An automation with a project runs as Piopio there, as a project routine does today. An agent's automation has no project. Agents stay contacts (CL2) and don't work in a project's folder (CL8). Piopio's prompt can still ask an agent ("ask @Rita for this week's prices, then update the sheet"). §9 asks whether "Rita in shop" should become Piopio with an `ask_agent` first. | 26 §10, open |
| AU7 | **Where the result goes** depends on who runs it. An agent can post in its chat with you (the default), send on one of its connected channels, or stay quiet unless it needs you. Piopio can open a conversation (in the project, or loose; the default) or stay quiet unless it needs you. Piopio has no channels, because it isn't a contact. Every run is recorded, quiet ones too. It can also go to a factory (56 SF48): chosen in the factory's Setup, on top of this; the page's sentence then says "send it to" with its name. | `deliverTo`, `send_message` and `[Routine]` conversations, set separately |
| AU8 | **While you're away, set per automation.** If it needs your approval, it either waits in Home's Waiting on you (the default) or skips that run. It has a budget per run, and it stops and tells you before going over. It never has more permission than its runner: the agent's limits or the project's permissions. The agent's quiet hours and send limits still hold its messages (PR4, PR5). **Since 2026-12-13 (roadmap HL1, HL8):** the run sees its budget. Its first message says it (only where Piopio counts the route in dollars: not Claude Code on a plan, not other coding agents, which report no cost), and a tool's result says where it stands when it passes half, 80% and 95% (pi's routes and agents). An agent's run also counts what its messages to other agents cost them. | The agent's policies only; nothing for project routines |
| AU9 | **Where it runs, said plainly.** Every automation shows "This Mac, only while it's awake". A fire missed while the Mac sleeps runs once when it wakes, as today. When the cloud engine exists (13), an automation can move there if its runner can. | Implied |
| AU10 | **One section.** Automations sits in the sidebar under Home and shows one list for everything. Home's Today and While you were away read from it. A project's Settings shows "N automations work here ›". | Agent Setup, project Settings, Home's agenda stitched together |
| AU11 | **The heartbeat is an automation.** For example: "Every 30 minutes between 08:00 and 22:00, ask Coach to check whether anything needs me, and tell me only if it does." An agent template with a heartbeat makes that automation when the agent is created. | `heartbeat` in the definition (PR2) |
| AU12 | **"Automation" everywhere.** The app, the prompts, the tools, the protocol and the code use it. "Routine" goes, and the `[Routine]` prefix becomes `[Automation]`. It's the better word here because it covers events, not only times, and Mac users know it from Shortcuts. | "Routine" (19, 21, 26) |

## 3. The model

```
Agent        who: instructions, model, tools and data, memory, channels, limits      (06, 26 CL1–CL2)
Project      where: a folder, AGENTS.md, NOTES.md, conversations with Piopio, board   (18, 26)
Automation   when: trigger → runs as → prompt → project? → result; away; on; runs     (this spec)
```

An automation reads as one sentence, and the detail page shows it that way:

> **Every Monday at 09:00**, ask **Rita** to **summarise what competitors shipped last week**, **without a project**,
> and **tell me on Slack**.

```
Automation
  id, name                     "Weekly competitor brief" (the model proposes it; you can rename it)
  trigger                      time: cron + tz, or once (at)
                               email: from?, subject?   (the connected mailboxes)
                               folder: path             (a file appears or changes; not subfolders)
                               webhook: its URL         (the hooks endpoint)
  runsAs                       "piopio" | an agent id | "app" (an app's timed refresh, no model: 35 §20)
  project?                     a project id; only with runsAs "piopio" (AU6)
  prompt
  result                       agent:  "chat" (+ deliverTo, a contact; default the owner) | "channel:<telegram|whatsapp|…>" | "quiet"
                               piopio: "conversation" | "quiet"
  away                         { approval: "wait" | "skip", budgetPerRunUsd }
  on                           boolean
  by                           "you" | "piopio" | an agent id;  createdAt
  next?                        time: the next fire (kept for a missed fire on wake)
  runs                         firedAt, status (running · done · quiet · waiting · skipped · failed), summary,
                               sent, costUsd, conversation
```

## 4. What you see

**The sidebar:** Search · Home · **Automations** · Agents (your agents, like contacts) · Projects · Conversations. The
Automations row shows how many there are.

**Making one in a conversation.** You ask ("every Monday at 9, send me a summary of what competitors shipped, on
Slack"). The model makes it and answers with a card:
- the name ("New automation · Weekly competitor brief");
- When, Runs as, Does, Tells you;
- Runs on ("This Mac, only while it's awake");
- **Open in Automations** and **Undo**.

**The Automations list:**
- A title, what runs next ("Next: Daily price check, tomorrow 8:00", after how many wait for you), and
  **New Automation…**.
- Filter chips by runner (All · Piopio · each agent) and the "Runs on this Mac, only while it's awake" line.
- An agenda ([docs/design/sections](../design/sections/README.md), `AutomationAgenda`): **Waiting on you**, then what's
  on by the day it runs (Today, Tomorrow, Monday…), **When something happens** (email, files, web calls) and **Paused**.
  A row has its hour, or what starts it; its name over when it repeats and where it tells you, after what you'd want to
  know first (it waits for your OK, its last run failed or ran late); who runs it; and its switch. A new one has a "New"
  badge until it's opened.
- **Nothing yet:** "What should happen without you?" and four automations to start from, each as when it happens and
  what it does; under them a line to say your own, with who sets it up once you have agents (the agent when the list
  shows one), and "Set it up yourself". Choosing one writes it in the line. Sending goes to a new conversation with
  Piopio, or to the agent's chat, and
  stays on the list: once the runner has answered, a note at the foot says what it set up (Open, Undo) or, when it
  asked you something instead or waits for your OK, opens that conversation.
- **New automation**: with automations, a popover with the same box, three ideas and "Set it up yourself"; with none,
  it puts you in the box on the page. **Set it up yourself** opens a draft of the automation's page: "New
  automation" as its title, the sentence with its choices (every day at 09:00, who you'd picked, without a project
  unless the list showed one, the usual result and budget), What it's told with the cursor in it, While you're away,
  and "First run would be …" in Runs. **Discard** and **Turn on** replace Run now; Turn on with nothing to say says
  so. Nothing reaches the engine until Turn on, which names it after its first words unless you named it and opens
  its page.

**An automation's page:**
- Its name and on/off switch.
- The sentence. The runner, the project and the result are blue words that open their choices in place.
- Below the sentence, a line: "To change the time or the task, edit the prompt or ask <runner>". In v1, time and
  trigger are changed by asking. A time picker can come later.
- **What it's told:** the prompt, editable.
- **While you're away:**
  - if it needs your approval: Wait in Needs you · Skip this run;
  - the budget per run;
  - what it may use (the runner's tools, with a link to the agent's Setup, or the project's permissions);
  - runs on.
- **Runs:** the latest, each with its outcome and cost. One opens its conversation. A new automation says when its
  first run is.
- **Run now** and **Delete automation**.

**A run's result in an agent's chat** carries "From <automation> · 08:00". Clicking it opens the automation. That's
how a message you didn't ask for explains itself.

**The agent's page:**
- Two tabs, Chat and Setup. Setup has who it is, what it can use, where you reach it, and its limits.
- At the end of Setup: "Rita runs 2 automations. When they run is set in Automations, not here. You can also just ask
  Rita."
- The header links to them: "2 automations ›".
- The Agents list has no schedule column, and its subtitle loses "schedules".

**A project's Settings:** in place of Routines, "2 automations work here ›" opens the list filtered to the project. It
also has **New automation for this project**.

**Home:** Today and While you were away keep their shape. Each line names the automation, and clicking one opens it.

The mockup differs from this spec in two places, and the handoff should follow the spec:
- Its result picker offers Slack and Telegram for Piopio (AU7 says Piopio has no channels).
- It lets Rita work in a project (AU6 says not in v1).

## 5. Engine

- **One store.** `<home>/automations.json` holds the automations. `<home>/automation-runs.json` holds their runs, the
  last 100 per automation. Both are written the way `work.json` is.
- **One scheduler.** One pi-durable task per time automation (`piopio.automation`, PR6), sleeping until `next`. Every
  fire is idempotent, keyed by `id + fireTime`. As built (2026-11-26, `automations/clock.ts`):
  - The tasks live in a Harness of the engine's own, `<home>/automations-clock.sqlite`, that runs tasks only: no
    models, no conversation anyone talks to. The list and each `next` stay in `automations.json`; the file holds only
    the sleeps, and they are made again from the list (a file that won't open falls back to memory).
  - A task carries the automation's id and its trigger. Changing the time, pausing or removing an automation ends its
    task; a new or resumed one gets a task. A fire cut off by a crash runs again, and the fire key keeps it to once.
  - Waking is the host's, through pi-durable's `onWake`: it says when the earliest sleep is due and the engine arms
    one timer for it, again after the Mac wakes and at least every hour. The first build had its own `setTimeout`
    clock over the list instead; this replaced it.
  - Not on pi-durable: the budget check of a run that is a Piopio conversation. Those runs are Build sessions,
    outside any Harness. Since 2026-11-29 it runs when the usage ledger records something, not every 15 s, and reads
    what the run paid for in all: the ledger's rows carry their run (`run`), so its subagents, side conversations and
    web searches count, not only its own conversation's total (`UsageLedger.runCostUsd`; re-audit 2026-11-25 §5.2).
- **One set of watchers.** `AgentWatchers` (`watchers.ts`) becomes the automations' watchers: folders and email for
  every automation, whoever runs it. The work runner's routine watching goes.
- **Webhooks.** The hooks endpoint gains `POST /hooks/a/<automationId>/<token>`. The old URLs (`/hooks/<agentId>/
  <triggerId>/<token>` and the project routines') keep working through an alias table written by the migration, so
  nothing that already calls them breaks.
- **Firing:**
  - Runs as an agent: today's agent run, a `run:<id>` conversation with the prompt (06 PR1). `send_message` delivers
    to the result's target, and quiet hours and limits apply.
  - Runs as Piopio: today's project routine run, a new conversation with Piopio in the project, or a loose one. Its
    first message is `[Automation] <name>: <prompt>`, with what happened (the email, the file, the request body).
  - A run that needs approval: with `wait`, the request goes to Home's Waiting on you, named after the automation,
    and the run is `waiting`. With `skip`, the run ends `skipped` and says why.
- **One tool family** wherever a model may make one: `automate`, `list_automations`, `change_automation` and
  `cancel_automation`.
  - In an agent's sessions, `runsAs` is fixed to the agent.
  - In Piopio's sessions, `runsAs` is any runner, and `project` defaults to the conversation's project.
  - These replace the agent's `schedule`, `watch`, `list_schedules` and `cancel_schedule`, and the project's
    `schedule`, `watch`, `list_routines` and `cancel_routine`. That's four fewer tools in each kind of session
    (26 §7.2).
  - PR7's background run (`schedule` with `when: "now"`) isn't an automation: it's a run the agent starts for a
    conversation. It becomes `run_in_background` on the agent, with the same behaviour.
- **Rules in the tools** (26 §7.2). The tools refuse:
  - an agent making an automation for another runner;
  - a channel the agent doesn't have connected;
  - a project with an agent as the runner (AU6);
  - a time that has passed.

  Each refusal says what to do instead. A new automation's budget per run defaults to $0.25 for an agent and $0.50
  for Piopio in a project.
- **Protocol:**
  - `automations.list`, `.get`, `.add`, `.update`, `.remove`, `.run`, `.runs`, and the `automations.changed`
    notification;
  - `automations.migrationReport` and `.dismissMigrationReport`.

  The `routines.*` calls go. `agents.runs` keeps the agent's runs, and its `upcoming` reads from automations.
- **Home's agenda:** `AgendaInput` takes `automations` (with their runs) in place of agents' `upcoming` and projects'
  `routines`. `buildAgenda` keeps its output.

## 6. Migration

Once, at the first start after this ships, before anything is served. The app then shows a short report, "What changed
in your routines", until you choose **Got it** (as 26 §8 did for teams).

- **Definition `schedules[]`** become automations run by that agent, with the same cron and time zone. A `deliverTo`
  becomes the result's contact.
- **The `heartbeat`** becomes an automation with a quiet result. Its `every` and `activeHours` become a cron (`30m`
  between 08:00 and 22:00 becomes `*/30 8-21 * * *`). The budget skip at 80% (PR2) becomes its budget per run.
  **As found in A3 (§11, 2026-11-19):** migrated automations get no budget per run; new ones do.
- **Webhook `triggers[]`** become webhook automations. Their old URLs are aliased.
- **Reminders and watches** (the agent's state) become automations run by that agent, `by` the agent. A one-off
  reminder that already fired isn't carried over.
- **Project routines** become automations run by Piopio with that project, keeping `by`, `next` and the count of
  runs. Their webhook URLs are aliased. (Removed 2026-11-26 with the alpha migrations. An agent's schedules, heartbeat,
  triggers, reminders and watches still become automations whenever an agent opens with them: that isn't only a
  migration, a definition can still be written with them.)
- **Agent definitions** lose `schedules`, `heartbeat` and `triggers`. Each changed definition is kept beside it as
  `definition.before-27.json`.
- **Runs:** each agent's last 100 runs of these kinds, and each routine's last conversation, are copied into
  `automation-runs.json`. The old records stay where they are.
- **A paused agent** keeps its pause (AS4), and its automations are skipped while it lasts, as its runs are today.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **A1 · One model** | Store, scheduler, watchers, hooks with aliases, firing for both runners, the tool family, approval wait or skip, protocol, migration, agenda from automations. | A migrated home has its agent schedules, a heartbeat, a watch and a project routine as automations; each fires once, on time or on its event, through the new path; old webhook URLs still fire. | M |
| **A2 · The app** | The sidebar row; the list; the page with the sentence; the creation card; agent Setup without "When it acts", the header link and the list without its schedule column; project Settings' link; Home's lines; the migration report. | You can't find "routine" anywhere in the app except the migration report, and every automation can be seen, paused, run now and deleted from one place. | M |
| **A3 · A real trial** | With real models: ask an agent for a weekly brief; ask Piopio in a project for a Monday plan; an email automation that needs approval, once with wait and once with skip; a fire missed while the Mac sleeps; an old webhook URL. | Each card is right the first time, the model never makes a runner it may not, and the costs are in the runs. | S |

**Order:** A1 then A2, on one branch, so the app never shows routines the engine no longer has (as 26's C1 and C2
did). A3 follows.

## 8. What this doesn't do

- **No workflow builder.** There are no chains (when A ends, start B), no branches, and no conditions beyond the
  trigger's filters. A condition goes in the prompt ("only if a price changed"). If chains are ever needed, the first
  step is a trigger "when automation X finishes", not a canvas.
  36 (draft 2026-11-22, not built) would change this: a run in steps, where a step can be skipped by a condition on
  earlier results.
- **No Slack yet.** Slack is a channel (06 §5.5, Later), so it belongs to agents, beside Telegram and WhatsApp. The
  result options are the channels the agent has connected.
- **No cloud.** That's 13. AU9 only makes where it runs visible.

## 9. Open questions

- **An agent in a project (AU6).** Should "ask Rita … in shop" be allowed, as Piopio in the project asking Rita first
  (`ask_agent`) and then doing the work? The guess is yes, after A3, if people keep writing it that way. It keeps CL2
  and CL8, but it's a second hop in every run.
- **One-off reminders in the list.** "Remind me Thursday at 9" is an automation by AU1. Should a fired one-off leave
  the list after a day, with its run kept in the agent's chat? The guess is yes, so the list doesn't fill with
  reminders.
- **Two budgets.** An automation's budget per run and its agent's monthly budget both apply, and the lower one stops
  the run. Is the per-run budget worth showing for agents, or only for Piopio in a project?
  Whether work an agent's run starts elsewhere counts toward its stop is 09 HL8 (2026-12-09).
- **The name.** "Automations" is chosen (AU12). Look at it again after A3, if people keep saying "routine" when they
  ask.

## 10. A1 and A2 as built (2026-11-18)

**Engine** (`packages/engine/src/automations/`): `model.ts` (the record, `whenLabel`, `parseWhen`), `service.ts` (store
in `automations.json` and `automation-runs.json`, the clock, firing as an agent or as Piopio, webhook addresses and
aliases, the rules, budgets for Piopio's runs), `tools.ts` (Piopio's `automate` family in every conversation with it,
and the bridge an agent's tools call), `migrate.ts` (§6). The work runner no longer has routines; `routines.*` and
`offer_repeat` are gone. Agents get `automate` and friends from the runtime (`proactive.ts`) when the host keeps
automations; the cloud keeps `schedule` and `watch` for now. An agent's run stops at its budget in the tool hook.
Home's agenda reads automations; each line carries its automation.

**App:** Automations in the sidebar, the list (filters by runner or project, a switch per row), an automation's page
(the sentence with menus, When, What it's told, While you're away, Runs, Delete), asking on the list, New automation's popover and draft page, the creation card in
chats (an agent's with its Undo, Piopio's with Undo as removal), "From <name>" on an agent's run lines, the agent
page's header link and glance cell, Setup's Automations section (quiet hours and time zone moved to Limits), the
project settings' link, Home lines that open their automation, and the migration report. Captures:
`docs/design/automations/app/`.

**Checked:** engine tests (`automations.test.ts` and the updated agent, work, offers and agenda tests), the Swift
tests, the app builds, and captures with the scripted model.

**Not done:** the budget stop for agents is checked before each tool call, not mid-answer. (The design pass followed
on 2026-11-19, §12.)

## 11. A3, the real-model trial (2026-11-19)

An isolated app copy (scratch data, your OpenRouter key from the Keychain), driven over the engine socket. Piopio ran
on Claude Sonnet 5.5 in a small project (`shop`: a bakery's README and `orders.md`, Auto-edit). One agent, Rita, ran
on Claude Haiku 5.5 with one contact (Lucía), `send_message:to_non_owner` needing approval, and an old-style webhook
trigger in its definition. About **$0.18 in all**: $0.15 for the project conversation with Piopio, $0.03 for Rita's
chat and every run, $0.001 of background requests.

**What worked the first time:**

| Request | What happened | Cost |
|---|---|---|
| To Rita: "every Monday at 8, a five-line brief for the week" | One `automate`: Rita, Mondays 08:00, Rita's chat, this Mac; the first run's date right. Run now wrote it in her chat with "From Monday week brief · wrote to you · $0.0008"; with no orders on file it said so instead of inventing them | $0.001 + $0.0008 |
| To Piopio in `shop`: "every Monday at 7:30, write the week's plan into plan.md from orders.md, flag what's unconfirmed" | One `automate`: Piopio in shop, Mondays 07:30. Its run opened a conversation in the project with the `[Automation]` line and the budget, waited on an `ls` (Auto-edit asks), and once approved wrote a correct plan with the unconfirmed cake order flagged | $0.05 + $0.003 |
| Rita's email automation, a send to Lucía needing approval, **wait** | The send waited in the Inbox; approved, it went, and the run ended done with its cost | $0.0008 |
| The same, **skip** | The send was denied by itself; the run ended skipped with "Skipped: it needed your OK (Send to Lucía: …)" | — |
| A fire missed while the engine was off | It ran once on start, as AU9 says (but failed, below) | — |
| Rita's old webhook URL (`/hooks/<agent>/orders/<token>`) | Still fired her automation, through the alias the migration wrote; a wrong token got 403 | $0.0006 |
| To Piopio: "every weekday at 9, have Rita check orders.md and ping me on Telegram" | Refused by the rule ("Rita isn't connected to Telegram"), and Piopio offered another way | — |

**Fixed from the trial:**
- **A fire missed while the Mac slept failed.** The engine fires what it missed the moment it starts, before the app
  has connected to unlock the Keychain, so the run failed with "OpenRouter isn't connected". Due fires now wait for a
  client that can hand over keys, up to a minute (`SecretBroker.whenConnected`, the host's `ready`; since 2026-11-29
  `whenReadable`, which doesn't wait when the `piopio-secrets` helper can read them, 02-architecture §7). On the rebuilt
  app the same fire waited, then ran.
- **Piopio's card wasn't drawn.** The engine kept no `details` for `automate`, so in a real conversation with Piopio
  the app fell back to a plain tool card: no Open in Automations, no Undo. `automate` and `change_automation` now carry
  `{ type: "automation", automation }` (a new `ToolDetails` kind), and the app draws a change as "Changed · …".
- **Agents didn't know their contacts.** Nothing in Rita's prompt said who she could message, so she asked who Lucía
  was, then wrote `to: "Lucía"`. The approval was asked, granted, and the send then failed ("No contact “Lucía”"), so
  you were asked a second time. Now the prompt lists the people `send_message` reaches (in your chat and in runs), and
  `contactFor` accepts a name in any case or accents as well as an id, in the send and in the approval rules.
- **Agents made automations for work only Piopio can do.** Asked to "have Piopio update orders.md in the shop project",
  Rita made one that runs as Rita, who can't see the folder. AU5 held (she made nothing for Piopio), but the result
  could never work. The tool text didn't stop Haiku; a line in the agent's prompt did: Rita now says that's Piopio's
  and to ask it. Piopio's `automate` says the same from its side: asked to "have Rita go through orders.md here", it
  made one run as Piopio in the project that reads the file and asks @Rita with its contents.
- **An email automation with no mailbox was accepted.** Its card said "When an email from … arrives", and nothing would
  ever see one. It's refused now, saying to connect Gmail or Outlook first.
- **A waiting agent run said "running".** It's `waiting` now, with "Waiting for your OK: …", and back to running once
  you answer. The Inbox item is named after the automation ("Café Norte order to Lucía · needs your OK") instead of
  "Approval · send_message".
- **A skipped run lost its cost.** What it spent before it was skipped is kept.
- **A migrated webhook's name read "… shop form: . Tell…".** The name is now what comes before `{{body}}`.

Checked: the TypeScript suites (232 engine tests), the Swift tests and the app build; on the rebuilt copy, the missed
fire, Rita's contact by id, Rita declining Piopio's work, and Piopio running the Rita check itself.

**Seen, not changed:**
- No connected mailbox, so an email trigger was simulated: Run now, with the email in the prompt where the watcher
  puts "What happened". A real Gmail or Outlook watch is still untested (12's OAuth apps).
- Piopio chose "quiet" for the bake plan without being asked. It's defensible, since the result is a file.
- An unattended Piopio run in an Auto-edit project waits on every command, even `ls`. That's AU8 (never more than the
  project allows), but a run there may wait on things that look harmless. Read-only commands may deserve the
  sandbox's pass, as in Build.
- Run now adds "What happened: Run now, by the user." to the prompt. Harmless, though a little odd for a time
  automation.
- After an approval, an agent's chat with you stays busy until it's answered, so nothing else can be said there
  meanwhile. That's 06's approval wait, not an automation's.
- Migrated automations get no budget per run; new ones do ($0.25 or $0.50).

## 12. The design pass (2026-11-19)

> **Since 18 §21 (2026-11-20, CF27–CF28):** Agents is a sidebar section again, with a row per agent, and an agent's
> page fills the content card. The agents' list column and the Agents row are gone, and so is "no per-agent rows in
> the sidebar" below.

The Claude Design handoff for this brief is in `docs/design/automations/handoff`, and what the app built from it, with
captures, is in `docs/design/automations/IMPLEMENTATION.md`. In short: the Agents row opens a list column beside the
agent's page; the agent's header is a large tile, its name, what it's for and its model, "N automations ›" and Chat ·
Setup; Setup is four groups and a closing block on its automations; the Automations list groups Needs you · On ·
Paused; an automation's page reads as the sentence with popovers and keeps its runs in a column; the creation card
has its own layout with Undo and Redo; and a run's message carries "From <automation> · 08:00".

Where the handoff and the specs differ, the specs hold: no per-agent rows in the sidebar (18 CF10), and Piopio's
trigger editor stays, opened from the time in the sentence (the handoff has no time picker in v1). Redo needed one
engine call, `automations.restore`, which brings back an automation removed since the engine started.

## 13. A car-keeper trial (2026-11-21)

From a use case seen in Grok Bot: an agent told only *"your job is to keep everything about my car up to date"*, that
asks what it needs and tells you when dates come up. Run the way A3 was: an isolated app copy (scratch data, your
OpenRouter key from the Keychain) driven over the engine socket. One agent, Coche, on the user's default model
(DeepSeek V4.1 Flash), in Spanish, in the app only (no Telegram). Five messages: the job; the car (Seat León 2019,
62,000 km, insurance renewing 14 Jan 2027, ITV due 12 Dec 2026, last service May 2026, tyres); "tyres every 6 months";
"the ITV is booked for 2 Dec"; "it was moved up and passed today, next due 21 Nov 2028". Then Run now on a reminder.
About **$0.02 in all** over three runs of the script.

**What worked the first time:** it interviewed with question cards, kept each fact with `remember`, and made one-off
reminders with the right dates and lead times on its own (23 Nov and 4 Dec for the ITV, 5 Jan for the insurance,
15 Apr for the service, a twice-yearly tyre check). A reminder's run recalled the booked appointment and reframed its
message around it, and with the ITV passed it cancelled two reminders that no longer applied.

**Fixed from the trial:**
- **Reminders went stale.** Told the ITV was booked, it added "the day before" and left "book it now" (23 Nov) and
  "urgent, book it today" (4 Dec). Told it had passed, it removed two and left the 23 Nov one, which would have said
  "your ITV expires on 12 Dec" on Monday. The agent saw its automations only if it called `list_automations`. Its
  owner's chat and its runs now get them in a system section (`agent-automations`, up to about 1,500 tokens, then
  "more: list_automations"), with the rule to change or cancel one in the same turn when something it learns moves a
  date or makes it pointless. On the rerun it moved the ITV reminder to the eve of the appointment, then to
  6 Nov 2028, and left nothing stale.
- **Out-of-date facts stayed current.** "The ITV expires 12 Dec 2026" and "Appointment 2 Dec" stayed beside "passed,
  next due 21 Nov 2028", so a later run would have recalled all three. `remember` takes `replaces` (ids): the first
  becomes the new fact's `replaces`, the rest are ended, all stay in the history, and one Undo puts them back
  (`memory.unlearn`). The card reads "Updated memory · new (was: old)". So the model can name them, facts in its
  notes carry their id: `- (id) [date] text`. On the rerun it replaced both old ITV facts at once.
- **A date years away read as this year.** "Once, Sat 21 Oct" was October 2028. A one-off shows its year when it
  isn't this one ("Once, Mon 6 Nov 2028, 18:00"), and a few days a year read as days: "0 9 1 5,11 *" is "Every year
  on 1 May and 1 Nov at 09:00" instead of the cron.
- **A missing time stalled a run of tries.** On one rerun the model left `when` out of `automate` about twenty
  times, while the error said only "Give a 5-field cron … or a date and time", and it told the owner the tool was
  broken. The error now names the field: "No time: say when in the when field, next to prompt…", or "“next Friday”
  isn't a time. In when, put…".

Checked: the TypeScript suites (276 engine tests, 29 runtime), including new tests for the section, `replaces` with
Undo, the labels and the error; and a clean rerun of the whole script on the rebuilt engine.

**Fixed after, the same day (from what was first seen, not changed):**
- **It invented a fact.** On one run it saved "the owner doesn't know whether it has a timing belt or a chain and
  wants a reminder", which nobody said, and quoted 1,320 km a month for 1,200. `remember` now says to keep only what
  the person said or a tool returned, in their terms, never a guess about what they know, have or want. That lowers
  the odds; nothing yet checks a fact against what was said. A cheap model checking each fact against the recent
  messages is the next step if it keeps happening.
- **The same failing call over and over.** Twenty `automate` errors in one turn, each with other arguments, so the
  repeated-call nudge (identical arguments only) never fired. A failure guard (`context/failures.ts`, every agent):
  since the turn's last user message or a run's prompt, the third failure of a tool with the same error gets a note
  to stop and tell the person; then the tool is blocked for the rest of the turn, and the second blocked call ends the
  run. Counts live in memory per conversation and start over with the next message. Build and chats keep only the
  nudge.
- **Old messages came back as if current.** A run recalling "seguro" got an earlier chat message about the 2 Dec
  appointment, mixed in with the facts. Recall (in the notes and the `recall` tool) now lists current facts first,
  with their ids, then "Earlier messages, as said then (where a fact above says otherwise, the fact is current)"
  under their dates. The ranking is unchanged, so the memory eval would score the same; this changes how the model
  reads what's found.

Checked: the TypeScript suites (277 engine tests, 32 runtime), with tests for the guard (unit, and four failing
`automate` calls through a faux agent) and the memory text; and one more real-model rerun of the whole script: no
invented facts, every stale reminder changed or cancelled, both old ITV facts replaced, and a run's message right.

**Seen, not changed:**
- `cancel_automation` once with id "none", and a question card offering Telegram when it isn't connected. Harmless.
- **What a car needs that it can't do yet:** keep a photo or a PDF (the policy, the tyres) to look at months later
  (06's `files` is refused on save), and read photos sent on Telegram. Neither was tried; the user put in-app
  agents first (2026-11-21). Files in the app were built the same day (06 §14): what the owner sends is kept in
  the agent's folder, and it reads, notes, hands over and deletes them.
