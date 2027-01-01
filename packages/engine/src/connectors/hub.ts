/**
 * Connected apps (docs/spec/12-connectors): which connectors exist, the accounts you signed in to, their settings,
 * and an authorized fetch per account. Sign-in is OAuth 2.0 with PKCE through the browser and a loopback redirect
 * (RFC 8252); tokens live in the app's Keychain (`connector.<connector>.<account>`), refreshed when they expire.
 * The list of accounts and the settings (no secrets) live in `connectors.json`.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ProviderAuthEvent } from "@piopio/protocol";
import type { SecretBroker } from "../secrets.js";
import type { McpOAuthState } from "@earendil-works/pi-mcp/oauth";
import type { RemoteConnector } from "@piopio/runtime";
import { googleCalendar } from "./google-calendar.js";
import { atlassian } from "./atlassian.js";
import { github } from "./github.js";
import { linear } from "./linear.js";
import { sentry } from "./sentry.js";
import { loopback, withTimeout } from "./loopback.js";
import { McpAccount, McpNeedsSignIn, mcpGroups, memoryIO, type OAuthClient, oauthSettings, signInMcp, type StateIO, toolInfos } from "./mcp-remote.js";
import { notion } from "./notion.js";
import { outlook } from "./outlook.js";
import { gmail, googleCalendarForCloud, googleDrive } from "./google-mcp.js";
import { CAPABILITIES, type CapabilityGroup, defaultPermission, groupOf, type Permission } from "./permissions.js";
import { type ApiConnector, type AuthorizedFetch, type Calendar, type CalendarEntry, type ConnectorDefinition, type ConnectorEndpoints, isMcp, type Mailbox, type McpCall, type McpConnector, type McpToolInfo, type Tokens } from "./types.js";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

export type Account = { id: string; connector: string; label: string; addedAt: string };
/**
 * Per app: offered in chats, what each tool may do (`permissions`, by tool name; `dontAsk` is C1's form of "runs"),
 * and a developer's own OAuth client.
 */
export type ConnectorSettings = { chats: boolean; dontAsk: string[]; permissions?: Record<string, Permission>; clientId?: string };
/** Per account: calendars turned on or off in Settings (absent: what the app itself shows). */
type State = {
	accounts: Account[];
	settings: Record<string, ConnectorSettings>;
	calendars?: Record<string, Record<string, boolean>>;
	/** MCP apps: the tools their server offered last time, so conversations get them without waiting for the server. */
	tools?: Record<string, McpToolInfo[]>;
};

/** An MCP app's account as conversations use it: its tools and how to call them. */
export type McpUse = { account: Account; def: McpConnector; tools: McpToolInfo[]; call: McpCall };

/** Google's client secret, put in by the release bundle (scripts/bundle-engine.sh) and kept out of git. */
declare const PIOPIO_GOOGLE_AGENT_CLIENT_SECRET: string | undefined;
const GOOGLE_AGENT_CLIENT_SECRET = typeof PIOPIO_GOOGLE_AGENT_CLIENT_SECRET === "string" && PIOPIO_GOOGLE_AGENT_CLIENT_SECRET ? PIOPIO_GOOGLE_AGENT_CLIENT_SECRET : undefined;

/**
 * Piopio's Google client marked "for an AI-powered agent", which Google's MCP servers require (setup.md §7.7, created
 * 2026-12-10): Gmail, Google Drive and Google Calendar share it. A desktop client, so its secret isn't confidential, but
 * it stays out of git.
 */
const GOOGLE_AGENT = { id: "340136059233-f1i7ma0711ittveqtou7fm5v5hnicnfc.apps.googleusercontent.com", ...(GOOGLE_AGENT_CLIENT_SECRET ? { secret: GOOGLE_AGENT_CLIENT_SECRET } : {}) };

/**
 * OAuth clients Piopio ships with (docs/spec/12 §2). Google's apps all go through Google's MCP servers with its agent
 * client (GOOGLE_AGENT), a "Desktop app" client that still needs its secret at the token step: release builds carry
 * it, and a dev build without it takes yours from Developer setup. Microsoft's (Outlook, registered 2026-12-09,
 * docs/setup.md §8) is a public client with PKCE and no secret.
 */
const BUILT_IN_CLIENTS: Record<string, { id: string; secret?: string }> = {
	"google-calendar": GOOGLE_AGENT,
	outlook: { id: "47e8aeb1-b4f6-4373-95d7-912abddc47b6" },
	gmail: GOOGLE_AGENT,
	"google-drive": GOOGLE_AGENT,
};

const LOGIN_TIMEOUT_MS = 5 * 60_000;
const CHECK_EVERY_MS = 10 * 60_000;

/** The app looks for these words in a tool's answer, to offer the sign-in in the conversation (`ExpiredSignIn`). */
const signInAgain = (def: ConnectorDefinition, account: Account) => `${def.name} (${account.label}) needs you to sign in again. Reconnect it in Settings › Connectors.`;

