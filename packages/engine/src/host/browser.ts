/**
 * The server's own browser (docs/spec/33 PS3; 22's tools, K6 on a server): Chromium, headless, driven over the DevTools
 * protocol (`ws`, no other dependency). It answers the same `app.tool` calls the Mac app answers for `browser_*`
 * (tools/browser-tools.ts registers nothing new: the engine sends them here when no Mac app is connected to this
 * engine), so chats, Build sessions and agents on a server have a browser with the Mac off.
 *
 * Each conversation has its own tabs. Your profile (`--user-data-dir` in the data folder) keeps sign-ins across
 * restarts; an agent's own profile (`agent:<id>`) is a browser context of its own, kept while the server runs. Acting
 * on a site follows the same rule as on the Mac: the engine sends the sites the model may act on, and a page on any
 * other site answers `needsSite` without doing anything. Password, one-time code and card fields are left out of the
 * map and refuse typing.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ReverseParams, ReverseResult } from "@piopio/protocol";
import { CdpBrowser, cdpOverSocket, type CdpLike, type CookieJar, type SavedCookie } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

type Params = ReverseParams<"app.tool">;
type Result = ReverseResult<"app.tool">;

/** Where Chromium is: `PIOPIO_CHROMIUM`, else the usual places on Linux and macOS. */
export function findChromium(): string | undefined {
	const candidates = [process.env.PIOPIO_CHROMIUM, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"];
	return candidates.find((c): c is string => Boolean(c) && existsSync(c!));
}

/** Chromium's DevTools endpoint, with Node's own WebSocket, as the runtime's client. */
function openCdp(url: string, onClose: () => void): Promise<CdpLike> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		ws.addEventListener("open", () => resolve(cdpOverSocket(ws as never, onClose)), { once: true });
		ws.addEventListener("error", () => reject(new Error("Couldn't reach Chromium's DevTools.")), { once: true });
	});
}

/**
 * The server's own browser: the Chromium found here, started headless with its profile in the data folder, driven by
 * the runtime's `CdpBrowser` (the same as the Worker's on Browser Run).
 */
export class ServerBrowser {
	private process?: ChildProcess;
	private readonly browser: CdpBrowser;

	constructor(
		private readonly home: string,
		private readonly chromium: string,
		private readonly options: { noSandbox?: boolean; log?: (line: string) => void } = {},
	) {
		// Sign-ins outlive Chromium (33 §20): each profile's cookies in the data folder (in its encrypted backups too).
		this.browser = new CdpBrowser(() => this.launch(), "This server's", fileCookieJar(join(home, "browser", "cookies")));
	}

	tool(p: Params): Promise<Result> {
		return this.browser.tool(p);
	}

	/** Live View (33 §19): a conversation's tab streamed to the owner's Mac. */
	live(...args: Parameters<CdpBrowser["live"]>): ReturnType<CdpBrowser["live"]> {
		return this.browser.live(...args);
	}

	liveView(id: string): ReturnType<CdpBrowser["liveView"]> {
		return this.browser.liveView(id);
	}

	/** An agent left this server: its tabs close and its saved cookies are deleted. */
	forgetProfile(profile: string): Promise<void> {
		return this.browser.forgetProfile(profile);
	}

	private async launch(): Promise<CdpLike> {
		const profile = join(this.home, "browser", "profile");
		mkdirSync(profile, { recursive: true, mode: 0o700 });
		const portFile = join(profile, "DevToolsActivePort");
		rmSync(portFile, { force: true });
		const args = ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1280,900", ...(this.options.noSandbox ? ["--no-sandbox"] : []), "about:blank"];
		const process = spawn(this.chromium, args, { stdio: "ignore" });
		this.process = process;
		process.on("exit", () => this.browser.lost());
		for (let i = 0; i < 100; i++) {
			if (existsSync(portFile)) {
				const [port, path] = readFileSync(portFile, "utf8").split("\n");
				if (port && path) return openCdp(`ws://127.0.0.1:${port.trim()}${path.trim()}`, () => this.browser.lost());
			}
			if (process.exitCode !== null) throw new Error("Chromium stopped as it started.");
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error("Chromium didn't start.");
	}

	stop(): void {
		this.browser.close();
		this.process?.kill("SIGTERM");
	}
}

/** A profile's cookies as a file (mode 600) per profile in `dir`, written whole each time. */
export function fileCookieJar(dir: string): CookieJar {
	const file = (profile: string) => join(dir, `${profile.replace(/[^\w.-]/g, "_")}.json`);
	return {
		load: async (profile) => readJsonFile<SavedCookie[] | undefined>(file(profile), () => undefined),
		save: async (profile, cookies) => {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			writeFileAtomic(file(profile), JSON.stringify(cookies), { mode: 0o600 });
		},
		forget: async (profile) => rmSync(file(profile), { force: true }),
	};
}

