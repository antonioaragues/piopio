/**
 * Outside agents (docs/spec/41): the engine's side of Settings › Permissions › Outside agents. Off by default (PM1); on, it serves
 * MCP on loopback (server.ts) and remembers that across restarts. The Mac app answers consent (`app.consent`) while it's
 * connected; without it a new client can't connect, and clients with a grant keep working.
 */
import { join } from "node:path";
import type { OutsideScope, OutsideStatus } from "@piopio/protocol";
import { EngineError } from "../models.js";
import { OutsideServer, DEFAULT_OUTSIDE_PORT, type Consent } from "./server.js";
import { OutsideStore } from "./store.js";
import type { OutsideHost } from "./tools.js";
import type { OutsideWorkHost } from "./work.js";

export class Outside {
	readonly store: OutsideStore;
	private readonly server: OutsideServer;
	private readonly consenters: Consent[] = [];
	private problem?: string;

	constructor(
		home: string,
		host: OutsideHost,
		private readonly options: { port?: number; fetch?: typeof fetch; log?: (line: string) => void; work?: OutsideWorkHost; isChild?: (req: import("node:http").IncomingMessage) => Promise<boolean> } = {},
	) {
		this.store = new OutsideStore(join(home, "outside.db"));
		this.server = new OutsideServer(this.store, host, () => this.consenters.at(-1), {
			...(options.fetch ? { fetch: options.fetch } : {}),
			...(options.log ? { log: options.log } : {}),
			...(options.work ? { work: options.work } : {}),
			...(options.isChild ? { isChild: options.isChild } : {}),
		});
	}

	/** The app's consent sheet while it's connected; the newest connection answers. */
	addConsenter(consent: Consent): () => void {
		this.consenters.push(consent);
		return () => {
			const i = this.consenters.indexOf(consent);
			if (i >= 0) this.consenters.splice(i, 1);
		};
	}

	get appOpen(): boolean {
		return this.consenters.length > 0;
	}

	/** Starts serving if it was on when the engine stopped. */
	async start(): Promise<void> {
		if (this.store.enabled) await this.listen();
	}

	private async listen(): Promise<void> {
		try {
			await this.server.listen(this.options.port ?? (Number(process.env.PIOPIO_OUTSIDE_PORT) || DEFAULT_OUTSIDE_PORT));
			delete this.problem;
		} catch (error) {
			this.problem = (error as Error).message;
			this.options.log?.(`Outside agents are off: ${this.problem}`);
		}
	}

	async enable(enabled: boolean): Promise<OutsideStatus> {
		this.store.enabled = enabled;
		if (enabled) await this.listen();
		else {
			delete this.problem;
			await this.server.close();
		}
		return this.status();
	}

	status(): OutsideStatus {
		const listening = this.store.enabled && this.server.port > 0 && !this.problem;
		return {
			enabled: this.store.enabled,
			...(listening ? { url: this.server.url } : {}),
			...(this.problem ? { problem: this.problem } : {}),
			grants: this.store.grants().map((g) => this.store.info(g)),
		};
	}

	updateGrant(id: string, scope: OutsideScope) {
		const g = this.store.update(id, scope);
		if (!g) throw new EngineError("NOT_FOUND", "That client's access is gone.");
		return this.store.info(g);
	}

	activity(id: string) {
		if (!this.store.find(id)) throw new EngineError("NOT_FOUND", "That client's access is gone.");
		return this.store.activity(id);
	}

	local(client: string) {
		return this.server.local(client.trim().slice(0, 80) || "A local MCP client");
	}

	async revoke(id: string): Promise<void> {
		if (!this.store.revoke(id)) throw new EngineError("NOT_FOUND", "That client's access is gone.");
		await this.server.dropGrant(id);
	}

	async close(): Promise<void> {
		await this.server.close();
		this.store.close();
	}
}
