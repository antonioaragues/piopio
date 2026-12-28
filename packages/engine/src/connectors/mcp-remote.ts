/**
 * Apps whose tools come from their own MCP server (docs/spec/12 §4), such as Linear: sign-in through the server's
 * OAuth (pi-mcp: discovery, dynamic client registration, PKCE, refresh), the server's tools kept with their kind
 * (reading, changing, deleting) so Settings can show them and changes ask first, and one connection per account for
 * the calls. The OAuth state (client and tokens) lives in the Keychain, as `connector.<app>.<account>`.
 */
import { McpClient, type McpFetch, StreamableHttpTransport, limitMcpContent, normalizeMcpInputSchema, toLlmContent, type Tool } from "@earendil-works/pi-mcp";
import {
	completeMcpSignIn,
	createMcpAuthProvider,
	listenForLoopbackSignIn,
	McpOAuthAuthorizationRequiredError,
	type McpOAuthServerStore,
	type McpOAuthSettings,
	type McpOAuthState,
	startMcpSignIn,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-mcp/oauth";
import type { ProviderAuthEvent } from "@piopio/protocol";
import { callbackPage } from "./callback-page.js";
import type { Access, CapabilityGroup } from "./permissions.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Elicit, McpCall, McpConnector, McpToolInfo } from "./types.js";

const CLIENT = { name: "Piopio", version: "1.0.0" };

/** Piopio answers form elicitation: a server's question with one choice to pick (Google's approvals). */
export const ELICITING = { elicitation: { form: {} } };

type ElicitParams = { message?: string; mode?: string; requestedSchema?: { properties?: Record<string, { enum?: unknown[]; enumNames?: unknown[]; oneOf?: { const?: unknown; title?: unknown }[]; title?: unknown }> } };

/**
 * Answers a server's `elicitation/create`: a form with one choice (an enum, with `enumNames` or titled `oneOf`) goes to
 * `ask`; anything else, or no one to ask, is declined, so the server goes on without what it asked for.
 */
export async function answerElicitation(params: unknown, app: string, ask: Elicit | undefined): Promise<{ action: "accept" | "decline"; content?: Record<string, string> }> {
	const p = (params ?? {}) as ElicitParams;
	const fields = Object.entries(p.requestedSchema?.properties ?? {});
	if (!ask || (p.mode !== undefined && p.mode !== "form") || fields.length !== 1) return { action: "decline" };
	const [key, field] = fields[0]!;
	const choices = field.oneOf?.length
		? field.oneOf.map((o) => ({ value: String(o.const), label: String(o.title ?? o.const) }))
		: (field.enum ?? []).map((v, i) => ({ value: String(v), label: String(field.enumNames?.[i] ?? v) }));
	if (choices.length === 0) return { action: "decline" };
	const chosen = await ask({ app, message: String(p.message ?? field.title ?? `${app} asks to go on.`), choices });
	return chosen !== undefined && choices.some((c) => c.value === chosen) ? { action: "accept", content: { [key]: chosen } } : { action: "decline" };
}

/** Who answers the questions of the call in progress, across the account's one shared connection. */
const asking = new AsyncLocalStorage<Elicit | undefined>();
const LOGIN_TIMEOUT_MS = 5 * 60_000;

/** Where an account's OAuth state is kept: memory while signing in, then the Keychain. */
export type StateIO = { load(): Promise<McpOAuthState | undefined>; save(state: McpOAuthState): Promise<void> };

/** pi-mcp's store with an in-process refresh lock (one engine per Mac uses these tokens). */
export class LockedStore implements McpOAuthServerStore {
	private chain: Promise<unknown> = Promise.resolve();
	constructor(private readonly io: StateIO) {}
	load() {
		return this.io.load();
	}
	save(state: McpOAuthState) {
		return this.io.save(state);
	}
	withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.chain.then(fn, fn);
		this.chain = run.catch(() => undefined);
		return run;
	}
}

export const memoryIO = (): StateIO & { state?: McpOAuthState } => {
	const io: StateIO & { state?: McpOAuthState } = {
		load: async () => io.state,
		save: async (state) => {
			io.state = state;
		},
	};
	return io;
};

