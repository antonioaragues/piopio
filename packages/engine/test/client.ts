/** Minimal Engine Protocol client for tests and scripts. */
import { createConnection, type Socket } from "node:net";
import type { SessionEventsNotification } from "@piopio/protocol";

export class TestClient {
	private buf = "";
	private id = 1;
	private waiters = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
	readonly events: SessionEventsNotification[] = [];
	readonly notifications: { method: string; params: any }[] = [];
	private eventListeners: ((n: SessionEventsNotification) => void)[] = [];
	secrets: Record<string, string> = {};
	/** Answers `app.tool` like the Mac app (when the client said it serves it in engine.hello). */
	appTool?: (params: any) => any;
	/** Answers `app.consent` like the Mac app's sheet (outside agents, docs/spec/41). */
	appConsent?: (params: any) => any;

	private constructor(private readonly socket: Socket) {
		socket.setEncoding("utf8");
		socket.on("data", (d: string) => {
			this.buf += d;
			let i: number;
			while ((i = this.buf.indexOf("\n")) !== -1) {
				const line = this.buf.slice(0, i);
				this.buf = this.buf.slice(i + 1);
				if (line) this.onMessage(JSON.parse(line));
			}
		});
	}

	static connect(path: string): Promise<TestClient> {
		return new Promise((resolve, reject) => {
			const s = createConnection(path, () => resolve(new TestClient(s)));
			s.once("error", reject);
		});
	}

	call<T = any>(method: string, params: unknown = {}): Promise<T> {
		const id = this.id++;
		this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		return new Promise((resolve, reject) => this.waiters.set(id, { resolve, reject }));
	}

	onEvents(listener: (n: SessionEventsNotification) => void) {
		this.eventListeners.push(listener);
	}

	/** Resolves when an event batch satisfies `predicate`. */
	waitFor(predicate: (n: SessionEventsNotification) => boolean, timeoutMs = 10_000): Promise<void> {
		if (this.events.some(predicate)) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const t = setTimeout(() => reject(new Error("timeout waiting for events")), timeoutMs);
			this.onEvents((n) => {
				if (predicate(n)) {
					clearTimeout(t);
					resolve();
				}
			});
		});
	}

	close() {
		this.socket.end();
	}

	private onMessage(m: any) {
		if (m.method && !("id" in m)) this.notifications.push({ method: m.method, params: m.params });
		if (m.method === "session.events") {
			this.events.push(m.params);
			for (const l of this.eventListeners) l(m.params);
		} else if (m.method === "secrets.get") {
			this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { value: this.secrets[m.params.name] ?? null } })}\n`);
		} else if (m.method === "secrets.set") {
			this.secrets[m.params.name] = m.params.value;
			this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} })}\n`);
		} else if (m.method === "secrets.delete") {
			delete this.secrets[m.params.name];
			this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} })}\n`);
		} else if (m.method === "app.consent") {
			Promise.resolve()
				.then(() => (this.appConsent ? this.appConsent(m.params) : { decision: "deny" }))
				.then((result) => this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result })}\n`));
		} else if (m.method === "app.tool") {
			// The handler may answer later (a promise), as a page load does.
			Promise.resolve()
				.then(() => (this.appTool ? this.appTool(m.params) : { ok: false, output: "no handler" }))
				.then(
					(result) => this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result })}\n`),
					(error: Error) => this.socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: error.message } })}\n`),
				);
		} else if ("id" in m) {
			const w = this.waiters.get(m.id);
			this.waiters.delete(m.id);
			if (m.error) w?.reject(Object.assign(new Error(m.error.message), { data: m.error.data }));
			else w?.resolve(m.result);
		}
	}
}

/**
 * Answers a decision as the Mac app does (docs/spec/57 PP6): reads it as it waits now, then answers for that content.
 * `id`: "conversation:<session>:a:<approval>" for a chat's connector card, "side:<conversation>:<offer>" for a side
 * offer, and so on. Throws when nothing waits under that id.
 */
export async function answerDecision(client: TestClient, id: string, answer: string, extra: { note?: string; plan?: { summary: string; steps: string[] }; args?: unknown } = {}): Promise<{ result: string; ref?: { kind: "build" | "thread" | "agent"; id: string }; askAlways?: boolean }> {
	const { decision } = (await client.call("decisions.get", { id })) as { decision?: { hash: string } };
	if (!decision) throw new Error(`Nothing waits as ${id}.`);
	return (await client.call("decisions.answer", { decision: id, answer, hash: decision.hash, ...extra })) as never;
}
