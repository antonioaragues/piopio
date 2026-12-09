# Connectors C2: what Google and Slack require (2026-12-10)

Checked while planning wave 2's C2 (Gmail, Google Drive, Slack; launch plan §4). Sources are linked at the end. Google's
pages were read directly. Slack's rules come from its developer FAQ plus third-party guides. Points that couldn't be
confirmed say so.

## Google: agents are expected to go through Google's MCP servers

**February 1, 2027.** Google's Workspace AI Tools Addendum takes effect. Drive release notes, 2026-11-24: "external AI
agents or similar access tools that obtain data from Google Workspace APIs must use Google Workspace MCP servers or
the Google Workspace command-line interface". The quota page states the consequence: external agents that call the
REST APIs directly "are limited to Standard Tier quotas, regardless of the tier selected". So REST still works, at the
lowest quota. Projects used only inside their own Workspace organization are exempt ("internal agentic use").

- **Piopio is "external".** It's a desktop app, other people sign in to it, and its agents read Calendar through REST
  (C1's `google-calendar` connector). No page says this case outright, but it fits the definition.
- **The MCP servers are generally available:** Gmail, Calendar, Drive, Docs, Sheets, Slides, Chat and Tasks. Drive
  became GA on 2026-11-24.
- **An "agentic" OAuth client is required** for the MCP servers, and only for them: "Use this client for an AI-powered
  agent" in Google Auth Platform › Clients. Since 2026-11-11 the servers reject clients that aren't marked. Clients not
  marked by 2026-11-12 stay unmarked, so Piopio would need a **new client** for this. REST callers aren't affected.
- **Gmail's scopes stay restricted** through the MCP server (`gmail.readonly`, `gmail.compose`, `gmail.modify`). Google
  "might require verification, such as in the form of an audit". **Not confirmed:** whether a public multi-user client
  needs CASA for Gmail over MCP. The Addendum itself wasn't read. It also limits "storing certain data derived from
  Google Workspace APIs for extended periods of time", which matters for memory and the Library's cached sources.

## Drive without the MCP server: `drive.file`

`drive.file` is non-sensitive (basic verification only). It reaches only the files the user picks with Google's
Picker, or that the app created. Google has a **desktop Picker** flow. For desktop apps, `drive.file` "can't be
combined with any other scope". So it needs its own sign-in, separate from Calendar's.

It's useful for "attach this Drive file" and "save this to Drive". It can't search the user's Drive. Searching needs
`drive.readonly` (restricted) or the Drive MCP server, which brings the agentic-client and Addendum questions above.

## Slack: a registered, published app

Slack's hosted MCP server (`mcp.slack.com/mcp`, Streamable HTTP) has these rules:
- It needs a **registered Slack app**, and only Marketplace-published apps or apps internal to the workspace can use it.
- Sign-in is **confidential OAuth with the app's client ID and secret**. Some guides mention PKCE for desktop.
- It has **no dynamic client registration**, so it can't work the way C3's Linear or Notion do.
- **Workspace admins** approve MCP clients.

For other people's workspaces, Piopio would need its own Slack app, listed in the Slack Marketplace, and a client
secret shipped in the app or kept on a server. The launch plan's §3 already keeps Slack (as a channel) out until after
the launch.

## What this means for wave 2

| Connector | Path | Needs | Verdict |
|---|---|---|---|
| Google Calendar (C1, built) | REST today | Nothing new before 2027-02-01. After that, Standard Tier quotas, or move to the Calendar MCP server | Works. Decide before February: stay on REST at Standard Tier, or move to MCP with a new agentic client |
| Gmail | Gmail MCP server, or REST | Restricted scopes either way, plus Google's verification and possibly an audit | The user's decision: launch with it, or after |
| Google Drive | `drive.file` + desktop Picker, or the Drive MCP server | Picker: its own sign-in and a non-sensitive scope. MCP: an agentic client | `drive.file` can ship now for pick-and-save. Searching Drive goes with the MCP decision |
| Slack | Slack's MCP server | A published Slack Marketplace app with a secret | After the launch, consistent with §3 |

## Sources

- [Google Drive API release notes](https://developers.google.com/workspace/drive/release-notes)
- [Configure the Google Drive MCP server](https://developers.google.com/workspace/drive/api/guides/configure-mcp-server)
- [Workspace quota usage tiers](https://developers.google.com/workspace/guides/quota-usage-tiers)
- [Configure Google Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers)
- [Configure the Gmail MCP server](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server)
- [Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Google Picker for desktop apps](https://developers.google.com/workspace/drive/picker/guides/overview-desktop)
- [Slack developer FAQ](https://docs.slack.dev/faq/)
- [Slack MCP server guide (MCP Manager)](https://docs.mcpmanager.ai/mcp-server-guides/slack)
