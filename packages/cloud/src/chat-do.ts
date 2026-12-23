/**
 * ChatDO (docs/spec/30 K2): one chat in your Cloudflare account, so it keeps answering with your Mac off. It replaces
 * 30 §8's `ConversationDO`, which predated the Mac's chats being pi SDK sessions: a chat comes here from the Mac with
 * its history (`sessions.adopt`, the pack the Mac makes for a server too), runs on pi-durable through the Agents SDK's
 * `PiHarness` (as an agent does, with no agent around it), and goes back the same way (`sessions.pack`, then
 * `sessions.retire`). The history crosses as pi-ai's messages (`@piopio/runtime`'s pi-session.ts), so nothing is lost
 * either way.
 *
 * It answers the session methods the Mac's engine relays for a chat that moved (sessions/remote.ts there): subscribe,
 * submit, abort, open, rename, list, delete. Its tools are web search and fetch (K4).
 * Reached at `GET /v1/ws?agent=<thr_…>`, with the owner's token, as agents are.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, defineExtension, Harness, section } from "@earendil-works/pi-durable";
import { methods, PROTOCOL_VERSION, type ContainerRef, type JsonRpcId, type MethodName, type ModelRef, type Params, type Result, type SessionEvent, type SessionSummary } from "@piopio/protocol";
import { webExtension, buildInput, ChatView, conversationEntries, durableEntries, durableMessages, InputError, piSessionFile, piSessionMessages } from "@piopio/runtime";
import { PiHarness, ROOT_SESSION } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { WebSockets } from "agents/websockets";
import { DurableObject } from "cloudflare:workers";
import { Value } from "typebox/value";
import { sameSecret, tokenTag } from "./auth.js";
import type { Env } from "./env.js";
import { createCloudModels, defaultModel } from "./models.js";
import { REGISTRY_NAME } from "./registry-do.js";
import { cloudVersion } from "./agent-do.js";

type Subscription = { id: string; seq: number };
type ConnState = { owner?: string; subs?: Subscription[] };
type Connection = ReturnType<WebSockets["getConnections"]> extends IterableIterator<infer C> ? C : never;
type ErrorCode = "NOT_FOUND" | "BUSY" | "AUTH" | "INVALID" | "CONFLICT" | "INTERNAL";
/** The chat's catalog entry as the Mac sent it (its summary fields), with this Worker's model. */
type StoredChat = SessionSummary & Record<string, unknown>;

class RpcError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
	) {
		super(message);
	}
}

const CHAT_KEY = "piopio:chat";
/** Fields of the Mac's entry a chat here doesn't keep (its paths, its parts, its folder's things). */
const DROPPED = ["sessionFile", "file", "agentFile", "cwd", "segments", "handoff", "onDisk", "remote", "projectPath", "worktree", "app", "location"];

const CHAT_PROMPT = defineExtension({
	name: "piopio-cloud-chat",
	sections: [
		section(
			"piopio-cloud-chat",
			() => `You are Piopio, a helpful assistant, in a chat that runs in the user's own Cloudflare account, so it keeps answering while their Mac is off. Here you can search the web and read pages; you have no files, no browser and no apps on the Mac. Say so when something needs them, and suggest bringing the chat back to the Mac.`,
		),
	],
});

const SUPPORTED = new Set<string>(["engine.hello", "sessions.adopt", "sessions.subscribe", "sessions.unsubscribe", "sessions.submit", "sessions.abort", "sessions.open", "sessions.rename", "sessions.list", "sessions.pack", "sessions.retire", "sessions.delete"]);

export class ChatDO extends DurableObject<Env> {
	private chat?: StoredChat;
	private pi?: Harness;
	private view?: Promise<ChatView>;
	private readonly unlisten = new Map<string, () => void>();

	/** Web search and fetch (K4), with the Worker's OpenRouter key. */
	private readonly web = webExtension({ key: () => this.env.OPENROUTER_API_KEY });

	readonly harness = new PiHarness({
		harness: async ({ storage, context, onWake }) => {
			const registry = createRegistry();
			registry.install(CHAT_PROMPT);
			registry.install(this.web);
			const pi = await Harness.open(storage, { models: await createCloudModels(this.env), registry, onWake }, context);
			this.pi = pi;
			return pi;
		},
		defaults: { model: defaultModel(this.env) },
	});

