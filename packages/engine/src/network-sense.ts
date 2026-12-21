/**
 * Noticing that the network went away (docs/spec/58 §18). A model request open when the Wi-Fi goes off hears nothing
 * until macOS gives up on its socket, about 70 s in the first real trial, and the conversation looks busy meanwhile.
 * This looks at the Mac's interfaces every few seconds: no routable address on any of them (only loopback and
 * link-local ones) means no network. Gone for `graceMs`, it says so once (`down`), so the open model requests can be
 * cut and pi's retries, then the wait for the model (PU10), start at once. Back, it says so once (`up`).
 *
 * In the engine, not the app, so it holds with the app closed and on a server. A false "no network" would cut live
 * requests, so it's strict: any interface with a routable address counts as a network, VPNs included.
 */
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

export const NETWORK_CHECK_MS = 2_000;
export const NETWORK_GRACE_MS = 5_000;

/** Whether some interface has an address beyond this Mac: not loopback, not link-local (169.254/16, fe80::/10). */
export function hasNetwork(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): boolean {
	return Object.values(interfaces).some((addresses) =>
		(addresses ?? []).some((a) => !a.internal && (a.family === "IPv4" ? !a.address.startsWith("169.254.") : !/^fe[89ab]/i.test(a.address))),
	);
}

export class NetworkSense {
	private timer?: ReturnType<typeof setInterval>;
	private online = true;
	private goneSince?: number;

	constructor(
		private readonly on: { down(): void; up(): void },
		private readonly look: () => boolean = () => hasNetwork(),
		private readonly now: () => number = Date.now,
		private readonly everyMs = NETWORK_CHECK_MS,
		private readonly graceMs = NETWORK_GRACE_MS,
	) {}

	start(): void {
		if (this.timer) return;
		this.timer = setInterval(() => this.check(), this.everyMs);
		this.timer.unref?.();
	}

	/** One look: down once after the grace, up once when it's back. */
	check(): void {
		if (this.look()) {
			this.goneSince = undefined;
			if (!this.online) {
				this.online = true;
				this.on.up();
			}
			return;
		}
		this.goneSince ??= this.now();
		if (this.online && this.now() - this.goneSince >= this.graceMs) {
			this.online = false;
			this.on.down();
		}
	}

	stop(): void {
		clearInterval(this.timer);
		this.timer = undefined;
	}
}
