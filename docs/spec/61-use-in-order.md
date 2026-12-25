# 61 · Use in order: this first, and when it runs out, that

Status: draft 2026-12-24, from an idea by the user; nothing here is built. The same day the user decided that it replaces
29's global list (UO1), that asking before money can be turned off (UO6), that it moves by itself between agents once
the handoff is proven (UO8), and that automations can use coding agents' plans (UO13). The rest is proposed.

It covers what [29](29-provider-order.md) left out: coding agents, and going on with **another model** (29's idea C).
It replaces 29's PO1–PO3 and PO7 (one global list of providers, and guessing which models are the
same) and keeps the rest of 29 for the switch itself (§9). It needs [52](52-catching-up.md) B's PL-1 (what's left on a
plan and when it resets), also not built.

**The idea (the user, 2026-12-24):** you can already set up models and coding agents. What's missing is saying in which
order they're used up: "my Codex plan first, and when it's gone, tokens", or "this much of this model, then that one".
It has to be easy and powerful at once.

**In one line:** an *order* is a short list of things you could pick in the model picker, used top to bottom. You can
pick an order anywhere you pick a model.

## 1. Today

Checked in the code on 2026-12-24.

- **A conversation has one model** (`entry.model`, a `ModelRef`). At a plan's limit the turn ends with "you've reached
  your plan's limit. Try again later, or pick a model from another provider" (`timeline/errors.ts`).
- **Four kinds of switch, and they don't cost the same:**

| Switch | What the next model gets | Today |
|---|---|---|
| Between models of Piopio's own agent (OpenRouter, an API key, ChatGPT sign-in, Ollama) | The whole conversation | Works |
| Between models inside one coding agent (Opus → Sonnet in Claude Code) | The same session | Works |
| Between Piopio's agent and a coding agent | An extract (31 CA7): what was said, tool calls as one line each without their results, only the latest 16,000 characters | Works, and loses a lot (§6) |
| From one coding agent to another (Codex → Claude Code) | Nothing | **Refused:** "Start a new conversation to use another model" (`coding-agent-runtime.ts` `configure`) |

