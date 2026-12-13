/**
 * App services (docs/spec/03-engine-protocol §3.12): things only the Mac app can do, asked for with reverse
 * requests. Clients say in `engine.hello` which they answer. The newest client is asked first; with none (background
 * mode, app closed) the call fails with `AppUnavailable` and the tool says so.
 */
import type { ReverseParams, ReverseResult } from "@piopio/protocol";
import { AppUnavailable } from "@piopio/runtime";

export type AppToolRequester = (params: ReverseParams<"app.tool">) => Promise<ReverseResult<"app.tool">>;

export class AppServices {
	private tools: { requester: AppToolRequester; browser: boolean; visuals: boolean; computer: boolean; computerActs: boolean }[] = [];
	private listeners = new Set<() => void>();

	/** Called when a client starts or stops answering `app.tool` (what tools can be offered changes). */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	}

	private changed(): void {
		for (const l of this.listeners) l();
	}

	/**
	 * A client that answers `app.tool` (and the browser's tools when it said `browser`, the check of visuals when it said
	 * `visuals`, computer use's reading tools when it said `computer` and its acting ones with `computer.act`); returns
	 * an unregister function.
	 */
	addToolServer(requester: AppToolRequester, options: { browser?: boolean; visuals?: boolean; computer?: boolean; computerActs?: boolean } = {}): () => void {
		const entry = { requester, browser: options.browser ?? false, visuals: options.visuals ?? false, computer: options.computer ?? false, computerActs: options.computerActs ?? false };
		this.tools.push(entry);
		this.changed();
		return () => {
			this.tools = this.tools.filter((r) => r !== entry);
			this.changed();
		};
	}

	get connected(): boolean {
		return this.tools.length > 0;
	}

	/** A connected client (the Mac app, or a server's Chromium) runs the browser's tools. */
	get browser(): boolean {
		return this.tools.some((t) => t.browser);
	}

	/** A connected client runs computer use's tools (docs/spec/23): until one does, conversations don't get them. */
	get computer(): boolean {
		return this.tools.some((t) => t.computer);
	}

	/** A connected client can act in apps (computer use U2), not only look. */
	get computerActs(): boolean {
		return this.tools.some((t) => t.computerActs);
	}

	async tool(params: ReverseParams<"app.tool">): Promise<ReverseResult<"app.tool">> {
		let last: unknown;
		const browser = params.groups.includes("browser");
		const visuals = params.groups.includes("visuals");
		const computer = params.groups.includes("computer");
		for (const { requester } of [...this.tools].reverse().filter((t) => (!browser || t.browser) && (!visuals || t.visuals) && (!computer || t.computer))) {
			try {
				return await requester(params);
			} catch (error) {
				// Words for the model (a server's "the owner's Mac is away") win over another server's "not mine".
				if (!(last instanceof AppUnavailable && last.forModel)) last = error;
			}
		}
		if (last) throw last instanceof Error ? last : new Error(String(last));
		throw new AppUnavailable("No Mac app is connected.");
	}
}
