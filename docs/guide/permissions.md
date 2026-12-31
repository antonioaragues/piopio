# What Piopio can touch

You decide how far Piopio can go. This page explains what it does by itself, when it stops to ask and how to change your mind.

## Without a project, it can’t see your files

A conversation that isn’t in a project works with what you write, what you attach and the web. To let it use a folder, [make a project](projects.md) from it.

If you choose Claude Code, Codex or Antigravity for one of these conversations, it can create files, but in a separate folder of its own.

## In a project, you choose how much it asks

The menu in the message box sets how independently it works:

| Mode | What it does | Good for |
|---|---|---|
| **Read only** | Reads, and changes nothing | Asking about a folder |
| **Plan** | Writes a plan for you to approve first | Big changes |
| **Ask** | Asks before each change or command | Work you want to follow closely |
| **Auto-edit** | Changes files, and asks before running most commands | Everyday work |
| **Full auto** | Works alone and asks only about risky things | Projects you trust fully |

In **Ask** and **Auto-edit**, commands run in a sandbox: they write only in the project, temporary folders and download caches, and they can't use the passwords Git saved in your Keychain. A command that needs more, such as pushing to GitHub over HTTPS, asks again to run outside it.

In **Auto-edit**, Piopio doesn’t ask you about a command that only edits files, such as `sed -i` or writing a file with `cat` or `tee`. It makes those changes with its own editing instead, which doesn’t need your OK, and asks only to run what’s left. A command you allowed with **Always allow** still runs as it is.

In **Full auto**, nothing keeps its commands inside the project, so use it only where a mistake would be easy to fix.

In every mode it asks before the most dangerous things, such as using administrator rights, reading files with passwords or deleting folders outside the project.

## Trust a project when you know what’s in it

A folder that came from someone else can contain instructions that run on your Mac. So when you open or download one, Piopio limits it: its commands reach only the usual download sites, GitHub and the sites you allow.

Its commands can’t use your Keychain either, so no saved password or certificate is within their reach. If something needs one, such as signing an app for your iPhone, Piopio asks you first.

Press **Trust Project** once you know what’s inside. Claude Code, Codex, Antigravity and **Full auto** need a trusted project.

## When it asks

Piopio shows you exactly what it wants to do, and waits. You can allow it, refuse it, tell it what to do instead or press **Esc** to stop.

In a project you haven’t trusted yet, a command can also need a new site. If the command says which one, it appears under it, and **Allow** covers both: the command this time and the site in this conversation. To keep the site allowed in the project, choose **Always allow in this project** on that line before you press **Allow**. If the command reaches another site while it runs, Piopio asks about that one separately.

Sometimes you can also choose to always allow it. That applies to that kind of action in that project, not to everything.

Passwords, one-time codes and card details are always yours to type, even when Piopio is using its browser.

## Take a permission back

- **For a project:** right-click it in the sidebar, choose **Project Settings…** and open **Permissions**. There you can remove anything you always allow, or stop trusting it.
- **For websites:** go to **Settings** › **Tools** › **Browser**, where you can remove or block a site.
- **For a connected app:** go to **Settings** › **Connectors**, open the app and choose what runs, what asks first and what’s off.

## Undo a change

Piopio saves the state of a project as it works. To go back, find your message and choose **Rewind to here**: you can restore the files too, or only the conversation.

This covers the files in the project. It can’t take back an email that was sent or work you’ve already published.

## What stays on your Mac

Conversations, memory and settings are stored on your Mac, and passwords and keys in your Keychain. What you ask goes to the model you chose, unless that model runs on your Mac. The [privacy policy](https://piopio.app/privacy) has the details.