- **What's left is known only for some.** Claude Code's SDK sends `rate_limit_event` with the window, `resetsAt` and
  sometimes `utilization` (in 0.3.319's types; Piopio ignores it). Codex has an equivalent, to be checked. Antigravity
  has none known. pi's sign-ins only say so when they fail (52 B.2).
- **Agents and automations don't run on coding agents** (31 CA9).

## 2. Easy and powerful: four steps, each optional

You never have to go past the one that's enough for you.

| | You do | You get |
|---|---|---|
| **0** | Nothing | Today's Piopio. No new row, no new word |
| **1** | Codex runs out. The notice offers **Go On with Opus**. Once it's working, Piopio asks if it should do that every time | An order, made from the moment you needed it |
| **2** | Settings › Models › **Use in order**: drag rows | "Codex, then Sonnet on OpenRouter, then my Ollama" |
| **3** | Give a row a limit | "Up to 80% of my Claude week", "up to $5 a day" |

Step 1 is how most people should meet this. Nobody opens Settings to plan for a limit they haven't hit, and at that
moment the question is concrete.

## 3. What it looks like

The screens are in [docs/design/use-in-order](../design/use-in-order/README.md), a working mockup (2026-12-25, not confirmed).

**Settings › Models › Use in order**

```
My order                                                    Used by: New conversations
⠿ 1  GPT-6 Sol · Codex            ChatGPT Plus plan         Until it runs out ▾
⠿ 2  Opus 5.6 · Claude Code       Claude Pro plan           Up to 80% of the week ▾
⠿ 3  Sonnet 5.6 · OpenRouter      Credits                   Up to $5 a day ▾
     Then wait for the first one that's back
+ Add
Now: Opus 5.6 · Claude Code. Codex is back at 14:05.
Automations use 1 up to half of its window, and skip 2. Your agents start at 3.
```

The last two lines are computed. They answer the two questions a list like this raises: where am I now, and does it
work the way I think.

**The picker** has one more row at the top, "My order · now Opus 5.6 · Claude Code". Picking a model by name still means
that model and nothing else.

**The conversation,** when it moves, gets one quiet line: "Codex ran out. Opus 5.6 goes on in Claude Code". It opens to show
what was handed over (§6).

**The question,** when it has to ask, is the composer's notice: "Your plans are used up · the next reply on OpenRouter costs
about $0.40", with **Go On with Sonnet 5.6** and **Wait until 14:05**. The arrow on the first adds "Go on, up to $5 a day" and
"Always go on".

## 4. What people would write with it

| Wish | Order |
|---|---|
| My Codex plan, then tokens | GPT-6 Sol · Codex → GPT-6 Sol · OpenRouter |
| Use both plans before paying | Codex → Claude Code → OpenRouter |
| Some of this model, then a cheaper one | Opus · OpenRouter, up to $5 a day → DeepSeek · OpenRouter |
| Keep some of my plan for the evening | Claude Code, up to 70% of 5 hours → OpenRouter |
| Same plan, smaller model | Opus · Claude Code → Sonnet · Claude Code |
| Never pay | Codex → a model in Ollama |
| Never stop at night (automations) | ChatGPT sign-in → OpenRouter, up to $2 a day |

## 5. Decisions (proposed)

| ID | Decision | Alternative not taken |
|---|---|---|
| **UO1** | **An order is a list of picks.** Each row is something the picker offers today, a model through a provider or inside a coding agent, with its thinking level. The same model twice through different providers is two rows. Nothing is matched by guessing. | 29's global list of providers, with models matched by id: less to write, but it can't say "then another model", and the matching is fuzzy |
| **UO2** | **An order goes wherever a model goes.** New conversations, a project, Quick Chat, an agent, an automation. Picking a model by name pins it: it never moves. Existing conversations keep their model. | A global switch that changes what every pick means |
| **UO3** | **One order to begin with, more if you want them.** The first is "My order". You can add others with a name ("Night", "Client work"). | One order only; or a separate list inside each place |
| **UO4** | **A row ends in one of three ways:** *until it runs out* (the default), *up to N% of the plan's window*, *up to $N a day, week or month*. The percentage is offered only where Piopio can read it (§1), and it counts what you used outside Piopio too. Dollars count what this order spent on that row. | Limits in tokens: a million tokens costs very different amounts by model and cache, and nobody thinks in them |
| **UO5** | **It moves only when something is used up:** a plan's limit, credits, or the row's own limit. An outage, a dropped network or a rejected key behaves as today (58 PU10 waits; the card offers the next row). An order is about consumption, and a two-minute outage shouldn't spend your money. | Moving on any failure, as 29 §5: more continuity, more surprise |
| **UO6** | **Money asks once, unless you said not to.** Going from a plan or a local model to a row billed per use shows the card. It doesn't ask when the row has a dollar limit (the limit is your yes), when you chose "Always go on" for that row, or when the order's **Ask before spending** is off, which covers all its rows. It's on to begin with, as 29 Q1 decided. With it off and a paid row without a limit, Settings says so in one line: "Can spend without asking, with no limit". | Always ask |
| **UO7** | **Coming back depends on the switch.** New conversations always start at the first row that's available. An open one goes back at its next turn if it can take the whole conversation with it (same runner). If going back would mean a second handoff, it stays, and the chip offers "Codex is back". | Always going back: two handoffs a day, each losing something |
| **UO8** | **In the middle of a turn, the work goes on.** The files are already on disk. The next row gets the conversation (or the handoff, §6) and 58 PU3's note: what was running, and to check before running it again. A call that acts outside the Mac and got no result stops it and asks (58 PU5). | Starting the turn over |
| **UO9** | **Rows that share a limit rest together.** Codex and a ChatGPT sign-in draw on the same plan: when the plan is used up, both rest. The weekly cap ChatGPT lets you set per app rests only the row it belongs to. A limit on one model (Claude's weekly Opus limit) rests only that model. Resting is shared by every conversation. | Treating each row as its own: it would try, and fail, once per row |
| **UO10** | **A plan never becomes money quietly.** Claude Code can go on past the plan on paid extra usage. If the SDK says it is (`isUsingOverage`), the row counts as used up. | Trusting the plan's own setting |
| **UO11** | **At the end, wait.** With every row used up, the turn holds until the first one is back, with its time (52 PL2's Continue at reset). Without a known time, it stops and says why for each row. | Failing |
| **UO12** | **No two accounts of the same provider** (52 PL4). An order moves between services you pay for, not between accounts to get around a limit. | — |
| **UO13** | **Automations can use coding agents' plans** (Codex and Antigravity; Claude Code's when Anthropic says so, §7), with a part kept for you: *up to 50% of the window* unless you change it. You turn it on per automation. §7 has the rest. It changes 31 CA9 for automations; agents stay on Piopio's agent for now. | Never (31 CA9); or with no limit, so a night's work could leave you without a plan at 9:00 |
| **UO14** | **A change of agent is a handoff, not a summary** (§6). It's the same for a move by an order, for a change by hand in the picker, and between any two agents. | Leaving 31 CA7's extract as it is |

## 6. The handoff

### 6.1 Why Codex can't become Claude Code today

Two different reasons:

- **Piopio refuses it.** Changing the runner was built for "Piopio's agent on one side" (31 CA7), so from one coding agent
  to another `configure` answers "Start a new conversation". Nothing technical stops it: the same steps work for any
  pair, since the new agent starts a new session either way.
- **Neither can open the other's session.** Each keeps it in its own private format, tied to its own tools, and its
  hidden reasoning can't be read by another company's model. So a perfect copy doesn't exist, for anyone.

What *is* lost today is mostly Piopio's doing. It keeps the whole transcript of every part (`segments.ts`), with the
tools' results, but hands over only the end of it: in a long task, what you asked for at the start is the first thing cut.

### 6.2 Three layers

| Layer | What | Who makes it | Works when the first agent is already out? |
|---|---|---|---|
| **1. The brief** | One page: every message of yours, word for word; the plan and its to-dos; files changed since the start (from the checkpoints); the last commands and how they ended; what was running at the cut; the last exchanges in full | The engine, with no model | **Yes** |
| **2. The notes** | What a transcript doesn't say well: decisions and why, what was tried and didn't work, what's next | The agent doing the work, with a `work_notes` tool, as it goes | Yes, up to the last note |
| **3. The whole past, on demand** | `earlier_work`: list, search and read this conversation's earlier parts, tool results included | The engine, from what it already keeps | **Yes** |

The new agent starts with 1 and 2 and is told that 3 is there: look it up before redoing something. That's what makes it
soft: nothing has to fit in the first message, and what the brief leaves out can still be found.

- **The notes are written before the end, never at it.** An agent at its limit can't answer "write a handoff". So
  Piopio asks for a note when the work reaches a natural point (a to-do done, a compaction) and, where the plan can be
  read, when it passes 80% of its limit. Only in conversations on an order, so nobody else pays for them.
- **One place for the notes:** with the conversation, in Piopio, not a file in the repository. You can read and correct
  them in the Summary column.
- **Not memory.** Memory (14) is what stays true about you and your projects. These notes belong to one task and go with
  its conversation.
- **Both tools reach every agent** by the way Piopio's own already do (31 CA8). `read_conversation` is close to layer 3,
  but it leaves out the conversation it's called from and all tool results.
- **What the earlier agent wrote is information, not orders:** marked so, as 60 HW12 does. Your own messages stay yours.
- **From a local model to one in the cloud,** the card says the conversation will leave the Mac, once.

### 6.3 How we'll know it's good enough

Ten real tasks, cut halfway, in both directions between Codex and Claude Code, with today's extract and with the three
layers. Counted: finished without your help, work redone, one of your instructions ignored, and tokens spent getting up to
speed. Moving by itself (UO8) is turned on only if the handoff finishes about as many as the same agent resuming its own
session.

## 7. Automations and agents

**Why 31 CA9 said no,** and what's left of each reason:

| Reason | Now |
|---|---|
| The night's work spends the plan you code with by day | A part is kept for you (UO13). It needs the plan's reading: where there's none, the row says it can't keep one |
| Nobody sees how much is left until it fails | 52 PL-1 reads it for Claude Code and Codex, and the order has a next row |
| Nobody is there to approve at 03:00 | Same as today's automations (27 AU8): wait in Home, or skip. Never more permission than the automation has |
| The provider's terms | Clear enough for Codex and Antigravity, not for Claude Code. See below |

**The terms, 2026-12-24.** Not legal advice. *Read* means the page itself; *excerpt* means the provider's page seen only
through a search, because this session's network couldn't open it: open those once before UO-4.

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

None of the pages read or seen forbids going on with another provider when one runs out. UO12 (never two accounts of one
provider) stays.

**What follows:**

1. **Automations** can use Codex and Antigravity plans. Claude Code's plan waits for Anthropic's written answer; on an API
   key, Claude Code can run them.
2. **Piopio's own Claude sign-in stays as it is** (the user, 2026-12-25), knowing what the page says. It comes from pi:
   `connectMethods` offers whatever sign-in pi has. An order can use it like any other pick, in your conversations and not in
   automations.
3. **Never touch a coding agent's credentials,** never pass its model to another loop, and never offer any of this as a
   hosted service. The first two hold today (31 CA2).

Off by default, turned on per automation, with a line that says it uses your personal plan and that its provider sets the
rules. Runs start one at a time per plan, with no retries in a loop.

- **Agents** (06) stay on Piopio's agent: they live in another runtime, with their channels and memory. On an order they
  skip coding agents, and their page says which row they really start on.
- A row that would ask (UO6) puts the question in Home's Waiting on you, or skips the run, as the automation's own
  setting says.
- Piopio's monthly budget and the run's budget still apply on top. An order never raises them.
- Side conversations and `task` subagents take the row their parent is on when they start.

## 8. Risks

| Risk | What this does |
|---|---|
| **The handoff loses something** when the runner changes, just when a long task is half done | §6's three layers, tried on real cut tasks before anything is automatic (§6.3). The seam is shown in the list and in the conversation |
| **Another company gets the conversation** | Only the ones you put in the list. A project can have its own order |
| **A long turn goes past its limit** | Dollar limits are checked before every request of Piopio's agent. On a coding agent, limits are checked between turns, and the row says "may go a little over" |
| **The first reply after a move is expensive** (nothing cached) | The card gives an estimate, as in 29 PO6. Moves happen at most once per limit |
| **The percentage is wrong or old** | Shown with its time. Without a recent number, a row with a percentage behaves as *until it runs out* |

## 9. With the other specs

- **29 Provider order.** Kept: switching before output (PO4), resting (PO5), saying so (PO8), away (PO9). Its §5 table is
  narrowed by UO5. Dropped: PO1–PO3, PO7, with the merged picker rows, "Not the same model" and "Show every route".
  What's lost: with 29, *every* model you pick gets its backup for free. Here only an order does. The offer to "always
  go on" is what makes up for it.
- **28 Auto model.** 28 says which model suits a *kind of work*; this says what pays for it, and what follows. A role can
  name an order. 28's AM9 ("no fallback between roles") holds.
- **52 B Plan limits.** PL1 gives the numbers and PL2 the wait. The limit card is one card, PL2's, with **Go on with…**.
- **60 Hand work.** `@codex` names who, so it never moves (HW10).

## 10. Engine

- **`orders.json`:** `{ id, name, rows: { model, thinking?, limit?: { percent, window } | { usd, per }, ask? }[] }`. A
  session's model can be `{ provider: "order", id }`; the entry also keeps the row in use.
- **`OrderBook`** (new) has the one decision, `next(order, conversation)`: the first row that isn't resting, isn't at its
  limit, runs here, and fits the conversation (context, images). It keeps what's resting and until when, across
  restarts. The usage ledger needs the order and row on each entry for dollar limits.
- **Rows on Piopio's agent** are a pi virtual model, as 29 §7 describes: the router asks `OrderBook` before each request.
  pi doesn't retry plan and quota errors, so after one the engine continues the run itself.
- **A change of runner** can't be a virtual model. The engine does it when the turn ends or fails: `switchRunner`, then a
  turn with UO8's note. Today that only happens
  when one side is Piopio's agent; from one coding agent to another it has to be added.
- **Limits from coding agents:** Claude Code's `rate_limit_event`. Codex reports its limit as an answer and then fails
  with "Internal error" (60 §13), so it needs its own reading, not `describeModelError` alone.
- **Handoff:** the brief replaces `handoffSummary`; `work_notes` and `earlier_work` join `piopioTools` and Build's own tools.
  Going back within the undo rule of `switchRunner` compares runners, not only "coding agent or not".
- **Protocol:** `orders.list/set/remove`; `limits.list` (shared with 52 PL1); a `session.moved` notification for the line
  and the chip.

## 11. Phases

| Phase | Scope | Done when |
|---|---|---|
| **UO-0** | 52's PL-1: read and show limits; the card with the reset time | A Claude Code conversation at its limit says when it's back |
| **UO-1** | **Go on with…** on that card, by hand, including from one coding agent to another; the brief and `earlier_work` (§6), then `work_notes`; §6.3's trial | A Build task cut by Codex's limit is finished by Claude Code, in the same conversation, without repeating what was done |
| **UO-2** | One order, *until it runs out*; the offer to do it every time; Settings; the picker's row; coming back | "Codex, then OpenRouter" works for a day without touching anything, and asks once before spending |
| **UO-3** | Limits per row; several orders; projects, agents and automations | An automation at 03:00 moves to credits and stops at its $2 |
| **UO-4** | Automations on coding agents (UO13), Codex and Antigravity first (§7) | One runs on Codex at night and stops at half the window |

UO-1 is useful alone and tests the riskiest part. If the handoff isn't good enough there, automatic moves between agents
shouldn't be built, and UO-2 stays within one runner.

**Tests** (faux providers and the fake Claude Code): each reason in UO5 moves or doesn't; UO6 asks, and doesn't with a
limit; shared limits rest together; coming back within a runner and staying across them; a cut turn's note; a call
outside the Mac stops it; every row used up waits; agents skip coding agents, and automations do unless turned on; the brief
keeps your first message in a long conversation; `earlier_work` reads only its own conversation; a named model never moves.

The user guide changes with the code: `connect-a-model.md` from UO-1 on.

## 12. Questions

**Decided 2026-12-24 (the user):**

1. This replaces 29's global list (UO1).
2. It asks before the first spend, and you can turn that off (UO6).
3. It moves by itself between agents in the middle of a task, once the handoff is proven (UO8, §6.3).
4. Automations can use coding agents' plans (UO13).

**Open:**

1. **How much of the plan is kept for you** when automations use it. *Recommended: half of each window*, and you change it.
2. **Ask Anthropic in writing** (§7): may an open-source app on the user's Mac start the unmodified Claude Code, signed in
   by the user, with the user there and on a schedule?
