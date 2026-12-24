# 61 · Use in order: this first, and when it runs out, that

Status: draft 2026-12-24, from an idea by the user; UO1–UO12 are proposed, nothing here is built.

It covers what [29](29-provider-order.md) left out: coding agents, and going on with **another model** (29's idea C).
If it's confirmed, it replaces 29's PO1–PO3 and PO7 (one global list of providers, and guessing which models are the
same) and keeps the rest of 29 for the switch itself (§8). It needs [52](52-catching-up.md) B's PL-1 (what's left on a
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
| Between Piopio's agent and a coding agent | A summary (31 CA7: the latest 16,000 characters) | Works |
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
| **1** | Codex runs out. Its card offers **Go on with…**, with a box: **Do this every time** | An order, made from the moment you needed it |
| **2** | Settings › Models › **Use in order**: drag rows | "Codex, then Sonnet on OpenRouter, then my Ollama" |
| **3** | Give a row a limit | "Up to 80% of my Claude week", "up to $5 a day" |

Step 1 is how most people should meet this. Nobody opens Settings to plan for a limit they haven't hit, and at that
moment the question is concrete.

## 3. What it looks like

**Settings › Models › Use in order**

```
My order                                                    Used by: New conversations
⠿ 1  GPT-6 Sol · Codex            ChatGPT Plus plan         Until it runs out ▾
⠿ 2  Opus 5.6 · Claude Code       Claude Pro plan           Up to 80% of the week ▾
⠿ 3  Sonnet 5.6 · OpenRouter      Credits                   Up to $5 a day ▾
     Then wait for the first one that's back
+ Add
Now: Opus 5.6 · Claude Code. Codex is back at 14:05.
Agents and automations skip 1 and 2: they don't run on coding agents.
```

The last two lines are computed. They answer the two questions a list like this raises: where am I now, and does it
work the way I think.

**The picker** has one more row at the top, "My order · now Opus 5.6 · Claude Code". Picking a model by name still means
that model and nothing else.

**The conversation,** when it moves, gets one quiet line: "Codex's plan is used up until 14:05. Going on with Opus 5.6 in
Claude Code, from a summary of the 14 messages above."

**The card,** when it has to ask: "Codex and your Claude limit are used up. Go on with Sonnet 5.6 on OpenRouter credits?"
with **Go on**, **Wait until 14:05** and **Always go on**.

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
| **UO6** | **Money asks once, unless you gave it a limit.** Going from a plan or a local model to a row billed per use shows the card. A row with a dollar limit doesn't ask: the limit is your yes. "Always go on" removes the question for that row. This keeps 29 Q1's decision ("ask before using credits"). | Never ask, since you wrote the list; always ask |
| **UO7** | **Coming back depends on the switch.** New conversations always start at the first row that's available. An open one goes back at its next turn if it can take the whole conversation with it (same runner). If going back would mean a second summary, it stays, and the chip offers "Codex is back". | Always going back: two summaries a day, each losing detail |
| **UO8** | **In the middle of a turn, the work goes on.** The files are already on disk. The next row gets the conversation (or its summary) and 58 PU3's note: what was running, and to check before running it again. A call that acts outside the Mac and got no result stops it and asks (58 PU5). | Starting the turn over |
| **UO9** | **Rows that share a limit rest together.** Codex and a ChatGPT sign-in draw on the same plan, and so do Claude Code and a Claude sign-in: when one is used up, both rest. A limit on one model (Claude's weekly Opus limit) rests only that model. Resting is shared by every conversation. | Treating each row as its own: it would try, and fail, once per row |
| **UO10** | **A plan never becomes money quietly.** Claude Code can go on past the plan on paid extra usage. If the SDK says it is (`isUsingOverage`), the row counts as used up. | Trusting the plan's own setting |
| **UO11** | **At the end, wait.** With every row used up, the turn holds until the first one is back, with its time (52 PL2's Continue at reset). Without a known time, it stops and says why for each row. | Failing |
| **UO12** | **No two accounts of the same provider** (52 PL4). An order moves between services you pay for, not between accounts to get around a limit. | — |

## 6. While you're away

- An agent or automation on an order **skips coding agents** (31 CA9), and its page says which row it really starts on.
  With nothing left, the order can't be chosen there, and says why.
- A row that would ask (UO6) puts the question in Home's Waiting on you, or skips the run, as the automation's own
  setting says (27 AU8). A row with a dollar limit goes on.
- Piopio's monthly budget and the run's budget still apply on top. An order never raises them.
- Side conversations and `task` subagents take the row their parent is on when they start.

## 7. Risks

| Risk | What this does |
|---|---|
| **The summary loses detail** when the runner changes, just when a long task is half done | The seam is shown in the list ("starts from a summary") and in the conversation. Making the summary better is worth more than any option here: UO-1 tries it on real cut tasks before anything is automatic |
| **Another company gets the conversation** | Only the ones you put in the list. A project can have its own order |
| **A long turn goes past its limit** | Dollar limits are checked before every request of Piopio's agent. On a coding agent, limits are checked between turns, and the row says "may go a little over" |
| **The first reply after a move is expensive** (nothing cached) | The card gives an estimate, as in 29 PO6. Moves happen at most once per limit |
| **The percentage is wrong or old** | Shown with its time. Without a recent number, a row with a percentage behaves as *until it runs out* |

## 8. With the other specs

- **29 Provider order.** Kept: switching before output (PO4), resting (PO5), saying so (PO8), away (PO9). Its §5 table is
  narrowed by UO5. Dropped: PO1–PO3, PO7, with the merged picker rows, "Not the same model" and "Show every route".
  What's lost: with 29, *every* model you pick gets its backup for free. Here only an order does. The card's "Do this
  every time" is what makes up for it.
- **28 Auto model.** 28 says which model suits a *kind of work*; this says what pays for it, and what follows. A role can
  name an order. 28's AM9 ("no fallback between roles") holds.
- **52 B Plan limits.** PL1 gives the numbers and PL2 the wait. The limit card is one card, PL2's, with **Go on with…**.
- **60 Hand work.** `@codex` names who, so it never moves (HW10).

## 9. Engine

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
- **Protocol:** `orders.list/set/remove`; `limits.list` (shared with 52 PL1); a `session.moved` notification for the line
  and the chip.

## 10. Phases

| Phase | Scope | Done when |
|---|---|---|
| **UO-0** | 52's PL-1: read and show limits; the card with the reset time | A Claude Code conversation at its limit says when it's back |
| **UO-1** | **Go on with…** on that card, by hand, including from one coding agent to another, with UO8's note | A Build task cut by Codex's limit is finished by Claude Code, in the same conversation, without repeating what was done |
| **UO-2** | One order, *until it runs out*; Do this every time; Settings; the picker's row; coming back | "Codex, then OpenRouter" works for a day without touching anything, and asks once before spending |
| **UO-3** | Limits per row; several orders; projects, agents and automations | An automation at 03:00 moves to credits and stops at its $2 |

UO-1 is useful alone and tests the riskiest part. If the handoff isn't good enough there, automatic moves between agents
shouldn't be built, and UO-2 stays within one runner.

**Tests** (faux providers and the fake Claude Code): each reason in UO5 moves or doesn't; UO6 asks, and doesn't with a
limit; shared limits rest together; coming back within a runner and staying across them; a cut turn's note; a call
outside the Mac stops it; every row used up waits; automations skip coding agents; a named model never moves.

The user guide changes with the code: `connect-a-model.md` from UO-1 on.

## 11. Open questions

1. **Does this replace 29's global list?** *Recommended: yes* (UO1). One idea to learn instead of two. The alternative is
   both: 29 for the same model everywhere, and orders for the rest.
2. **Does it ask before the first spend?** *Recommended: yes, unless the row has a limit* (UO6). You decided "ask" for 29,
   where Piopio found the paid route; here you wrote it yourself, so "never ask" is defensible.
3. **Does it move by itself from one agent to another in the middle of a task?** *Recommended: yes, once UO-1 shows the
   handoff holds up* (UO8). The careful version finishes the move only when you press Go on.
4. **Should agents and automations be able to use your coding agents' plans?** Out of here: it's 31 CA9, and it turns on
   each provider's terms. Without it, "use my Codex plan first" doesn't reach your automations, though a ChatGPT sign-in does.
