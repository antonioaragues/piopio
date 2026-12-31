# Talk to an agent on Telegram or Slack

Write to your agents from your phone or from your company’s Slack. It’s the same conversation as in Piopio: what you start in one place goes on in the other, and each answer goes back to where you wrote.

To connect one, open the agent’s chat, press **Details** and then **Reach it on**. Under **Where you reach it** you see where it answers now, in green, and you connect or disconnect each place.

## Slack

Each agent is an app of its own in your Slack, with its name. You need a Slack workspace where you can add apps.

1. Next to Slack, press **Connect…**. The first time, Piopio downloads Slack’s own tool, about 10 MB.
2. Press **Copy and Open Slack** and paste the line in any conversation there. Slack asks you to confirm, for “Slack CLI”: that’s its tool.
3. Bring back the code Slack gives you and paste it in Piopio.

Piopio makes the agent’s app, and the agent writes to you in Slack. Then you choose where it writes when it has something for you.

Piopio stays signed in, so for your next agent there’s nothing to paste: choose the workspace and press the button that names it. **Another workspace…** signs you in to one more. That sign-in can make apps in your name. It’s kept in Piopio’s own folder on your Mac, and **Sign Out**, in the same place, removes it.

Before you connect it, keep in mind:

- A company’s Slack belongs to the company. Its administrators may be able to read what you write there.
- On Slack’s free plan a workspace holds 10 apps, and each agent is one.
- If your workspace reviews new apps, an administrator has to approve it first. You can close the window: Piopio finishes when they do.

If the line doesn’t work for you, press **Set It Up by Hand**. You make the app on Slack’s site, with everything filled in, and paste its two keys.

## Telegram

Each agent can have its own Telegram bot.

1. In Telegram, open a chat with **@BotFather**, send `/newbot` and follow its steps. It gives you a token, which works like a password.
2. In Piopio, paste the token in your agent’s chat. Piopio keeps it in your Keychain, and the model never sees it.
3. The agent answers with a link. Open it on your phone and press Start.

## What you can do there

It works with text messages. When the agent asks you something with a few possible answers, they come as buttons: press one, or write your own.

On Slack, write to it directly, or mention it in a channel where you let it answer.

When it needs your permission it tells you there, and you answer in Piopio. You can also choose to answer from there:

- **Slack:** turn on **Approve from Slack** under **Where you reach it**.
- **Telegram:** write `/approve telegram on` in the agent’s chat in Piopio. `/approve telegram off` turns it off.

From then on you see there everything it would do, with a button to allow it and another to deny it. If it doesn’t fit in one message, or you want to change something first, you answer in Piopio. Keep in mind that anyone who can use your account there could press those buttons.

## When someone else writes to it on Slack

Anyone in your workspace can find the agent and write to it. It tells them once that it has asked you, and nothing more until you answer. Piopio shows you who they are and what they wrote, and you choose whether to let them in.

If you do, they get a conversation of their own, which you can read. They can’t use your apps, your files or your other agents. The agent can tell them what’s in its **shared memory**: press **Shared memory** in the question to look through it and remove what you’d rather keep to yourself.

If you don’t, they get no answer. You can change your mind with **Let In**, under **Where you reach it**.

## In a Slack channel

Your team can ask the agent things in a channel you share.

1. Add the agent to the channel in Slack and mention it.
2. The first time, Piopio asks you whether it may answer there, and shows you the message. Until you say yes, it says nothing in the channel.
3. If you allow it, it answers in a thread. From then on it answers there whoever mentions it, guests of your workspace included.

In a channel nobody has your permissions, not even you. The agent can’t use your apps, your files or your other agents there, and nothing is approved there. If you ask for something of yours, it can answer you in your private messages instead. To let people there ask about your code, give the agent a project: see [Let an agent ask Piopio about your projects](agent-projects.md).

Keep in mind:

- It reads only the messages that mention it. If it needs what was said before, tell it.
- Everyone in the channel can hear what’s in its **shared memory**, and what it remembers from that channel. Each channel has a memory of its own.
- It doesn’t answer in channels shared with another company. It tells you once in its chat.

Under **Where you reach it** you see the channels it answers in. Press **Manage…** to read what was said in one, stop it with **Stop…**, or let it answer where you had said no with **Answer There**.

If you connected the agent before this existed, press **Update in Slack** there first. Its app needs one more permission, to see what its channels are called.

## While your Mac sleeps

An agent on your Mac answers while the Mac is awake. When it wakes up, it answers what you wrote in the last 24 hours, one message at a time. On Slack, older ones become one note in its chat, and replies you wrote inside a thread meanwhile aren’t picked up. Mentions in a channel can be lost too: mention it again. Telegram doesn’t keep older ones.

To get answers with your Mac off, [move the agent](server.md) to a server or a Cloudflare account of yours. Telegram and Slack go with it, and there’s nothing to change in either. If you set up your cloud before Slack worked on Cloudflare, go to **Settings** › **Cloud** and press **Update** first.

## When it stops working

If Slack stops accepting the agent, for example because someone removed its app, it tells you in its chat and writes to you there meanwhile. Press **Reconnect** there, or under **Where you reach it**, which also says why. If Telegram gave you a new token, paste it in the agent’s chat.

**Disconnect…** stops it answering there and removes its keys from Piopio. The app in Slack, or the bot in Telegram, stays until you remove it there.
