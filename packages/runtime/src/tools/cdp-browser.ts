/**
 * A browser driven over the DevTools protocol (docs/spec/33 PS3, 30 K6): the browser_* tools the Mac app answers on a
 * Mac, answered from any DevTools connection: the Chromium a Piopio Server starts (engine/src/host/browser.ts), or a
 * Cloudflare Browser Run session (the Worker). One implementation for both.
 *
 * Each conversation has its own tabs; a profile other than yours (an agent's own, the project preview's) is a browser
 * context of its own. Acting on a site follows the Mac's rule: the engine sends the sites the model may act on, and a
 * page on any other site answers `needsSite` without doing anything. Password, one-time code and card fields are left
 * out of the map and refuse typing.
 */
import type { ReverseParams, ReverseResult } from "@piopio/protocol";
import { AppUnavailable } from "../agents/apple.js";

type Params = ReverseParams<"app.tool">;
type Result = ReverseResult<"app.tool">;

/** A DevTools connection with flattened sessions: commands (to a tab with `sessionId`) and the events it sends. */
export interface CdpLike {
	send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number): Promise<T>;
	readonly events: Set<(method: string, params: Record<string, unknown>, sessionId?: string) => void>;
	close(): void;
}

/** What a DevTools client needs of a WebSocket: the standard one (Node 22's global, a Worker's). */
export type CdpSocket = {
	send(data: string): void;
	close(code?: number, reason?: string): void;
	addEventListener(type: "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
};

/**
 * The DevTools protocol over an open WebSocket, with flattened sessions (one per tab): commands with their answers,
 * and the events the browser sends. Chromium's own endpoint and Browser Run's speak it alike.
 */
export function cdpOverSocket(ws: CdpSocket, onClose?: () => void): CdpLike {
	let nextId = 1;
	const waiters = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
	const events = new Set<(method: string, params: Record<string, unknown>, sessionId?: string) => void>();
	ws.addEventListener("message", (event) => {
		let m: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
		try {
			m = JSON.parse(typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as ArrayBuffer));
		} catch {
			return;
		}
		if (m.id !== undefined) {
			const w = waiters.get(m.id);
			waiters.delete(m.id);
			if (m.error) w?.reject(new Error(m.error.message));
			else w?.resolve(m.result);
		} else if (m.method) for (const l of events) l(m.method, m.params ?? {}, m.sessionId);
	});
	ws.addEventListener("close", () => {
		for (const w of waiters.values()) w.reject(new Error("The browser closed."));
		waiters.clear();
		onClose?.();
	});
	return {
		events,
		send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 30_000): Promise<T> {
			const id = nextId++;
			return new Promise<T>((resolve, reject) => {
				const timer = setTimeout(() => (waiters.delete(id), reject(new Error(`${method} took too long.`))), timeoutMs);
				waiters.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v as T)), reject: (e) => (clearTimeout(timer), reject(e)) });
				try {
					ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
				} catch (error) {
					clearTimeout(timer);
					waiters.delete(id);
					reject(error instanceof Error ? error : new Error(String(error)));
				}
			});
		},
		close: () => ws.close(),
	};
}

type Tab = { id: string; targetId: string; sessionId: string; console: string[]; requests: { method: string; url: string; status?: number; failed?: boolean; at: number }[] };