type Emit = (loginId: string, connector: string, event: ProviderAuthEvent) => void;
type Login = { connector: string; abort: AbortController };

/**
 * A sign-in kept for an app's server, still good when the app's address moved within that server: pi-mcp keeps the
 * address with the sign-in and starts afresh for any other, so Gmail's and Drive's move from Google's `/mcp/v1self`
 * to `/mcp/v1` (2026-12-11) asked everyone to sign in again. Same origin, same sign-in: its tokens and client go to the
 * new address. `refused`: addresses whose sign-ins the new one doesn't take (Atlassian's first server).
 */
export function carryOver(state: McpOAuthState, url: string, refused: string[] = []): McpOAuthState {
	const now = String(new URL(url));
	if (!state.serverUrl || state.serverUrl === now || refused.includes(state.serverUrl) || new URL(state.serverUrl).origin !== new URL(now).origin) return state;
	// What was discovered for the old address (its protected resource) is found again for the new one.
	const { discovery: _old, ...rest } = state;
	return { ...rest, serverUrl: now };
}

export class ConnectorHub {
	readonly definitions: ConnectorDefinition[];
	private state: State = { accounts: [], settings: {} };
	private readonly logins = new Map<string, Login>();
	private readonly problems = new Map<string, string>();
	/** Each API account's tokens as last read or renewed, and its renewal while one runs (see `authorized`). */
	private readonly apiTokens = new Map<string, Tokens>();
	private readonly refreshing = new Map<string, Promise<Tokens>>();
	private readonly mcp = new Map<string, McpAccount>();
	/** Tokens Piopio already has, for apps that sign in with one (`signIn: "token"`): set by the server (GitHub's). */
	readonly tokens: Record<string, { get: () => Promise<string | undefined>; help: string }> = {};
	/** Set by the server: connected apps changed (accounts, settings, needs attention). */
	onChange?: () => void;

	constructor(
		private readonly secrets: SecretBroker,
		private readonly options: { home?: string; endpoints?: ConnectorEndpoints; fetchImpl?: typeof fetch; emit?: Emit } = {},
	) {
		this.definitions = [googleCalendar, outlook, gmail, googleDrive, linear, notion, atlassian, github, sentry].map((d) => this.withEndpoints(d));
		const path = this.path;

		// A damaged file is moved aside and the list starts empty; tokens stay in the Keychain.
		if (path) this.state = { accounts: [], settings: {}, ...readJsonFile<Partial<State>>(path, () => ({})) };
	}

	private get path(): string | undefined {
		return this.options.home ? `${this.options.home}/connectors.json` : undefined;
	}

	private save(): void {
		if (this.path) writeFileAtomic(this.path, `${JSON.stringify(this.state, null, "\t")}\n`, { mode: 0o600 });
		this.onChange?.();
	}

	private get fetchImpl(): typeof fetch {
		return this.options.fetchImpl ?? fetch;
	}

	definition(id: string): ConnectorDefinition | undefined {
		return this.definitions.find((d) => d.id === id);
	}

	settings(id: string): ConnectorSettings {
		return { chats: true, dontAsk: [], ...this.state.settings[id] };
	}

	accounts(connector?: string): Account[] {
		return this.state.accounts.filter((a) => !connector || a.connector === connector);
	}

	problem(accountId: string): string | undefined {
		return this.problems.get(accountId);
	}

	connecting(connector: string): boolean {
		return [...this.logins.values()].some((l) => l.connector === connector);
	}

	/** The OAuth client: yours from settings or the environment, else Piopio's own. */
	clientId(connector: string): string | undefined {
		const env = process.env[`PIOPIO_${connector.toUpperCase().replaceAll("-", "_")}_CLIENT_ID`];
		return this.state.settings[connector]?.clientId || env || BUILT_IN_CLIENTS[connector]?.id;
	}

	/** The client's secret: from the environment, Piopio's own when its client is the one in use, else yours. */
	private async clientSecret(connector: string): Promise<string | undefined> {
		const env = process.env[`PIOPIO_${connector.toUpperCase().replaceAll("-", "_")}_CLIENT_SECRET`];
		if (env) return env;
		const builtIn = BUILT_IN_CLIENTS[connector];
		if (builtIn?.secret && this.clientId(connector) === builtIn.id) return builtIn.secret;
		return (await this.secrets.get(`connector.${connector}.clientSecret`, "Sign in to the app")) ?? undefined;
	}

	async hasClientSecret(connector: string): Promise<boolean> {
		return Boolean(await this.clientSecret(connector).catch(() => undefined));
	}

	/** What a tool may do with this app: set in Settings, else C1's "Don't ask again", else the safe default. */
	permission(connector: string, tool: string): Permission {
		const s = this.settings(connector);
		const group = this.groupFor(connector, tool);
		// MCP apps keep one setting per kind of tool, so tools the server adds later follow it.
		const set = (group && this.isMcpApp(connector) ? s.permissions?.[group.id] : undefined) ?? s.permissions?.[tool];
		if (set) return set;
		if (s.dontAsk.includes(tool) && group?.access === "write") return "runs";
		return defaultPermission(group?.access ?? "write");
	}

