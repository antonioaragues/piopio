# Work with Claude Code, Codex or Antigravity

When a conversation runs on one of your coding agents, it does the work with its own tools and your own plan. This article covers what's different from Piopio's own agent: writing to it while it works, and seeing how much of its plan is left. To set one up, see [Connect a model](connect-a-model.md).

## Write while it works

While it's working, the message box still takes what you write.

- **↩ adds it to the queue.** It goes as the next message, once the agent finishes what it's doing. It shows above the box as **Queued**.
- **⌥↩ sends it now.** It shows above the box as **Steering** until the agent reads it, then it moves into the conversation at the point where it was read. Use it to correct course: "stop, leave the API as it is".

Claude Code reads a message sent with ⌥↩ at its next step, without finishing the whole task first. If a long command or a subagent is keeping it busy, that work moves to the background so Claude Code can read your message, and it keeps running. Its line in the conversation says **in the background, so it could read your message**, and then how it ended. Claude Code may still decide to wait for that work if it needs the result.

Codex takes a message sent with ⌥↩ right away, so it moves into the conversation at once, and reads it when the step it's on ends. It can't move a long command to the background, so with one running it reads your message once that command finishes.

Some messages wait for the turn to end even with ⌥↩, and their line says why:

- **A command that starts with /** goes after the turn, because Claude Code and Codex run those on their own.
- **Antigravity** reads it when its turn ends. It can't take a message halfway through yet.

Piopio's own agent also reads a ⌥↩ message at its next step.

If you scroll up while it works, a round button over the box takes you back to the newest message. While an answer is still coming in, it shows three pulsing dots instead of the arrow, and the number on it is how many of your messages are queued.

Changed your mind about one in the queue? **Send now** on its line sends it as ⌥↩ would have. It's there only when the agent can read it before its turn ends, so not for a command that starts with / or for Antigravity. Until a message is read, **Edit** puts it back in the box and **Remove** takes it back. A message the agent already read stays in the conversation, and so does one Codex already took. **Stop** (esc or ⌘.) stops the turn, empties the queue and takes back what you sent with ⌥↩.

## How much of the plan is left

Claude Code and Codex say how much of their plans is used: the 5-hour session, the week, and the week of a model that has its own, such as Opus. On ChatGPT's Free and Go plans, Codex's main window is a month. Piopio shows only what the agent said, with when it said it.

- **In Settings › Models**, under the agent: each window with how full it is and when it resets.
- **In the model picker**, once a window is half used, the agent's row says how much. When one is used up, the row says when it's back, and so does the model it holds.
- **Above the message box**, once a window passes 90%: when it resets and, if you have a list in **When one runs out**, who goes on after it. Close it with ✕ and it stays closed until the next window.
- **In Overview**, when you group by provider.

When a window is used up and you have a list in **When one runs out**, your message goes straight to the next one in the list, without a turn that would only be refused. See [When one runs out](connect-a-model.md#when-one-runs-out).

Antigravity doesn't say how much of its plan is left yet. Signed in with an API key, there are no windows: what the agent spends counts as spending.