/** What a server's tool does (read, write, send, destructive): the runtime's judgment, shared with the cloud (K4). */
export { accessOf } from "@piopio/runtime";
import { accessOf } from "@piopio/runtime";

/** A tool's name without the app's own prefix (Notion's notion-search is "search"). */
const local = (def: McpConnector, name: string) => name.replace(new RegExp(`^${def.mcp.prefix}[-_]`, "i"), "");

export function toolInfos(def: McpConnector, tools: Tool[]): McpToolInfo[] {
	return tools.map((t) => ({
		name: t.name,
		...(t.title ?? t.annotations?.title ? { title: t.title ?? t.annotations?.title } : {}),
		description: t.description ?? t.name,
		inputSchema: normalizeMcpInputSchema(t.inputSchema as Record<string, unknown>),
		access: def.mcp.access?.[t.name] ?? accessOf({ ...t, name: local(def, t.name) }),
	}));
}

/** The name a conversation sees: `<prefix>_<tool>`, as providers allow (64 characters of [A-Za-z0-9_-]). */
export const modelName = (def: McpConnector, tool: string) => `${def.mcp.prefix}_${local(def, tool)}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);

/** Apps with more tools than this, and no core list, offer them all through tool search. */
export const DIRECT_LIMIT = 12;

/**
 * Which of an app's tools are offered up front (`direct`) and which wait for tool search (`deferred`): the app's core
 * list, else all of them when there are few, else none.
 */
export function splitTools(def: McpConnector, tools: McpToolInfo[]): { direct: McpToolInfo[]; deferred: McpToolInfo[] } {
	const core = def.mcp.core;
	if (!core) return tools.length <= DIRECT_LIMIT ? { direct: tools, deferred: [] } : { direct: [], deferred: tools };
	return { direct: tools.filter((t) => core.includes(t.name)), deferred: tools.filter((t) => !core.includes(t.name)) };
}

/** Settings' groups for an MCP app: its reading, changing and deleting tools (a kind with no tools isn't shown once connected). */
export function mcpGroups(def: McpConnector, tools: McpToolInfo[] | undefined): CapabilityGroup[] {
	const kinds: { access: Access; key: string; label: string }[] = [
		{ access: "read", key: "read", label: def.mcp.labels.read },
		{ access: "write", key: "write", label: def.mcp.labels.write },
		// Only apps with tools that send in the user's name (Gmail) have this group.
		...(def.mcp.labels.send ? [{ access: "send" as const, key: "send", label: def.mcp.labels.send }] : []),
		{ access: "destructive", key: "delete", label: def.mcp.labels.destructive },
	];
	return kinds
		.map((k) => ({ id: `${def.id}.${k.key}`, capability: "mcp" as const, label: k.label, access: k.access, tools: (tools ?? []).filter((t) => t.access === k.access).map((t) => modelName(def, t.name)) }))
		.filter((g) => !tools || g.tools.length > 0);
}

/**
 * Who signed in, from one of the app's own tools ("whoami", "get_me"): an id and an email, login or name found in its
 * JSON answer, or an email in its text. Undefined when the app has no such tool or says nothing usable.
 */
export function identifyWith(tool: string, args: Record<string, unknown> = {}): NonNullable<McpConnector["mcp"]["identify"]> {
	return async (call, tools) => {
		if (!tools.some((t) => t.name === tool)) return undefined;
		const answer = await call(tool, args).catch(() => undefined);
		if (!answer || answer.isError) return undefined;
		const found: Record<string, string> = {};
		const walk = (value: unknown, depth: number): void => {
			if (!value || typeof value !== "object" || depth > 3) return;
			for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
				const key = k.toLowerCase().replace(/[_-]/g, "");
				if ((typeof v === "string" || typeof v === "number") && String(v).trim() && !(key in found)) found[key] = String(v).trim();
				else walk(v, depth + 1);
			}
		};
		try {
			walk(JSON.parse(answer.text), 0);
		} catch {
			// a sentence, such as Sentry's "You are authenticated as …"
		}
		const email = found.email ?? found.mail ?? answer.text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0];
		const label = email ?? found.login ?? found.username ?? found.name ?? found.displayname;
		const id = found.accountid ?? found.userid ?? found.id ?? found.login ?? email;
		return id && label ? { id, label } : undefined;
	};
}

/** A readable title for an approval: "Create issue in Linear: “Fix the login”". */
export function callTitle(def: McpConnector, tool: McpToolInfo, args: Record<string, unknown>): string {
	const action = tool.title ?? tool.name.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
	const what = ["title", "name", "body", "query", "id"].map((k) => args[k]).find((v) => typeof v === "string" && v.trim()) as string | undefined;
	return `${action} in ${def.name}${what ? `: “${what.length > 80 ? `${what.slice(0, 79)}…` : what}”` : ""}`;
}

/** Piopio's own OAuth client for an app that has no client registration (`mcp.client`, Google's servers). */
export type OAuthClient = { id: string; secret?: string };

/**
 * pi-mcp's client settings: Piopio's own client at the app's authorization server when it has one (`mcp.client`),
 * else dynamic client registration through the server's discovery.
 */
export function oauthSettings(def: McpConnector, client?: OAuthClient): McpOAuthSettings {
	const scope = def.mcp.scope ? { scope: def.mcp.scope } : {};
	if (def.mcp.client && client) return { ...scope, clientId: client.id, ...(client.secret ? { clientSecret: client.secret } : {}), authServerMetadataUrl: new URL(def.mcp.client.authServer) };
	return { ...scope, clientRegistration: "dcr" };
}

/** Signs in to an MCP server through the browser; resolves with the OAuth state to keep. */
export async function signInMcp(def: McpConnector, url: string, signal: AbortSignal, emit: (e: ProviderAuthEvent) => void, client?: OAuthClient): Promise<McpOAuthState> {
	const io = memoryIO();
	const store = new LockedStore(io);
	const settings = oauthSettings(def, client);
	const loop = await listenForLoopbackSignIn({
		serverUrl: url,
		store,
		settings,
		renderPage: (p) => (p.ok ? callbackPage("Connected", "You can close this tab and go back to Piopio.") : callbackPage("Not connected", `${p.message} You can close this tab.`)),
	});
	try {
		const options = { serverUrl: url, store, settings, clientName: CLIENT.name, redirectUrl: loop.redirectUrl, signal };
		const started = await startMcpSignIn(options);
		if (started.kind === "redirect") {
			emit({ type: "auth_url", url: started.authorizationUrl, instructions: `Sign in to ${def.name} in your browser. This updates when you're done.` });
			const timeout = AbortSignal.timeout(LOGIN_TIMEOUT_MS);
			const response = await waitForLoopbackSignIn({ callback: loop.callback, authorization: started, signal: AbortSignal.any([signal, timeout]) }).catch((error: unknown) => {
				throw timeout.aborted ? new Error("Sign-in timed out. Try again.") : error;
			});
			emit({ type: "progress", message: "Finishing sign-in…" });
			await completeMcpSignIn({ ...options, authorization: started, response });
		}
		if (!io.state?.tokens) throw new Error(`${def.name} didn't complete the sign-in.`);
		return io.state;
	} finally {
		loop.callback.close();
	}
}