	async configure(connector: string, patch: { chats?: boolean; dontAsk?: string[]; permissions?: Record<string, Permission>; clientId?: string; clientSecret?: string }): Promise<void> {
		if (!this.definition(connector)) throw new Error(`No connector ${connector}`);
		const current = this.settings(connector);
		const permissions: Record<string, Permission> = { ...current.permissions };
		for (const [key, p] of Object.entries(patch.permissions ?? {})) {
			const group = this.groupFor(connector, key);
			permissions[group && this.isMcpApp(connector) ? group.id : key] = p;
		}
		for (const [key, p] of Object.entries(permissions)) {
			const access = this.groupFor(connector, key)?.access;
			if (!access) delete permissions[key];
			else if (p === "runs" && (access === "send" || access === "destructive")) permissions[key] = "ask";
		}
		this.state.settings[connector] = {
			chats: patch.chats ?? current.chats,
			dontAsk: patch.dontAsk ?? current.dontAsk,
			...(Object.keys(permissions).length ? { permissions } : {}),
			...((patch.clientId ?? current.clientId) ? { clientId: (patch.clientId ?? current.clientId)!.trim() } : {}),
		};
		if (patch.clientSecret !== undefined) {
			if (patch.clientSecret.trim()) await this.secrets.set(`connector.${connector}.clientSecret`, patch.clientSecret.trim());
			else await this.secrets.delete(`connector.${connector}.clientSecret`);
		}
		this.save();
	}

	/** Lets a write action run without asking from now on (an approval's "Don't ask again"). */
	/** "Don't ask again" on an approval: the tool's whole capability runs from now on. */
	async allow(connector: string, tool: string): Promise<void> {
		const tools = this.groupFor(connector, tool)?.tools ?? [tool];
		if (tools.some((t) => this.permission(connector, t) !== "runs")) await this.configure(connector, { permissions: Object.fromEntries(tools.map((t) => [t, "runs" as const])) });
	}

	private isMcpApp(connector: string): boolean {
		const def = this.definition(connector);
		return Boolean(def && isMcp(def));
	}

	/** An app's groups of tools: the fixed calendar and mail ones, or an MCP app's reading, changing and deleting tools. */
	private groups(connector: string): CapabilityGroup[] {
		const def = this.definition(connector);
		if (!def) return [];
		if (isMcp(def)) return mcpGroups(def, this.state.tools?.[connector]);
		const has = new Set([...(def.calendar ? ["calendar"] : []), ...(def.mailbox ? ["mail"] : [])]);
		return CAPABILITIES.filter((g) => has.has(g.capability));
	}

	/** The group a tool (or, for MCP apps, a group id) belongs to. */
	groupFor(connector: string, tool: string): CapabilityGroup | undefined {
		const def = this.definition(connector);
		if (def && isMcp(def)) return mcpGroups(def, this.state.tools?.[connector]).find((g) => g.id === tool || g.tools.includes(tool)) ?? mcpGroups(def, undefined).find((g) => g.id === tool);
		return groupOf(tool);
	}

	/** The capabilities an app offers, as Settings shows them: each with its tools and permission. */
	capabilities(connector: string) {
		return this.groups(connector).map((g) => ({ ...g, permission: g.tools[0] ? this.permission(connector, g.tools[0]) : (this.settings(connector).permissions?.[g.id] ?? defaultPermission(g.access)) }));
	}

	// ── Calendars (Settings › Connectors, the calendars card) ──

	/** An account's calendars, each on or off for Piopio. */
	async calendarList(accountId: string): Promise<(CalendarEntry & { enabled: boolean })[]> {
		const account = this.state.accounts.find((a) => a.id === accountId);
		const def = account && this.definition(account.connector);
		if (!account || !def || isMcp(def) || !def.calendar) return [];
		const chosen = this.state.calendars?.[accountId] ?? {};
		return (await def.calendar(this.authorized(account), { email: account.label, ...(def.mcpUrl ? { mcpUrl: def.mcpUrl } : {}) }).calendars()).map((c) => ({ ...c, enabled: chosen[c.id] ?? c.shown }));
	}

	setCalendar(accountId: string, calendarId: string, enabled: boolean): void {
		this.state.calendars ??= {};
		this.state.calendars[accountId] = { ...this.state.calendars[accountId], [calendarId]: enabled };
		this.save();
	}

	// ── Sign-in ──

