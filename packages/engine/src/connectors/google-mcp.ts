/**
 * Gmail and Google Drive through Google's own MCP servers (docs/spec/12 C2, research/connectors-google-slack-2026-12):
 * from 2027-02-01 Google expects external AI agents to reach Workspace data this way, and REST callers drop to its
 * lowest quota. Google registers no clients on the spot, so they sign in with Piopio's own OAuth client, which Google
 * requires to be marked "for an AI-powered agent": a client of its own, which Google Calendar shares (setup.md §7.7).
 *
 * The endpoint is `/mcp/v1`, with MCP's form elicitation: Google asks the user before an AI tool reads mail or files
 * owned outside the account, or shares something, and Piopio puts the question on the conversation's approval card
 * (docs/spec/12 §3). `/mcp/v1self`, without it, leaves such mail out of searches without saying so, and refuses such
 * calendar events. Piopio still asks before changes itself, by each tool's kind, as for any MCP app.
 */
import { CALENDAR_MCP } from "./google-calendar.js";
import type { McpConnector } from "./types.js";

const GOOGLE: NonNullable<McpConnector["mcp"]["client"]> = {
	authServer: "https://accounts.google.com/.well-known/openid-configuration",
	// A desktop client still sends its (non-confidential) secret at the token step.
	needsSecret: true,
	userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
};

/** OpenID Connect, so the account shows its email. */
const WHO = "openid email";

/**
 * Google Calendar for your cloud's agents (docs/spec/30 §4.1, K4): on the Mac Calendar is an API connector (REST, with
 * Piopio's own tools), but in the Worker an app is an MCP server, so the cloud connects to Calendar's own MCP server,
 * with the same Google client and the same scopes.
 */
export const googleCalendarForCloud: McpConnector = {
	kind: "mcp",
	id: "google-calendar",
	name: "Google Calendar",
	category: "calendar",
	description: "Your Google Calendar: see your events, and add or change them when you allow it.",
	setupHelp: "Google Calendar signs in with Piopio's Google agent client. Until it ships in the app, add yours in Developer setup.",
	mcp: {
		url: CALENDAR_MCP,
		client: GOOGLE,
		scope: `${WHO} https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events`,
		prefix: "calendar",
		labels: { read: "See events", write: "Add and change events", send: "Invite people", destructive: "Delete events" },
		prompt: "Use calendar_* tools for the user's Google Calendar.",
	},
};

export const gmail: McpConnector = {
	kind: "mcp",
	id: "gmail",
	name: "Gmail",
	category: "email",
	description: "Your Gmail: search and read mail, write drafts, label and file messages, and send when you allow it.",
	setupHelp: "Gmail signs in with Piopio's Google agent client. Until it ships in the app, add yours in Developer setup.",
	mcp: {
		url: "https://gmailmcp.googleapis.com/mcp/v1",
		client: GOOGLE,
		scope: `${WHO} https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.modify`,
		prefix: "gmail",
		labels: { read: "Search and read mail", write: "Write drafts, label and file mail", send: "Send, reply and forward", destructive: "Trash mail" },
		prompt: "Use gmail_* tools for the user's Gmail: search_threads to find mail, get_thread or get_message to read it, create_draft to write. Sending, replying and forwarding go out under the user's name.",
		core: ["search_threads", "get_thread", "get_message", "list_labels", "list_drafts", "get_draft", "create_draft", "update_draft", "send_message", "reply", "forward", "label_thread"],
		// Their names don't say it: these send mail as the user. create_filter needs a settings scope Piopio doesn't ask for.
		access: { send_message: "send", reply: "send", forward: "send" },
	},
};

export const googleDrive: McpConnector = {
	kind: "mcp",
	id: "google-drive",
	name: "Google Drive",
	category: "files",
	description: "Your Google Drive: find and read files and Docs, create and update them, and share when you allow it.",
	setupHelp: "Google Drive signs in with Piopio's Google agent client. Until it ships in the app, add yours in Developer setup.",
	mcp: {
		url: "https://drivemcp.googleapis.com/mcp/v1",
		client: GOOGLE,
		scope: `${WHO} https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file`,
		prefix: "gdrive",
		labels: { read: "Find and read files", write: "Create, change and share files", send: "Ask owners for access", destructive: "Move files to the trash" },
		prompt: "Use gdrive_* tools for the user's Google Drive: search_files or list_recent_files to find a file, read_file_content to read it, create_file or update_file to write.",
		core: ["search_files", "list_recent_files", "get_file_metadata", "read_file_content", "download_file_content", "create_file", "update_file", "copy_file", "share_file"],
		// download_file_content reads; request_access sends the owner a request in the user's name.
		access: { download_file_content: "read", request_access: "send" },
	},
};
