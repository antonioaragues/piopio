# Updates and What's New

`Options.html` (published as an artifact, https://claude.ai/artifact/F9iL41rfXQoishM9sFhxs8) holds three options,
2026-12-12, for two problems with 0.1.0: acting on an update needs Settings, and What's New is a bare Markdown window.

- **A · Quiet:** the sidebar footer says "Piopio 0.2 is ready" with Restart now; What's New is a page in the content
  card with a headline, three highlights that link to the feature, and the small print.
- **B · Friendly:** Home's chick says it in a bubble; after the restart, "New in 0.2" cards sit under the box.
- **C · A moment:** a yolk "Update" chip by the compose button with a preview; after the restart, a tour sheet with a
  drawing per highlight and every version on the left.

All three: Restart now calls Sparkle's install-on-quit block at once, Settings keeps only the switches, and
CHANGELOG.md gains a headline, a lead and up to three highlights per version.

**Round 2, 2026-12-12.** The user chose C's yellow Update chip and preview, asked for a way from the preview to every
change in the version, and A's "What's new in 0.2" sidebar row after the restart, with more visual content and a clear
way to close it. `Design.html` (artifact https://claude.ai/artifact/KgZuUmng3CLgXRTPP4V5Ga) draws the whole flow:

1. Chip and preview (drawings, highlights, **Restart to update** · **See every change**, Skip); waiting for running work.
2. See every change opens the What's New page for the downloaded version, with a "not installed yet" strip; Close, Esc
   or going to another page closes it, and the chip opens it again.
3. After the restart: the page opens once, with a sidebar row; hero highlight with a big drawing, two tiles, then
   Improvements and Fixes, each drawing on its own soft colour field.
4. Closing: ✕ on the row, Done in the toolbar, or by itself 3 days after the update.
5. About Piopio (the user's idea, replacing a Help item and a version picker): icon, version and a live update status
   (up to date, checking, ready with Restart to update, couldn't check) on the left; every version newest first on
   the right, with small drawings and "Open the page" for versions that have pictures. Settings › General's What's New
   and ⌘K "What's new" open it too.

**Since 2026-12-22** the sidebar row sits at the foot, over your name, with its ✕ always in view (docs/spec/18 §25).

**The user approved round 2 with About Piopio as ⑤ (2026-12-12); built, see IMPLEMENTATION.md.**