	readonly webSockets = new WebSockets({
		protocol: false,
		handlers: {
			onMessage: (connection, message) => this.onMessage(connection as Connection, message),
			onClose: (connection) => this.drop(connection as Connection),
		},
	});

	readonly lifecycle = Lifecycle.install(this).use(this.harness).use(this.webSockets);

	private get chatId(): string {
		return this.lifecycle.name;
	}

	private get ref(): ContainerRef {
		return { kind: "thread", id: this.chatId };
	}

	private async stored(): Promise<StoredChat> {
		this.chat ??= await this.ctx.storage.get<StoredChat>(CHAT_KEY);
		if (!this.chat) throw new RpcError("NOT_FOUND", "This chat isn't in your cloud.");
		return this.chat;
	}

	private async save(chat: StoredChat): Promise<void> {
		this.chat = chat;
		await this.ctx.storage.put(CHAT_KEY, chat);
		const summary = this.summary(chat);
		for (const c of this.webSockets.getConnections<ConnState>()) if (c.state?.owner) c.send(JSON.stringify({ jsonrpc: "2.0", method: "catalog.changed", params: { upserted: [summary], removed: [] } }));
	}

	private summary(chat: StoredChat): SessionSummary {
		return { ...chat, ref: this.ref } as SessionSummary;
	}

	/** The model a chat here uses: its own when it's OpenRouter's (the Worker's only provider), else the default. */
	private modelFor(model: unknown): ModelRef {
		const m = model as ModelRef | undefined;
		return m?.provider === "openrouter" && !this.env.PIOPIO_FAUX_MODEL ? m : defaultModel(this.env);
	}

	/** Runs on every cold start and every wake from hibernation: the views behind subscriptions come back. */
	async onStart(): Promise<void> {
		if (!(await this.ctx.storage.get(CHAT_KEY))) return;
		for (const connection of this.webSockets.getConnections<ConnState>()) {
			for (const sub of connection.state?.subs ?? []) {
				const view = await this.attach(connection, sub).catch(() => undefined);
				if (view) this.send(connection, sub, [{ type: "resnapshot", snapshot: view.snapshot() }]);
			}
		}
	}

	private openView(): Promise<ChatView> {
		this.view ??= (async () => {
			const chat = await this.stored();
			await this.harness.session().busy(); // opens pi
			const conversation = await this.pi!.conversation(Number(ROOT_SESSION) as never, BACKGROUND_CONTEXT);
			if (!conversation) throw new Error("its conversation is gone");
			return new ChatView(this.ref, conversation, () => this.modelFor(chat.model)).start();
		})();
		this.view.catch(() => (this.view = undefined));
		return this.view;
	}

	private async attach(connection: Connection, sub: Subscription): Promise<ChatView> {
		const view = await this.openView();
		this.unlisten.get(sub.id)?.();
		this.unlisten.set(sub.id, view.onEvents((events) => this.send(connection, sub, events)));
		return view;
	}

	private send(connection: Connection, sub: Subscription, events: SessionEvent[]): void {
		sub.seq += 1;
		connection.send(JSON.stringify({ jsonrpc: "2.0", method: "session.events", params: { subscriptionId: sub.id, seq: sub.seq, events } }));
		const state = (connection.state ?? {}) as ConnState;
		connection.setState({ ...state, subs: (state.subs ?? []).map((s) => (s.id === sub.id ? { ...s, seq: sub.seq } : s)) } satisfies ConnState);
	}

	private drop(connection: Connection): void {
		for (const sub of ((connection.state ?? {}) as ConnState).subs ?? []) {
			this.unlisten.get(sub.id)?.();
			this.unlisten.delete(sub.id);
		}
	}

