# Ask for everything in one place

A coordinator is one conversation where you ask for everything in a project. It starts a separate conversation, called a thread, for each piece of work, follows them and tells you what needs you. This is how to add one, work with it and remove it.

## Add it

Right-click the project in the sidebar and choose **Add Coordinator…**, then **Add Coordinator**. Its conversation opens, and **Coordinator** becomes the first row in the project.

Each project can have one. The conversations you already have stay as they are, and **+** still starts an ordinary one.

It runs on Piopio’s own agent, so you need a [model connected](connect-a-model.md). Each thread is a conversation of its own, so it uses more than doing the same work in one.

## Ask for several things at once

Write everything you want, in any order:

> The export button does nothing, the welcome text needs a pass, and find out why the page loads slowly on a phone.

It starts a thread for each piece that stands alone, up to four working at once, and the rest wait their turn. It answers a question itself. If what you say is about something already going, it passes it to that thread:

> For the welcome text, keep it under fifty words.

In a project that uses Git, each thread that changes files works in its own copy on its own branch, so they don’t overwrite each other. Without Git, they all work in the project’s folder. Threads have the same [permissions](permissions.md) as the coordinator, never wider.

## See what needs you

The number and the blue dot on the **Coordinator** row say how many need you. The threads aren’t listed in the sidebar: open one from its line in the coordinator’s conversation, and answer its question or permission there.

When a thread finishes, the coordinator is asked to check the work before it tells you it’s done. The rest of what it does folds into one line you can open.

Merging is yours: press **Merge** or **Discard** on the thread’s line, or tell the coordinator to merge that one.

If its threads report many times in a row without a word from you, it pauses and says so. Write to it and it goes on.

## Decide before each thread starts

It starts threads for what you ask without asking again. To approve each one first, open the **…** menu in its conversation and turn on **Ask Before Starting Threads**. Each thread is then a card with **Start** and **Dismiss**.

Its own ideas are always cards: it doesn’t start work you didn’t ask for.

## Remove it

Open the **…** menu in its conversation and choose **Remove Coordinator…**. Its conversation and its threads become ordinary ones, and what’s working goes on. Threads that hadn’t started won’t, and its list of what you asked for is deleted.
