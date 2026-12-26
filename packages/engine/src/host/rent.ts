/**
 * Rent one (docs/spec/33 §4.1, PS1): a Piopio Server made from the app with a provider's API token. Hetzner Cloud
 * first (PS5). The Mac creates the machine with a firewall that opens 443 only, and a first-boot script (cloud-init)
 * that installs Docker and runs the image with a one-time pairing code the Mac made; then it waits for the server to
 * answer and pairs with that code, as with a server you started yourself.
 *
 * Hetzner keeps a machine's user data, so nothing in it outlives the first minutes: the pairing code works once and
 * for fifteen minutes, and is replaced by the owner's token the server makes.
 *
 * Prices and sizes are read from the provider's API each time, never written here (they change).
 */
import { randomInt } from "node:crypto";

export const HETZNER_API = "https://api.hetzner.cloud/v1";
/** The image a rented server runs (scripts/server-image.sh builds it; a release publishes it). */
export const SERVER_IMAGE = process.env.PIOPIO_SERVER_IMAGE ?? "ghcr.io/antonioaragues/piopio-server";
/** What Piopio names and labels what it makes, so Remove finds it again and nothing else. */
export const LABEL = { "made-by": "piopio" };

export type RentOption = { id: string; label: string; cores: number; memoryGB: number; diskGB: number; monthlyEur?: number; locations: string[] };
export type RentChoice = { serverType: string; location: string };
export type Rented = { serverId: number; firewallId?: number; ip: string; name: string; location: string; serverType: string; monthlyEur?: number };

/** The size recommended (33 §4.1: 2 vCPU, 4 GB, 40 GB disk), else the closest bigger one. */
const RECOMMENDED = { cores: 2, memoryGB: 4, diskGB: 40 };

/**
 * How every server Piopio installs runs the image (Rent one's first boot, a Linux machine over SSH): restarted with
 * Docker, in two containers from one image (the second is the workshop), its data in the volume "piopio", its port published, and the Mac's one-time pairing code when it has one.
 * `host` is written into the server's own certificate (a shell variable such as `$IP` works in a script).
 */
export function dockerRuns(o: { image: string; version: string; host: string; publish: number; code?: string }): string[] {
	return [
		`run -d --name piopio --restart unless-stopped -p ${o.publish}:8443 -v piopio:/data -v piopio-exec:/run/exec:ro -v piopio-proxy:/run/proxy -e PIOPIO_WORKSHOP=1 -e PIOPIO_PUBLIC_HOST=${o.host}${o.code ? ` -e PIOPIO_PAIRING_CODE=${o.code}` : ""} ${o.image}:${o.version}`,
		// The workshop (docs/spec/56 SF37): the projects' files and their commands, with no network, no key and a system
		// they can't change. Its folder with the filter's socket is read-only. Root there only changes user.
		`run -d --name ${WORKSHOP} --restart unless-stopped --network none --read-only --tmpfs /tmp --tmpfs /data:ro,size=4k --security-opt no-new-privileges --cap-drop ALL --cap-add CHOWN --cap-add SETUID --cap-add SETGID --cap-add KILL --cap-add DAC_OVERRIDE --pids-limit 2048 --no-healthcheck --user 0 -v piopio-work:/work -v piopio-exec:/run/exec -v piopio-proxy:/run/proxy:ro ${o.image}:${o.version} workshop`,
	];
}

const WORKSHOP = "piopio-workshop";
/** What Piopio leaves on a machine with Docker: its containers and their volumes. */
export const DOCKER_CONTAINERS = `piopio ${WORKSHOP}`;
export const DOCKER_VOLUMES = "piopio piopio-work piopio-exec piopio-proxy";

/** The first-boot script: Docker, then the image with its data in a volume and the Mac's pairing code. */
export function cloudInit(options: { image: string; version: string; code: string }): string {
	return [
		"#cloud-config",
		"package_update: true",
		"packages: [docker.io]",
		"runcmd:",
		"  - systemctl enable --now docker",
		"  - IP=$(curl -fsS http://169.254.169.254/hetzner/v1/metadata/public-ipv4 || hostname -I | cut -d' ' -f1)",
		...dockerRuns({ ...options, host: "$IP", publish: 443 }).map((run) => `  - docker ${run}`),
		"",
	].join("\n");
}