/** What runs in the page: the map, finding, reading, and acting on refs. One string, evaluated once per document. */
const PAGE = String.raw`(() => {
	if (window.__piopio) return;
	const SECRET = /password|one-time-code|cc-|card|cvc|cvv/i;
	const secret = (el) => el.type === "password" || SECRET.test(el.autocomplete || "") || SECRET.test(el.name || "") || SECRET.test(el.id || "");
	const interactive = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[role=textbox],[contenteditable=''],[contenteditable=true],[onclick]";
	let next = 1;
	const role = (el) => el.getAttribute("role") || ({ A: "link", BUTTON: "button", SELECT: "select", TEXTAREA: "textbox", SUMMARY: "button" })[el.tagName] || (el.tagName === "INPUT" ? ({ checkbox: "checkbox", radio: "radio", submit: "button", button: "button", search: "searchbox" })[el.type] || "textbox" : el.isContentEditable ? "textbox" : "generic");
	const name = (el) => (el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.getAttribute("title") || el.getAttribute("placeholder") || el.innerText || el.value || el.getAttribute("alt") || "").replace(/\s+/g, " ").trim().slice(0, 80);
	const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
	const inView = (r) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
	const line = (el) => {
		if (!el.dataset.piopioRef) el.dataset.piopioRef = "e" + next++;
		const r = el.getBoundingClientRect();
		const bits = [];
		if (el.value && el.tagName !== "BUTTON" && !secret(el)) bits.push("value=" + JSON.stringify(String(el.value).slice(0, 60)));
		if (el.checked) bits.push("checked");
		if (el.disabled) bits.push("disabled");
		return "[" + el.dataset.piopioRef + "] " + role(el) + " " + JSON.stringify(name(el)) + (bits.length ? " " + bits.join(" ") : "") + " @(" + Math.round(r.left + r.width / 2) + "," + Math.round(r.top + r.height / 2) + ")";
	};
	const all = () => [...document.querySelectorAll(interactive)].filter((el) => visible(el) && !secret(el));
	window.__piopio = {
		map: (everything) => all().filter((el) => everything || inView(el.getBoundingClientRect())).slice(0, 300).map(line).join("\n"),
		find: (text) => { const t = text.toLowerCase(); return all().filter((el) => name(el).toLowerCase().includes(t)).slice(0, 50).map(line).join("\n"); },
		el: (ref) => document.querySelector('[data-piopio-ref="' + ref + '"]'),
		secret: (ref) => { const el = window.__piopio.el(ref); return !el || secret(el); },
		center: (ref) => { const el = window.__piopio.el(ref); if (!el) return null; el.scrollIntoView({ block: "center", inline: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
		rect: (ref) => { const el = window.__piopio.el(ref); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; },
		read: (selector) => {
			const root = selector ? document.querySelector(selector) : (document.querySelector("main, article, [role=main]") || document.body);
			if (!root) return "";
			const out = [];
			const walk = (n) => {
				if (n.nodeType === 3) { const t = n.textContent.replace(/\s+/g, " "); if (t.trim()) out.push(t); return; }
				if (n.nodeType !== 1) return;
				const tag = n.tagName;
				if (["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "TEMPLATE"].includes(tag) || !visible(n) && tag !== "BODY") return;
				if (/^H[1-6]$/.test(tag)) { out.push("\n\n" + "#".repeat(+tag[1]) + " " + n.innerText.trim() + "\n\n"); return; }
				if (tag === "A" && n.href) { out.push("[" + n.innerText.trim() + "](" + n.href + ")"); return; }
				if (tag === "LI") out.push("\n- ");
				if (["P", "DIV", "SECTION", "TR", "BR", "UL", "OL", "TABLE"].includes(tag)) out.push("\n");
				for (const c of n.childNodes) walk(c);
				if (["P", "SECTION", "TABLE"].includes(tag)) out.push("\n");
			};
			walk(root);
			return out.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 60000);
		},
		setValue: (ref, text, append) => {
			const el = window.__piopio.el(ref);
			if (!el) return null;
			el.focus();
			if (el.isContentEditable) { if (!append) el.textContent = ""; }
			else if (!append) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
			return true;
		},
		value: (ref) => { const el = window.__piopio.el(ref); return el ? (el.isContentEditable ? el.textContent : el.value) : null; },
		choose: (ref, value) => {
			const el = window.__piopio.el(ref);
			if (!el) return "No element " + ref + ": map the page again.";
			if (el.tagName === "SELECT") {
				const opt = [...el.options].find((o) => o.value === String(value) || o.text.trim() === String(value));
				if (!opt) return "No option " + JSON.stringify(value) + ": it has " + [...el.options].map((o) => JSON.stringify(o.text.trim())).join(", ");
				el.value = opt.value;
			} else if (el.type === "checkbox" || el.type === "radio") el.checked = value === true || value === "true";
			else return "That isn't a select, a checkbox or a radio.";
			el.dispatchEvent(new Event("input", { bubbles: true }));
			el.dispatchEvent(new Event("change", { bubbles: true }));
			return "";
		},
		has: (text) => document.body.innerText.includes(text),
	};
})()`;

const KEYS: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
	enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
	tab: { key: "Tab", code: "Tab", keyCode: 9 },
	escape: { key: "Escape", code: "Escape", keyCode: 27 },
	backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
	delete: { key: "Delete", code: "Delete", keyCode: 46 },
	space: { key: " ", code: "Space", keyCode: 32, text: " " },
	arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
	arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
	arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
	arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
	pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
	pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
	home: { key: "Home", code: "Home", keyCode: 36 },
	end: { key: "End", code: "End", keyCode: 35 },
};

