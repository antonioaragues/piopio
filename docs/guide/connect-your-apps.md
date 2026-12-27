# Connect your apps

Connect the apps you already use, so Piopio can look things up and act in them. You choose what it can read, what it can change and what it asks about first.

## Google, Outlook, GitHub and more

Go to **Settings** › **Connectors**, press **Connect** beside the app and sign in through your browser. You can connect Google Calendar, Gmail, Google Drive, Outlook, GitHub, Linear, Notion, Jira & Confluence and Sentry.

Then ask as usual:

> Find the last email from the landlord and draft an answer accepting the date.

> What do I have on Thursday, and when could I fit in a two-hour meeting?

By default, reading runs without asking, changes and sending ask first, and deleting is off. Open the connected app in **Connectors** to adjust each one. Sending and deleting can never run without asking.

If an app’s sign-in ends, it stops working until you sign in again. **Tools**, in a conversation’s **Summary** column, says which one needs it: open **Tools** and press **Sign In** beside the app. If you don’t need it there, right-click **Sign In** and choose **Turn Off in This Conversation**.

When a conversation runs into it, **Sign In Again** also appears above the message box. Sign in, then ask again.

To remove it, open the app there and choose **Disconnect…**.

## Your Mac’s own apps

[Agents](agents.md) can also use the apps that come with your Mac:

| App | It can |
|---|---|
| Reminders | Read your lists, and create, change and tick off reminders |
| Calendar | Read your events, and create and change them |
| Notes | Search and read your notes, create one or add to it |
| Contacts | Look someone up |
| Music | See what’s playing, and play music from your library |
| Shortcuts | Run the shortcuts you list |

In the agent’s chat, open **Details**, then **Can use**, and turn on the ones it needs. macOS asks for your permission the first time.

> Remind me on Friday at 10 to call the plumber.

Changes to reminders, events and notes come with **Undo** for 24 hours. None of these tools can delete anything.

## Any other app on your Mac

With computer use, Piopio works in an app as you would: it reads the window, presses buttons and fills things in. It’s off until you turn it on in **Settings** › **Tools** › **Computer use**.

You choose which apps it can use and how far it can go in each. It works only while your Mac is unlocked, you can stop it at any moment, and it never uses password managers.

## Talk to an agent on Telegram

Each agent can have its own Telegram bot, so you can write to it from your phone.

1. In Telegram, open a chat with **@BotFather**, send `/newbot` and follow its steps. It gives you a token, which works like a password.
2. In Piopio, paste the token in your agent’s chat. Piopio keeps it in your Keychain, and the model never sees it.
3. The agent answers with a link. Open it on your phone and press Start.

It works with text messages. When the agent asks you something with a few possible answers, they come as buttons: press one, or write your own.

When it needs your permission it tells you on Telegram, and you answer in Piopio. To answer from Telegram too, write this in the agent’s chat in Piopio:

> /approve telegram on

From then on you see there everything it would do, with a button to allow it and another to deny it. If it doesn’t fit in one message, or you want to change something first, you answer in Piopio. Keep in mind that anyone who can use your Telegram account could press those buttons. `/approve telegram off` turns it off.

## Tools that use MCP

MCP is a common way to connect tools to AI apps. If a tool gives you an MCP command or address, go to **Settings** › **Tools** and press **Add server**.

You choose whether it’s for projects, for other conversations or for both. In conversations its tools run without asking, so add only servers you trust. Agents can’t use these servers yet.

## Use Piopio from other AI apps

It works the other way too. Claude Code, Codex, Claude Desktop or Cursor can read your Piopio conversations and ask your agents for help.

Go to **Settings** › **Permissions** and turn on **Let other apps use Piopio**. It shows you how to set each one up. The first time an app connects, you decide what it can see, and you can revoke it in the same place.
