# Channels: connecting one and talking through it

The design for [spec 63](../../spec/63-channels.md). Of 2026-12-26: the user approved the journey and asked
for connecting to be as simple as possible, which is what step 2 shows now. Connecting by hand, what a contact can
hear, and signing out were added on 2026-12-27 and approved the same day. Built: Slack in private messages, and
questions and approvals with buttons on Telegram and Slack. Slack's channels came on 2026-12-27. Discord and Teams aren't built.
Open [Channels.html](Channels.html) in a browser: a working mockup, light and dark, with invented data. Slack is drawn
from memory, only to show where things land.

1. **Start.** You ask for it in the agent's chat, or open **Reach it on** in its details (a new row).
2. **Connect.** At most one thing to paste, and the agent writes to you when it's ready. Slack: paste a line there and
   bring back a code; the next agent is one click. Telegram: one key and Start; the next is one tap. Discord: one key
   and Add. Teams: sign in and Add. **Slack, by hand** is the way out: its app from a link, two keys and a code.
3. **Talk.** The same conversation in Slack and in Piopio; an answer goes back to where you wrote. After this Mac sleeps,
   what came in is answered once.
4. **Decide.** Questions as buttons. Allow and Deny only with **Approve from Slack** on, and only when everything fits.
5. **Your team.** Someone new writes, you say yes in Piopio, and what that person can't reach. What they can hear is the
   agent's shared memory, and the question links to it.
6. **In a channel.** The first mention asks you; answers go in a thread; what's yours comes to you in private.
7. **When it stops.** What happened and what to do, in the chat and in Setup; an answer that didn't arrive.

[Connected.html](Connected.html) (2026-12-27) is a second round, on two things the user missed when trying it: which
workspace you're about to connect to, and that Slack is connected. It shows how it was and three proposals. **Chosen the
same day, and built: the list of A and the sheet of C.** In Setup, green (tile, check and word, the green of "Allowed" in
Settings) says a channel answers, red that it stopped; connecting is a button, and undoing it is grey. In the sheet, the
workspace is always a list, even with only one, and the button names it.

[Places.html](Places.html) (2026-12-27) is what CN-2 adds to Setup: the channels it answers in, as rows under Slack (A) or
in a sheet (B), an app made before this that has to be updated, and the question with what the channel can hear and
can't use. **The user chose B the same day, and it's built,** with the question on the app's own card.

## Where it goes beyond the spec, or needs it to change

- **Reach it on** in the details isn't in §4.4, which only has Setup.
- **By hand** names Slack's buttons from memory and its documentation: to check on its site when it's built.
- **Channels it answers in** (Setup) came with CN-2: [Places.html](Places.html), B.
- **As built,** with small differences: the workspaces are offered as a list, and **Another workspace…** in it signs in
  to one more; **Signed in as…** shows for every agent while the sign-in is kept, so there's always a way out;
  **Stop Waiting** instead of "Cancel the request", since Slack keeps it; and the question about someone new uses the
  app's card, with **Shared memory** at its foot.
- The question about a channel shows its name, which needed two more permissions of Slack's (§9.1): an app made before
  has to be updated once.
