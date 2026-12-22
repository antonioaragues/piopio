/**
 * Connected apps for agents in your cloud (docs/spec/30 §4.1, K4): a remote MCP server's tools as a pi-durable
 * extension, called with pi-mcp over Streamable HTTP (plain `fetch`, so it runs in workerd), signed with OAuth tokens a
 * store keeps and pi-mcp refreshes. What each tool does (read, write, send, destructive) is judged here, the one place
 * the Mac and the Worker both read (`accessOf`): writes, sends and deletes ask through the agent's own approvals
 * (`approvalRules`), reads run.
 */
import { McpClient, StreamableHttpTransport, limitMcpContent, normalizeMcpInputSchema, toLlmContent, type Tool } from "@earendil-works/pi-mcp";
import { createMcpAuthProvider, type McpOAuthServerStore, type McpOAuthSettings, type McpOAuthState } from "@earendil-works/pi-mcp/oauth";
import { defineExtension, defineTool, section, type Extension } from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import { gmailWords, isGmailMail, type CallWords } from "./call-words.js";
import { DELETES } from "./safety.js";

export type AppToolAccess = "read" | "write" | "send" | "destructive";

const DELETE_VERBS = /^(delete|remove|archive|retire|destroy|purge|trash|merge)$/;
const CHANGES = /^(create|save|update|add|set|mark|share|unshare|restore|resolve|submit|prepare|upload|assign|move|edit|post|send|comment|link|unlink|close|reopen)$/;
const READS = /^(list|get|search|find|read|fetch|query|show|view|lookup|whoami|extract|describe|count)$/;

/**
 * What a server's tool does: what the app says, then a clear verb in its name, then the server's hints, unsure meaning
 * it changes things. Names come before hints because servers mark upserts destructive (Linear's save_issue creates or
 * updates an issue, and is marked destructive because it can overwrite).
 */
export function accessOf(tool: Pick<Tool, "name" | "annotations">, overrides?: Record<string, AppToolAccess>): AppToolAccess {
	const set = overrides?.[tool.name];
	if (set) return set;
	// The first word: list_issues, notion-search (after the app's own prefix), getJiraIssue.
	const verb = (tool.name.match(/^[A-Za-z][a-z]*/)?.[0] ?? "").toLowerCase();
	if (DELETE_VERBS.test(verb)) return "destructive";
	if (tool.annotations?.readOnlyHint === true) return "read";
	if (CHANGES.test(verb)) return "write";
	if (tool.annotations?.destructiveHint === true) return "destructive";
	if (READS.test(verb)) return "read";
	return "write";
}

/** One connected app in the cloud: where its server is, how it signs in again, and the tools it had when connected. */
export type RemoteConnector = {
	/** `<connector>:<account>` */
	id: string;
	connector: string;
	name: string;
	account: string;
	url: string;
	/** Prefix of its tools' names ("linear" → linear_list_issues). */
	prefix: string;
	/** pi-mcp's client settings, for refreshing (Piopio's own client at Google; registration elsewhere). */
	settings: { clientId?: string; clientSecret?: string; authServerMetadataUrl?: string; scope?: string; dcr?: boolean };
	tools: { name: string; description?: string; inputSchema?: unknown; access: AppToolAccess }[];
};

/** Where each app's OAuth state is kept (the Worker's registry), read and written as pi-mcp refreshes it. */
export type RemoteStateStore = { load(id: string): Promise<McpOAuthState | undefined>; save(id: string, state: McpOAuthState): Promise<void> };

