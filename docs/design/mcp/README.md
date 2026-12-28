# Tools · Adding an MCP server without the wait

Mac app, Settings › Tools, 2026-12-28. Companion to [spec 45](../../spec/45-settings-architecture.md).

> **Chosen by the user on 2026-12-28; built.** [AddServer.html](AddServer.html), a working mockup in light and dark,
> shows today's sheet, list and popular servers beside the proposal.

**Add server** waited for the server to start. With `npx -y`, the first start downloads the package, so the button
could stay off for seconds, up to the 45-second probe limit (`packages/engine/src/mcp-probe.ts`).

- **Add doesn't wait.** It works as soon as there's a command; the name comes from the command (the field's
  placeholder) unless you type one. The start goes on in the sheet; after two seconds a line says the first start can
  be slow and that you needn't wait. A start that failed still turns the button into **Add anyway**.
- **The list says when it's ready.** The new server's row comes in highlighted, starting (with a spinner), then shows
  its tools, or why it didn't start with the dot that means it needs you. Every row without a status yet shows the
  spinner, since the list starts them all in the background.
- **Popular servers in one click.** On an empty Tools page, **Add** adds context7 as the sheet would with nothing
  changed: for all projects, in Build sessions, not in conversations. filesystem keeps **Add…**, since its folders are
  chosen in the sheet and a server's page can't change them later. As before, the popular servers show only while
  you have none.
- **Conversations stay off by default.** There, a server's tools run without asking, so the switch is yours to turn
  on; its line now says to do it only for servers you trust. The report that asked for this
  (`ux-ui-report`, 2026-12-28) proposed turning it on by default; it wasn't followed.