/** A pairing code as the server prints them. */
export function newPairingCode(): string {
	const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
	const raw = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");
	return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export class HetznerApi {
	constructor(
		private readonly token: string,
		private readonly fetchImpl: typeof fetch = fetch,
		private readonly base = HETZNER_API,
	) {}

	private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
		let res: Response;
		try {
			res = await this.fetchImpl(`${this.base}${path}`, {
				method,
				headers: { Authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
				...(body ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(30_000),
			});
		} catch (error) {
			throw new RentError("unavailable", `Hetzner didn't answer (${(error as Error).message}).`);
		}
		if (res.status === 204) return undefined as T;
		const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } } & T;
		if (res.status === 401 || res.status === 403) throw new RentError("auth", "Hetzner refused that token. Make one with Read & Write in your project's Security › API tokens.");
		if (!res.ok) throw new RentError(res.status === 404 ? "not_found" : "unavailable", `Hetzner: ${json.error?.message ?? res.statusText} (${res.status})`);
		return json;
	}

	/** The sizes to choose from, with their monthly price in the location's currency (euros), cheapest first. */
	async options(): Promise<{ options: RentOption[]; recommended?: RentChoice; locations: { id: string; label: string }[] }> {
		const [{ server_types }, { locations }] = await Promise.all([
			this.call<{ server_types: { name: string; description: string; cores: number; memory: number; disk: number; architecture?: string; deprecation?: unknown; prices: { location: string; price_monthly: { gross: string } }[] }[] }>("GET", "/server_types?per_page=50"),
			this.call<{ locations: { name: string; city: string; country: string }[] }>("GET", "/locations"),
		]);
		const options = server_types
			.filter((t) => !t.deprecation && t.prices.length)
			.map((t) => {
				const monthly = Math.min(...t.prices.map((p) => Number(p.price_monthly.gross)).filter((n) => Number.isFinite(n)));
				return { id: t.name, label: `${t.description || t.name}${t.architecture === "arm" ? " (Arm)" : ""}`, cores: t.cores, memoryGB: t.memory, diskGB: t.disk, ...(Number.isFinite(monthly) ? { monthlyEur: Math.round(monthly * 100) / 100 } : {}), locations: t.prices.map((p) => p.location) };
			})
			.sort((a, b) => (a.monthlyEur ?? Infinity) - (b.monthlyEur ?? Infinity));
		const fits = options.find((o) => o.cores >= RECOMMENDED.cores && o.memoryGB >= RECOMMENDED.memoryGB && o.diskGB >= RECOMMENDED.diskGB);
		const location = fits?.locations[0];
		return {
			options,
			...(fits && location ? { recommended: { serverType: fits.id, location } } : {}),
			locations: locations.map((l) => ({ id: l.name, label: `${l.city}, ${l.country}` })),
		};
	}

	/** A firewall that lets in HTTPS only (33 §4.1 step 4), made once and reused. */
	private async firewall(): Promise<number> {
		const { firewalls } = await this.call<{ firewalls: { id: number; name: string }[] }>("GET", "/firewalls?label_selector=made-by%3Dpiopio");
		const mine = firewalls.find((f) => f.name === "piopio-server");
		if (mine) return mine.id;
		const any = ["0.0.0.0/0", "::/0"];
		const made = await this.call<{ firewall: { id: number } }>("POST", "/firewalls", { name: "piopio-server", labels: LABEL, rules: [{ direction: "in", protocol: "tcp", port: "443", source_ips: any, description: "Piopio" }] });
		return made.firewall.id;
	}

	/** Creates the machine; resolves once Hetzner gave it an address (it's still booting). */
	async create(choice: RentChoice, userData: string): Promise<Rented> {
		const firewallId = await this.firewall();
		const name = `piopio-${choice.location}-${randomInt(36 ** 4).toString(36).padStart(4, "0")}`;
		const made = await this.call<{ server: { id: number; public_net: { ipv4?: { ip: string } } } }>("POST", "/servers", {
			name,
			server_type: choice.serverType,
			image: "debian-12",
			location: choice.location,
			user_data: userData,
			labels: LABEL,
			firewalls: [{ firewall: firewallId }],
			public_net: { enable_ipv4: true, enable_ipv6: true },
		});
		const ip = made.server.public_net.ipv4?.ip;
		if (!ip) throw new RentError("unavailable", "Hetzner made the server without an IPv4 address.");
		return { serverId: made.server.id, firewallId, ip, name, location: choice.location, serverType: choice.serverType };
	}

	/**
	 * Private only (33 §5): the machine behind a firewall that lets nothing in (`piopio-private`, made once), or back
	 * behind the HTTPS one. Tailscale reaches it from the inside out, so it needs no open port.
	 */
	async setPrivate(serverId: number, on: boolean): Promise<void> {
		const open = await this.firewall();
		const { firewalls } = await this.call<{ firewalls: { id: number; name: string }[] }>("GET", "/firewalls?label_selector=made-by%3Dpiopio");
		const closed = firewalls.find((f) => f.name === "piopio-private")?.id ?? (await this.call<{ firewall: { id: number } }>("POST", "/firewalls", { name: "piopio-private", labels: LABEL, rules: [] })).firewall.id;
		const resources = { apply_to: [{ type: "server", server: { id: serverId } }] };
		const [add, remove] = on ? [closed, open] : [open, closed];
		await this.call("POST", `/firewalls/${add}/actions/apply_to_resources`, resources);
		await this.call("POST", `/firewalls/${remove}/actions/remove_from_resources`, { remove_from: resources.apply_to }).catch((error: unknown) => {
			if (!(error instanceof RentError && error.kind === "not_found")) throw error;
		});
	}

	/** Deletes the machine (the bill stops); the firewall stays for the next one. */
	async remove(serverId: number): Promise<void> {
		await this.call("DELETE", `/servers/${serverId}`).catch((error: unknown) => {
			if (error instanceof RentError && error.kind === "not_found") return;
			throw error;
		});
	}
}

export class RentError extends Error {
	constructor(
		readonly kind: "auth" | "unavailable" | "not_found",
		message: string,
	) {
		super(message);
	}
}
