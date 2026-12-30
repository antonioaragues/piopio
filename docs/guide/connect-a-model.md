# Connect a model

Piopio doesn’t come with a model of its own: you use the ones you already have. This is how to choose, connect and switch between them.

## Which one to choose

| If you… | Connect | What you pay |
|---|---|---|
| Pay for Claude, ChatGPT or Google’s Antigravity | Claude Code, Codex or Antigravity | Nothing extra: it uses your plan |
| Want to try many models with one account | OpenRouter | What you use |
| Have a key from Anthropic, OpenAI, Google or another provider | That key | What you use |
| Want everything to stay on your Mac | Ollama or LM Studio | Nothing |

You can connect several and choose in each conversation. If you’re starting from zero, OpenRouter is the simplest: one key covers models from every major lab.

Piopio also uses OpenRouter to search the web, make images and run agents [with your Mac off](server.md), so it’s worth connecting even if you talk to another model.

## Connect it

Open **Settings** and choose **Models**.

- **Claude Code, Codex or Antigravity:** they appear under **Coding agents on this Mac**. If one isn’t installed or you aren’t signed in, its row gives you the command to copy into Terminal.
- **An API key:** press **Add provider**, choose it and paste the key. Piopio checks that it works and keeps it in your Keychain.
- **A ChatGPT subscription without Codex:** press **Add provider**, choose ChatGPT and sign in.
- **A model on your Mac:** open Ollama, or start the server in LM Studio. Piopio finds it and offers to add it.

## Choose the model for a conversation

Press the model’s name in the message box. The menu starts with the last three models you used. Below them, each provider and coding agent has a row, and its models open at its side when you point at it. To find one directly, type its name, or words like “free” or “vision”. You can change the model halfway through a conversation, for example to start with a fast one and finish with a stronger one.

You can also change who does the work, for example from Codex to Claude Code when your plan runs out. The new one gets what you asked for, the to-do list, the files that changed and the latest messages, and it can look up the rest of the conversation. Until you send the next message, **Undo** takes you back.

To have that happen by itself, see [When one runs out](#when-one-runs-out).

**Thinking**, in the same menu, sets how long it thinks. Its levels are the ones that model offers: Claude Code’s go from Low to Max, most other models start at Off, and a model that doesn’t reason has no Thinking row. With a coding agent, **Default** leaves the choice to it. **⌘T** moves to the next level. More thinking helps with hard problems, and it takes longer and costs more.

To choose what new conversations start with, use **Which model does what** in **Settings** › **Models**. Projects, conversations, Quick Chat, agents and automations can each have their own.

## When one runs out

When your plan reaches its limit, or an account runs out of credits, Piopio can go on with another model or coding agent. Choose which in **Settings** › **Models** › **When one runs out**: press **Choose a model or agent…**, and drag the rows into the order you want. For example, Claude Code first and a model on OpenRouter after it.

You still pick a model as always. If it’s used up, the conversation goes on with the first one in the list that isn’t, from where it stopped, and a line says so. Once your plan has room again, your next message goes back to the model you picked.

- **Before spending money, it asks.** If the next one is paid by use, press **Go On**, or wait for your plan. Your yes counts for that conversation until it’s back on a plan. To never be asked, turn off **Ask before using credits**; nothing limits the spending of your conversations then.
- **If everything is used up, it waits** when it knows the time, for example “Waiting for Codex · goes on at 14:05”. Press **Cancel** to leave it.
- **If a command that acts outside your Mac was cut,** such as a push, it asks before going on, because it may already have happened.
- **Claude Code says ahead of time.** When Claude Code reports that its 5-hour session or its week is used up, your message goes straight to the next one in the list, without a turn that would only be refused.
- **Automations** follow the same list, but skip the coding agents in it.
- **A project’s coordinator** skips them too, because it runs only on Piopio’s own agent.

A model on your Mac never runs out, so it never moves to another one. With the list empty, a limit stops the conversation, and you choose what to do.

## Know what you’re spending

**Overview** shows your spending by day and by model. Press **Set a budget…** there to get a warning at 80%. At 100%, automations stop and wait for you, and you can still have conversations.

What runs on a plan shows its use, not a price, because your plan already covers it.

**How much of Claude Code’s plan is left** is what Claude Code itself says: its 5-hour session, its week, and the week of a model that has its own. You see it under Claude Code in **Settings** › **Models**, in the model picker once a window is half used, and in Overview when you group by provider. When one passes 90%, a notice above the message box says when it resets and who goes on after it. Close it with ✕ and it stays closed until the next window. Codex and Antigravity don’t say this yet.

Piopio also makes small requests of its own, for titles, summaries and suggestions. They use a cheaper model from the same provider. You can choose another one, or turn them off, under **Background work**.

## If it doesn’t answer

Your message is kept, and Piopio says what happened. The usual reasons:

- **You were signed out:** sign in again from **Settings** › **Models**.
- **The account is out of credit, or your plan is at its limit:** add credit on the provider’s website, or choose [what goes on next](#when-one-runs-out).
- **The model isn’t available:** press **Use another model** to go on with a different one.
- **A model on your Mac doesn’t respond:** check that Ollama or LM Studio is open.
