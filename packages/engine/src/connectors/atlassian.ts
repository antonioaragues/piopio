/**
 * Jira and Confluence (docs/spec/12 C3) through Atlassian's own MCP server: OAuth with dynamic client registration, like
 * Linear. One sign-in covers the Atlassian sites the user picks on the consent page.
 *
 * It's the second version of that server, since 2026-12-28: the first starts giving this one's tools on 2027-03-01, and
 * its sign-ins don't carry over. `tools=all` lists every tool as itself, where otherwise most are behind a
 * `discover` and an `execute` that would hide from Piopio what each call does; the ones outside `core` wait for tool search.
 */
import { identifyWith } from "./mcp-remote.js";
import type { McpConnector } from "./types.js";

/** Reading, searching and changing, in Jira and Confluence. Not deleting, managing, or Atlassian's other apps, which the server offers too. */
const SCOPES = ["read:me", "read:account", "offline_access", "email", ...["jira", "confluence"].flatMap((app) => ["read", "write", "search"].map((does) => `${does}:${app}:agent-interface`))];

export const atlassian: McpConnector = {
	kind: "mcp",
	id: "atlassian",
	name: "Jira & Confluence",
	category: "work",
	description: "Find, create and update Jira issues and Confluence pages.",
	setupHelp: "Atlassian signs in through its own server; nothing to set up.",
	mcp: {
		url: "https://mcp.atlassian.com/v2/mcp?tools=all",
		refusesFrom: ["https://mcp.atlassian.com/v1/mcp"],
		scope: SCOPES.join(" "),
		prefix: "atlassian",
		labels: { read: "Search and read issues and pages", write: "Create and change issues, pages and comments", destructive: "Delete" },
		prompt:
			"Use atlassian_* tools for the user's Jira issues and Confluence pages. Most need the site's cloudId: get it from atlassian_getAccessibleAtlassianResources first.",
		core: [
			"getAccessibleAtlassianResources",
			"atlassianUserInfo",
			"searchJiraIssuesUsingJql",
			"getJiraIssue",
			"createJiraIssue",
			"editJiraIssue",
			"transitionJiraIssue",
			"addOrEditJiraIssueComment",
			"searchConfluence",
			"getConfluenceContent",
		],
		identify: identifyWith("atlassianUserInfo"),
	},
};
