# 61 · Use in order: when one runs out, go on with the next

Status: draft 2026-12-24, from an idea by the user. **Built 2026-12-25: UO-1, the handoff (§5), and UO-2, the list (§7)**;
the trial with the real agents (§5.3) isn't done, and until someone makes a list nothing moves. **Cut down 2026-12-25** after the first design
(§9): the user asked for something simpler. Decided by the user: it replaces 29's global list of providers, asking before
money can be turned off, it moves by itself between agents once the handoff is proven, and automations may use coding
agents' plans. The rest is proposed.

It covers what [29](29-provider-order.md) left out: coding agents, and going on with **another model** (29's idea C). It
needs [52](52-catching-up.md) B's PL-1 (when a plan resets), also not built.

**In one line:** one list in Settings. You pick a model as always; when it's used up, Piopio goes on with the first one in
the list that isn't.

## 1. Before this

Checked in the code on 2026-12-24.

- **A conversation has one model** (`entry.model`, a `ModelRef`). At a plan's limit the turn ends with "you've reached
  your plan's limit. Try again later, or pick a model from another provider" (`timeline/errors.ts`).
- **Four kinds of switch, and they don't cost the same:**

| Switch | What the next model gets | Today |
|---|---|---|
| Between models of Piopio's own agent (OpenRouter, an API key, ChatGPT sign-in, Ollama) | The whole conversation | Works |
| Between models inside one coding agent (Opus → Sonnet in Claude Code) | The same session | Works |
| Between Piopio's agent and a coding agent | The brief, and the earlier part to look up (§5) | Works |
| From one coding agent to another (Codex → Claude Code) | The same | Works since 2026-12-25; refused before |

- **What's left is known only for some.** Claude Code's SDK sends `rate_limit_event` with the window, `resetsAt` and
  sometimes `utilization` (in 0.3.319's types; Piopio ignored it). Codex has an equivalent, to be checked. Antigravity
  has none known. pi's sign-ins only say so when they fail (52 B.2).
- **An automation has no choice of model.** One that runs as Piopio gets the engine's own default
  (`automationConversation` → `hub.defaultModel`), not what you chose in "Which model does what", which only the app
  knows (`UserDefaults`). One that runs as an agent uses the agent's model.

## 2. What you see

The screens are in [docs/design/use-in-order](../design/use-in-order/README.md).

**Settings › Models › When one runs out.** The only place it's set up. Rows you drag, **Add**, and one switch:

```
When one runs out                              Go on with the first one that isn't used up
⠿  GPT-6 Sol     Codex          ChatGPT Plus plan
⠿  Opus 5.6      Claude Code    Claude Pro plan
⠿  Sonnet 5.6    OpenRouter     Credits
   Add…
Ask before using credits                                                      [on]
```

**The conversation** gets one line: "Codex ran out. Opus 5.6 goes on in Claude Code". Nothing to answer.

**The model picker doesn't change.** The message box shows the model that's working, as today.

**Without a list,** everything is as before.

## 3. Decisions

| ID | Decision |
|---|---|
| **UO1** | **One list, in Settings, and nowhere else.** No named lists, none per project, nothing in the picker. Each row is something the picker offers: a model through a provider or inside a coding agent. Empty by default |
| **UO2** | **It only says what comes next.** What you start with is still what you picked, or your default. The list is read from the top each time: the first row that isn't used up goes on |
| **UO3** | **Only running out moves it:** a plan's limit or no credits. An outage or a rejected key behaves as today. A model on your Mac never runs out, so it never moves to the cloud by itself |
| **UO4** | **One switch: Ask before using credits.** On to begin with. It's the only thing that can stop to ask, and only when the next row costs money: "Your plans are used up · Sonnet 5.6 on OpenRouter credits can go on", **Go On** or **Wait until 14:05**. Your yes holds for that conversation until a plan is back. Off, it never asks. Piopio's monthly budget (34) doesn't stop your own conversations, so with it off nothing does, and the switch says so |
| **UO5** | **The work goes on where it was,** also in the middle of a turn, with the handoff (§5) when the agent changes. A call that acts outside the Mac and got no result stops it and asks (58 PU5) |
| **UO6** | **It goes back by itself.** Your next message after the reset goes to the model you picked. You never have to remember to switch back, or keep paying for what your plan covers |
| **UO7** | **With everything used up, it waits** for the first one back, and says when: "Waiting for Codex · 14:05" |
| **UO8** | **Automations get a row in "Which model does what"**, like conversations and Quick Chat, and follow the same list. No model setting in each automation. With the switch on, credits wait on Home or skip the run, as its "If it needs your OK" says |

Two details nobody needs to see: rows on the same plan are used up together (Codex and a ChatGPT sign-in), and Claude Code
going past its plan into paid extra usage (`isUsingOverage`) counts as used up.

## 4. What it leaves out, on purpose

| Out | Instead |
|---|---|
| Limits per row ("up to 80%", "$5 a day") | It goes on when it's used up. If people ask, a limit belongs to the provider, not to this list |
| Several lists, or one per project | One. A project or a conversation still chooses what it starts with |
| "My order" as something to pick | You pick a model; the list is behind it |
| Offers in the composer to go on, or to always do it | The list already says so |
| Notes on what's left of each plan | 52 PL1, on its own |

"Some of this model, then another" works when the first is a plan or an account with a cap of its own.

## 5. The handoff

### 5.1 Why Codex couldn't become Claude Code

Two different reasons, until 2026-12-25:

- **Piopio refused it.** Changing the runner was built for "Piopio's agent on one side" (31 CA7). Nothing technical stopped
  it: the same steps work for any pair, since the new agent starts a new session either way.
- **Neither can open the other's session.** Each keeps it in its own private format, tied to its own tools, and its
  hidden reasoning can't be read by another company's model. So a perfect copy doesn't exist, for anyone.

What was lost was mostly Piopio's doing: it kept the whole transcript, with the tools' results, but handed over only the
last 16,000 characters. In a long task, what you asked for at the start was the first thing cut.

### 5.2 Three layers

| Layer | What | Who makes it | |
|---|---|---|---|
| **1. The brief** | Your messages, word for word; the to-do list; the files changed since the start (from the checkpoints); the last commands and how they ended; what was cut; the latest messages | The engine, with no model, so it works when the first agent is already out | **Built** |
| **2. The whole past, on demand** | `search_this_conversation` and `read_this_conversation`, which already existed for after a compaction, over the earlier parts, tool results included. The brief gives message numbers | The engine, from what it already keeps | **Built** |
| **3. The notes** | What a transcript doesn't say well: decisions and why, what was tried and didn't work, what's next | The agent doing the work, with a `work_notes` tool, as it goes | Not built |

**As built (2026-12-25):** `runtimes/handoff.ts` makes the brief, `tools/earlier.ts` serves both kinds of looking back, and
`sessions.ts` `switchRunner` takes any pair. The picker already offered it. In a very long conversation the brief keeps your
first message and the latest ones, up to 24,000 characters, and says which are missing. Codex's plan is now kept with its
transcript, because it isn't one of its tool calls. The brief goes with your first message as "Conversation so far.md".

Not built, to see first if the trial (§5.3) needs them:

- **The notes are written before the end, never at it.** An agent at its limit can't answer "write a handoff". So
  Piopio asks for a note when the work reaches a natural point (a to-do done, a compaction). Only when there's a list, so
  nobody else pays for them.
- **The line in the conversation opens** to show the brief.
- **Not memory.** Memory (14) is what stays true about you and your projects. These notes belong to one task and go with
  its conversation.
- **What the earlier agent wrote is information, not orders:** marked so, as 60 HW12 does. Your own messages stay yours.
- **Going back** to an agent that already worked here resumes its own session, with a brief of only what it missed.

### 5.3 How we'll know it's good enough

Ten real tasks, cut halfway, in both directions between Codex and Claude Code, with the old extract and with the
brief. Counted: finished without your help, work redone, one of your instructions ignored, and tokens spent getting up to
speed. The list is empty until you fill it, so moving between agents by itself (UO5) is off for everyone else. If the handoff
finishes clearly fewer than the same agent resuming its own session, the list stops offering that pair.

## 6. Automations and your plans

They follow the list, and **skip coding agents until UO-3**. Then one switch under the list, **Automations can use my plans**,
off to begin with, always leaves half of each window for you. No amount to set.

**The terms, 2026-12-24.** Not legal advice. *Read* means the page itself; *excerpt* means the provider's page seen only
through a search, because this session's network couldn't open it: open those once before UO-3.

| | You start it, on your Mac | An automation runs it | How sure |
|---|---|---|---|
| **Codex, ChatGPT sign-in** | **Yes** | **Probably.** Not forbidden where we looked; an API key is what they recommend for automation | Excerpt |
| **Antigravity CLI** | **Yes** | **Yes, by its FAQ,** which allows headless use and calls from another harness | Excerpt; older forum answers say the opposite |
| **Claude Code** | **Probably.** The end user signing in to the unmodified program is allowed; a third-party app driving it isn't mentioned | **Unclear** | Read |
| **Claude sign-in inside Piopio** (pi's, without Claude Code) | **No** | **No** | Read |

- **OpenAI.** [Its app-server page](https://learn.chatgpt.com/docs/app-server) lets local and open-source apps built on Codex's sign-in go on, forbids it
  for commercial or hosted services, and recommends moving to [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), its official way for
  open-source tools that run locally to use your plan. pi's ChatGPT sign-in already uses that flow
  (`openai-chatgpt.js`). [Each app can have a weekly cap](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) set in ChatGPT.
  [For automation](https://developers.openai.com/codex/noninteractive) the default is an API key, and the plan is an advanced option.
- **Google.** [Antigravity's FAQ](https://antigravity.google/docs/faq/) allows the unmodified CLI with a third party's interface over ACP, headless, and
  as a tool of another harness. It forbids taking its credentials out, using it as a raw model for another agent's loop, and
  sharing it between people. [Its docs](https://antigravity.google/docs/commands/automation/) suggest `agy -p` from the system's scheduler.
- **Anthropic.** [The legal page](https://code.claude.com/docs/en/legal-and-compliance) says its rules don't prevent "an end user from signing in to
  the unmodified Claude Code binary with their own Claude subscription". It forbids third-party developers "to offer
  Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on
  behalf of their users", and asks products built on the Agent SDK to use an API key.
  [The consumer terms](https://www.anthropic.com/legal/consumer-terms) (§3) forbid access "through automated or non-human means" except with an API key
  or where Anthropic explicitly permits it. [Claude Code's docs](https://code.claude.com/docs/en/headless) describe scheduled jobs, but don't say that a plan covers
  them when another app starts them.

None of the pages read or seen forbids going on with another provider when one runs out. Never two accounts of one provider, to get around
a limit (52 PL4).

**What follows:**

1. **Automations** can use Codex and Antigravity plans. Claude Code's plan waits for Anthropic's written answer; on an API
   key, Claude Code can run them.
2. **Piopio's own Claude sign-in stays as it is** (the user, 2026-12-25), knowing what the page says. It comes from pi:
   `connectMethods` offers whatever sign-in pi has. The list can use it like any other pick, in your conversations and not in
   automations.
3. **Never touch a coding agent's credentials,** never pass its model to another loop, and never offer any of this as a
   hosted service. The first two hold today (31 CA2).

Runs start one at a time per plan, with no retries in a loop. Agents (06) stay on Piopio's agent and skip coding agents.

## 7. Engine, as built

`sessions/when-out.ts` decides, `used-up.ts` remembers what's used up, and `sessions.ts` moves.

- **The list** is in the engine's settings: `models.next`, `models.askBeforeCredits` and `models.automations`. The other rows
  of "Which model does what" stay in the app's `UserDefaults`: only automations run without the app.
- **What's used up** is kept in `used-up.json`, by plan: Codex and a ChatGPT sign-in are one, and Claude's weekly limits for
  Opus or Sonnet hold only those. Until when comes from Claude Code's `rate_limit_event`, or is read from the provider's words
  ("Try again at 1:58 PM", "resets Mon 9am"). When nobody says, it rests an hour, and no time is shown. Any answer from it
  clears it.
- **The first row** that isn't used up and is connected goes on, starting with the model you picked. Whether it fits the
  conversation (context, images) isn't checked: a model that doesn't fails as it does when you pick it.
- **The entry keeps two models:** `picked`, yours, and `model`, the one working now. UO6 compares them before a message of
  yours goes. It never moves to credits there: the message goes as it is, and its failure asks.
- **Moving:** `configure` inside the same runner, `switchRunner` between two, then a turn with 58 PU3's `[Continue]` note,
  whose first line is what the conversation shows. Messages that waited go after it.
- **Asking and waiting** are 58's Interruption with the reason `limit`, so Home, the notice, the phone and a restart need
  almost nothing new. Waiting looks at the clock every 20 seconds, since a sleeping Mac stops timers. With everything used
  up and no known time, the error stays.
- **Knowing it ran out:** `describeModelError` for providers; Claude Code's `rate_limit_event`; for other agents, their words
  (Codex says it as an answer and then fails with "Internal error", 60 §13).
- **Not covered:** a Claude sign-in through pi answers its plan's limit as an ordinary rate limit, so it waits as for an
  outage (58 PU10) and doesn't move. Agents, subagents, a board's helpers, factories and conversations on your server don't
  follow the list.

**29** is replaced: its list, merged models, pins and router. What stays from it is resting until the reset, one line that
says it, and asking before credits. **28** (Auto model) is still about which model suits a kind of work.

## 8. Phases

| Phase | Scope | Done when |
|---|---|---|
| **UO-1**, built except the trial | Changing from one coding agent to another by hand, in the picker that exists, with the handoff; §5.3's trial | A Build task cut by Codex's limit is finished by Claude Code in the same conversation, without repeating what was done |
| **UO-2**, built 2026-12-25, not tried with the real agents | The list, the switch, moving, going back and waiting; Automations' row | "Codex, then Claude Code, then OpenRouter" works for a day, and asks once |
| **UO-3** | Automations on coding agents' plans: Codex and Antigravity first (§6) | One runs on Codex at night and stops at half the window |

If §5.3's trial fails, the list stops moving between agents by itself.

**Tests:** `when-out.test.ts` (the scripted model, and the pretend Codex and Claude Code) and `handoff.test.ts`. The user guide changes with the code: `connect-a-model.md`.

**Open:** ask Anthropic in writing about the user's own plan in Claude Code, started by an open-source app, with the user
there and on a schedule (§6).

## 9. What the first draft had

Fourteen decisions: named orders you picked in the model picker, limits per row in percent and dollars, notices that offered
to go on and then to always do it, and settings per automation. The user, 2026-12-25: if it's set up in Settings, the picker
and the notices aren't needed; "I wouldn't make this feature more complicated than it is".
