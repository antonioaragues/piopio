# Turn issues into pull requests

A factory is a line of steps that a project keeps running: it takes a change, a GitHub issue or an issue from Linear or Jira and works on it until there’s a pull request for you to merge. This is how to start one, try it, decide when it waits for you and change its steps.

Factories are experimental and off until you turn them on. They’re still changing: one may stop, or work differently after an update.

## Turn them on

Open **Settings › General** and turn on **Factories**, under **Experimental**. **Factories** appears in the sidebar. If you already had a factory, it’s on.

## Before you start

The project needs Git, a repository on GitHub and your GitHub sign-in. It also has to be trusted, because a factory runs its scripts and checks without asking each time.

Jobs run on your Mac, and only while it’s awake. To have it work with your Mac closed, [move it to your server](#move-it-to-your-server).

## Create a factory

Press **Factories** in the sidebar (or right-click a git project and choose **New Factory…**). Describe in one sentence what you want it to keep doing, or pick one of the three starters (**Issues to PRs**, **Fix bugs, test first**, **Weekly upkeep**):

- **Issue to PR** takes any change. It writes a brief, makes the change, checks it, reviews it and opens a draft pull request.
- **Bug fixer** first decides whether it’s one clear bug, then writes a test that fails because of it, and only then fixes it.
- **Dependency keeper**, **Test writer** and **Docs keeper** [find their own work](#have-it-find-its-own-work), once a week.

Piopio shows a draft card with what it will take (and how many open issues match right now), when it asks you and its limits. You can adjust the draft directly on the card or by typing a change below it, try one issue privately with **Try One Issue…**, choose whether to **Start with the N open issues**, and press **Turn On** right there.

You can also ask in a project’s conversation:

> Make a factory that turns issues labeled bug into pull requests.

## Set it up and turn it on

A draft opens on its full **Setup** page, with the essentials first and finer controls folded under **Advanced**. Once active, open the right-hand **Details** panel (`⌘I`) to change the essentials directly (running state, GitHub issues and label, when it asks you, jobs at once and spending limits), open **History**, or choose **More settings** to open its full **Setup** page:

- **Where work comes from:** turn on GitHub issues and give the label they carry, take [issues from Linear or Jira](#take-issues-from-linear-or-jira), or leave them off and add changes to the queue yourself. With GitHub issues on, **Move it on a Projects board** moves each issue on a board linked to the repository as its job goes: pick the board and the column for when the job starts, when its pull request opens and when it’s merged. It uses the board’s **Status** field, or its first field of that kind. Only an issue that’s already on the board moves, and never back to an earlier column. GitHub asks for the `project` permission: if you use the GitHub CLI, Setup tells you to run `gh auth refresh -s project`; otherwise sign in to GitHub again.
- **Asks you:** **Only before merging** (`Hands-off`) by default, **The brief, and before merging** (`Supervised`), or **Never: it merges by itself** (`Lights out`).
- **Limits:** how many jobs run at once, and the most a job and a day may spend. A job that reaches its own limit waits for you with **Cancel Job** or **Re-queue**, unless all it has left is checking and merging, which spend nothing.
- **Advanced:** the line’s steps and models, the base check, scenarios, review rules, paths worth a closer look, and fine-grained limits.

**Try One Issue…** does a real run that sends nothing to GitHub. It does spend, within the same limits.

When you’re happy with it, press **Activate…**. If the factory still needs something, such as a repository on GitHub, the button is off and the page says what. Issues that were already open don’t start by themselves: select the ones you want.

## Have it find its own work

Three factories look for work once a week, on a day you can change:

- **Dependency keeper** updates the packages that are behind, all in one pull request. New major versions are named in the brief and not updated, because they may break things. It works with npm, pnpm and Yarn 1. In any other project, **Setup** says it can’t be turned on.
- **Test writer** looks at the changes that came without tests and writes tests for up to three behaviors, the riskiest first. It changes only tests.
- **Docs keeper** compares what was merged since the last time with your documentation, and corrects what’s wrong or missing. It changes only documentation.

Each runs in **Hands-off** by default and asks you at the pull request, like the others. If there’s nothing to do it doesn’t ask: the job goes to **History** with the reason, and costs nothing when no model had to look.

Test writer runs each test on the code from before the change too, where it should fail. If it passes there as well, the pull request’s evidence says it doesn’t show that change. You can still merge it. In Rust, where tests live inside the code files, Test writer isn’t much use yet.

## Give it work on a schedule

Any factory can start the same work every day, weekday, week or month:

1. On **Setup**, under **Where work comes from**, turn on **On a schedule**.
2. Pick when, write what to do and press **Done**. Then press **Save**.

It goes into the queue like anything you add, so it asks you like any other. If the last one is still under way, that time is skipped. If your Mac was asleep, it starts when it wakes, once. **Intake** says when the next one comes.

## Send it what an automation finds

An [automation](agents.md#make-an-automation) can look for work and a factory can do it: one runs the slow tests every night, for example, and the factory fixes what fails.

1. On **Setup**, under **Where work comes from**, turn on **Automations**.
2. Choose which ones, press **Done** and then **Save**.

Each run that finds something becomes one item, and a run with nothing to report adds none. The item waits in **Intake** until you press **Accept**. **Open the Run** shows how it was found.

If an automation starts at a time, **Start without asking** puts what it finds straight into the queue. In **Hands-off** (the default) it goes straight to a pull request unless something needs your answer; in **Supervised** it asks you about the brief first. One that starts with an email, a file or a URL reads what others send, so what it finds always waits for your Accept.

Automations run on your Mac, so a factory on your server can’t take from them.

## Take issues from Linear or Jira

The code still lives on GitHub: an issue from either ends in a pull request there, with its key in the title.

1. On **Setup**, under **Where work comes from**, press **Sign In…** beside **Linear** or **Jira**. If you’re already connected, turn it on instead.
2. Pick the team, or the project in Jira, and at least a label, a state or a person. **Leave out estimates over** skips issues too big for one job. In Jira it needs a project with story points.
3. Press **Preview Matches** to see what it would take, then **Done** and **Save**.

The factory looks every 5 minutes while your Mac is awake. Urgent issues go first and low ones last. Images aren’t read, and **Intake** says how many were left out.

It writes nothing there unless you turn it on in the same sheet:

- **Move the issue as the job goes** changes its state when the job starts, when its pull request opens and when it’s merged. It never moves an issue backwards.
- **Keep a comment with where the job is** posts one comment for each job and edits it as the job goes.

If an issue is cancelled, completed or loses its label while its job is under way, the job stops at its next step and asks. Press **Keep Going** or **Cancel Job**. Once its pull request is open, nothing there stops it.

Three things are different in Jira:

- An issue only moves where its workflow lets it go. If there’s no way to the state you picked, **Intake** says so.
- In a service project, the comment isn’t posted, because your customer would read it.
- Under **Filter** you can choose **My own JQL** and type a query instead of the label, the status and the person. Piopio uses it as you type it and leaves out what’s done. **Look** asks Jira how many issues match, and **Done** keeps the query only once Jira can read it. The project still picks the site and the statuses it moves issues to. With your own query, an issue that stops matching it doesn’t stop its job; one that’s completed or cancelled does.

**Intake** also has what was left out and why. **Take It Anyway** puts one in the queue.

A factory [on your server](#move-it-to-your-server) takes them too, once your server is connected to them: in **Settings › Cloud**, under **Apps for your server**, press **Connect an App…** and choose **Linear** or **Atlassian**. You sign in on your Mac, and your server keeps its own sign-in. In **Setup**, the teams and projects you pick from are the ones your server’s sign-in sees.

On your server, a factory can also hear from Linear or Jira as soon as an issue changes, instead of looking every 5 minutes. Save the source, open it again, and press **Show Address…** under **Events**. In Linear, add a webhook in **Settings › API › Webhooks** with that address and secret, for issues. In Jira, an administrator adds one in **System › WebHooks**. Piopio takes only events signed with that secret, and still looks every 5 minutes in case one is lost. This needs your server’s public address: with **Private only**, or a certificate no public authority signed, it only looks every 5 minutes, and the sheet says so.

## Decide when it asks

By default, a new factory starts in **Hands-off**: it writes its brief internally, makes the change, runs the checks and opens a pull request, then waits for you to merge. It still pauses before coding when something is unclear or sensitive, or on every job if you choose **Supervised** in **Setup**. It also waits at a note if [its line](#change-its-steps) has a step that asks:

1. **The brief.** Shown before coding in **Supervised**, or in **Hands-off** when the factory can’t vouch for it. It summarizes what will change and lists **Done when** in plain words; open **Technical details** to see the exact verification commands, what’s out of scope and the expected files. Approve it, edit it or decline it. No code changes before that.
2. **The pull request.** Shows what changed, the diff size, whether checks, CI and Review passed, and anything that needs attention (failed or unproved checks, Review remarks, what’s worth a closer look, existing tests changed, or whether the base moved). Open **Evidence and details** to inspect each requirement’s command, tests, output, Review notes and the full brief. Merge it, send it back with a note or close it.

When any factory has something waiting for you, **Home** shows a single grouped row under **Waiting on you** that opens **Factories** directly in **Review**, so pull requests never crowd your Home page. Opening **Factories** in the sidebar does the same when something waits; otherwise it shows all your factories. Inside **Review**, each pull request starts with what changed and what was checked in plain words, with **Show code diff** and **Technical details, commands and full review** expandable right below, and **Merge (`⌘↩`)** moving straight to the next item.

**Merge** merges what you reviewed straight away, in **Review** and on the job’s page alike. **Update and Merge…**, for a pull request whose base moved, asks first: it brings the base in, runs the project’s **Setup** again (what it builds may have changed), runs Check again and merges only if it passes. **Decline…** asks too, wherever you find it: the job ends, and the factory won’t take that issue again unless you take it back from **Left out**.

Each job starts from the base branch as GitHub has it, so commits you haven’t pushed don’t end up in its pull request. If a check fails because of git itself rather than a command, Check waits a minute and runs once more before the job fails. **Cancel Job** and **Re-queue** close the job’s pull request if it’s still open: a job queued again opens its own.

A new test counts as proof when it fails without the change and passes with it, each time in a clean copy of the project. If yours has to be built before its tests run, put that command in **Setup**, under **Code** in the project’s settings. Without it, those tests can’t run in a clean copy and the job says they prove nothing.

A check that runs no test isn’t proof either, though the command ends well: the test was skipped, or its name matches none. The requirement stays unproved and the job says which it was. In Go, a skipped test only shows if the command has `-v`.

**Worth a closer look** appears when the change does one of these, with its files:

- Changes what runs on GitHub, what agents are told (such as `AGENTS.md`), or a database’s migrations.
- May hold a key, such as an `.env` or `.pem` file.
- Adds a dependency. A new version of one you had doesn’t count.
- Touches a folder or file you chose.
- Is a lot to read at once: more than 400 lines, without lock files or generated code.

Press **Show These Files** to read only those. It doesn’t stop the job, and a change without it still deserves a read. To add your own folders or change the number of lines, open the factory’s **Setup**, expand **Advanced** and find **Worth a closer look**.

If the pull request’s checks fail on GitHub, the factory runs them again once. If they fail again, the job goes back to be fixed.

An issue written by someone outside the repository waits too, before any model reads it, until you accept it. In Linear, that’s anyone who isn’t a member of your workspace: a guest, or a customer whose request became an issue. In Jira, it’s anyone without an Atlassian account, and everyone in a service project.

## Take on something bigger

Some items are too big for one pull request, such as “Sign-up and sign-in”. The factory then writes a plan instead of a brief: an **initiative**, with two to eight jobs and what each waits for. You decide:

- **Approve** starts the jobs that wait for nothing, as many at once as the factory allows.
- **Edit…** changes the plan first: its jobs, their order or what it must do.
- **Make It One Job** asks for a single brief for all of it.
- **Decline** drops it.

Each job is like any other, with its own brief, evidence and pull request, and asks you for both. One that waits for others starts when those are merged, and its brief is written then, on the code they left. The plan says the most it can spend: each job’s limit, added up. The day’s limit still applies.

**Line** shows the initiative as one row, with its jobs under it and what each waits for.

If one of its jobs is cancelled, declined or fails, the jobs that need it wait and the rest go on. Choose **Do It Again**, **Go On Without It** or **Stop the Initiative**.

When every job is merged, Piopio checks the whole on your main branch: what the plan said it must do, the project’s own check and [your scenarios](#keep-checks-the-agents-dont-see). It ends only when that passes. If something fails, its page shows what. **Add a Job to Fix It** has the factory find why, and **Check Again** is for when you fixed it yourself.

Stopping an initiative cancels the jobs under way. What’s merged stays merged.

If it came from a GitHub issue, that issue stays open when the initiative ends. Close it yourself.

Trials don’t split work into jobs.

## Keep checks the agents don't see

The agent that writes the code also writes its test, so it could make a change that only passes that test. A **scenario** is a check of yours that it never sees.

1. On **Setup**, expand **Advanced** and under **The check, on the base**, press **New Scenario…**.
2. Write what happens and what should happen, such as “Someone buys three things that add up to 50 €” and “Shipping is free from 50 €”.
3. Press **Write It**. A model reads the project and writes the command that checks it, and Piopio runs it on the project as it is now. Read what it saw. You can change the command, or write your own.
4. Leave **Critical** on if a failure should send the job back, then press **Save**.

A scenario that fails today is fine when it describes something you’re about to ask for.

Every job runs all of them, in a copy of its own. When a critical one fails, the job goes back, and the agent is told only what you wrote under **What should happen** and what was seen. The job’s page shows you those words. One that isn’t critical is only shown to you, with the rest of the evidence, before you merge.

Scenarios are kept in Piopio, never in the repository. If the factory [moves to your server](#move-it-to-your-server), they go with it.

## Tell Review what you look for

Most factories have a **Review** step, where another agent reads the change. Your rules tell it what matters to you, such as “Prices are written with money(), never by hand”.

1. On **Setup**, expand **Advanced** and under **Your rules for Review**, press **New Rule…**.
2. Write it in one line.
3. Turn on **Send the job back** if a change that breaks it should be fixed before you see it. Leave it off to be told before you merge.
4. Press **Save**.

Review checks each job against every rule. The job’s page shows the ones it breaks, with the file and the line, and how many hold. In Setup, each rule says in how many jobs it caught something. Press one to change or delete it.

Your rules are for every factory of the project. They’re kept in Piopio, not in the repository, so a job can’t change them. If the repository has a `REVIEW.md`, Review reads the rules it lists too, but those only tell you.

## See how it's going

Inside a factory, everything lives in one stream with no tabs:

- **Waiting on you** is always at the top, with cards for pull requests ready to merge, briefs, questions (with one-click proposed answers when available, or your own words) and anything else that needs your answer.
- **Working now** and **Next** show running jobs and the queue in compact grey lines.
- **Done** shows recent finished jobs and a link to **see why** issues were left out (which opens Intake).
- The bottom field only adds new work to the queue.
- Click the summary in the header (or **History** in the inspector) to open History, and press the right-side inspector button to change settings.

**Factories** in the sidebar adapts to what needs you:

- With no factories yet, it opens straight into the one-sentence creator.
- With items waiting on you, it opens the review deck across all your factories: pull requests and questions on the left, the summary, anything to look at first and the diff inline on the right, with **Merge (`⌘↩`)** advancing to the next one.
- With nothing waiting on you (or when you press **All Factories**), it shows a calm overview of what’s running now, your factories, jobs that failed in the last day, and recent merges. A failed job leaves the list once you re-queue it. If something new arrives while you’re looking at the overview, the screen doesn’t move under your cursor: a **1 new waiting · Review** button appears at the top and opens it.

A factory that's on also has a row in its project, in the sidebar, marked with a package. It says how many jobs are being worked on, and its yellow number how many wait for you. Press it to open the factory’s stream.

## Choose Hands-off or Supervised

New factories start in **Hands-off**: the factory approves its own brief and only asks you before merging. It still pauses before coding when:

- something critical has no command that proves it, or no test will show the bug
- it doesn't say which files it will change, or it will change CI, stored data, agents’ instructions, a file that may hold a key, or one of the paths you set under **Worth a closer look**
- it needs an answer, or the work is too big for one job
- someone outside the repository wrote it

Nothing merges without you. If you want to review and approve the brief before every job writes code, open **Setup**, choose **Supervised** under **When it asks you**, and press **Save**. Jobs that had already started go on as they were.

## Let it merge on its own

With **Lights out**, a factory merges its pull requests without asking you. GitHub shows those merges as yours. In **Setup**, under **When it asks you**, the option says what's still missing:

- its last 10 merges are done and none was reverted
- GitHub requires at least one check on the main branch. **Open GitHub** takes you to where it's set
- you trust the project

When nothing is missing, choose **Lights out**, read what it will do and press **Turn On**. It's for new jobs: the ones that had already started still ask you. On a Mac it also turns on **Keep this Mac awake while jobs run**.

It still asks you before a merge when something isn't clearly fine, and the job's page says why under **Why it didn't merge on its own**:

- something critical isn't proved, or a check didn't pass, in Piopio or on GitHub
- GitHub wants someone to review it first
- Review found something, even something small, or one of your rules is broken
- it changes CI, stored data, agents’ instructions, a file that may hold a key, one of your paths or tests that were already there, adds a dependency, or is a lot to read at once
- someone outside wrote the issue, the issue changed since the job started, or someone commented on the pull request
- you sent the job back before
- the day's budget is spent

If the main branch moves, it brings the change up to date and checks it again, one job at a time. If the main branch is failing, it waits.

You don't get a notification for each merge. **Line** and **History** say which were **Merged on its own**.

If one of its merges is reverted within a week, or you mark it as reverted, the whole factory goes back to **Hands-off** and Piopio tells you. You can turn Lights out on again after 10 more merges. To turn it off yourself, choose **Hands-off** or **Supervised** and press **Save**; that also stops the jobs under way from merging on their own.

## See how it did

**History** starts with the last 4 weeks beside the 4 before: how many jobs shipped, your time and the cost for each one, how many were right first time, and how many were reverted. Right first time means that nothing sent the job back, neither a step, CI nor you. Below it says why jobs went back, and what didn’t ship and what that cost.

A job says **Reverted** when its merge is undone on GitHub within a week, with GitHub's **Revert** button or `git revert`. If you undid it another way, right-click the job and choose **Mark as Reverted**.

## Read a job's conversations

Each step that uses a model has a conversation of its own. They aren't listed in the sidebar, so your own conversations stay easy to find. To read one:

1. Open the factory and choose a job. Finished ones are at the end of **Line** and in **History**.
2. Press **Conversation** beside the step. If a step had several, press **Conversations** and pick one by its time.

The path at the top of the conversation takes you back to the job or the factory.

If a step finds something wrong with the job itself, such as a check that can’t pass, **Home** says so in red. **Open Job** takes you to the job. The notice goes when you dismiss it, or when the job is merged, declined or cancelled.

## Let it learn from what you correct

Once a night, a factory looks back at what you put right in its jobs: what you changed in a brief, what you said when you sent a job back, your own comments on its pull requests, and any merge that was reverted. It learns only from you, not from what others write.

When it finds something worth keeping, **Line** shows a card under **Needs you**, and Home has a row that opens it. Each suggestion says which jobs it comes from. It can be:

- a [rule for Review](#tell-review-what-you-look-for)
- a lesson about the project, for its `AGENTS.md`. Jobs read it once you commit it and push it
- something to add to what a step is told
- a [scenario](#keep-checks-the-agents-dont-see) that would have caught a merge you reverted
- a permanent test, as a new item in the queue, when you corrected the same thing in three jobs or more

Press **Save** or **Add to Queue** to keep one, **Edit…** to change it first, or **Dismiss** so it isn’t suggested again. Nothing changes until you do.

A night with nothing new costs nothing. Otherwise it spends 10 cents at most, which count in the day’s budget. It doesn’t send a notification.

## Move it to your server

On [your own server](server.md) a factory takes issues and works with your Mac closed. It can’t go to Cloudflare. In **Settings › Cloud**, your server says **Ready for factories**, or what it needs.

1. Open the factory, then **Setup**. Beside **This Mac, while it’s awake**, press **Move…**.
2. Read what goes, and solve what’s missing there: signing your server in to GitHub, connecting it to Linear or Atlassian if the factory takes their issues, trusting the project, or another model for a step whose own is only on your Mac. A factory that takes what your automations find can’t move: those run on your Mac.
3. If jobs are under way, wait for them to finish or cancel them. While it waits, the factory takes nothing new. An [initiative](#take-on-something-bigger) counts until it ends, with all its jobs.
4. Press **Move to Your Server**.

Your server gets the project and runs its check first. If the check can’t work there, because it needs Xcode for example, the factory stays on your Mac and says why. Until your server has taken over, **Don’t Move** leaves everything as it was.

From then on you use the same page. What waits for you is on **Home** when you open your Mac. A factory never runs in both places.

To return it, press **Bring Back to This Mac…** in the same place. Its jobs and their conversations come with it.

**If your server doesn’t answer,** the page says since when and shows how the factory was. It may still be working, so your Mac doesn’t start it. If the server is gone for good, press **Start Again on This Mac…**. You lose the jobs that were under way there, and the issues that match wait for you to pick them.

## Change its steps

A factory’s line is yours to shape. Open **Setup**, expand **Advanced**, and press **Edit the Line…**.

- **Move** a step by dragging it, or with **Move Up** and **Move Down** in its **…** menu.
- **Add a Step** offers Triage, Research, Design, Implement, Check and Review. Each starts with instructions you can change.
- **Edit…**, in a step’s menu, has its name and what it’s told.
- **Remove**, in the same menu, takes a step out.

Some things stay, so nothing changes before you approve the brief and nothing ships unchecked. The line has one Specify, before the first change, and ends with Ship. After the last Implement there’s a Check and a Review. If a line breaks a rule, the editor says why under the step, and **Save** waits until it’s solved.

**Research** and **Design** don’t touch the code. Each writes a note that the steps after it read. With **Ask me before going on**, the job waits until you approve the note, edit it or send it back. Design asks unless you turn that off; Research doesn’t unless you turn it on. You answer on **Home** or on the factory’s page.

**Reproduce**, the step that writes a failing test first, is only in lines that come from Bug fixer. If you remove it, the steps written to work with it go back to general instructions, unless you had edited them.

Piopio’s own lines never change: saving makes a copy of yours. If other factories use that copy, you choose which ones get the new line. Jobs under way finish with the line they started on.

## When it stops or waits by itself

**It stops** when three jobs in a row fail at the same step with the same error, since the next one would fail too. **Home** tells you once, and the factory’s page has the error and the jobs. Work under way finishes and nothing new starts. Solve it and press **Resume**.

**It goes on hold**, and goes on by itself, in three cases. The factory’s page says which:

- **Your main branch is failing on GitHub.** No job starts and none can be merged until it passes. Jobs under way go on. To start one that fixes it, press **Start Anyway**: jobs start and can be merged until the branch passes again.
- **Today’s budget is spent.** Jobs wait where they are until midnight. To go on now, press **Change Limit…** and raise it.
- **Your plan reached its limit**, or an account ran out of credits. Jobs wait where they are. The page says when the plan resets, if its provider does. To go on now, press **Use Another Model…** and pick one for that step.

## When two jobs change the same files

Both jobs say so, for example **Also changed by #415 Dark receipts**, with the files and a link to the other job. Nothing stops. Whichever you merge second has to be updated with the first one’s changes and checked again, which **Update and Merge…** does.

## Stop it

**Stop the Line** stops new jobs, the work under way and anything on its way to GitHub. What was done is kept, and **Resume** goes on from there.

To put factories away altogether, turn off **Factories** in **Settings › General**. If one is on your server, bring it back first. Every line stops, with the work under way, and they leave the sidebar and Home. Your factories, their jobs and their pull requests are kept. When you turn it on again, the lines that were on go on by themselves.
