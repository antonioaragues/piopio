# What's new in Piopio

<!--
One section per version, newest first: "## <version> · <date>". Write it for people who use Piopio (what they can do
now, what changed for them), not as a commit list. scripts/release.sh refuses to release a version without its section
and uses it as the update's notes. The app shows it in the update's preview, on the What's New page after the update,
and in About Piopio.

The shape (docs/design/updates; ChangelogTests checks it):

# A headline: what this version is about

One paragraph, the lead.

- symbol · **Title** · One or two sentences. ![](docs/whats-new/<version>/<name>.png) [Go there](piopio:overview)

### Improvements
- …

### Fixes
- …

The list under the lead holds the highlights: one to three, the first is the big one. Each starts with an SF Symbol
name and a bold title. A picture is optional: an app capture, 2x PNG, with an optional <name>-dark.png beside it, in
docs/whats-new/<version>/ (bundled with the app). Without one, the symbol is drawn on a colour. The link is optional
and goes last: piopio:<page> (overview, library, automations, index:agents…), piopio:settings:<page> (general,
permissions…, or computer-use), or a web address. "### Improvements", "### Fixes" (or "### Also") hold the smaller changes.
-->

## 0.2.0

# Piopio can use your Mac's apps

Ask in a conversation and Piopio works in the app for you: it reads the window, presses, fills in and picks from
menus, then checks the result before it answers. It asks before using each app, and it's off until you turn it on.

- macwindow.on.rectangle · **Computer use** · One app at a time, in the background while you keep working. Delete,
  send and the like ask first, and password fields stay closed to it. ![](docs/whats-new/0.2.0/computer-use.png)
  [Turn it on](piopio:settings:computer-use)
- tray.full · **What waits for you, whole** · Home shows the entire email, command or change an agent wants your yes
  for. Correct it there, or ask about it, before you allow it.
- cloud · **Your own cloud, easier to set up** · Keep agents and chats going with your Mac off: sign in with
  Cloudflare, or use a machine you have over SSH. It's still experimental. [Set it up](piopio:settings:cloud)

### New

- **Agents use apps too:** give an agent the apps it needs in its Setup. It works in them only while you're at the Mac;
  when the Mac is locked, it waits for you.
- **The pointer when it's needed:** for a drag or a canvas, Piopio asks to take the pointer for one step, with a border
  round the screen. Move the mouse and it stops.
- **Picks up after a stop:** a conversation cut off by a restart or a crash asks whether to continue where it left off,
  and one that loses its connection goes on when it's back. Settings › This Mac can make them all go on by themselves.
- **Factories**, experimental: a line that takes a brief, a GitHub issue or an issue from Linear or Jira to a draft pull request, with its checks, a
  budget and your yes at each gate. You merge. Three work by themselves once a week: they update
  dependencies, write the tests that are missing and keep the documentation current, and any factory can have a schedule or take what your
  automations find. Add, move and take out its steps to make the line yours. Keep scenarios, checks that the agents writing the code never see, to catch a change made only to pass its own test. Ask for something big and it plans several jobs, does the independent ones at once and ends only when the whole works. Tell Review what you look for in a change: a rule sends the job back, or tells you before you merge. Once you trust it, choose Hands-off and it asks you only before the merge, unless there's a reason to ask earlier. History says how the last four weeks went, with your time per job and any merge that was reverted. At night it looks back at what you corrected and suggests a rule, a lesson, a scenario or a test, for you to save or not. It waits by itself
  when your main branch fails, the day's budget is spent or a plan runs out, and stops if three jobs fail alike. Move one to your own server and it works with your Mac closed. Once its last ten merges have held, Lights out lets it merge on its own, and it asks you again when something isn't clearly fine.
- **A coordinator for a project:** right-click the project and choose Add Coordinator…. Ask for everything in that one
  conversation: it starts a thread for each piece of work and follows them. Threads, beside it, has what needs you, what's
  ready to review and what's still working, so you answer, review and merge without leaving it.
- **Continue in Your Cloud:** move a project conversation to your cloud after reviewing what goes, and bring it back.
- **Clone from GitHub** when you add a project, and scripts that prepare each worktree.
- **A new start:** Piopio says what it is, asks what you’d like a hand with, and brings in the plans, folders and tools already on your Mac, your T3 Code and Orca projects, and what Claude and ChatGPT know about you.
- **Themes:** Settings › Appearance has seven, among them Midnight, pure black for OLED screens, and High contrast.
  Pick the colour of what waits for you, make the conversation's text bigger, or make a theme of your own in a
  file: New theme… starts one from the theme you use, and Piopio changes as you save it.