/** A site as grants name it: the host without `www.`. */
const siteOf = (url: string): string | undefined => {
	try {
		const u = new URL(url);
		return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase().replace(/^www\./, "") : undefined;
	} catch {
		return undefined;
	}
};

/** One frame of a Live View: a JPEG (base64) and the page's size in CSS pixels, with the address it shows. */
export type LiveFrame = { data: string; width: number; height: number; url?: string };

/**
 * What the owner does in a Live View. Positions are fractions of the frame (0–1), so the viewer's size doesn't matter;
 * `key` is a combination as `browser_key` takes it (`Enter`, `cmd+a`); `text` is typed or pasted as is.
 */
export type LiveInput =
	| { kind: "mouse"; type: "down" | "up" | "move"; x: number; y: number; button?: "left" | "right"; clickCount?: number }
	| { kind: "wheel"; x: number; y: number; dx: number; dy: number }
	| { kind: "key"; key: string }
	| { kind: "text"; text: string }
	| { kind: "open"; url: string }
	| { kind: "back" }
	| { kind: "reload" };

/**
 * Where a profile's cookies are kept between browser sessions (33 §20), so a sign-in outlives the browser it was made
 * in (a server's restart, Browser Run's session closing). `profile` is "default" for yours, else the profile's name.
 */
export interface CookieJar {
	load(profile: string): Promise<SavedCookie[] | undefined>;
	save(profile: string, cookies: SavedCookie[]): Promise<void>;
	forget(profile: string): Promise<void>;
}

/** A cookie as `Storage.setCookies` takes it back. */
export type SavedCookie = { name: string; value: string; domain: string; path: string; secure?: boolean; httpOnly?: boolean; sameSite?: string; expires?: number };

/** At most this often a profile's cookies are saved while it's used. */
const SAVE_EVERY_MS = 1_000;

/** A Live View under way: what the owner does goes to `input`; `stop` ends the stream (the tab stays). */
export type LiveSession = { id: string; input(event: LiveInput): Promise<string | undefined>; stop(): Promise<void> };

export class CdpBrowser {
	private cdp?: Promise<CdpLike>;
	/** Tabs by conversation (and profile), the current one last used. */
	private readonly tabs = new Map<string, { list: Tab[]; current?: string }>();
	private readonly contexts = new Map<string, string>();
	private nextTab = 1;

	/** Profiles whose saved cookies are back in this browser session. */
	private readonly restored = new Set<string>();
	private readonly saving = new Map<string, ReturnType<typeof setTimeout>>();

	constructor(
		/** Opens the DevTools connection: a Chromium the server started, or Browser Run's (the Worker). */
		private readonly connect: () => Promise<CdpLike>,
		/** Whose browser this is, in what it answers ("This server's", "Your cloud's"). */
		private readonly whose = "This",
		/** Where profiles' cookies are kept between sessions; none: a sign-in lasts as long as the browser does. */
		private readonly jar?: CookieJar,
	) {}

	/** The name a profile's cookies are kept under. */
	private static jarName(profile: string | undefined): string {
		return profile || "default";
	}

	/** Puts a profile's saved cookies back, once per browser session, before its first page opens. */
	private async restore(cdp: CdpLike, profile: string | undefined, browserContextId?: string): Promise<void> {
		const name = CdpBrowser.jarName(profile);
		if (!this.jar || this.restored.has(name)) return;
		this.restored.add(name);
		const now = Date.now() / 1000;
		const cookies = ((await this.jar.load(name).catch(() => undefined)) ?? []).filter((c) => !c.expires || c.expires > now);
		if (cookies.length) await cdp.send("Storage.setCookies", { cookies, ...(browserContextId ? { browserContextId } : {}) }).catch(() => undefined);
	}

	/** Saves a profile's cookies soon (at most once a second while it's used). */
	private saveSoon(profile: string | undefined): void {
		const name = CdpBrowser.jarName(profile);
		if (!this.jar || !this.restored.has(name) || this.saving.has(name)) return;
		const timer = setTimeout(() => {
			this.saving.delete(name);
			void this.saveNow(profile);
		}, SAVE_EVERY_MS);
		(timer as { unref?: () => void }).unref?.();
		this.saving.set(name, timer);
	}