	private async onMessage(connection: Connection, message: unknown): Promise<void> {
		let id: JsonRpcId | undefined;
		try {
			if (typeof message !== "string") throw new RpcError("INVALID", "Binary frames are not supported.");
			const request = JSON.parse(message) as { id?: JsonRpcId; method?: string; params?: unknown };
			id = request.id;
			const result = await this.dispatch(connection, String(request.method), request.params ?? {});
			if (id !== undefined) connection.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
		} catch (error) {
			if (id === undefined) return;
			const code: ErrorCode = error instanceof RpcError ? error.code : "INTERNAL";
			connection.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: code === "INVALID" ? -32602 : -32000, message: error instanceof Error ? error.message : String(error), data: { code } } }));
		}
	}

	private async dispatch(connection: Connection, method: string, params: unknown): Promise<unknown> {
		if (!SUPPORTED.has(method)) throw new RpcError("NOT_FOUND", `A chat in Cloudflare can't do that yet (${method}). Bring it back to the Mac for it.`);
		const schema = methods[method as MethodName].params;
		if (!Value.Check(schema, params)) {
			const first = [...Value.Errors(schema, params)][0];
			throw new RpcError("INVALID", `Invalid params for ${method}${first ? `: ${first.instancePath || "/"} ${first.message}` : ""}`);
		}
		const state = (connection.state ?? {}) as ConnState;
		if (method === "engine.hello") {
			const p = params as Params<"engine.hello">;
			if (!this.env.OWNER_TOKEN || !(await sameSecret(p.token, this.env.OWNER_TOKEN))) throw new RpcError("AUTH", "Bad owner token.");
			connection.setState({ ...state, owner: await tokenTag(this.env.OWNER_TOKEN) } satisfies ConnState);
			const model = defaultModel(this.env);
			return { engineId: `cloud:${this.chatId}`, kind: "cloud", version: cloudVersion(this.env), protocolVersion: PROTOCOL_VERSION, capabilities: { runtimes: ["thread"], models: [`${model.provider}/${model.id}`], tools: ["web"] } } satisfies Result<"engine.hello">;
		}
		if (!state.owner || state.owner !== (await tokenTag(this.env.OWNER_TOKEN))) throw new RpcError("AUTH", "Call engine.hello first.");
		const own = (ref: ContainerRef) => {
			if (ref.kind !== "thread" || ref.id !== this.chatId) throw new RpcError("INVALID", `This is chat ${this.chatId}.`);
		};

		switch (method as MethodName) {
			case "sessions.adopt": {
				const { pack } = params as Params<"sessions.adopt">;
				const ref = pack.entry.ref as ContainerRef | undefined;
				if (!ref) throw new RpcError("INVALID", "That isn't a chat.");
				own(ref);
				if (await this.ctx.storage.get(CHAT_KEY)) throw new RpcError("CONFLICT", "That chat is in your cloud already.");
				if (Array.isArray(pack.entry.segments) && pack.entry.segments.length) throw new RpcError("INVALID", "This chat changed who runs it partway, so it moves to your own server, not to Cloudflare.");
				const file = pack.files.find((f) => f.role === "session");
				const messages = file ? piSessionMessages(new TextDecoder().decode(Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)))) : [];
				const movedAt = new Date().toISOString();
				const chat = { ...pack.entry } as StoredChat;
				for (const field of DROPPED) delete chat[field];
				chat.model = this.modelFor(pack.entry.model);
				const { created } = await this.harness.root({
					// pi-durable names a model by `modelId`, where the protocol says `id`.
					agent: { model: { provider: chat.model.provider, modelId: chat.model.id } as never, extensions: [CHAT_PROMPT, this.web] },
					init: async (tx, conversationId) => {
						for (const entry of durableEntries(messages)) await tx.appendEntry(conversationId, entry as never);
					},
				});
				if (!created) throw new RpcError("CONFLICT", "This chat's conversation was here already.");
				chat.movedAt = movedAt;
				await this.save(chat);
				await this.env.REGISTRY.getByName(REGISTRY_NAME).putChat({ id: this.chatId, title: chat.title, movedAt });
				return { ref: this.ref } satisfies Result<"sessions.adopt">;
			}
			case "sessions.subscribe": {
				const p = params as Params<"sessions.subscribe">;
				own(p.ref);
				await this.stored();
				const sub: Subscription = { id: `sub_${crypto.randomUUID().slice(0, 8)}`, seq: 0 };
				const view = await this.attach(connection, sub);
				connection.setState({ ...state, subs: [...(state.subs ?? []), sub] } satisfies ConnState);
				return { subscriptionId: sub.id, snapshot: view.snapshot() } satisfies Result<"sessions.subscribe">;
			}
			case "sessions.unsubscribe": {
				const p = params as Params<"sessions.unsubscribe">;
				this.unlisten.get(p.subscriptionId)?.();
				this.unlisten.delete(p.subscriptionId);
				connection.setState({ ...state, subs: (state.subs ?? []).filter((s) => s.id !== p.subscriptionId) } satisfies ConnState);
				return {};
			}
			case "sessions.open": {
				const p = params as Params<"sessions.open">;
				own(p.ref);
				return (await this.openView()).snapshot();
			}
			case "sessions.submit": {
				const p = params as Params<"sessions.submit">;
				own(p.ref);
				const chat = await this.stored();
				const view = await this.openView();
				const busy = await this.harness.session().busy();
				if (busy && p.whenBusy === "reject") throw new RpcError("BUSY", "The chat is answering.");
				let input: ReturnType<typeof buildInput>;
				try {
					input = buildInput(p.input.text, p.input.attachments);
				} catch (error) {
					if (error instanceof InputError) throw new RpcError("INVALID", error.message);
					throw error;
				}
				const receipt = await this.harness.submit(input.content as never, { whenBusy: p.whenBusy === "steer" ? "steer" : "followUp", ...(p.clientRequestId ? { operationId: p.clientRequestId } : {}), ...(input.entry ? { entry: input.entry as never } : {}) });
				if (busy) view.queued(receipt.operationId, p.input.text);
				await this.save({ ...chat, updatedAt: new Date().toISOString() });
				return { accepted: true, disposition: busy ? "queued" : "started" } satisfies Result<"sessions.submit">;
			}
			case "sessions.abort": {
				const p = params as Params<"sessions.abort">;
				own(p.ref);
				await this.harness.session().abort();
				return {};
			}
			case "sessions.rename": {
				const p = params as Params<"sessions.rename">;
				own(p.ref);
				const chat = await this.stored();
				await this.save({ ...chat, title: p.title.trim() || chat.title });
				await this.env.REGISTRY.getByName(REGISTRY_NAME).putChat({ id: this.chatId, title: this.chat!.title, movedAt: String(chat.movedAt ?? new Date().toISOString()) });
				return {};
			}
			case "sessions.list": {
				const chat = await this.ctx.storage.get<StoredChat>(CHAT_KEY);
				const p = params as Params<"sessions.list">;
				return { sessions: chat && (!p.kind || p.kind === "thread") ? [this.summary(chat)] : [] } satisfies Result<"sessions.list">;
			}
			case "sessions.pack": {
				const p = params as Params<"sessions.pack">;
				own(p.ref);
				const chat = await this.stored();
				if (await this.harness.session().busy()) throw new RpcError("BUSY", `“${chat.title}” is answering. Move it once it's done.`);
				await this.openView();
				const conversation = await this.pi!.conversation(Number(ROOT_SESSION) as never, BACKGROUND_CONTEXT);
				const messages = durableMessages(await conversationEntries(conversation!));
				const text = piSessionFile(messages, { id: crypto.randomUUID(), cwd: "/" });
				return { pack: { entry: { ...chat, ref: this.ref }, files: [{ role: "session", name: `${this.chatId}.jsonl`, data: bytesToBase64(new TextEncoder().encode(text)) }] } } satisfies Result<"sessions.pack">;
			}
			case "sessions.retire":
			case "sessions.delete": {
				const p = params as Params<"sessions.delete">;
				own(p.ref);
				await this.stored();
				await (await this.view?.catch(() => undefined))?.stop();
				this.view = undefined;
				await this.harness.dispose();
				await this.ctx.storage.deleteAll();
				this.chat = undefined;
				await this.env.REGISTRY.getByName(REGISTRY_NAME).removeChat(this.chatId);
				for (const c of this.webSockets.getConnections<ConnState>()) if (c.state?.owner) c.send(JSON.stringify({ jsonrpc: "2.0", method: "catalog.changed", params: { upserted: [], removed: [this.ref] } }));
				return {};
			}
		}
		throw new RpcError("NOT_FOUND", `Unknown method ${method}`);
	}
}

/** Bytes as base64, a chunk at a time (a long history is too big for one `String.fromCharCode` call). */
function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}
