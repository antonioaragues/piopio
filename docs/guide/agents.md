# Agents and automations

Agents and automations do work that repeats, without you starting it each time. This page helps you choose between them, create one and stay in control.

## Which one you need

- **A conversation** is for something you want now.
- **An automation** is one task that starts by itself, such as a summary every Monday.
- **An agent** is someone you keep: it has its own job, its own memory and a chat of its own, and it can have several automations.

If you only want something to happen every Friday, make an automation. If you want someone to follow a subject, learn what you prefer and talk with you about it, make an agent.

## Make an automation

Ask for it in any conversation:

> Every weekday at 8, look up the weather in Lisbon and tell me if I need an umbrella.

Piopio shows what it understood: when it runs, what it does and where it tells you. If something’s wrong, say so or undo it.

An automation can also start when a file appears in a folder or when an email arrives. Email works with Outlook for now, not Gmail.

What it finds can also be work for a factory: [choose the automation in the factory’s Setup](factories.md#send-it-what-an-automation-finds).

You can make one in **Automations**, in the sidebar, too. With none yet, pick one of the four there and change what it writes, or say your own; later, press **New Automation…**, there or in the **New** menu. **Set it up yourself** lets you choose each part by hand.

## Create an agent

1. Choose **New Agent** from the **New** menu in the sidebar.
2. Give it a name. It’s the one you’ll see in Piopio, and in Slack if you connect it there.
3. Say what it should do in your own words, or start from a template such as **Daily briefing** or **Research watcher**.
4. Press **Create**.

You can also leave out what it should do. The agent asks you a few questions, works out its job and shows you a summary to approve.

> Follow these three competitors. Every Monday, tell me what they launched and whether their prices changed.

If a conversation already does what you need, choose **Turn into an Agent…** in its menu.

## Decide what it can use

A new agent can usually search the web, remember things and send you messages. It can’t use your calendar, your notes or a browser until you say so.

Open **Details**, then **Can use**. For most abilities, you choose whether it’s off, asks first or is allowed. Start with asking, and allow more once you trust how it works.

Sending an email and deleting something always ask you first.

## When it needs you

If an agent needs your permission, the request waits on **Home** and in the agent’s chat. After 24 hours without an answer, it doesn’t do it and tells you so.

## What it remembers

An agent learns from your conversations, and tells you when it saves something. To see, correct or delete it, open **Details** and press **Remembers**.

## Pause it or limit it

- **To stop it for a while:** open **Details** and turn off **Active**. It doesn’t run or answer until you turn it on again; what you write meanwhile is kept.
- **To limit what it spends:** open **Details**, then **Instructions, model and limits**, and set a **Monthly budget**. It warns you at 80% and pauses at 100%.
- **So it doesn’t disturb you:** set **Quiet hours** there too. Its messages wait until they end.

**Automations** lists what waits for you, then what runs each day, what starts when something happens, and what’s paused. Open one to see how each run went. You can also try one there with **Run now**.

An agent’s **Details** list its own automations. Press **Run now** beside one to try it, or **Add automation…** to ask the agent for another in its chat.

## When your Mac sleeps

Agents work while your Mac is awake and Piopio is running. You can close the window and they go on.

If your Mac was asleep at the time, the automation runs once when it wakes. To keep agents going after you quit Piopio, turn on **Keep running when Piopio quits** in **Settings** › **This Mac**.

If you need them to work with your Mac off, [move them to a server or Cloudflare](server.md).