	private async saveNow(profile: string | undefined): Promise<void> {
		const name = CdpBrowser.jarName(profile);
		if (!this.jar || !this.cdp) return;
		const cdp = await this.cdp.catch(() => undefined);
		if (!cdp) return;
		const browserContextId = profile ? this.contexts.get(profile) : undefined;
		if (profile && !browserContextId) return;
		const got = await cdp.send<{ cookies: (SavedCookie & { session?: boolean; size?: number })[] }>("Storage.getCookies", browserContextId ? { browserContextId } : {}).catch(() => undefined);
		if (!got) return;
		const cookies = got.cookies.map(({ name: n, value, domain, path, secure, httpOnly, sameSite, expires, session }) => ({ name: n, value, domain, path, ...(secure ? { secure } : {}), ...(httpOnly ? { httpOnly } : {}), ...(sameSite ? { sameSite } : {}), ...(!session && expires && expires > 0 ? { expires } : {}) }));
		await this.jar.save(name, cookies).catch(() => undefined);
	}

	/** An agent left (it went back to the Mac): its profile's tabs close and its saved cookies are deleted. */
	async forgetProfile(profile: string): Promise<void> {
		clearTimeout(this.saving.get(profile));
		this.saving.delete(profile);
		const contextId = this.contexts.get(profile);
		this.contexts.delete(profile);
		this.restored.delete(profile);
		for (const key of [...this.tabs.keys()]) if (key.endsWith(`|${profile}`)) this.tabs.delete(key);
		if (contextId && this.cdp) await (await this.cdp.catch(() => undefined))?.send("Target.disposeBrowserContext", { browserContextId: contextId }).catch(() => undefined);
		await this.jar?.forget(profile);
	}

	/** An `app.tool` call: the browser's tools here; anything else isn't served by this machine. */
	async tool(p: Params): Promise<Result> {
		if (!p.groups.includes("browser") || !p.name.startsWith("browser_")) throw new AppUnavailable("Only the browser is served here.");
		try {
			return await this.run(p);
		} catch (error) {
			return { ok: false, output: `The browser couldn't do it: ${(error as Error).message}` };
		} finally {
			// What it did may have signed it in (or out): kept for the next session.
			this.saveSoon(p.preview ? `preview:${p.preview.profile}` : p.profile);
		}
	}

	private connection(): Promise<CdpLike> {
		this.cdp ??= this.connect().then(
			(cdp) => {
				cdp.events.add((method, params, sessionId) => this.onEvent(method, params, sessionId));
				return cdp;
			},
			(error: unknown) => {
				this.cdp = undefined;
				throw error;
			},
		);
		return this.cdp;
	}

	/** The browser went away (its process ended, its session closed): the next call starts again, with no tabs. */
	lost(): void {
		for (const view of [...(this.views?.values() ?? [])]) void view.stop();
		this.restored?.clear();
		this.cdp = undefined;
		this.tabs.clear();
		this.contexts.clear();
	}

	private onEvent(method: string, params: Record<string, unknown>, sessionId?: string): void {
		const tab = [...this.tabs.values()].flatMap((t) => t.list).find((t) => t.sessionId === sessionId);
		if (!tab) return;
		if (method === "Runtime.consoleAPICalled") tab.console.push(`[${String(params.type)}] ${((params.args as { value?: unknown; description?: string }[]) ?? []).map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? ""))).join(" ")}`);
		else if (method === "Runtime.exceptionThrown") tab.console.push(`[error] ${String((params.exceptionDetails as { exception?: { description?: string }; text?: string })?.exception?.description ?? (params.exceptionDetails as { text?: string })?.text)}`);
		else if (method === "Network.requestWillBeSent") {
			const r = params.request as { method: string; url: string };
			if (["XHR", "Fetch"].includes(String(params.type))) tab.requests.push({ method: r.method, url: r.url, at: Date.now() });
		} else if (method === "Network.responseReceived" && ["XHR", "Fetch"].includes(String(params.type))) {
			const res = params.response as { url: string; status: number };
			const req = [...tab.requests].reverse().find((q) => q.url === res.url && q.status === undefined);
			if (req) req.status = res.status;
		} else if (method === "Network.loadingFailed") {
			const last = tab.requests.at(-1);
			if (last && last.status === undefined) last.failed = true;
		}
		if (tab.console.length > 500) tab.console.splice(0, tab.console.length - 500);
		if (tab.requests.length > 500) tab.requests.splice(0, tab.requests.length - 500);
	}

