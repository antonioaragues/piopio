/**
 * Linear's and Jira's events, on a Piopio Server (docs/spec/56 SF32, FA-5b): a webhook you add there, with the address
 * and secret Setup shows, tells the factory to look at once instead of in up to 5 minutes.
 *
 * - `POST /v1/hooks/<tracker>/<factory>` on the server's public door. Only a signed one counts: Linear's
 *   `Linear-Signature` (HMAC-SHA256 of the body, in hex) with its `webhookTimestamp` within a minute, and Jira's
 *   `X-Hub-Signature` (`sha256=` and the same). Anything else is refused and does nothing.
 * - An event is only "look now": its body isn't read as the issue. The intake reads the tracker itself, as it does
 *   every 5 minutes, which still runs, so an event that's lost changes nothing but how soon.
 * - The secret is the factory's own, one for each tracker, kept in the server's secret store, and made the first time
 *   Setup asks for it.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Tracker } from "./model.js";
import type { Factories } from "./service.js";
import { TRACKERS } from "./trackers.js";

/** The most an event's body may be. Linear's and Jira's are a few kilobytes. */
export const EVENT_BYTES = 1024 * 1024;
/** How old Linear's timestamp may be: a replayed event is refused. */
const FRESH_MS = 60_000;

export type EventsHost = {
	secrets: { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void> };
	/** Looks at the factory's sources now. */
	look(factory: string): void;
	log(line: string): void;
	now?: () => number;
};

export class FactoryEvents {
	constructor(
		private readonly factories: Factories,
		private readonly host: EventsHost,
	) {}

	/** Where a tracker's events go, from the server's own address. */
	static path(tracker: Tracker, factory: string): string {
		return `/v1/hooks/${tracker}/${factory}`;
	}

	/** The factory's and tracker's from a path, if it's one of these. */
	static owns(path: string): { tracker: Tracker; factory: string } | undefined {
		const m = /^\/v1\/hooks\/(linear|jira)\/(f-[0-9a-f]{8})$/.exec(path);
		return m ? { tracker: m[1] as Tracker, factory: m[2]! } : undefined;
	}

	/** The secret a webhook signs with: made once, then the same. */
	async secret(factory: string, tracker: Tracker): Promise<string> {
		this.factories.get(factory);
		if (!TRACKERS.includes(tracker)) throw new Error(`No ${tracker} here.`);
		const name = secretName(factory, tracker);
		const had = await this.host.secrets.get(name);
		if (had) return had;
		const made = randomBytes(24).toString("base64url");
		await this.host.secrets.set(name, made);
		return made;
	}

	/** An event as it came: 204 when it made the factory look, else the status and why. */
	async receive(tracker: Tracker, factory: string, headers: Record<string, string | string[] | undefined>, body: Buffer): Promise<{ status: number; error?: string }> {
		const f = this.factories.list().find((x) => x.id === factory);
		if (!f || !f.sources?.[tracker] || !this.factories.runsHere(factory)) return { status: 404, error: "Not found" };
		const secret = await this.host.secrets.get(secretName(factory, tracker));
		if (!secret) return { status: 401, error: "No secret was made for this" };
		const header = (name: string) => {
			const v = headers[name];
			return (Array.isArray(v) ? v[0] : v)?.trim();
		};
		const signed = tracker === "linear" ? header("linear-signature") : header("x-hub-signature")?.replace(/^sha256=/i, "");
		if (!signed || !same(signed, createHmac("sha256", secret).update(body).digest("hex"))) return { status: 401, error: "Bad signature" };
		if (tracker === "linear") {
			let at: unknown;
			try {
				at = (JSON.parse(body.toString("utf8")) as { webhookTimestamp?: unknown }).webhookTimestamp;
			} catch {
				return { status: 400, error: "Not JSON" };
			}
			if (typeof at !== "number" || Math.abs((this.host.now ?? Date.now)() - at) > FRESH_MS) return { status: 401, error: "Too old" };
		}
		this.host.look(factory);
		return { status: 204 };
	}
}

const secretName = (factory: string, tracker: Tracker) => `factory.${factory}.${tracker}-events`;

function same(a: string, b: string): boolean {
	const x = Buffer.from(a.toLowerCase());
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}
