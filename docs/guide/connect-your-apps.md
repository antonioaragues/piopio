# Connect your apps

Connect the apps you already use, so Piopio can look things up and act in them. You choose what it can read, what it can change and what it asks about first.

## Google, Outlook, GitHub and more

Go to **Settings** › **Connectors** and press **Connect** beside the app. Your browser opens so you can sign in; when you’re done, the app moves up to **Connected** with a line on what it can do. You can connect Google Calendar, Gmail, Google Drive, Outlook, GitHub, Linear, Notion, Jira & Confluence and Sentry.

You can also connect one without leaving a conversation: in its **Summary** column, open **Tools** and press **Connect an app…**. Once you’ve signed in, the app is on for that conversation and every other.

After one Google app, Piopio offers the next one you haven’t connected, to sign in with the same Google account.

If you’re signed in to GitHub with the GitHub CLI, **Connect** is all it takes. If not, GitHub’s page opens with a code to enter in your browser. One sign-in covers Build, conversations and agents; to keep GitHub out of conversations, open it and turn off **Conversations**.

If the app you want isn’t listed, it may have an MCP server: press **Add an MCP server…** at the bottom of the page.

If **Jira & Confluence** asks you to sign in again after an update, do it once: Atlassian moved to a new server that doesn’t take earlier sign-ins.

Then ask as usual:

> Find the last email from the landlord and draft an answer accepting the date.

> What do I have on Thursday, and when could I fit in a two-hour meeting?

By default, reading runs without asking, changes and sending ask first, and deleting is off. To adjust each one, press **Customize** right after connecting, or open the app in **Connectors** later. Sending and deleting can never run without asking.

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

## Telegram and Slack

Each of your agents can also answer you on [Telegram or Slack](channels.md).

## Tools that use MCP

MCP is a common way to connect tools to AI apps. If a tool gives you an MCP command or address, go to **Settings** › **Tools** and press **Add server**.

You don’t have to wait for it to start: the first time, a server run with `npx` downloads itself, which can take a while. Add it, and its row in **Tools** shows when it’s ready, or why it didn’t start. With no servers yet, **Tools** suggests a few popular ones: press **Add** beside one to add it as it is.

You choose whether it’s for projects, for other conversations or for both. In conversations its tools run without asking, so add only servers you trust. Agents can’t use these servers yet.

## Use Piopio from other AI apps

It works the other way too. Claude Code, Codex, Claude Desktop or Cursor can read your Piopio conversations and ask your agents for help.

Go to **Settings** › **Permissions** and turn on **Let other apps use Piopio**. It shows you how to set each one up. The first time an app connects, you decide what it can see, and you can revoke it in the same place.
