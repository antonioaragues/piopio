# Let an agent ask Piopio about your projects

Give an agent one of your projects, and you and the people you choose can ask it about that code from Slack, Telegram or its chat in Piopio. The agent passes the question to Piopio, which reads the project and answers, and the agent brings the answer back to where it was asked. This article covers how to set it up, who can ask, and what Piopio can and can't do in those conversations.

For now Piopio only answers questions there: how something works, where something is, why something fails. It doesn't change any files.

## Give it a project

1. Open the agent’s chat, press **Details**, and then **Projects**.
2. Under **Projects**, press **Add Project…** and choose one of your projects.
3. Press **Who Can Ask…** next to it to choose who besides you can ask.

You can always ask, in Piopio or in your private messages with the agent. Nobody else can until you turn them on.

## Who can ask

The **Who Can Ask…** sheet lists the agent’s contacts and the Slack channels it answers in, each with a switch.

- **A contact** can ask in their private messages with the agent, and in any channel where the agent answers when they mention it. Slack recognises them by their account, not by the name they show.
- **A channel** lets everyone in it ask, guests of your workspace included, and they all read the answers.
- **In a channel, you’re the channel too.** If the channel isn’t turned on, the agent won’t ask Piopio for you there either: write to it directly.

Someone who isn’t allowed gets nothing from Piopio, however they ask.

> @Rita why does the export button in the shop do nothing?

## What happens when someone asks

1. The agent says that it has asked Piopio, and starts a conversation with Piopio in that project. It shows in the project’s list, marked “from” the agent.
2. Piopio gets the person’s message word for word, with who wrote it and where, and the agent’s summary of what they need.
3. When Piopio answers, the agent tells them what it found, in the same Slack thread or chat. In the agent’s chat a grey line marks each answer.

You can open the conversation in Piopio to read what Piopio looked at and what it answered.

## What Piopio can use there

When you ask, it’s a Read only conversation in the project, like one you start yourself.

When someone else asks, it’s more closed, whatever the project’s settings say:

- It only reads and searches the project’s own files, and can search the web. It can’t run commands.
- It doesn’t read files whose name says they hold secrets, such as `.env`, keys or credentials, and searching leaves out what they contain.
- It can’t use your connected apps, your sign-ins, or any file outside the project.
- It runs on Piopio’s own models, never on Claude Code or Codex.

Keep in mind that whatever Piopio answers, the people who asked read it, and in a channel so does everyone in it. A secret written in the code itself can still be quoted.

## Limits

- Each project has a monthly limit for what the agent’s questions there cost, $20 unless you change it in **Who Can Ask…**. Past it, the agent says so until the next month, and goes on talking as usual.
- Each person other than you can ask 10 times a day, one question at a time.
- At most 5 questions from other people are answered at once. Yours never wait behind theirs.

## Where it works

The agent and the project have to be on your Mac. An agent you [moved to a server or to Cloudflare](server.md) doesn’t reach them. An agent on your Mac answers while the Mac is awake, so questions sent while it sleeps may wait or be lost, as [on Slack](channels.md).

To remove a project, open **Who Can Ask…** and press **Remove**. The conversations it started stay in the project’s list.
