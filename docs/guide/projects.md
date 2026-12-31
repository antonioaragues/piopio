# Work on a project

A project is a folder Piopio can work in: code, a website, documents or data. This is how to start one, follow the work and keep only the changes you want.

## Start a project

Press **+** beside **Projects** in the sidebar and choose:

- **Open Folder…** for something you already have.
- **New Project…** to drop a folder, pick one you used lately, or start an empty one with a name and what Piopio should always know.
- **Clone from GitHub…** to download a repository.

Then press **+** on the project and ask:

> Look through this folder and tell me what it does and how to try it.

A folder without code opens in **Read only**, so nothing in it changes until you choose another [mode](permissions.md#in-a-project-you-choose-how-much-it-asks). Piopio knows code by the files at the top of the folder: Git, a package or build file (`package.json`, `Package.swift`, `build.gradle` or `build.gradle.kts`, `Cargo.toml` and the like), an Xcode project, an XcodeGen `project.yml` or a Flutter `pubspec.yaml`.

## Ask for the result, not the steps

Say what you want to end up with and how you’ll know it’s right:

> Add a contact form to the website. It should check the email address and work on a phone. Try it before you finish.

For something big, choose **Plan** first. You get a plan to correct or approve, and nothing changes until then.

You don’t have to wait for it to finish. Write another message and it’s next in line, or stop it if it’s going the wrong way. While Piopio works, the whole turn stays on one line that says what it’s on now and for how long. What it says stays at least a second, so you can read it, and a short pause to think between two steps doesn’t show. The answer is written out at a steady pace rather than in bursts; with **Reduce motion** on in your Mac’s Accessibility settings, it shows as it comes. Open it to read, in order, what it thought, what it told you along the way and each step it took. When it keeps a checklist, a step counter beside it (`2/5 steps`) opens the checklist in place. If something went wrong, such as a step that failed or a background command that ended with an error, the line says so in red once the turn is over.

## Look at what changed

Open the **…** menu and choose **Review** › **All Changes**. You see every change, line by line, and you can press a line to say what you’d do differently. Under each answer you see the files that turn changed (`3 files changed +12 −3`): press it for the list, or **Review** to go through every change line by line. A command it left running in the background shows there too, with how long it’s been going; press it to open its terminal tab. Every background command is also in the **Background** list of the **Summary** column.

**This session**, in the **Summary** column, counts the files this conversation edited, what isn’t committed yet and its commits. Open it to see them one by one. In a folder that other conversations also use, their work isn’t counted, and neither is a file that only a command changed, until it’s committed.

**Review** › **Ask an Agent**, in the **…** menu, gives you a second opinion: it looks for problems and offers to fix each one.

If you’re making a website or an app, Piopio offers a preview once it’s running, so you can try it without leaving the window.

## Save and publish it

Piopio needs Git for this, and on a Mac Git comes with Apple’s Command Line Tools. If yours doesn’t have them, Piopio tells you: run `xcode-select --install` in Terminal, or install Xcode.

If the project uses Git, the menu next to the branch’s name, in the **Summary** column, has what you need, from **Commit…** to **Create Pull Request…**. Piopio writes the message and the description for you to correct.

A commit stays on your Mac until you push it. When the branch has commits to send, the **…** menu shows **Push** with how many there are.

To start from an issue on GitHub, choose **Work on an Issue…** in the branch’s menu. Piopio opens a conversation for it, with its own copy of the project.

After you create a pull request, you can ask Piopio to fix failed checks or answer the reviewers’ comments. To publish to GitHub, connect it first in **Settings** › **Connectors**.

## Do several things at once

Each conversation works separately, and the sidebar shows which are working and which need you. Before you send the first message, the box shows the project and, if it uses Git, the branch it will work on. Press the branch to choose where it works:

- **In the folder** changes your files as they are.
- **New branch** switches your folder to a new branch when you send.
- **Worktree** makes a separate copy on a new branch, and your folder isn’t touched. Uncommitted changes stay in your folder.

For the last two, Piopio names the branch from your message. You can change the name and the branch it starts from.

If two conversations will change the same project, choose **Worktree** for the second, and add its changes when they’re ready. The menu tells you when another conversation is already working in the folder.

The agent can also make a worktree itself, from its terminal, as Claude Code and Codex sometimes do. If one new worktree appeared during a turn, once the turn ends the conversation follows it: its branch shows under the conversation's title and in the sidebar, and Changes and the terminal look there. A line at the top says so. **Stay on** the branch you were on takes the conversation back to your folder, and leaves the worktree as it is; **✕** keeps it.

If you’d rather ask for everything in one conversation, [add a coordinator](coordinator.md) to the project.

## Ask another agent to help

Type **@** in a message to bring in someone else: one of your agents, or Claude Code, Codex or Antigravity if you have them.

> @codex Check this change and tell me what could break.

The answer comes back to the same conversation.

## Give it context once

Every new project has two files Piopio reads in each conversation. `AGENTS.md` is for how you want things done, and `NOTES.md` is for what’s worth remembering. You can edit both, or ask Piopio to:

> Remember that prices on this website always include tax.

To edit them yourself, right-click the project in the sidebar, choose **Project Settings…** and open **Instructions** or **Memory**. They save as you type.
