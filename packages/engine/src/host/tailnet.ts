/**
 * Private only (docs/spec/33 §5, PS4's switch; PS3): the server on your tailnet (Tailscale), with nothing open to the
 * internet. Two ways in:
 *
 * - **host:** the machine is on a tailnet already (Tailscale installed there, `tailscale ip -4` answers): the front
 *   door listens on that address only.
 * - **userspace:** it isn't (the image, a fresh VPS): the server runs its own `tailscaled` in userspace networking mode
 *   (no TUN device, so it works in a container), with its state in the data folder, and joins with the auth key you
 *   pasted. Connections to its tailnet address arrive on this machine's loopback, so the front door listens there.
 *
 * The auth key goes to `tailscale up` in a file only this user can read, removed right after (`--auth-key=file:`), never
 * on a command line `ps` shows, and it isn't kept: the node key tailscaled stores is what stays.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineError } from "../models.js";

export type PrivateMode = { mode: "host" | "userspace"; address: string };

/** Runs a command, its stdout on success; a refusal with its last line of stderr otherwise. */
function run(command: string, args: string[], timeoutMs = 30_000): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		let err = "";
		const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
		child.stdout.on("data", (b: Buffer) => (out += b));
		child.stderr.on("data", (b: Buffer) => (err += b));
		child.on("error", (error) => (clearTimeout(timer), reject(new Error(`${command} isn't available (${error.message}).`))));
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(out);
			else reject(new Error(err.trim().split("\n").pop() || `${command} failed (${code}).`));
		});
	});
}

export class Tailnet {
	private daemon?: ChildProcess;
	private readonly dir: string;

	constructor(
		home: string,
		private readonly cli = process.env.PIOPIO_TAILSCALE ?? "tailscale",
		private readonly daemonCommand = process.env.PIOPIO_TAILSCALED ?? "tailscaled",
	) {
		this.dir = join(home, "tailscale");
	}

	private get socket(): string {
		return join(this.dir, "tailscaled.sock");
	}

	/** This machine's tailnet IPv4 address: the system's Tailscale, or (`own`) the server's own tailscaled. */
	async address(own: boolean): Promise<string | undefined> {
		const out = await run(this.cli, [...(own ? ["--socket", this.socket] : []), "ip", "-4"], 10_000).catch(() => "");
		const ip = out.trim().split("\n")[0]?.trim();
		return ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? ip : undefined;
	}

	/** Joins the tailnet: the machine's own Tailscale when it has one, else the server's, with `authKey`. */
	async join(authKey?: string): Promise<PrivateMode> {
		const host = await this.address(false);
		if (host) return { mode: "host", address: host };
		if (!authKey?.trim()) throw new Error("This server isn't on a tailnet yet. Paste a Tailscale auth key (a one-off key is best).");
		await this.start();
		const tmp = mkdtempSync(join(this.dir, "key-"));
		try {
			const file = join(tmp, "key");
			writeFileSync(file, authKey.trim(), { mode: 0o600 });
			await run(this.cli, ["--socket", this.socket, "up", `--auth-key=file:${file}`, "--hostname=piopio-server"], 90_000);
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
		const address = await this.address(true);
		if (!address) throw new Error("Tailscale joined, but gave this server no address.");
		return { mode: "userspace", address };
	}

	/** After a restart, in userspace mode: the server's tailscaled again (its state brings the node back). */
	async resume(mode: PrivateMode): Promise<void> {
		if (mode.mode === "userspace") await this.start();
	}

	/** The server's own tailscaled, in userspace networking mode, until it answers. */
	private async start(): Promise<void> {
		if (this.daemon && this.daemon.exitCode === null) return;
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		this.daemon = spawn(this.daemonCommand, ["--tun=userspace-networking", `--state=${join(this.dir, "state")}`, `--socket=${this.socket}`], { stdio: "ignore" });
		this.daemon.on("error", () => undefined);
		for (let i = 0; i < 50; i++) {
			if (this.daemon.exitCode !== null) throw new Error("tailscaled stopped as it started.");
			if (await run(this.cli, ["--socket", this.socket, "status", "--json"], 5_000).then(() => true, () => false)) return;
			await new Promise((r) => setTimeout(r, 200));
		}
		throw new Error("tailscaled didn't answer.");
	}

	stop(): void {
		this.daemon?.kill("SIGTERM");
	}
}

/** Where the front door listens: everywhere (public), the tailnet address (host), or loopback (userspace). */
export function bindAddress(mode?: PrivateMode): string {
	if (!mode) return "0.0.0.0";
	return mode.mode === "host" ? mode.address : "127.0.0.1";
}

/**
 * The server's side of Private only (`server.private`): `join` the tailnet; `close` the public door once the Mac reached
 * it there (kept across restarts in server.json); `open` it again. The door moves after the answer has gone out.
 */
export function privateSteps(o: { tailnet: Tailnet; state: { privateMode(): PrivateMode | undefined; setPrivate(mode: PrivateMode | undefined): void }; rebind: (host: string) => Promise<void>; log: (line: string) => void }) {
	let joined: PrivateMode | undefined;
	const rebindSoon = (host: string) => setTimeout(() => void o.rebind(host).catch((error: unknown) => o.log(`piopio-server: couldn't listen on ${host} (${(error as Error).message})`)), 300);
	return async (step: "join" | "close" | "open", authKey?: string): Promise<{ address?: string }> => {
		if (step === "join") {
			joined = await o.tailnet.join(authKey).catch((error: unknown) => {
				throw new EngineError("INVALID", (error as Error).message);
			});
			return { address: joined.address };
		}
		if (step === "close") {
			const mode = joined ?? o.state.privateMode();
			if (!mode) throw new EngineError("INVALID", "Join the tailnet first.");
			o.state.setPrivate(mode);
			rebindSoon(bindAddress(mode));
			return { address: mode.address };
		}
		o.state.setPrivate(undefined);
		rebindSoon(bindAddress(undefined));
		return {};
	};
}