- **Comment on what you see:** open a visual or an HTML page beside the conversation, or your web app in the Browser's
  preview, or your iPhone or Android app in the Simulator view, pin what should change and write on it. Piopio gets
  every comment with where it is, changes the page and answers on each pin, with a picture of the spot before and
  after, and can ask you on a pin of its own; you resolve them. ⌥-click adds an element to your message instead.
- **Dictate instead of typing:** click the microphone beside Send, hold it, or press ⌥⌘D, and say what you'd type.
  The words land in the box in grey while they may change, knowing your project's files and your agents' names, and are
  tidied when you stop (⌘Z for the words as heard). Nothing is sent until you press Return, and it's all heard on your
  Mac. Hold ⌥Space to dictate in Quick Chat.

### Improvements

- **When one runs out, the next goes on:** in Settings › Models, list the models and coding agents to use after a plan's
  limit or with no credits left. The conversation goes on from where it stopped, asks before spending credits, and goes
  back to the one you picked when its plan has room again. Automations have a model of their own there too.
- **From Codex to Claude Code, halfway:** change the coding agent in the middle of a conversation. The new one knows what
  you asked, what's done and which files changed, and can look up the rest.
- The sidebar keeps its top in place, folds projects and shows agents as contacts, and there's back and forward.
- After a long conversation is summarised, Piopio can still look up what was said before the summary.
- Automations see their budget as they run, and say when their setup is broken.
- An agent in your cloud has a browser you can watch and take over, and it stays signed in between sessions.
- Removing or disconnecting your cloud checks first for agents and conversations still there, and says how to bring them
  back to your Mac.
- Settings has fewer pages, with text that says what each setting does.
- An agent's details say first whether it's active and where it runs, and each of its automations has its own Run now.
- A command that needs a new site asks once, for the command and the site together, and long commands show one step per line.
- What waits for your answer is yellow everywhere: the dots, the counts and the question itself. Red is only for what failed.
- A new conversation suggests ways to begin, and in a project it lists the last conversations to pick up.
- Automations, Factories, the Library, Agents and Projects share one look, and each shows what it is: automations by the
  day they run, factories as a line with the jobs at each step. While one is empty, it helps you begin.
- New Project asks which folder: drop one, pick one you used lately, or start an empty one.
- Hooks, skills and subagents go to the Trash with one click, and you can undo it.
- Fewer notes, badges and dots, six text sizes instead of thirty, and rows that open from anywhere on them.
- The box says where a new conversation will work, beside the project: in the folder, on a new branch or in a worktree. You see
  the new branch's name before you send, and can change it and where it starts.
- The … menu of a project conversation has Push while there are commits to send, with how many and the branch.
- A conversation's Summary says when an app needs you to sign in, and you do it there. In a project, Runs on is a menu that
  takes the conversation to your cloud and back.
- An event's card says the year when it isn't this one.
- An answered permission card is a small box that says what you decided, with Change to revisit it.
- Conversations have less blank space: steps and side conversations sit together like a list, and the buttons under
  an answer or beside your message show where you point without taking room of their own.
- Text in an app that looks like a key or a token is hidden before the model sees it.
- Each message sends less: tools few answers need (most of the browser's, making apps and images, changing
  automations) load when a request needs them. Answers start sooner on local models and cost less.
- Side conversations are for Build sessions now; chats stay one conversation.
- Projects have no Board or parallel work any more. Ask for a side conversation when you want something done apart. Work
  the Board hadn't merged is still on its git branches, whose names start with `work/`.

### Fixes

- This session, in a project conversation's Summary, counts only that conversation's files and commits. In a folder that
  others also use, it counted everyone's.
- Your Cloudflare cloud shows its real version (it always said 0.0.0), and Update appears when there's a newer one. Setting
  it up shows one line of progress.
- Agents ask every time before deleting anything in a connected app, and “Always allow” isn't offered for it.
- A hook on a command, like `rm *`, now stops it anywhere in the line: `cd build && rm -r out` used to get past it.
- When an agent can't answer another agent or a conversation, it says why, like a provider that isn't connected. It used to come back as “(No answer.)”.
- A big write the sandbox refuses fails alone; it used to stop everything that was running.
- A backup no longer fails when there's a Build conversation you haven't written in yet.
- A project conversation on your server that needs your permission shows it on Home, and you can answer it from your Mac. Before, it said “That was already answered.” and stayed stuck.
- Esc, ⌘. and the Stop button also stop a conversation that's waiting for your permission.
- Codex, Claude Code, Antigravity and your GitHub sign-in work when you open Piopio from Finder or the Dock.
- Quotes and dashes stay as you type them. macOS turned `--check` into `—check`, and commands failed.
- When your Cloudflare sign-in expires, Settings › Cloud lets you sign in again, and connecting no longer fails at the first try with “The Worker refused that owner token.”
- A new conversation opens as soon as you send its first message. The box could go empty and stay there, as if the message was lost.
- After you move an agent to your cloud or back, its open chat shows what you write next. Before, you had to leave the page and return.
- Settings › Connectors says when an app's sign-in has ended before you need it, and you can sign in again from the conversation.
- Switching between Cloudflare and your own server asks before it disconnects the one you have.
- Agents made from a template, like Daily briefing, run at the hour they say in your time zone. They ran in Madrid's. If you made one outside Spain, set its time again in Automations.
- An agent that moves to your cloud keeps your Mac's time zone for its quiet hours and reminders. It used UTC there.
- iPhone apps build in the simulator from a project conversation: packages and macros like `@Observable` used to fail
  inside the sandbox, for the agent's own `xcodebuild` and `swift` too. The picture after a launch waits until the app
  has drawn, and the app's log shows what it printed.