	/** Starts signing in; steps go out as `connectors.auth` (the browser page, then done or failed). */
	connect(connector: string): string {
		const def = this.definition(connector);
		if (!def) throw new Error(`No connector ${connector}`);
		// An API app, or an MCP app that signs in with Piopio's own client (Google's), needs that client set up.
		const ownClient = !isMcp(def) || Boolean(def.mcp.client);
		const clientId = ownClient ? this.clientId(connector) : "";
		if (ownClient && !clientId) throw new Error(`${def.name} needs an OAuth client first. ${def.setupHelp}`);
		const loginId = randomUUID();
		const login: Login = { connector, abort: new AbortController() };
		this.logins.set(loginId, login);
		const emit = (event: ProviderAuthEvent) => this.options.emit?.(loginId, connector, event);
		void (isMcp(def) ? this.signInMcp(def, login.abort.signal, emit) : this.signIn(def, clientId!, login.abort.signal, emit))
			.then(
				() => emit({ type: "done" }),
				(error: unknown) => emit({ type: "failed", message: login.abort.signal.aborted ? "Cancelled." : error instanceof Error ? error.message : String(error) }),
			)
			.finally(() => {
				this.logins.delete(loginId);
				this.onChange?.();
			});
		this.onChange?.();
		return loginId;
	}

	/** A definition with the endpoints given for its id (tests, Developer setup): its server, its sign-in, its API. */
	private withEndpoints<D extends ConnectorDefinition>(d: D): D {
		const o = this.options.endpoints?.[d.id];
		if (!o) return d;
		if (isMcp(d)) {
			const client = d.mcp.client && (o.authServer || o.userinfo) ? { ...d.mcp.client, ...(o.authServer ? { authServer: o.authServer } : {}), ...(o.userinfo ? { userinfo: o.userinfo } : {}) } : d.mcp.client;
			return { ...d, mcp: { ...d.mcp, ...(o.mcpUrl ? { url: o.mcpUrl } : {}), ...(client ? { client } : {}) } };
		}
		return { ...d, apiBase: o.apiBase ?? d.apiBase, ...(o.mcpUrl ? { mcpUrl: o.mcpUrl } : {}), oauth: { ...d.oauth, ...(o.authorizeUrl ? { authorizeUrl: o.authorizeUrl } : {}), ...(o.tokenUrl ? { tokenUrl: o.tokenUrl } : {}) } };
	}

	/**
	 * Connect for your cloud (docs/spec/30 §4.1, CT2): a sign-in of the cloud's own, through the browser as any other,
	 * whose tokens go to `deliver` (your Worker) and are never kept here. A new grant, so disconnecting one side leaves
	 * the other. The cloud reaches apps as MCP servers: Google Calendar's own (googleCalendarForCloud), the others as
	 * they are; GitHub (a token here) and Outlook (Microsoft Graph) wait.
	 */
	/** Whether an app can be connected for your cloud (`connectForCloud`): an MCP one that signs in with OAuth. */
	connectsForCloud(connector: string): boolean {
		const def = this.cloudDefinition(connector);
		return Boolean(def && def.mcp.signIn !== "token");
	}

	/** How the cloud reaches an app: Google Calendar through its own MCP server, the other MCP apps as they are. */
	private cloudDefinition(connector: string): McpConnector | undefined {
		if (connector === "google-calendar") return this.withEndpoints(googleCalendarForCloud);
		const d = this.definition(connector);
		return d && isMcp(d) ? d : undefined;
	}