/** A tool's name in conversations: the app's prefix, then its own name without the app's prefix, as the Mac names it. */
export function remoteToolName(c: Pick<RemoteConnector, "prefix">, tool: string): string {
	const local = tool.replace(new RegExp(`^${c.prefix}[-_]`, "i"), "");
	return `${c.prefix}_${local}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/** The agent's approval rules for these apps: every tool that writes, sends or deletes asks the owner first; one that deletes, every time. */
export function approvalRules(connectors: readonly RemoteConnector[]): string[] {
	return connectors.flatMap((c) => c.tools.filter((t) => t.access !== "read").map((t) => `${remoteToolName(c, t.name)}${t.access === "destructive" ? DELETES : ""}`));
}

function settingsOf(c: RemoteConnector): McpOAuthSettings {
	const scope = c.settings.scope ? { scope: c.settings.scope } : {};
	if (c.settings.clientId && c.settings.authServerMetadataUrl) return { ...scope, clientId: c.settings.clientId, ...(c.settings.clientSecret ? { clientSecret: c.settings.clientSecret } : {}), authServerMetadataUrl: new URL(c.settings.authServerMetadataUrl) };
	return { ...scope, clientRegistration: "dcr" };
}

/** pi-mcp's store over the cloud's, with a refresh lock for this object (one refresh at a time per app). */
class Store implements McpOAuthServerStore {
	private chain: Promise<unknown> = Promise.resolve();
	constructor(
		private readonly id: string,
		private readonly states: RemoteStateStore,
	) {}
	load() {
		return this.states.load(this.id);
	}
	save(state: McpOAuthState) {
		return this.states.save(this.id, state);
	}
	withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.chain.then(fn, fn);
		this.chain = run.catch(() => undefined);
		return run;
	}
}

/** One app's connection, opened on first use and again after it drops. */
class RemoteApp {
	private client?: Promise<McpClient>;
	private readonly store: Store;

	constructor(
		readonly c: RemoteConnector,
		states: RemoteStateStore,
		private readonly fetchImpl?: typeof fetch,
	) {
		this.store = new Store(c.id, states);
	}

	private connect(): Promise<McpClient> {
		this.client ??= (async () => {
			const client = new McpClient({ name: "Piopio", version: "1.0", requestTimeoutMs: 60_000 });
			const authProvider = createMcpAuthProvider({ serverUrl: this.c.url, store: this.store, settings: () => settingsOf(this.c), clientName: "Piopio", onChallenge: () => {} });
			client.onClose(() => (this.client = undefined));
			const fetchImpl = this.fetchImpl;
			await client.connect(new StreamableHttpTransport({ url: this.c.url, openGetStream: false, authProvider, ...(fetchImpl ? { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetchImpl(input, init) } : {}) } as never));
			return client;
		})();
		this.client.catch(() => (this.client = undefined));
		return this.client;
	}

	async call(tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
		let result;
		try {
			result = await (await this.connect()).callTool(tool, args);
		} catch (error) {
			const old = this.client;
			this.client = undefined;
			void old?.then((c) => c.close()).catch(() => undefined);
			const message = String((error as Error)?.message ?? error);
			if (/401|invalid_token|unauthori[sz]ed|authorization required/i.test(message)) return { text: `${this.c.name} needs the owner to connect it again for the cloud (Settings › Connectors on the Mac).`, isError: true };
			return { text: `${this.c.name} didn't answer: ${message}`, isError: true };
		}
		const content = await limitMcpContent(toLlmContent(result));
		const text = content.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim();
		return { text: text || (result.isError ? "The tool failed without saying why." : "Done."), isError: result.isError === true };
	}
}

/**
 * What these apps' calls would send, for the agent's approvals (docs/spec/59 WC1): Gmail's, a draft or the message being
 * answered read from the mailbox first. Nothing for other apps' tools, which show their arguments.
 */
export function remoteAppWords(connectors: readonly RemoteConnector[], states: RemoteStateStore, fetchImpl?: typeof fetch): (tool: string, args: Record<string, unknown>) => Promise<CallWords | undefined> {
	return async (name, args) => {
		for (const c of connectors.filter((x) => x.connector === "gmail")) {
			const tool = c.tools.find((t) => remoteToolName(c, t.name) === name);
			if (!tool || !isGmailMail(tool.name)) continue;
			const app = new RemoteApp(c, states, fetchImpl);
			return gmailWords(tool.name, args, c.account, (t, a) => app.call(t, a));
		}
		return undefined;
	};
}

/** Whether the event a call to Google Calendar's own server changes has guests, read from it. Throws when it can't tell. */
export function remoteEventGuests(connectors: readonly RemoteConnector[], states: RemoteStateStore, fetchImpl?: typeof fetch): (tool: string, args: Record<string, unknown>) => Promise<boolean> {
	return async (_tool, args) => {
		const [c, another] = connectors.filter((x) => x.connector === "google-calendar");
		if (!c || another || typeof args.eventId !== "string") throw new Error("Can't tell which event this changes.");
		const r = await new RemoteApp(c, states, fetchImpl).call("get_event", { ...(typeof args.calendarId === "string" ? { calendarId: args.calendarId } : {}), eventId: args.eventId });
		const event = r.isError ? undefined : (JSON.parse(r.text) as { id?: unknown; attendees?: unknown[] });
		if (!event?.id) throw new Error("Couldn't read the event.");
		return Boolean(event.attendees?.length);
	};
}

/** The extension with every connected app's tools, by the names `remoteToolName` gives them. */
export function remoteMcpExtension(connectors: readonly RemoteConnector[], states: RemoteStateStore, fetchImpl?: typeof fetch): Extension {
	const tools = connectors.flatMap((c) => {
		const app = new RemoteApp(c, states, fetchImpl);
		return c.tools.map((t) =>
			defineTool({
				name: remoteToolName(c, t.name),
				description: `${c.name} (${c.account}): ${t.description ?? t.name}`,
				parameters: normalizeMcpInputSchema((t.inputSchema ?? { type: "object", properties: {} }) as never) as unknown as TSchema,
				execute: async (args) => {
					const r = await app.call(t.name, (args ?? {}) as Record<string, unknown>);
					return { output: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}) };
				},
			}),
		);
	});
	const names = connectors.map((c) => `${c.name} (${c.account})`).join(", ");
	return defineExtension({
		name: "piopio-cloud-apps",
		tools,
		sections: connectors.length ? [section("cloud-apps", () => `Connected apps you can use here: ${names}. Reading runs; changing, sending and deleting ask the owner first.`)] : [],
	}) as unknown as Extension;
}
