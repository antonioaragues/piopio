# Let an agent ask Piopio about your projects

Give an agent one of your projects, and you and the people you choose can ask it about that code, or for small changes, from Slack, Telegram or its chat in Piopio. The agent passes the request to Piopio, which reads the project and answers or makes the change, and the agent brings the answer back to where it was asked. This article covers how to set it up, who can ask for what, and what Piopio can and can't do in those conversations.

It's meant for people who don’t write code too: someone in support or product can ask how something works, or why a customer sees an error, without interrupting anyone, and Piopio answers them in plain words.

## Give it a project

1. Open the agent’s chat, press **Details**, and then **Projects**.
2. Under **Projects**, press **Add Project…** and choose one of your projects.
3. Press **Who Can Ask…** next to it to choose what Piopio may do there and who besides you can ask.

You can always ask, in Piopio or in your private messages with the agent. Nobody else can until you choose them.

## Who can ask

At the top of the **Who Can Ask…** sheet, **What Piopio may do here** is **Questions** (it only reads) or **Changes** (it can also change files). That’s what you get, and the most anyone else can.

Below, the agent’s contacts and the Slack channels it answers in, each **Off**, **Questions** or **Changes**.

- **A contact** can ask in their private messages with the agent, and in any channel where the agent answers when they mention it. Slack recognises them by their account, not by the name they show.
- **A channel** lets everyone in it ask, guests of your workspace included, and they all read the answers. Give a channel **Questions**, and **Changes** only to the people you trust with them.
- **In a channel, you’re the channel too.** If the channel isn’t turned on, the agent won’t ask Piopio for you there either: write to it directly.

Someone who isn’t allowed gets nothing from Piopio, however they ask. Someone allowed only questions who asks for a change is told so.

> @Rita why does the export button in the shop do nothing?

## What happens when someone asks

1. The agent says that it has asked Piopio, and starts a conversation with Piopio in that project. It shows in the project’s list, marked “from” the agent.
2. Piopio gets the person’s message word for word, with who wrote it and where, and the agent’s summary of what they need.
3. When Piopio answers, the agent tells them what it found, in the same Slack thread or chat. In the agent’s chat a grey line marks each answer.

You can open the conversation in Piopio to read what Piopio looked at and what it answered. When someone else asked, Piopio answers them in plain words, without code unless they ask for it.

## When someone asks for a change

> @Rita the export button does nothing, can you fix it?

1. Piopio makes the change on a branch of its own, in a separate copy of the project (a worktree), so your copy isn’t touched. It checks it, running the project’s tests if it has them, and commits it.
2. The agent tells them what changed, and that it waits for you.
3. On **Home**, a card asks you **Open a draft pull request for …?** Open the conversation to see what it changed.
4. **Open Draft PR** pushes the branch with your GitHub sign-in and opens a draft pull request, which says who asked. **Not Now** leaves the change in Piopio. Either way, the agent tells them.

To skip the card, turn on **Open draft pull requests without asking** in **Who Can Ask…**. A draft on a new branch is easy to close, and nothing is merged without you.

If you write in the conversation yourself, it’s yours from then on: the agent tells them once, and then only that its pull request opened. When its pull request is merged or closed, Piopio removes its copy of the project.

## What Piopio can use there

When you ask, it’s like a conversation you start yourself: Read only for a question, **Auto-edit** in its own copy of the project for a change.

When someone else asks, it’s more closed, whatever the project’s settings say:

- For a question, it only reads and searches the project’s own files, and can search the web. It can’t run commands.
- For a change, it can also edit files and run commands in its copy of the project. Its commands run in Piopio’s sandbox, without your sign-ins, and reach only package registries, GitHub and the sites the project already allows. A command that would need your permission waits for you.
- It doesn’t read or write files whose name says they hold secrets, such as `.env`, keys or credentials, and searching leaves out what they contain.
- It can’t use your connected apps, your sign-ins, or any file outside the project.
- It runs on Piopio’s own models, never on Claude Code or Codex.

Keep in mind that whatever Piopio answers, the people who asked read it, and in a channel so does everyone in it. A secret written in the code itself can still be quoted.

## Limits

- Each project has a monthly limit for what the agent’s requests there cost, $20 unless you change it in **Who Can Ask…**. Past it, the agent says so until the next month, and goes on talking as usual.
- Each person other than you can ask 10 times a day, one request at a time.
- At most 5 requests from other people are worked on at once. Yours never wait behind theirs.

## Where it works

The agent and the project have to be on your Mac. An agent you [moved to a server or to Cloudflare](server.md) doesn’t reach them. An agent on your Mac answers while the Mac is awake, so questions sent while it sleeps may wait or be lost, as [on Slack](channels.md).

To remove a project, open **Who Can Ask…** and press **Remove**. The conversations it started stay in the project’s list.
