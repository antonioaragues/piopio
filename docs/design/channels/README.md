# Channels: connecting one and talking through it

The design for [spec 63](../../spec/63-channels.md). Of 2026-12-26: the user approved the journey and asked
for connecting to be as simple as possible, which is what step 2 shows now. Nothing is built.
Open [Channels.html](Channels.html) in a browser: a working mockup, light and dark, with invented data. Slack is drawn
from memory, only to show where things land.

1. **Start.** You ask for it in the agent's chat, or open **Reach it on** in its details (a new row).
2. **Connect.** At most one thing to paste, and the agent writes to you when it's ready. Slack: paste a line there and
   bring back a code; the next agent is one click. Telegram: one key and Start; the next is one tap. Discord: one key
   and Add. Teams: sign in and Add.
3. **Talk.** The same conversation in Slack and in Piopio; an answer goes back to where you wrote. After this Mac sleeps,
   what came in is answered once.
4. **Decide.** Questions as buttons. Allow and Deny only with **Approve from Slack** on, and only when everything fits.
5. **Your team.** Someone new writes, you say yes in Piopio, and what that person can't reach.
6. **In a channel.** The first mention asks you; answers go in a thread; what's yours comes to you in private.
7. **When it stops.** What happened and what to do, in the chat and in Setup; an answer that didn't arrive.

## Where it goes beyond the spec, or needs it to change

- **Reach it on** in the details isn't in §4.4, which only has Setup.
- **By hand** (§4.5), for when the short way fails, isn't drawn.
- The question about a channel shows its name and the person's (§9), and §5.1's scopes may not give either: to check
  in CN-1, before the manifest is fixed. Without them it would show ids.
