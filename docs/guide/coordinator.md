# Ask for everything in one place

A coordinator is one conversation where you ask for everything in a project. It starts a separate conversation, called a thread, for each piece of work, follows them and tells you what needs you. This is how to add one, work with it and remove it.

## Add it

Right-click the project in the sidebar and choose **Add Coordinator…**, then **Add Coordinator**. Its conversation opens, and **Coordinator** becomes the first row in the project, marked with three connected dots.

Each project can have one: once it does, **Add Coordinator…** is no longer in the menu. The conversations you already have stay as they are, and **+** still starts an ordinary one.

It runs on Piopio’s own agent, so you need a [model connected](connect-a-model.md). Each thread is a conversation of its own, so it uses more than doing the same work in one. The cost at the bottom of **Threads**, and of the other panels beside its conversation, adds its threads’, as each stood when its last turn ended, and says **with threads**. Press it to see each part.

## Ask for several things at once

Write everything you want, in any order:

> The export button does nothing, the welcome text needs a pass, and find out why the page loads slowly on a phone.

It starts a thread for each piece that stands alone, up to four working at once, and the rest wait their turn. The ones it starts together are listed together in the conversation. It answers a question itself. If what you say is about something already going, it passes it to that thread:

> For the welcome text, keep it under fifty words.

In a project that uses Git, each thread that changes files works in its own copy on its own branch, so they don’t overwrite each other. Piopio commits what a thread changed on its branch each time it ends a turn, so threads don’t ask you to commit. The commands Piopio confines, in **Ask** and **Auto-edit**, can’t switch your project’s own folder to another branch from there. A thread that only reads may work in the project’s folder, and without Git they all do. In **Read only**, threads change nothing. Threads have the same [permissions](permissions.md) as the coordinator, never wider.

## See what needs you

The number on the **Coordinator** row says how many things wait for your answer. The threads aren’t listed in the sidebar. They’re in **Threads**, beside the coordinator’s conversation:

- **Needs you** has their questions and permissions, and you answer right there. The coordinator can’t give a permission for you, so it isn’t told about them. A thread that failed or stopped halfway has **Continue**.
- **Ready to review** has the finished ones with changes to merge. If Git can’t tell what a thread changed, it’s here too, with **Changes not counted**. Each one says whether the coordinator checked the work, and how. That’s its word, so review what matters to you.
- **Working** says what each one is doing, and which wait their turn. One whose plan ran out stays here if it goes on with [the next in your list](connect-a-model.md#when-one-runs-out) or waits for its plan, and moves to **Needs you** if it asks first.
- **Done** has the ones merged, discarded or with nothing to merge.

Press a thread’s title, there or in the conversation, to open it in the same place. What you write there goes to that thread, not to the coordinator. The **Threads** button at the top hides the panel or brings it back.

## Review and merge

When a thread finishes, the coordinator is asked to check the work before it tells you it’s done. It reads what changed on the thread’s branch without switching your project to it, and asks the thread when something should run, in the thread’s own copy. What it says under **Checked by the coordinator** keeps what it read apart from what the thread says it ran. The rest of what it does folds into one line you can open. If it’s busy when a thread finishes, a line above the box says it reads that next.

Press **Review** to see everything a thread changed. Press a line to say what you’d do differently, and the thread gets it. When the coordinator names a file that a finished thread changed, press it to see that change. If several threads changed the file, choose which one to see, or the project’s own. **Merge** brings all its changes into the project, and **Discard Changes…**, in its **…** menu, removes them for good. You can also tell the coordinator to merge one.

If its threads report many times in a row without a word from you, it pauses and says so. Write to it and it goes on.

## Move a conversation in or out

To hand the coordinator a conversation you already have in the project, right-click it in the sidebar and choose **Move to Coordinator**. It leaves the sidebar and becomes a thread under **Threads**, and your first message there becomes what you asked for. If it’s working, it goes on and the coordinator hears from it when it ends. The coordinator isn’t woken for the move: it sees the thread the next time it works.

Only a conversation of Piopio’s own agent on this Mac can move in, so not one with Claude Code, Codex or Antigravity, one in your cloud, or one with side conversations of its own.

To take a thread back, right-click it under **Threads** and choose **Move Out of Coordinator**. It’s an ordinary conversation in the sidebar again, with its branch and its history, and the coordinator stops following it.

## Decide before each thread starts

It starts threads for what you ask without asking again. To approve each one first, turn on **Ask before starting threads** when you add the coordinator. Later, open the **…** menu in its conversation and turn it on or off in **Coordinator** › **Ask Before Starting Threads**. Each thread then waits under **Needs you** with **Start** and **Dismiss**.

Its own ideas always wait there too: it doesn’t start work you didn’t ask for.

## Remove it

Open the **…** menu in its conversation and choose **Coordinator** › **Remove Coordinator…**. Its conversation and its threads become ordinary ones, and what’s working goes on. Threads that hadn’t started won’t, and its list of what you asked for is deleted.
