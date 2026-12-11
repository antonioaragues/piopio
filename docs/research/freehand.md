# Freehand: what Piopio could take (2026-12-09)

A read of *Freehand: The Bitter Lesson Comes to Agent Harnesses* (arXiv
[2612.02442v1](https://arxiv.org/html/2612.02442v1), 1 Dec 2026, Microsoft Research Asia; code at
github.com/microsoft/FreeHand), looking for things to bring into Piopio. Nothing is built from it yet.

## What it says

Harnesses decide three things before a task starts:
- **Strategy:** prompts that set a workflow, such as Gemini CLI's "Research → Strategy → Execution".
- **Execution:** 4 to 34 built-in tools and fixed timeouts.
- **Memory:** compaction at a threshold (Codex at 90% of the window, DeepSeek at 80%).

The paper calls these presets a crutch for weak models and a cage for frontier ones. One Terminal-Bench 4 run under
a 30 s timeout made 334 polling calls and cost more than 10× an agent that set its own timeout. The fixed prefix goes
from about 15.1K tokens (Codex) to about 0.35K (Freehand).

**Freehand keeps only the loop.** What the model sees:
- **One tool**, `bash(command, timeout_s?)`. The timeout defaults to 120 s and the model can set 1 s to 24 h. A reply
  with no tool call ends the run.
- **A system prompt of about 200 words.** Its main line: nothing else is decided for you, and how you approach the
  task and use your context is yours. It injects no reminders.
- **An editable history**, `transcript.json` in the provider's own message format. The model can prune, condense or
  reorder it with bash. A malformed edit is reverted and the model gets the error. The cache survives for the part
  it didn't edit.
- **A one-line footer each turn:** turn number, context size, tokens and cost so far, minutes elapsed. It states
  the numbers and never advises.

## The evidence

GPT-6-astra and Claude Opus 5.5 at high effort, five benchmarks (Terminal-Bench 4, Terminal-Bench Science, Agents'
Last Exam, OSWorld 2.1, AutomationBench), 11 model/benchmark settings, 191 rounds in all (2 to 5 per benchmark).

| Harness | Score | Cost per task | Runtime (normalized) |
| --- | --- | --- | --- |
| Freehand | 63.2% | $3.23 | 31.7 min |
| Model maker's own (Codex, Claude Code, Gemini CLI) | 58.4% | $6.70 | 33.0 min |
| **Pi** | 59.3% | $4.49 | 36.5 min |
| DeepSeek Harness | 57.4% | $12.76 | 35.1 min |
| OpenCode | 56.8% | $5.16 | 32.0 min |

Against the model makers' harnesses it is +5.1 points at 49% lower cost, and it wins on both score and cost in all
11 settings (p < 0.001 overall).

**The ablations matter more than the headline:**
- **The editable transcript adds almost nothing.** Swapping it for compaction at 90%: Agents' Last Exam 67.7% vs
  67.5% ($2.28 vs $1.92), TB4 56.8% vs 57.1% ($3.35 vs $3.12). The gain comes from freedom of strategy and execution.
- **Codex's prompt and tools put back** drop TB4 from 57.1% to 54.6% and raise its cost from $3.12 to $4.78.
- **Bash alone isn't enough.** mini-swe-agent has one bash tool but a fixed 30 s timeout and a checklist: 53.7% on
  TB4, and the timeout cut into 38 of 63 tasks.
- **The result flips on cheaper models.** On lower-tier models the model maker's harness wins: by 13.7 points for
  the Claude family (p < 0.001), 8.3 for GPT-6 (p ≈ 0.05), 11.0 pooled. DeepSeek V4.1 Flash shows the same.

**Behavior.** Codex polled a terminal 11.6 times per Agents' Last Exam task, Freehand never did. On TB-Science
Freehand's context peaked at 48.7K tokens against Codex's 241.6K. Models edited their history more as tasks got
longer: on 0.2% of AutomationBench tasks, on 78 to 92% of OSWorld ones. Codex's heavy prompt made the model refuse a
harmless docking task on its first turn (0 of 3 runs, against 3 of 3 for Freehand).

**Caveats.** One team's benchmarks, few rounds, task sets too small to tell 2–6 point differences apart, some
baseline cost logs incomplete, and the GPT-6 reversal sits on the significance line.

## Where Piopio stands

- **Timeouts are already right.** pi's `bash` has no default timeout and the model sets its own; Piopio's sandbox
  wrapper (`extensions/src/sandbox.ts`) passes it through. Long-running commands go to the background (PAR2), so
  there's no polling loop.
- **Safety is the host's, not the prompt's:** the sandbox, approvals and policy. That's what the paper recommends.
- **The prompt and tools are heavy.** pi alone is light, but about 25 Piopio modules register tools on top of it,
  and Build's prompt (`engine/src/tools/build-prompt.ts`) adds its own rules. A live chat check in
  [38-turn-context](../spec/38-turn-context.md) cached a prefix of about 14.8K tokens, close to Codex's 15.1K, the
  heaviest harness in the paper.
- **Piopio routes much work to cheaper models** ([28-auto-model](../spec/28-auto-model.md)), where presets still help.
  One setup for every model is the wrong unit.

## 1. Take: a factual status line

Each step, tell the model its context used, cost so far and elapsed time, as plain numbers with no advice.
- It goes in the turn context ([38-turn-context](../spec/38-turn-context.md)), after the cached prefix, never in the
  system prompt.
- It helps most in long Build sessions and in agents and automations that run against a budget
  ([34-overview](../spec/34-overview.md) §5.4).
- Small and general, so it belongs upstream in pi too, with Piopio's version as the fallback.

## 2. Test: lean against full, by model tier

Before trimming anything, run Build's real tasks two ways on a frontier model: pi's core tools and a short prompt,
against today's full set. Do the same on a cheaper model.
- **If lean wins on frontier models,** slim the setup for those models only, chosen by the routing in spec 28.
- **First suspects:** the tools that steer how the model works (todos, plan, goal) and the longer rules in
  `build-prompt.ts`.
- **They stay:** tools that add abilities the model has no other way to get (browser, images, connectors, memory).
- **Watch the interface:** todos, plan and goal also drive cards in the app. Leaving them out changes what the user
  sees, not only what the model does.
- **Measure** score, cost and turns, plus the prefix size from `PIOPIO_PREFIX_REPORT`.

## 3. Leave: the editable transcript

The ablation shows a small cost gain and no accuracy gain. It would break rewind, checkpoints, the usage ledger and
the transcript the user sees, and pi-durable's committed entries. Compaction stays as it is.