	connectForCloud(connector: string, deliver: (app: RemoteConnector, state: McpOAuthState) => Promise<void>): string {
		const def = this.cloudDefinition(connector);
		if (!def) throw new Error(`${this.definition(connector)?.name ?? connector} doesn't connect to your cloud yet.`);
		if (def.mcp.signIn === "token") throw new Error(`${def.name} doesn't connect to your cloud yet: it signs in with a token on this Mac.`);
		// Piopio's own client where the app has one: Google Calendar's is the Google agent client, as on this Mac.
		if (def.mcp.client && !this.clientId(def.id)) throw new Error(`${def.name} needs an OAuth client first. ${def.setupHelp}`);
		const loginId = randomUUID();
		const login: Login = { connector, abort: new AbortController() };
		this.logins.set(loginId, login);
		const emit = (event: ProviderAuthEvent) => this.options.emit?.(loginId, connector, event);
		void (async () => {
			const client = await this.oauthClient(def);
			const state = await signInMcp(def, def.mcp.url, login.abort.signal, emit, client);
			const io = memoryIO();
			io.state = state;
			const session = new McpAccount(def, def.mcp.url, { io, client: async () => client }, this.options.fetchImpl);
			try {
				emit({ type: "progress", message: "Sending it to your cloud…" });
				const tools = toolInfos(def, await session.tools());
				const who = (await this.userinfo(def, state.tokens?.access_token)) ?? { id: "default", label: def.name };
				const settings = oauthSettings(def, client) as { clientId?: string; clientSecret?: string; authServerMetadataUrl?: URL; scope?: string; clientRegistration?: string };
				const app: RemoteConnector = {
					id: `${def.id}:${who.id}`,
					connector: def.id,
					name: def.name,
					account: who.label,
					url: def.mcp.url,
					prefix: def.mcp.prefix,
					settings: { ...(settings.clientId ? { clientId: settings.clientId } : {}), ...(settings.clientSecret ? { clientSecret: settings.clientSecret } : {}), ...(settings.authServerMetadataUrl ? { authServerMetadataUrl: settings.authServerMetadataUrl.toString() } : {}), ...(settings.scope ? { scope: settings.scope } : {}), ...(settings.clientRegistration ? { dcr: true } : {}) },
					tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, access: t.access })),
				};
				await deliver(app, io.state ?? state);
			} finally {
				await session.close();
			}
		})()
			.then(
				() => emit({ type: "done" }),
				(error: unknown) => emit({ type: "failed", message: login.abort.signal.aborted ? "Cancelled." : error instanceof Error ? error.message : String(error) }),
			)
			.finally(() => this.logins.delete(loginId));
		return loginId;
	}

	cancel(loginId: string): void {
		this.logins.get(loginId)?.abort.abort();
	}

	/** MCP apps: the server's own sign-in, then its tools and who signed in. */
	/** Apps a Piopio Server takes a sign-in for from the Mac (`adoptMcp`): MCP ones that register their own client. */
	static readonly FOR_SERVER = ["linear", "atlassian"] as const;

	/**
	 * A sign-in made on the Mac for this server (docs/spec/33, 56 FA-1): kept as this engine's own, as if made here. Its
	 * OAuth state carries the client the app's server registered, so tokens are refreshed here as on the Mac.
	 */
	async adoptMcp(connector: string, state: McpOAuthState): Promise<Account> {
		const def = this.definition(connector);
		if (!def || !isMcp(def) || def.mcp.client || def.mcp.signIn === "token" || !(ConnectorHub.FOR_SERVER as readonly string[]).includes(connector)) throw new Error(`${def?.name ?? connector} can't be connected for your server yet.`);
		if (!state?.tokens?.access_token) throw new Error(`${def.name}'s sign-in came without its tokens.`);
		const io = memoryIO();
		io.state = state;
		const session = new McpAccount(def, def.mcp.url, { io, client: async () => undefined }, this.options.fetchImpl);
		try {
			const tools = toolInfos(def, await session.tools());
			const who = (await def.mcp.identify?.(session.call, tools).catch(() => undefined)) ?? { id: "default", label: def.name };
			const account: Account = { id: `${def.id}:${who.id}`, connector: def.id, label: who.label, addedAt: new Date().toISOString() };
			await this.secrets.set(this.secretName(account.id), JSON.stringify(io.state ?? state));
			await this.mcp.get(account.id)?.close();
			this.mcp.delete(account.id);
			this.state.accounts = [...this.state.accounts.filter((a) => a.id !== account.id), account];
			this.state.tools = { ...this.state.tools, [def.id]: tools };
			this.problems.delete(account.id);
			this.save();
			this.onChange?.();
			return account;
		} finally {
			await session.close();
		}
	}

	private async signInMcp(def: McpConnector, signal: AbortSignal, emit: (e: ProviderAuthEvent) => void): Promise<void> {
		const byToken = def.mcp.signIn === "token";
		if (byToken) emit({ type: "progress", message: `Connecting with your ${def.name} sign-in…` });
		const client = await this.oauthClient(def);
		const state = byToken ? undefined : await signInMcp(def, def.mcp.url, signal, emit, client);
		const io = memoryIO();
		if (state) io.state = state;
		const session = new McpAccount(def, def.mcp.url, byToken ? this.tokenAuth(def) : { io, client: async () => client }, this.options.fetchImpl);
		try {
			const tools = toolInfos(def, await session.tools());
			const who = (await this.userinfo(def, state?.tokens?.access_token)) ?? (await def.mcp.identify?.(session.call, tools).catch(() => undefined)) ?? { id: "default", label: def.name };
			const account: Account = { id: `${def.id}:${who.id}`, connector: def.id, label: who.label, addedAt: new Date().toISOString() };
			if (state) await this.secrets.set(this.secretName(account.id), JSON.stringify(io.state ?? state));
			await this.mcp.get(account.id)?.close();
			this.mcp.delete(account.id);
			this.state.accounts = [...this.state.accounts.filter((a) => a.id !== account.id), account];
			this.state.tools = { ...this.state.tools, [def.id]: tools };
			this.problems.delete(account.id);
			this.save();
		} finally {
			await session.close();
		}
	}

	private async signIn(def: ApiConnector, clientId: string, signal: AbortSignal, emit: (e: ProviderAuthEvent) => void): Promise<void> {
		const verifier = randomBytes(32).toString("base64url");
		const challenge = createHash("sha256").update(verifier).digest("base64url");
		const state = randomBytes(16).toString("base64url");
		const { server, port, code } = await loopback(def.oauth.loopbackHost, state, signal);
		try {
			const redirectUri = `http://${def.oauth.loopbackHost}:${port}/callback`;
			const params = new URLSearchParams({
				client_id: clientId,
				response_type: "code",
				redirect_uri: redirectUri,
				scope: def.oauth.scopes.join(" "),
				state,
				code_challenge: challenge,
				code_challenge_method: "S256",
				...def.oauth.extraParams,
			});
			emit({ type: "auth_url", url: `${def.oauth.authorizeUrl}?${params}`, instructions: `Sign in to ${def.name} in your browser. This updates when you're done.` });
			const authCode = await withTimeout(code, LOGIN_TIMEOUT_MS, "Sign-in timed out. Try again.");
			emit({ type: "progress", message: "Finishing sign-in…" });
			const secret = def.oauth.needsSecret ? await this.clientSecret(def.id) : undefined;
			const tokens = await this.token(def, { grant_type: "authorization_code", code: authCode, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId, ...(secret ? { client_secret: secret } : {}) });
			let current = tokens;
			const fetchFor: AuthorizedFetch = (path, init) => this.request(def, () => current, init, path);
			const who = await def.identify(fetchFor);
			const account: Account = { id: `${def.id}:${who.id}`, connector: def.id, label: who.label, addedAt: new Date().toISOString() };
			await this.secrets.set(this.secretName(account.id), JSON.stringify(tokens));
			// The new tokens replace any the engine holds for this account: with the old ones cached, every request used
			// the expired token, its refresh was refused, and it asked to sign in again, in a loop (2026-12-11).
			this.apiTokens.set(account.id, tokens);
			this.state.accounts = [...this.state.accounts.filter((a) => a.id !== account.id), account];
			this.problems.delete(account.id);
			current = tokens;
			this.save();
		} finally {
			server.close();
		}
	}

	/** A secret changed outside the engine (the app's Keychain): an account's tokens, or its MCP sign-in, are read from it again. */
	forgetSecret(name: string): void {
		for (const account of this.state.accounts) {
			if (this.secretName(account.id) !== name) continue;
			this.apiTokens.delete(account.id);
			void this.mcp.get(account.id)?.close();
			this.mcp.delete(account.id);
		}
	}

	async disconnect(accountId: string): Promise<void> {
		await this.mcp.get(accountId)?.close();
		this.mcp.delete(accountId);
		await this.secrets.delete(this.secretName(accountId));
		this.apiTokens.delete(accountId);
		this.state.accounts = this.state.accounts.filter((a) => a.id !== accountId);
		if (this.state.calendars) delete this.state.calendars[accountId];
		this.problems.delete(accountId);
		this.save();
	}

	// ── Requests ──

	private secretName(accountId: string): string {
		const [connector, ...rest] = accountId.split(":");
		return `connector.${connector}.${rest.join(":")}`;
	}

	private async token(def: ApiConnector, form: Record<string, string>): Promise<Tokens> {
		const response = await this.fetchImpl(def.oauth.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) });
		const body = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
		if (!response.ok || !body.access_token) throw new TokenRefused(`${def.name} didn't complete the sign-in: ${body.error_description ?? body.error ?? response.status}`, response.status, body.error_description ?? body.error);
		return { access: body.access_token, ...(body.refresh_token ? { refresh: body.refresh_token } : {}), expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
	}

	private async request(def: ApiConnector, tokens: () => Tokens, init: RequestInit | undefined, path: string): Promise<Response> {
		const url = /^https?:\/\//.test(path) ? path : `${def.apiBase}${path}`;
		const headers = new Headers(init?.headers);
		headers.set("authorization", `Bearer ${tokens().access}`);
		return this.fetchImpl(url, { ...init, headers, signal: init?.signal ?? AbortSignal.timeout(30_000) });
	}

	private checked = 0;

	/**
	 * Looks whether each account's sign-in still works, so Settings says it before something fails: an ended one looked
	 * connected until its first use (2026-12-22). Only tokens past their time are renewed, and no answer (no network)
	 * changes nothing. At most every ten minutes unless `now` (after a wake).
	 */
	async checkSignIns(now = false): Promise<void> {
		if (!this.state.accounts.length || (!now && Date.now() - this.checked < CHECK_EVERY_MS)) return;
		this.checked = Date.now();
		if (!(await this.secrets.whenReadable(60_000))) return;
		await Promise.all(this.state.accounts.map((account) => this.checkSignIn(account).catch(() => undefined)));
	}

	private async checkSignIn(account: Account): Promise<void> {
		const def = this.definition(account.connector);
		if (!def) return;
		let works: boolean | "unknown";
		let problem = signInAgain(def, account);
		if (isMcp(def)) works = await this.mcpAccount(account, def).signedIn();
		else {
			// Tokens nobody could read say nothing about the sign-in.
			if (!(await this.secrets.get(this.secretName(account.id), `Use ${def.name}`))) return;
			const { load, refresh } = this.renewal(account, def);
			works = await load()
				.then((t) => (t.expires < Date.now() + 60_000 ? refresh() : t))
				.then(
					() => true,
					(error: unknown) => {
						if (!(error instanceof NeedsSignIn)) return "unknown" as const;
						problem = error.message;
						return false;
					},
				);
		}
		// Disconnected meanwhile.
		if (works === "unknown" || !this.state.accounts.some((a) => a.id === account.id)) return;
		if (works ? !this.problems.delete(account.id) : this.problems.has(account.id)) return;
		if (!works) this.problems.set(account.id, problem);
		this.onChange?.();
	}

	/** An API account's tokens: as kept, and renewed. */
	private renewal(account: Account, def: ApiConnector): { load: () => Promise<Tokens>; refresh: () => Promise<Tokens> } {
		// One cache and one refresh at a time per account, for every fetch made for it: a provider that rotates refresh
		// tokens refuses the old one, so two refreshing at once made the second look signed out.
		const load = async (): Promise<Tokens> => {
			const cached = this.apiTokens.get(account.id);
			if (cached) return cached;
			const raw = await this.secrets.get(this.secretName(account.id), `Use ${def.name}`);
			if (!raw) throw new NeedsSignIn(`${def.name} (${account.label}) isn't signed in on this Mac. Reconnect it in Settings › Connectors.`);
			const tokens = JSON.parse(raw) as Tokens;
			this.apiTokens.set(account.id, tokens);
			return tokens;
		};
		const renew = async (): Promise<Tokens> => {
			const current = await load();
			if (!current.refresh) throw new NeedsSignIn(`${def.name} (${account.label}) needs you to sign in again.`);
			const clientId = this.clientId(def.id);
			const secret = def.oauth.needsSecret ? await this.clientSecret(def.id) : undefined;
			try {
				const next = await this.token(def, { grant_type: "refresh_token", refresh_token: current.refresh, client_id: clientId ?? "", ...(secret ? { client_secret: secret } : {}) });
				const tokens = { ...next, refresh: next.refresh ?? current.refresh };
				this.apiTokens.set(account.id, tokens);
				await this.secrets.set(this.secretName(account.id), JSON.stringify(tokens));
				return tokens;
			} catch (error) {
				// Only the provider refusing the refresh token means signing in again. No network (just after a wake), a
				// timeout or its server failing is for later: the account is still connected.
				// Say why: "Token has been expired or revoked." is Google's Testing mode ending refresh tokens after 7 days.
				if (error instanceof TokenRefused && error.status >= 400 && error.status < 500) throw new NeedsSignIn(`${def.name} (${account.label}) needs you to sign in again${error.reason ? ` (${def.name} said: ${error.reason})` : ""}.`);
				throw new Error(`${def.name} couldn't renew its sign-in just now (${(error as Error).message}). Try again in a moment.`);
			}
		};
		const refresh = (): Promise<Tokens> => {
			let running = this.refreshing.get(account.id);
			if (!running) {
				running = renew().finally(() => this.refreshing.delete(account.id));
				this.refreshing.set(account.id, running);
			}
			return running;
		};
		return { load, refresh };
	}

	/** A fetch for one account that refreshes the token when it's about to expire or the API says it's stale. */
	authorized(account: Account): AuthorizedFetch {
		const def = this.definition(account.connector);
		if (!def || isMcp(def)) throw new Error(`${account.connector} isn't an app with its own API.`);
		const { load, refresh } = this.renewal(account, def);
		return async (path, init) => {
			try {
				let tokens = await load();
				if (tokens.expires < Date.now() + 60_000) tokens = await refresh();
				let response = await this.request(def, () => tokens, init, path);
				if (response.status === 401) {
					tokens = await refresh();
					response = await this.request(def, () => tokens, init, path);
				}
				if (this.problems.delete(account.id)) this.onChange?.();
				return response;
			} catch (error) {
				if (error instanceof NeedsSignIn) {
					this.problems.set(account.id, error.message);
					this.onChange?.();
				}
				throw error;
			}
		};
	}

	/**
	 * Calendars to read: every connected account with one (in chats, only connectors allowed there, minus those the
	 * conversation turned off: `off`).
	 */
	calendars(scope: "chat" | "agent", off: (connector: string) => boolean = () => false): { account: Account; calendar: Calendar; name: string }[] {
		return this.state.accounts.flatMap((account) => {
			const def = this.definition(account.connector);
			if (!def || isMcp(def) || !def.calendar || (scope === "chat" && (!this.settings(def.id).chats || off(def.id)))) return [];
			const calendar = def.calendar(this.authorized(account), { email: account.label, ...(def.mcpUrl ? { mcpUrl: def.mcpUrl } : {}) });
			const chosen = this.state.calendars?.[account.id];
			// Calendars turned off in Settings aren't read.
			const read: Calendar = chosen ? { ...calendar, events: (range) => calendar.events({ ...range, include: (id, shown) => chosen[id] ?? shown }) } : calendar;
			return [{ account, calendar: read, name: def.name }];
		});
	}

	mailboxes(scope: "chat" | "agent", off: (connector: string) => boolean = () => false): { account: Account; mailbox: Mailbox; name: string }[] {
		return this.state.accounts.flatMap((account) => {
			const def = this.definition(account.connector);
			if (!def || isMcp(def) || !def.mailbox || (scope === "chat" && (!this.settings(def.id).chats || off(def.id)))) return [];
			return [{ account, mailbox: def.mailbox(this.authorized(account)), name: def.name }];
		});
	}

	// ── MCP apps (Linear) ──

	/** An account's connection to its app's server; its OAuth state lives in the Keychain. */
	/** Piopio's own OAuth client for an MCP app that signs in with one (`mcp.client`, Google's servers). */
	private async oauthClient(def: McpConnector): Promise<OAuthClient | undefined> {
		if (!def.mcp.client) return undefined;
		const id = this.clientId(def.id);
		if (!id) return undefined;
		const secret = def.mcp.client.needsSecret ? await this.clientSecret(def.id) : undefined;
		return { id, ...(secret ? { secret } : {}) };
	}

	/** Who signed in, from the authorization server's OpenID Connect userinfo (Google's servers have no "who am I" tool). */
	private async userinfo(def: McpConnector, token: string | undefined): Promise<{ id: string; label: string } | undefined> {
		const url = def.mcp.client?.userinfo;
		if (!url || !token) return undefined;
		const res = await this.fetchImpl(url, { headers: { authorization: `Bearer ${token}` } }).catch(() => undefined);
		if (!res?.ok) return undefined;
		const me = (await res.json().catch(() => ({}))) as { sub?: string; email?: string; name?: string };
		return me.sub ? { id: me.sub, label: me.email ?? me.name ?? def.name } : undefined;
	}

	/** An app that signs in with a token Piopio already has. */
	private tokenAuth(def: McpConnector) {
		const source = this.tokens[def.id];
		return { token: async () => source?.get(), help: source?.help ?? `${def.name} isn't signed in on this Mac.` };
	}

	private mcpAccount(account: Account, def: McpConnector): McpAccount {
		let session = this.mcp.get(account.id);
		if (!session && def.mcp.signIn === "token") {
			session = new McpAccount(def, def.mcp.url, this.tokenAuth(def), this.options.fetchImpl);
			this.mcp.set(account.id, session);
		}
		if (!session) {
			const name = this.secretName(account.id);
			const io: StateIO = {
				load: async () => {
					const raw = await this.secrets.get(name, `Use ${def.name}`);
					return raw ? carryOver(JSON.parse(raw) as McpOAuthState, def.mcp.url, def.mcp.refusesFrom) : undefined;
				},
				save: async (state) => {
					await this.secrets.set(name, JSON.stringify(state));
				},
			};
			session = new McpAccount(def, def.mcp.url, { io, client: () => this.oauthClient(def) }, this.options.fetchImpl);
			this.mcp.set(account.id, session);
		}
		return session;
	}

	/** Calls through an account, noting when it needs a new sign-in (Settings shows it) and when it works again. */
	private mcpCall(account: Account, def: McpConnector): McpCall {
		return async (tool, args, ask) => {
			try {
				const result = await this.mcpAccount(account, def).call(tool, args, ask);
				if (this.problems.delete(account.id)) this.onChange?.();
				return result;
			} catch (error) {
				if (error instanceof McpNeedsSignIn) {
					const message = def.mcp.signIn === "token" ? error.message : signInAgain(def, account);
					this.problems.set(account.id, message);
					this.onChange?.();
					throw new NeedsSignIn(message);
				}
				throw error;
			}
		};
	}

	/** MCP apps' accounts a conversation may use (in chats, only apps allowed there and not turned off here). */
	mcpUses(scope: "chat" | "agent", off: (connector: string) => boolean = () => false): McpUse[] {
		return this.state.accounts.flatMap((account) => {
			const def = this.definition(account.connector);
			if (!def || !isMcp(def) || (scope === "chat" && (!this.settings(def.id).chats || off(def.id)))) return [];
			return [{ account, def, tools: this.state.tools?.[def.id] ?? [], call: this.mcpCall(account, def) }];
		});
	}

	/** Asks each connected MCP app's server for its tools again (at start, in the background): new ones reach new conversations. */
	async refreshMcpTools(): Promise<void> {
		for (const def of this.definitions.filter(isMcp)) {
			const account = this.accounts(def.id)[0];
			if (!account) continue;
			try {
				const tools = toolInfos(def, await this.mcpAccount(account, def).tools());
				if (JSON.stringify(tools) !== JSON.stringify(this.state.tools?.[def.id])) {
					this.state.tools = { ...this.state.tools, [def.id]: tools };
					this.save();
				}
			} catch (error) {
				if (error instanceof McpNeedsSignIn) {
					this.problems.set(account.id, signInAgain(def, account));
					this.onChange?.();
				}
			}
		}
	}

	async close(): Promise<void> {
		await Promise.all([...this.mcp.values()].map((m) => m.close()));
		this.mcp.clear();
	}
}

export class NeedsSignIn extends Error {}

/** The token endpoint said no, with its status (a 4xx is the provider refusing; a 5xx, its own failure). */
class TokenRefused extends Error {
	constructor(
		message: string,
		readonly status: number,
		/** The provider's own words ("Token has been expired or revoked."). */
		readonly reason?: string,
	) {
		super(message);
	}
}