- In a project conversation, Piopio taps, swipes and types in the iPhone simulator by itself to try your app, without
  computer use and without moving your pointer.
- A Simulator view beside an iPhone project's conversation shows the simulator live while Piopio uses it, and you can
  tap and type in it yourself.
- Each conversation keeps its own simulator, and Piopio turns off the simulators it started once the conversation is
  deleted or hasn't used them for 30 minutes.
- The Simulator view puts the screen at the top, shows the app's log under it (opening by itself on a crash), and marks
  where Piopio touches; in the conversation, each simulator step shows the screen after it, with the touched point,
  says what it touched ("Tapped “Add a bird”"), and the same step done again folds into "· 3 times".
- Turn the simulator: Rotate Left in the Simulator view, or ask Piopio, turns an iPhone, iPad or Android device to see
  your app in landscape; the log under the screen can be made taller.
- In **Read only**, an app project has the simulator too: Piopio looks at the screen and reads the log, and asks
  before it builds, runs or taps. An Android Studio project with Kotlin build files, or a folder with only an Xcode
  project, now opens as code instead of in Read only.
- Apple TV apps too: Piopio builds them for the tvOS simulator and moves through them with the remote, and the
  Simulator view shows a remote under the screen.
- Android apps too: with Android Studio's SDK, Piopio builds the app with its gradlew, starts the emulator, and taps,
  types and reads the app's log there. The Simulator view shows the emulator live, with Back, and you can use it.

## 0.1.1 · 2026-12-12

# Tighter security

A security review of 0.1.0 found ways that a project, a web page or a contact could get Piopio to do more than you
allowed. This version closes them. Updating is recommended.

- lock.shield · **A stricter sandbox** · Commands run for you can't start other apps, reach Docker, use the clipboard
  or leave programs behind that run later outside the sandbox. Piopio's own git reads a project inside it too.
- person.2 · **Agents act for whoever asks** · People who message your agents get conversation, their own memory and
  the web, never your connected apps, files, browser or automations. Your other agents can't set up new automations.
- checkmark.shield · **Trust before a project runs anything** · A project's own MCP servers and checks wait until you
  trust it, and Claude Code, Codex and Antigravity start only where the project's network is open.

### Security

- Links in answers, tables and plans open only web and mail addresses, never Piopio's own buttons or a file.
- Files Piopio reads from a project by itself, like NOTES.md, can't point outside it or at your credentials.
- Writes you approve go to the file you approved, even if a link is swapped in before they happen.
- "Always allow" never offers a shell, an interpreter or your whole home folder.
- The browser treats every spelling of a local address as local, and refuses paste and typing into password fields.
- Release builds ignore development switches, and their Swift packages, Node and npm dependencies are pinned and checked.

### Also

- **Updates:** a chip in the sidebar when an update is ready, a What's New page, and About Piopio in the app menu.

## 0.1.0 · 2026-12-11

# The first release of Piopio

A Mac app for working with AI models on your own files, with agents that keep going when you're not looking.

- hammer · **Build** · Open a folder and work on it with Piopio's agent, Claude Code, Codex or Antigravity. Commands
  run in a sandbox, you approve what matters, and you can review, rewind and hand work off to a side conversation.
- bubble.left · **Chat** · Conversations with any model you've connected, with attachments, branches, web search and
  pictures. A project keeps its conversations together in a folder of their own.
- bird · **Agents** · Agents with their own memory, files and automations, that remind you, watch things and ask
  before they act. They can also run in your own Cloudflare account while your Mac is off.

### Also

- **Connectors:** Gmail, Google Calendar, Google Drive, Outlook, Linear, Notion, Jira, GitHub and Sentry.
- **Overview:** what you spend, by model and by kind, and what your agents did.
- **Updates:** Piopio updates itself, and shows what's new each time.
