# Connectors · Connecting in two clicks

Mac app, Settings › Connectors, 2026-12-28. Companion to [spec 12](../../spec/12-connectors.md).

> **Chosen by the user on 2026-12-28; built.** [Connect.html](Connect.html), a working mockup in light and dark,
> shows today's page beside the proposal, and the clicks each journey takes inside Piopio.

Once one app was connected, the others left the page for an Add connector sheet (a catalog with six categories and a
search, for seven apps), and each one opened a step with its permissions table before signing in, set to the defaults
it said could be changed later. GitHub, signed in for Build, needed **Turn On…** and that step again for
conversations and agents.

- **One page.** Connected accounts, then **Available**: every app not connected yet, each with its own **Connect**.
  With nothing connected, the page is the same list. No catalog sheet: an app that isn't listed is an MCP server,
  linked at the bottom (Tools opens on adding one).
- **Connect signs in at once** with the safe defaults (`packages/engine/src/connectors/permissions.ts`). The row
  follows the sign-in (Open again, Cancel), and a failure stays on it with the reason and Try Again.
- **Connected, then a line.** The account moves up, highlighted, with what it may do and **Customize**, which opens
  its page. Done, or leaving the page, dismisses it.
- **Google one at a time.** After Calendar, Gmail or Drive, the line offers the next one not connected, with the same
  Google account. One at a time, so Google's consent page asks for one thing.
- **GitHub, one sign-in.** It's connected once its tools are; signed in for Build alone, it's still available, and
  says so. Connect with gh (or a token) signed in turns the tools on at once; without one it opens GitHub's page on
  its device sign-in, and the tools come on when it's done. The switch and the permissions are on that page.
- Apps this build can't sign in to offer **Developer setup…** on their row; a ready one with its own client keeps it
  in the row's menu. Coming-soon apps (Slack, Datadog) are no longer shown.

The factory's tracker sign-in still uses the connect step, in its own sheet.

## Connecting from the conversation

> **Chosen by the user on 2026-12-28 (option A, the Tools block only); built.** [FromChat.html](FromChat.html) shows
> the Tools block beside a conversation and a notice above the message box. The notice (a small `offer_app` tool the
> model calls when it needs an app that isn't connected, then Connect and Ask Again above the box) wasn't chosen yet.

- The Tools block's last row is **Connect an app…**: a + where the other rows have their glyph, the same height, in
  fg2, so it reads as one more of the list. For this chat only and Settings… stay apart, under a hairline. (Option B,
  a + beside the block's title, wasn't chosen: folded, it hides with the list, and a + alone doesn't say what it adds.)
- It opens a popover with the apps not connected yet, each with Connect: the same sign-in as Connectors, with the
  safe defaults. The row follows the sign-in; with the popover closed, the + row says it's waiting, with Cancel.
  GitHub without a sign-in, and apps this build can't sign in to, link to Settings instead.
- Once signed in, the app comes into the list, on, highlighted for a moment. With no tools at all, the block's
  **None · Connect…** opens the same popover instead of Settings.
