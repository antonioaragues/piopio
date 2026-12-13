/**
 * Live View (docs/spec/30 §4.2, 33 §19): the browser of a conversation away from this Mac, watched and taken over from
 * the app. A Piopio Server streams its own Chromium (the runtime's `CdpBrowser.live`); the Worker streams Browser Run
 * the same way (cloud/src/agent-do.ts). On a Mac the engine relays: the call goes to the conversation's socket (an
 * agent's own, or your server's), and its frames come back to the app that asked, under an id of this Mac's.
 */
import type { ContainerRef, Params } from "@piopio/protocol";
import type { LiveFrame, LiveInput, LiveSession } from "@piopio/runtime";
import { EngineError } from "./models.js";
import type { AgentSocket } from "./cloud.js";

/** Who gets a Live View's frames: the client connection that asked. */
export type LiveClient = { notify(method: string, params: unknown): void; onClose(listener: () => void): void };

/** A browser that streams (a server's Chromium). */
export type LiveBrowser = {
	live(p: { ref: ContainerRef; profile?: string }, onFrame: (frame: LiveFrame) => void, o: { checkUrl?: (url: string) => Promise<string | undefined>; onEnd?: () => void }): Promise<LiveSession>;
	liveView(id: string): LiveSession | undefined;
	/** An agent left: its profile's tabs and saved cookies go. */
	forgetProfile?(profile: string): Promise<void>;
};

type Relayed = { socket: AgentSocket; remoteId: string; stop: () => void };

export class LiveViews {
	private readonly relayed = new Map<string, Relayed>();
	private next = 1;

	constructor(
		private readonly o: {
			/** On a server: its own browser, and the profile a conversation's tabs use. */
			browser?: () => LiveBrowser | undefined;
			profileOf?: (ref: ContainerRef) => string | undefined;
			checkUrl?: (url: string) => Promise<string | undefined>;
			/** On a Mac: the socket a conversation away from it answers on, or nothing when it's here. */
			remote?: (ref: ContainerRef) => AgentSocket | undefined;
		},
	) {}

	async start(ref: ContainerRef, client: LiveClient): Promise<{ liveId: string; url?: string }> {
		const socket = this.o.remote?.(ref);
		if (socket) return this.relay(ref, socket, client);
		const browser = this.o.browser?.();
		if (!browser) throw new EngineError("INVALID", this.o.remote ? "That conversation is on this Mac: watch it in Piopio's own browser." : "This server has no browser (no Chromium here).");
		const profile = this.o.profileOf?.(ref);
		const view = await browser.live({ ref, ...(profile ? { profile } : {}) }, (frame) => client.notify("browser.liveFrame", { liveId: view.id, ...frame }), {
			...(this.o.checkUrl ? { checkUrl: this.o.checkUrl } : {}),
			onEnd: () => client.notify("browser.liveEnded", { liveId: view.id }),
		});
		client.onClose(() => void view.stop());
		return { liveId: view.id };
	}

	async input(liveId: string, event: Params<"browser.liveInput">["event"]): Promise<{ problem?: string }> {
		const relayed = this.relayed.get(liveId);
		if (relayed) return relayed.socket.call<{ problem?: string }>("browser.liveInput", { liveId: relayed.remoteId, event });
		const view = this.o.browser?.()?.liveView(liveId);
		if (!view) throw new EngineError("NOT_FOUND", "That Live View has ended.");
		const problem = await view.input(event as LiveInput);
		return problem ? { problem } : {};
	}

	async stop(liveId: string): Promise<void> {
		const relayed = this.relayed.get(liveId);
		if (relayed) {
			relayed.stop();
			await relayed.socket.call("browser.liveStop", { liveId: relayed.remoteId }).catch(() => undefined);
			return;
		}
		await this.o.browser?.()?.liveView(liveId)?.stop();
	}

	/** From a Mac: started there, its frames passed on to the client under this Mac's id, until it ends either side. */
	private async relay(ref: ContainerRef, socket: AgentSocket, client: LiveClient): Promise<{ liveId: string; url?: string }> {
		const started = await socket.call<{ liveId: string; url?: string }>("browser.liveStart", { ref });
		const liveId = `l${this.next++}`;
		let ended = false;
		const listener = (method: string, params: unknown) => {
			const p = params as { liveId?: string };
			if (p?.liveId !== started.liveId) return;
			if (method === "browser.liveFrame") client.notify("browser.liveFrame", { ...(params as object), liveId });
			else if (method === "browser.liveEnded") end((params as { reason?: string }).reason);
		};
		const end = (reason?: string) => {
			if (ended) return;
			ended = true;
			socket.notifications.delete(listener);
			stopReconnect();
			this.relayed.delete(liveId);
			client.notify("browser.liveEnded", { liveId, ...(reason ? { reason } : {}) });
		};
		socket.notifications.add(listener);
		// A new socket means the stream there ended with the old one.
		const stopReconnect = socket.onReconnect(() => end("The connection to your cloud dropped."));
		this.relayed.set(liveId, { socket, remoteId: started.liveId, stop: () => end() });
		client.onClose(() => void this.stop(liveId));
		return { liveId, ...(started.url ? { url: started.url } : {}) };
	}
}