	/** The conversation's tabs: by its ref and the profile it uses (an agent's own, the project preview's, or yours). */
	private key(p: Params): string {
		const profile = p.preview ? `preview:${p.preview.profile}` : (p.profile ?? "");
		return `${p.ref?.id ?? "none"}|${profile}`;
	}

	private async newTab(p: Params, url = "about:blank"): Promise<Tab> {
		const cdp = await this.connection();
		const profile = p.preview ? `preview:${p.preview.profile}` : p.profile;
		let browserContextId: string | undefined;
		if (profile) {
			browserContextId = this.contexts.get(profile) ?? (await cdp.send<{ browserContextId: string }>("Target.createBrowserContext")).browserContextId;
			this.contexts.set(profile, browserContextId);
		}
		await this.restore(cdp, profile, browserContextId);
		const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", ...(browserContextId ? { browserContextId } : {}) });
		const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
		await Promise.all(["Page.enable", "Runtime.enable", "Network.enable"].map((m) => cdp.send(m, {}, sessionId)));
		await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE }, sessionId);
		const tab: Tab = { id: `t${this.nextTab++}`, targetId, sessionId, console: [], requests: [] };
		const entry = this.tabs.get(this.key(p)) ?? { list: [] };
		entry.list.push(tab);
		entry.current = tab.id;
		this.tabs.set(this.key(p), entry);
		if (url !== "about:blank") await this.navigate(tab, url);
		return tab;
	}

	private async tab(p: Params): Promise<Tab> {
		const entry = this.tabs.get(this.key(p));
		return entry?.list.find((t) => t.id === entry.current) ?? entry?.list.at(-1) ?? this.newTab(p);
	}

	private async evaluate<T>(tab: Tab, expression: string, awaitPromise = false): Promise<T> {
		const cdp = await this.connection();
		await cdp.send("Runtime.evaluate", { expression: PAGE }, tab.sessionId);
		const r = await cdp.send<{ result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text?: string } }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, tab.sessionId);
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text ?? "The script failed.");
		return r.result.value as T;
	}

	/** Navigates and waits for the load, then a moment for scripts to settle. */
	private async navigate(tab: Tab, url: string): Promise<void> {
		const cdp = await this.connection();
		const loaded = new Promise<void>((resolve) => {
			const listener = (method: string, _p: unknown, sessionId?: string) => {
				if (method === "Page.loadEventFired" && sessionId === tab.sessionId) (cdp.events.delete(listener), resolve());
			};
			cdp.events.add(listener);
			setTimeout(() => (cdp.events.delete(listener), resolve()), 15_000);
		});
		const r = await cdp.send<{ errorText?: string }>("Page.navigate", { url }, tab.sessionId);
		if (r.errorText) throw new Error(`${url}: ${r.errorText}`);
		await loaded;
		await this.settle();
	}

	private settle(ms = 300): Promise<void> {
		return new Promise((r) => setTimeout(r, ms));
	}

	private async where(tab: Tab): Promise<{ title: string; url: string }> {
		return this.evaluate(tab, "({ title: document.title, url: location.href })");
	}

	private async summary(tab: Tab, lead: string): Promise<Result> {
		const { title, url } = await this.where(tab);
		const map = await this.evaluate<string>(tab, "window.__piopio.map(false)");
		return { ok: true, output: `${lead}\n${title || "(no title)"} — ${url}\n\n${map || "(nothing to act on in view)"}` };
	}

	/** Acting needs the page's site among those allowed now; the preview acts freely on its local pages. */
	private async allowed(p: Params, tab: Tab): Promise<string | undefined> {
		if (p.preview) return undefined;
		const site = siteOf((await this.where(tab)).url);
		if (!site) return undefined;
		const ok = (p.sites ?? []).some((s) => site === s || site.endsWith(`.${s}`));
		return ok ? undefined : site;
	}

	private async mouse(tab: Tab, x: number, y: number, clickCount: number): Promise<void> {
		const cdp = await this.connection();
		await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, tab.sessionId);
		for (let i = 1; i <= clickCount; i++) {
			await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: i }, tab.sessionId);
			await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: i }, tab.sessionId);
		}
	}

	private async press(tab: Tab, combo: string): Promise<void> {
		const cdp = await this.connection();
		const parts = combo.split("+");
		const keyName = parts.pop()!;
		const mods = parts.map((m) => m.toLowerCase());
		const modifiers = (mods.includes("alt") || mods.includes("option") ? 1 : 0) | (mods.includes("ctrl") || mods.includes("control") ? 2 : 0) | (mods.includes("cmd") || mods.includes("meta") ? 4 : 0) | (mods.includes("shift") ? 8 : 0);
		const known = KEYS[keyName.toLowerCase()];
		const key = known ?? { key: keyName, code: keyName.length === 1 ? `Key${keyName.toUpperCase()}` : keyName, keyCode: keyName.toUpperCase().charCodeAt(0), text: keyName.length === 1 ? keyName : undefined };
		const text = modifiers & 6 ? undefined : key.text;
		await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: key.key, code: key.code, windowsVirtualKeyCode: key.keyCode, modifiers, ...(text ? { text } : {}) }, tab.sessionId);
		await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: key.key, code: key.code, windowsVirtualKeyCode: key.keyCode, modifiers }, tab.sessionId);
	}

	private async run(p: Params): Promise<Result> {
		const a = (p.args ?? {}) as Record<string, unknown>;
		const cdp = await this.connection();
		if (p.name === "browser_open") {
			const url = String(a.url ?? "");
			const tab = a.newTab ? await this.newTab(p, url) : await this.tab(p);
			if (!a.newTab) await this.navigate(tab, url);
			return this.summary(tab, "Opened.");
		}
		if (p.name === "browser_tabs") {
			const entry = this.tabs.get(this.key(p)) ?? { list: [] };
			if (a.op === "switch" || a.op === "close") {
				const t = entry.list.find((x) => x.id === a.tab);
				if (!t) return { ok: false, output: `No tab ${String(a.tab)}: list them first.` };
				if (a.op === "close") {
					await cdp.send("Target.closeTarget", { targetId: t.targetId });
					entry.list = entry.list.filter((x) => x !== t);
					if (entry.current === t.id) entry.current = entry.list.at(-1)?.id;
				} else entry.current = t.id;
			}
			const lines = await Promise.all(entry.list.map(async (t) => `${t.id === entry.current ? "*" : " "} ${t.id}  ${(await this.where(t).catch(() => ({ title: "", url: "" }))).url}`));
			return { ok: true, output: lines.join("\n") || "No tabs yet." };
		}
		const tab = await this.tab(p);
		switch (p.name) {
			case "browser_read":
				return { ok: true, output: (await this.evaluate<string>(tab, `window.__piopio.read(${JSON.stringify(a.selector ?? "")})`)) || "(the page has no text)" };
			case "browser_map":
				return { ok: true, output: (await this.evaluate<string>(tab, `window.__piopio.map(${a.filter === "all"})`)) || "(nothing to act on)" };
			case "browser_find":
				return { ok: true, output: (await this.evaluate<string>(tab, `window.__piopio.find(${JSON.stringify(String(a.text ?? ""))})`)) || `Nothing named “${String(a.text)}”.` };
			case "browser_screenshot": {
				const clip = a.ref ? await this.evaluate<{ x: number; y: number; width: number; height: number } | null>(tab, `window.__piopio.rect(${JSON.stringify(a.ref)})`) : undefined;
				if (a.ref && !clip) return { ok: false, output: `No element ${String(a.ref)}: map the page again.` };
				const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", ...(a.fullPage ? { captureBeyondViewport: true } : {}), ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }, tab.sessionId);
				return { ok: true, output: "The page as it looks now.", images: [{ mimeType: "image/png", data: shot.data }] };
			}
			case "browser_scroll": {
				const by = typeof a.by === "number" ? a.by : null;
				await this.evaluate(tab, a.ref ? `window.__piopio.el(${JSON.stringify(a.ref)})?.scrollBy(0, ${by ?? "innerHeight * 0.9"})` : `scrollBy(0, ${by ?? "innerHeight * 0.9"})`);
				await this.settle(200);
				return this.summary(tab, "Scrolled.");
			}
			case "browser_back":
				await this.evaluate(tab, "history.back()");
				await this.settle(1000);
				return this.summary(tab, "Back.");
			case "browser_wait": {
				const until = Date.now() + Math.min(60, Number(a.timeout ?? 10)) * 1000;
				for (;;) {
					const has = await this.evaluate<boolean>(tab, `window.__piopio.has(${JSON.stringify(String(a.text ?? ""))})`).catch(() => false);
					if (has !== Boolean(a.gone)) return { ok: true, output: a.gone ? `“${String(a.text)}” is gone.` : `“${String(a.text)}” is on the page.` };
					if (Date.now() > until) return { ok: false, output: `Waited, but “${String(a.text)}” ${a.gone ? "is still there" : "didn't appear"}.` };
					await this.settle(250);
				}
			}
			case "browser_console": {
				const level = String(a.level ?? "all");
				const lines = tab.console.filter((l) => level === "all" || (level === "error" ? l.startsWith("[error]") : l.startsWith("[error]") || l.startsWith("[warn")));
				if (a.clear) tab.console.length = 0;
				return { ok: true, output: lines.join("\n") || "No console messages." };
			}
			case "browser_requests": {
				const list = tab.requests.filter((r) => (!a.failed || r.failed || (r.status ?? 0) >= 400) && (!a.filter || r.url.includes(String(a.filter))));
				if (a.clear) tab.requests.length = 0;
				return { ok: true, output: list.map((r) => `${r.method} ${r.url} ${r.failed ? "failed" : (r.status ?? "…")}`).join("\n") || "No requests." };
			}
			case "browser_eval": {
				if (!p.preview) return { ok: false, output: "Scripts run in the project preview only." };
				const value = await this.evaluate<unknown>(tab, `(async () => { ${String(a.script ?? "")} })()`, true);
				return { ok: true, output: JSON.stringify(value) ?? "undefined" };
			}
		}
		// Acting: only on a site allowed now.
		const site = await this.allowed(p, tab);
		if (site) return { ok: false, output: "", needsSite: site };
		switch (p.name) {
			case "browser_click": {
				const at = a.ref ? await this.evaluate<{ x: number; y: number } | null>(tab, `window.__piopio.center(${JSON.stringify(a.ref)})`) : typeof a.x === "number" && typeof a.y === "number" ? { x: a.x, y: a.y } : null;
				if (!at) return { ok: false, output: a.ref ? `No element ${String(a.ref)}: map the page again.` : "Give a ref, or x and y." };
				await this.mouse(tab, at.x, at.y, a.double ? 2 : 1);
				await this.settle(800);
				return this.summary(tab, "Clicked.");
			}
			case "browser_type": {
				const ref = JSON.stringify(String(a.ref ?? ""));
				if (await this.evaluate<boolean>(tab, `window.__piopio.secret(${ref})`)) return { ok: false, output: "That field is for a password, a code or a card, or isn't there: the user fills it." };
				await this.evaluate(tab, `window.__piopio.setValue(${ref}, "", ${Boolean(a.append)})`);
				await cdp.send("Input.insertText", { text: String(a.text ?? "") }, tab.sessionId);
				if (a.submit) await this.press(tab, "Enter");
				await this.settle(a.submit ? 800 : 100);
				const value = a.submit ? null : await this.evaluate<string | null>(tab, `window.__piopio.value(${ref})`);
				return a.submit ? this.summary(tab, "Typed and submitted.") : { ok: true, output: `The field now reads: ${JSON.stringify(value ?? "")}` };
			}
			case "browser_select": {
				const problem = await this.evaluate<string>(tab, `window.__piopio.choose(${JSON.stringify(String(a.ref ?? ""))}, ${JSON.stringify(a.value)})`);
				return problem ? { ok: false, output: problem } : this.summary(tab, "Chosen.");
			}
			case "browser_key":
				for (const combo of String(a.keys ?? "").split(/\s+/).filter(Boolean)) await this.press(tab, combo);
				await this.settle(400);
				return this.summary(tab, "Pressed.");
		}
		return { ok: false, output: `${this.whose} browser has no ${p.name}.` };
	}

	/** Live Views under way, by id. */
	private readonly views = new Map<string, LiveSession>();
	private nextView = 1;

	/**
	 * Live View (docs/spec/30 §4.2, 33 §19): the conversation's current tab streamed as it changes (Chromium's screencast),
	 * and the owner's mouse, keys and text sent to it, to watch it work or take over (a sign-in). With no tab yet, a blank
	 * one in its profile, so an agent's own profile can be signed in to before it needs it. `checkUrl` checks an address
	 * the owner opens, as the tools do. One stream per tab: a new one replaces the one before.
	 */
	async live(p: Pick<Params, "ref" | "profile">, onFrame: (frame: LiveFrame) => void, o: { checkUrl?: (url: string) => Promise<string | undefined>; onEnd?: () => void } = {}): Promise<LiveSession> {
		const cdp = await this.connection();
		const tab = await this.tab({ ...p, name: "browser_live", args: {}, groups: ["browser"], shortcuts: [] } as Params);
		for (const view of this.views.values()) if ((view as LiveSession & { tab?: string }).tab === tab.id) await view.stop();
		let size = { width: 1280, height: 800 };
		let url: string | undefined;
		let ended = false;
		const listener = (method: string, params: Record<string, unknown>, sessionId?: string) => {
			if (sessionId !== tab.sessionId) return;
			if (method === "Page.screencastFrame") {
				const meta = params.metadata as { deviceWidth?: number; deviceHeight?: number };
				if (meta?.deviceWidth && meta.deviceHeight) size = { width: meta.deviceWidth, height: meta.deviceHeight };
				void cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, tab.sessionId).catch(() => undefined);
				onFrame({ data: String(params.data), ...size, ...(url ? { url } : {}) });
			} else if (method === "Page.frameNavigated" && !(params.frame as { parentId?: string })?.parentId) url = (params.frame as { url?: string })?.url;
			else if (method === "Inspector.detached" || method === "Target.detachedFromTarget") end();
		};
		const end = () => {
			if (ended) return;
			ended = true;
			cdp.events.delete(listener);
			this.views.delete(id);
			o.onEnd?.();
		};
		cdp.events.add(listener);
		url = (await this.where(tab).catch(() => undefined))?.url;
		await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 1440, maxHeight: 1000, everyNthFrame: 1 }, tab.sessionId);
		const id = `v${this.nextView++}`;
		// The owner's actions, below: `act` is a function declaration (hoisted), so it reaches the browser through `self`.
		const self = this;
		const at = (x: number, y: number) => ({ x: Math.max(0, Math.min(1, x)) * size.width, y: Math.max(0, Math.min(1, y)) * size.height });
		const view: LiveSession & { tab: string } = {
			id,
			tab: tab.id,
			input: async (e) => {
				if (ended) return "This Live View has ended.";
				const problem = await act(e);
				// What the owner did may have signed it in: kept for the next session.
				if (e.kind !== "mouse" || e.type !== "move") this.saveSoon(p.profile);
				return problem;
			},
			stop: async () => {
				if (ended) return;
				end();
				await cdp.send("Page.stopScreencast", {}, tab.sessionId).catch(() => undefined);
				await this.saveNow(p.profile);
			},
		};
		this.views.set(id, view);
		return view;

		async function act(e: LiveInput): Promise<string | undefined> {
			switch (e.kind) {
				case "mouse": {
					const type = e.type === "down" ? "mousePressed" : e.type === "up" ? "mouseReleased" : "mouseMoved";
					await cdp.send("Input.dispatchMouseEvent", { type, ...at(e.x, e.y), ...(e.type === "move" ? {} : { button: e.button ?? "left", clickCount: e.clickCount ?? 1 }) }, tab.sessionId);
					return undefined;
				}
				case "wheel":
					await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...at(e.x, e.y), deltaX: e.dx, deltaY: e.dy }, tab.sessionId);
					return undefined;
				case "key":
					await self.press(tab, e.key);
					return undefined;
				case "text":
					await cdp.send("Input.insertText", { text: e.text }, tab.sessionId);
					return undefined;
				case "open": {
					const problem = await o.checkUrl?.(e.url);
					if (problem) return problem;
					await cdp.send("Page.navigate", { url: e.url }, tab.sessionId);
					return undefined;
				}
				case "back":
					await cdp.send("Runtime.evaluate", { expression: "history.back()" }, tab.sessionId);
					return undefined;
				case "reload":
					await cdp.send("Page.reload", {}, tab.sessionId);
					return undefined;
			}
		}
	}

	/** A Live View under way, by its id. */
	liveView(id: string): LiveSession | undefined {
		return this.views.get(id);
	}

	close(): void {
		for (const view of [...this.views.values()]) void view.stop();
		void this.cdp?.then((c) => c.close()).catch(() => undefined);
		this.lost();
	}
}