/** The user has to sign in again (the server refused the stored tokens). */
export class McpNeedsSignIn extends Error {}

/** One account's connection: opened on first use, reopened after it drops. */
/** How an account signs its requests: the server's OAuth (state in `io`), or a token Piopio already has (GitHub's). */
export type McpAuth = { io: StateIO; client?: () => Promise<OAuthClient | undefined> } | { token: () => Promise<string | undefined>; help: string };

export class McpAccount {
	private client?: Promise<McpClient>;
	private readonly store?: LockedStore;

	constructor(
		private readonly def: McpConnector,
		private readonly url: string,
		private readonly auth: McpAuth,
		private readonly fetchImpl?: McpFetch,
	) {
		if ("io" in auth) this.store = new LockedStore(auth.io);
	}

	/** Signs requests with the stored tokens, renewing them; the store's lock keeps two of these to one renewal. */
	private signer(store: LockedStore, oauth: OAuthClient | undefined) {
		return createMcpAuthProvider({ serverUrl: this.url, store, settings: () => oauthSettings(this.def, oauth), clientName: CLIENT.name, onChallenge: () => {} });
	}

	/**
	 * Whether its sign-in still works: tokens past their time are renewed. Listing tools doesn't tell (Google lists them
	 * to anyone). "unknown": nothing stored could be read, or the renewal got no answer (no network).
	 */
	async signedIn(): Promise<boolean | "unknown"> {
		if (!this.store || !("io" in this.auth)) return "unknown";
		if (!(await this.store.load())) return "unknown";
		await this.signer(this.store, await this.auth.client?.()).token();
		// A refused renewal took the tokens out of the store; one that got no answer left them.
		const state = await this.store.load();
		if (!state?.tokens) return false;
		if (state.tokensExpireAt === undefined || state.tokensExpireAt > Date.now()) return true;
		return state.tokens.refresh_token ? "unknown" : false;
	}

