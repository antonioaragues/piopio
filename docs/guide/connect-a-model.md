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

Press the model’s name in the message box. You can change it halfway through a conversation, for example to start with a fast one and finish with a stronger one.

You can also change who does the work, for example from Codex to Claude Code when your plan runs out. The new one gets what you asked for, the to-do list, the files that changed and the latest messages, and it can look up the rest of the conversation. Until you send the next message, **Undo** takes you back.

The same menu sets how long it thinks. More thinking helps with hard problems, and it takes longer and costs more.

To choose what new conversations start with, use **Which model does what** in **Settings** › **Models**. Projects, conversations, Quick Chat and agents can each have their own.

## Know what you’re spending

**Overview** shows your spending by day and by model. Press **Set a budget…** there to get a warning at 80%. At 100%, automations stop and wait for you, and you can still have conversations.

What runs on a plan shows its use, not a price, because your plan already covers it.

Piopio also makes small requests of its own, for titles, summaries and suggestions. They use a cheaper model from the same provider. You can choose another one, or turn them off, under **Background work**.

## If it doesn’t answer

Your message is kept, and Piopio says what happened. The usual reasons:

- **You were signed out:** sign in again from **Settings** › **Models**.
- **The account is out of credit:** add some on the provider’s website.
- **The model isn’t available:** press **Use another model** to go on with a different one.
- **A model on your Mac doesn’t respond:** check that Ollama or LM Studio is open.