	private connect(): Promise<McpClient> {
		this.client ??= (async () => {
			const client = new McpClient({ ...CLIENT, requestTimeoutMs: 60_000, capabilities: ELICITING });
			// The question goes to whoever made the call it belongs to (their conversation's approval card).
			client.setRequestHandler("elicitation/create", (params) => answerElicitation(params, this.def.name, asking.getStore()));
			const store = this.store;
			// Refreshes go to the same client the sign-in used (Piopio's own, for Google's servers).
			const oauth = "io" in this.auth ? await this.auth.client?.() : undefined;
			const authProvider = store ? this.signer(store, oauth) : undefined;
			let headers: Record<string, string> | undefined;
			if ("token" in this.auth) {
				const token = await this.auth.token();
				if (!token) throw new McpNeedsSignIn(this.auth.help);
				headers = { authorization: `Bearer ${token}` };
			}
			client.onClose(() => {
				this.client = undefined;
			});
			try {
				await client.connect(new StreamableHttpTransport({ url: this.url, openGetStream: false, ...(authProvider ? { authProvider } : {}), ...(headers ? { headers } : {}), ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}) }));
			} catch (error) {
				this.client = undefined;
				throw this.explain(error);
			}
			return client;
		})();
		return this.client;
	}

	private explain(error: unknown): Error {
		if (error instanceof McpNeedsSignIn) return error;
		if (error instanceof McpOAuthAuthorizationRequiredError || /401|invalid_token|unauthori[sz]ed/i.test(String((error as Error)?.message)))
			return new McpNeedsSignIn("token" in this.auth ? this.auth.help : `${this.def.name} needs you to sign in again.`);
		return error instanceof Error ? error : new Error(String(error));
	}

	/**
	 * After a failure the client goes, so the next request connects again: a session the server dropped (a 404 for its
	 * id), a transport that died across a sleep, or a token that was renewed would otherwise keep failing until a restart.
	 */
	private reset(): void {
		const old = this.client;
		this.client = undefined;
		void old?.then((c) => c.close()).catch(() => undefined);
	}

	async tools(): Promise<Tool[]> {
		try {
			return await (await this.connect()).listTools();
		} catch (first) {
			if (this.explain(first) instanceof McpNeedsSignIn) throw this.explain(first);
			// Listing has no effects: once more, on a new connection.
			this.reset();
			try {
				return await (await this.connect()).listTools();
			} catch (error) {
				this.reset();
				throw this.explain(error);
			}
		}
	}

	readonly call: McpCall = async (tool, args, ask) => {
		let result;
		try {
			const client = await this.connect();
			result = await asking.run(ask, () => client.callTool(tool, args));
		} catch (error) {
			// Not again by itself: the tool may have done its work before the answer was lost.
			this.reset();
			throw this.explain(error);
		}
		// pi-mcp turns the server's answer into what a model takes (text and images) and bounds it. Images go on as
		// images: the model sees them where it can, and pi shows a placeholder to one that can't.
		const all = toLlmContent(result);
		const content = await limitMcpContent(all);
		const textOf = (blocks: typeof all) => blocks.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n").trim();
		const text = textOf(content.content);
		const whole = textOf(all);
		const images = content.content.flatMap((c) => (c.type === "image" ? [{ data: c.data, mimeType: c.mimeType }] : []));
		return { text: text || (result.isError ? "The tool failed without saying why." : images.length ? "" : "Done."), isError: result.isError === true, ...(whole !== text ? { whole } : {}), ...(images.length ? { images } : {}) };
	};

	async close(): Promise<void> {
		const client = this.client;
		this.client = undefined;
		await client?.then((c) => c.close()).catch(() => undefined);
	}
}
