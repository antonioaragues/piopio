/**
 * Piopio Server PS0 end to end (docs/spec/33): a server (the engine hosting agents, behind its TLS front door with its
 * own certificate) and a Mac's engine that pairs with it by code, pins its certificate, gives it its model key, moves
 * an agent up, talks to it, reads its memory and its own changes, and brings it back. Both engines are real; the model
 * is the faux one.
 */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FrontDoor } from "../src/host/front-door.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import { ServerState } from "../src/host/server-state.js";
import type { SshRunner } from "../src/host/ssh.js";
import { privateSteps, Tailnet } from "../src/host/tailnet.js";
import { serverTls } from "../src/host/tls.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { modelThere } from "../src/sessions/move-review.js";
import { TestClient } from "./client.js";
import { fakeSlack, SLACK_KEYS } from "../../runtime/test/fake-slack.js";

/** What the Mac and the server each say to Slack. */
const hereSlack = fakeSlack();
const thereSlack = fakeSlack();

let server: Engine;
let serverHome: string;
/** Whether a rented "machine" boots (takes the Mac's code). */
let boots = true;
let hetzner: { url: string; created: { body: Record<string, unknown> }[]; deleted: string[]; refuseDelete: boolean; ip: string; close(): void };
let door: FrontDoor;
let state: ServerState;
let store: FileSecretStore;
let fingerprint: string;
let url: string;
let mac: Engine;
let client: TestClient;
/** GitHub's API for pull requests, as the server's engine reaches it. */
let githubApi: { url: string; pulls: { head: string; base: string; title: string }[]; close(): void } | undefined;
/** A machine "over SSH": the scripts run here, in its own home, with stubs for what differs on a server. */
let machine: { home: string; bin: string; system: string; log: string; env: Record<string, string> };
let bundleDir: string;
/** Where the server's door was asked to listen (Private only). */
const doorMoves: string[] = [];

const engineFor = (home: string, host?: ConstructorParameters<typeof Engine>[0]["host"], cloud?: ConstructorParameters<typeof Engine>[0]["cloud"]) =>
	new Engine({ paths: enginePaths(home), faux: true, github: { token: "github-test-not-a-real-token", gh: false, ...(githubApi ? { api: githubApi.url } : {}) }, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: () => {}, slack: host ? thereSlack : hereSlack, ...(host ? { host } : {}), ...(cloud ? { cloud } : {}) });

/**
 * A fake Hetzner Cloud API: sizes and places, a firewall, and a "machine" that is this test's own server. Making one
 * hands the code from its first-boot script to the server, as the image's `PIOPIO_PAIRING_CODE` does.
 */
async function fakeHetzner(onCreate: (code: string) => void) {
	const { createServer } = await import("node:http");
	const created: { body: Record<string, unknown> }[] = [];
	const deleted: string[] = [];
	const api = { url: "", created, deleted, refuseDelete: false, ip: "127.0.0.1", close: () => http.close() };
	const http = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const json = (status: number, body: unknown) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(body)));
			if (req.headers.authorization !== "Bearer hz-token") return json(401, { error: { code: "unauthorized", message: "unable to authenticate" } });
			const path = req.url ?? "";
			if (path.startsWith("/server_types")) return json(200, { server_types: [{ name: "cx22", description: "CX22", cores: 2, memory: 4, disk: 40, architecture: "x86", prices: [{ location: "hel1", price_monthly: { gross: "4.5900" } }, { location: "fsn1", price_monthly: { gross: "4.5900" } }] }, { name: "cx11", description: "CX11", cores: 1, memory: 2, disk: 20, prices: [{ location: "hel1", price_monthly: { gross: "3.2900" } }] }] });
			if (path.startsWith("/locations")) return json(200, { locations: [{ name: "hel1", city: "Helsinki", country: "FI" }, { name: "fsn1", city: "Falkenstein", country: "DE" }] });
			if (path.startsWith("/firewalls") && req.method === "GET") return json(200, { firewalls: [] });
			if (path === "/firewalls" && req.method === "POST") return json(201, { firewall: { id: 7 } });
			if (path === "/servers" && req.method === "POST") {
				const body = JSON.parse(raw) as Record<string, unknown>;
				created.push({ body });
				onCreate(/PIOPIO_PAIRING_CODE=(\S+)/.exec(String(body.user_data))![1]!);
				return json(201, { server: { id: 42, public_net: { ipv4: { ip: api.ip } } } });
			}
			if (path === "/servers/42" && req.method === "DELETE") return api.refuseDelete ? json(503, { error: { message: "service unavailable" } }) : (deleted.push(path), json(200, { action: { id: 1 } }));
			json(404, { error: { message: "not found" } });
		});
	});
	await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
	api.url = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
	return api;
}

/** Stubs for the machine's own commands: uname and id say what the test wants, docker and launchctl just log. */
function fakeMachine() {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "piopio-ssh-")));
	const bin = join(home, ".bin");
	mkdirSync(bin);
	const log = join(home, ".log");
	const stub = (name: string, body: string) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
	stub("uname", `case "$1" in -s) echo "$FAKE_OS";; -m) echo "$FAKE_ARCH";; esac`);
	stub("id", `if [ "$1" = -u ]; then echo 1000; else /usr/bin/id "$@"; fi`);
	stub("sudo", `[ "$FAKE_SUDO" = yes ] || exit 1\n[ "$1" = -n ] && shift\n[ "$1" = true ] && exit 0\nexec "$@"`);
	stub("launchctl", `echo "launchctl $*" >> "$STUB_LOG"`);
	stub("systemctl", `echo "systemctl $*" >> "$STUB_LOG"`);
	// Installing Docker makes a docker that logs.
	stub("apt-get", `echo "apt-get $*" >> "$STUB_LOG"\nif [ "$1" = install ]; then printf '#!/bin/sh\\necho "docker $*" >> "$STUB_LOG"\\n' > "${bin}/docker"; chmod +x "${bin}/docker"; fi`);
	// This computer's own commands, but its Docker: the machine starts without one, wherever the tests run (CI has it).
	const system = join(home, ".system");
	mkdirSync(system);
	const seen = new Set(["docker"]);
	for (const dir of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
		for (const name of existsSync(dir) ? readdirSync(dir) : []) {
			if (!seen.has(name)) symlinkSync(join(dir, name), join(system, name));
			seen.add(name);
		}
	}
	return { home, bin, system, log, env: { FAKE_OS: "Linux", FAKE_ARCH: "x86_64", FAKE_SUDO: "yes" } as Record<string, string> };
}

const fakeSsh: SshRunner = {
	resolve: async (t) => ({ hostname: "127.0.0.1", user: t.user ?? "me", port: 22 }),
	run: (_t, script, stdin) =>
		new Promise((resolve) => {
			const child = spawn("sh", ["-c", script], { env: { PATH: `${machine.bin}:${machine.system}`, HOME: machine.home, STUB_LOG: machine.log, ...machine.env } });
			let stdout = "";
			let stderr = "";
			child.stdout.on("data", (b: Buffer) => (stdout += b));
			child.stderr.on("data", (b: Buffer) => (stderr += b));
			if (stdin) stdin.pipe(child.stdin);
			else child.stdin.end();
			child.on("close", (code) => {
				// The server it started: a fresh one takes the code it was given, as `piopio-server` does.
				const plist = join(machine.home, "Library/LaunchAgents/app.piopio.server.plist");
				const started = /installed=docker/.test(stdout) ? readFileSync(machine.log, "utf8").match(/docker run .*PIOPIO_PAIRING_CODE=(\S+)/g)?.pop() : /installed=gui/.test(stdout) ? readFileSync(plist, "utf8") : undefined;
				const given = started && /PIOPIO_PAIRING_CODE(?:=|<\/key><string>)([A-Z0-9-]+)/.exec(started)?.[1];
				if (given && machine.env.ANSWERS !== "no") {
					rmSync(join(serverHome, "server.json"), { force: true });
					state.useGivenCode(given);
				}
				resolve({ code: code ?? 1, stdout, stderr });
			});
		}),
};

/** Enough of GitHub's API for a pull request: make one, then read it back. */
async function fakeGitHubApi() {
	const { createServer } = await import("node:http");
	const pulls: { head: string; base: string; title: string }[] = [];
	const pr = () => ({ number: 1, html_url: "https://github.com/acme/widgets/pull/1", title: pulls[0]?.title ?? "", state: "open", merged: false, draft: false, head: { ref: pulls[0]?.head ?? "", sha: "abc" }, base: { ref: pulls[0]?.base ?? "main" } });
	const http = createServer((req, res) => {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const send = (body: unknown, code = 200) => (res.writeHead(code, { "content-type": "application/json" }), res.end(JSON.stringify(body)));
			const path = req.url ?? "";
			if (req.method === "POST" && path === "/repos/acme/widgets/pulls") return (pulls.push(JSON.parse(raw)), send(pr(), 201));
			if (path === "/repos/acme/widgets/pulls/1") return send(pr());
			if (path.includes("/check-runs")) return send({ check_runs: [] });
			if (path.includes("/status")) return send({ statuses: [] });
			if (path.includes("/comments") || path.includes("/reviews")) return send([]);
			if (path === "/user") return send({ login: "octo" });
			send({ message: "Not Found" }, 404);
		});
	});
	await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
	return { url: `http://127.0.0.1:${(http.address() as { port: number }).port}`, pulls, close: () => http.close() };
}

beforeAll(async () => {
	githubApi = await fakeGitHubApi();
	serverHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-server-")));
	state = new ServerState(serverHome);
	store = new FileSecretStore(serverHome);
	// Private only: a fake `tailscale` that says this machine is on a tailnet at FAKE_TS_IP; the door's moves are noted.
	const tailscale = join(serverHome, ".fake-tailscale");
	writeFileSync(tailscale, `#!/bin/sh\nif [ "$1" = ip ]; then echo "$FAKE_TS_IP"; exit 0; fi\nexit 1\n`);
	chmodSync(tailscale, 0o755);
	const tailnet = new Tailnet(serverHome, tailscale, "/usr/bin/false");
	server = engineFor(serverHome, { secrets: store, ownerToken: () => state.ownerToken(), private: privateSteps({ tailnet, state, rebind: async (host) => void doorMoves.push(host), log: () => {} }) });
	await server.listen();
	const tls = serverTls(serverHome, { host: "127.0.0.1" });
	fingerprint = tls.fingerprint;
	door = new FrontDoor({ engine: { acceptStream: (s) => server.acceptStream(s), hostedAgents: () => server.hosted.list() }, version: "test", ownerToken: () => state.ownerToken(), pair: (code) => state.pair(code), tls, limits: { failures: 3, windowMs: 60_000, lockMs: 60_000 } });
	url = `https://127.0.0.1:${await door.listen(0, "127.0.0.1")}`;

	const macHome = realpathSync(mkdtempSync(join(tmpdir(), "piopio-mac-")));
	hetzner = await fakeHetzner((code) => {
		if (!boots) return;
		// A fresh machine: nobody owns it yet, and its first boot takes the Mac's code.
		rmSync(join(serverHome, "server.json"), { force: true });
		state.useGivenCode(code);
	});
	machine = fakeMachine();
	bundleDir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-bundle-")));
	for (const [file, body] of [["server.js", "// the server"], ["main.js", "// the app's engine"], ["package.json", '{"type":"module"}'], ["node_modules/x.wasm", "wasm"], ["cloud-worker/index.js", "// the Worker"], ["bin/node", "#!/bin/sh\n"]]) {
		mkdirSync(dirname(join(bundleDir, file)), { recursive: true });
		writeFileSync(join(bundleDir, file), body);
	}
	chmodSync(join(bundleDir, "bin/node"), 0o755);
	mac = engineFor(macHome, undefined, { rent: { api: hetzner.url, port: Number(new URL(url).port), retryMs: 100, waitMs: 10_000 }, ssh: fakeSsh, serverBundle: { dir: bundleDir, node: join(bundleDir, "bin/node") } });
	await mac.listen();
	client = await TestClient.connect(enginePaths(macHome).socket);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await client.call("engine.hello", { token: readFileSync(enginePaths(macHome).tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
}, 60_000);

afterAll(async () => {
	hetzner?.close();
	githubApi?.close();
	client?.close();
	await mac?.stop();
	await door?.close();
	await server?.stop();
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 500)}`);
		await new Promise((r) => setTimeout(r, 50));
	}
}

const text = (items: { kind: string; text?: string; parts?: { text: string }[] }[]) => items.map((i) => i.text ?? i.parts?.map((p) => p.text).join("") ?? "").join("\n");

test("the front door: only health and pairing are open, and bad tokens lock an address out", async () => {
	// Node's fetch won't take the server's own certificate; this test asks the way the Mac does (pinned).
	const { pinnedFetch, presentedCertificate } = await import("../src/host/pinned.js");
	const presented = await presentedCertificate(url);
	expect(presented).toMatchObject({ authorized: false, fingerprint });
	const f = pinnedFetch(presented.pem);
	expect(await (await f(`${url}/v1/health`)).json()).toMatchObject({ ok: true, kind: "server", paired: false });
	// Not paired yet: everything else says so.
	expect((await f(`${url}/v1/agents`, { headers: { Authorization: "Bearer x" } })).status).toBe(503);
	expect((await f(`${url}/v1/nope`)).status).toBe(404);
});

test("pair, move an agent up, talk to it, its memory and own changes, bring it back", async () => {
	// A wrong code is refused; the printed one works once.
	state.newCode();
	await expect(client.call("cloud.pair", { url, code: "WRNG-CODE" })).rejects.toThrow(/pairing code is wrong/);
	const { code } = state.newCode();
	const paired = await client.call<{ connected: boolean; kind: string; fingerprint: string; reachable: boolean }>("cloud.pair", { url, code: code.toLowerCase() });
	expect(paired).toMatchObject({ connected: true, kind: "server", fingerprint, reachable: true });
	expect(paired).not.toHaveProperty("error");
	await expect(client.call("cloud.pair", { url, code })).rejects.toThrow(/wrong, used or expired/);
	// The Mac gave the server its model key, and nothing else.
	await until(() => store.names(), (n) => n.includes("provider.openrouter.apiKey"));
	expect(await store.get("provider.openrouter.apiKey")).toBe("sk-or-test-not-a-real-key");

	const { ref } = await client.call("agents.create", { name: "Helper", owner: "Ana", template: "personal-assistant", model: { provider: "anthropic", id: "claude-sonnet-5-5" } });
	await client.call("automations.add", { runsAs: ref.id, when: "0 8 * * 1-5", prompt: "Tell me what's ahead today" });
	await mac.memory.builtin.retain(`${ref.id}/owner`, { content: "Ana lives in Bilbao", kind: "fact", createdBy: "agent" });

	// Its model (the faux one, on this Mac only) can't go: the question says so before anything moves.
	const macModel = mac.sessions.agents.agentDefinition(ref.id).definition.models.default;
	type Check = { status: string; text: string; connect?: string };
	const review = await client.call<{ checks: Check[] }>("agents.moveReview", { ref, to: "cloud" });
	expect(review.checks).toEqual(expect.arrayContaining([
		{ status: "ready", text: "Its instructions and memory" },
		{ status: "limited", text: expect.stringMatching(/^Its model \(claude-sonnet-5-5\) needs this Mac, so it would use faux-1 there\. It gets claude-sonnet-5-5 back/) },
		{ status: "ready", text: "Its automation at a time" },
	]));
	// What it has on this Mac that the server doesn't serve is said, never left to find out.
	const def = mac.sessions.agents.agentDefinition(ref.id).definition;
	if (def.tools.apple?.length) expect(review.checks.find((c) => /through your Mac|need this Mac/.test(c.text))).toBeDefined();
	if (def.tools.builtin.includes("files")) expect(review.checks).toContainEqual({ status: "limited", text: "Keeping the files you send it works only on this Mac." });
	// Connected apps: one connected for the cloud goes, one that can be is offered to connect, one that can't stays.
	const apps = { mac: [{ connector: "notion", name: "Notion", forCloud: true }, { connector: "linear", name: "Linear", forCloud: true }, { connector: "github", name: "GitHub", forCloud: false }], cloud: ["notion"] };
	expect((await mac.sessions.agents.moveReview(ref, "cloud", apps)).filter((c) => /Notion|Linear|GitHub/.test(c.text))).toEqual([
		{ status: "ready", text: "Notion" },
		{ status: "setup", text: "Linear isn't connected for your cloud yet.", connect: "linear" },
		{ status: "limited", text: "GitHub stays on this Mac: the cloud can't use it yet." },
	]);
	// A server connects its own apps: nothing is offered from here.
	expect((await mac.sessions.agents.moveReview(ref, "cloud", { ...apps, cloud: "elsewhere" })).filter((c) => c.status === "setup")).toEqual([]);
	expect(server.hosted.list()).toEqual([]);

	const up = await client.call<{ lines: string[] }>("agents.move", { ref, to: "cloud" });
	expect(up.lines[0]).toBe("Helper runs in your cloud now: it keeps going with your Mac off.");
	expect(mac.sessions.agents.agentDefinition(ref.id).definition.models.default).not.toBe(macModel);
	expect((await client.call<{ checks: { text: string }[] }>("agents.moveReview", { ref, to: "local" })).checks.map((c) => c.text)).toContain("Its model goes back to claude-sonnet-5-5, the one it used on this Mac.");
	expect(up.lines).toEqual(expect.arrayContaining(["Automations: 1 now run in the cloud.", "Memory: 1 record."]));
	// On the server: hosted, with its automation and memory there; gone from the Mac.
	expect(server.hosted.list()).toEqual([expect.objectContaining({ id: ref.id, name: "Helper" })]);
	expect((await client.call<{ agents: { id: string }[] }>("cloud.status")).agents.map((a) => a.id)).toEqual([ref.id]);
	expect(server.automations!.list().filter((a) => a.runsAs === ref.id).map((a) => a.cron)).toEqual(["0 8 * * 1-5"]);
	// It has no time zone of its own, so it took this Mac's (a server is in UTC); its definition here still has none.
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	expect(server.sessions.agents.agentDefinition(ref.id).definition.timezone).toBe(zone);
	expect(mac.sessions.agents.agentDefinition(ref.id).definition).not.toHaveProperty("timezone");
	expect((await server.memory.builtin.recall([`${ref.id}/owner`], "Bilbao")).map((h) => h.text)).toContain("Ana lives in Bilbao");
	expect(mac.memory.builtin.banks().filter((b) => b.bank.startsWith(ref.id))).toEqual([]);

	// Its conversation, through the Mac's engine.
	const people = await client.call<{ people: { contactId: string }[] }>("agents.conversations", { ref });
	const mine = { ...ref, conversationId: `person:${people.people[0]!.contactId}` };
	await client.call("sessions.subscribe", { ref: mine });
	await client.call("sessions.submit", { ref: mine, input: { text: "Hello from the Mac" } });
	await until(() => client.call<{ items: never[] }>("sessions.open", { ref: mine }).then((s) => text(s.items)), (s) => s.includes("Hello from the Mac") && /Echo|faux/i.test(s), 15_000);

	// Pause and its status; Run now.
	await client.call("agents.pause", { ref, paused: true });
	const agentOf = async () => (await client.call<{ sessions: { ref: { id: string }; agent?: { status?: { paused: boolean } } }[] }>("sessions.list", { kind: "agent" })).sessions.find((s) => s.ref.id === ref.id)?.agent;
	expect((await agentOf())?.status?.paused).toBe(true);
	await client.call("agents.pause", { ref, paused: false });
	const { runId } = await client.call<{ runId: string }>("agents.runNow", { ref, prompt: "Run your usual check now." });
	await until(() => client.call<{ runs: { id: string; status: string }[] }>("agents.runs", { ref }), (r) => r.runs.some((x) => x.id === runId && x.status === "done"), 15_000);

	// Its memory view reads the server's.
	const memory = await client.call<{ provider: string; partitions: { bank: string }[] }>("agents.memory", { ref });
	expect(memory.provider).toBe("cloud");
	await client.call("memory.add", { provider: "cloud", bank: memory.partitions[0]!.bank, text: "Ana takes the 8:10 train" });
	expect((await server.memory.builtin.recall([`${ref.id}/owner`], "train")).map((h) => h.text)).toContain("Ana takes the 8:10 train");

	// A change it makes itself on the server is read into the Mac's folder; a stale Mac edit is refused.
	await server.sessions.agents.updateAgentSelf(ref.id, { name: "Ayudante" });
	await client.call("agents.pause", { ref, paused: false });
	const renamed = await client.call<{ definition: Record<string, unknown> & { name: string }; instructions: string; history: { message: string }[] }>("agents.get", { ref });
	expect(renamed.definition.name).toBe("Ayudante");
	expect(renamed.history[0]?.message).toBe("In your cloud: Change its name or line");
	await server.sessions.agents.updateAgentSelf(ref.id, { description: "Keeps Ana on time" });
	await expect(client.call("agents.save", { ref, definition: { ...renamed.definition, description: "From the Mac" }, instructions: renamed.instructions })).rejects.toThrow(/changed itself in your cloud since/);
	const fresh = await client.call<{ definition: Record<string, unknown>; instructions: string }>("agents.get", { ref });
	expect(fresh.definition.description).toBe("Keeps Ana on time");
	expect(fresh.definition).not.toHaveProperty("timezone");
	expect(await client.call("agents.save", { ref, definition: { ...fresh.definition, name: "Helper" }, instructions: fresh.instructions })).toMatchObject({ saved: true });
	expect(server.sessions.agents.agentDefinition(ref.id).definition.name).toBe("Helper");
	expect(server.sessions.agents.agentDefinition(ref.id).definition.timezone).toBe(zone);
	// One set in its Setup is its own; cleared, it follows this Mac again.
	const own = await client.call<{ definition: Record<string, unknown>; instructions: string }>("agents.get", { ref });
	await client.call("agents.save", { ref, definition: { ...own.definition, timezone: "Asia/Tokyo" }, instructions: own.instructions });
	expect(server.sessions.agents.agentDefinition(ref.id).definition.timezone).toBe("Asia/Tokyo");
	expect(mac.sessions.agents.agentDefinition(ref.id).definition.timezone).toBe("Asia/Tokyo");
	await client.call("agents.save", { ref, definition: own.definition, instructions: own.instructions });
	expect(server.sessions.agents.agentDefinition(ref.id).definition.timezone).toBe(zone);

	// Back: memory and the automation come home; nothing of it stays on the server.
	const down = await client.call<{ lines: string[] }>("agents.move", { ref, to: "local" });
	expect(down.lines[0]).toBe("Helper runs on this Mac again: it stops while your Mac sleeps or is off.");
	expect(down.lines).toEqual(expect.arrayContaining(["Automations: 1 run on this Mac again.", "Its model is claude-sonnet-5-5 again, the one it used on this Mac."]));
	expect(mac.sessions.agents.agentDefinition(ref.id).definition.models.default).toBe(macModel);
	expect(mac.sessions.agents.agentDefinition(ref.id).definition).not.toHaveProperty("timezone");
	// What was said up there is in its chat here, between a note that it went and one that it's back (30 §3.2).
	expect(down.lines).toContain("Its conversations up there are in its chat here, after a note that says where they happened.");
	const home = (await client.call<{ items: { kind: string; text?: string; parts?: { text: string }[] }[] }>("sessions.open", { ref })).items;
	const at = (match: (i: (typeof home)[number]) => boolean) => home.findIndex(match);
	const away = at((i) => i.kind === "system" && i.text === "Helper moved to your server. What follows happened there.");
	const hello = at((i) => i.kind === "user" && text([i]).includes("Hello from the Mac"));
	const answer = at((i) => i.kind === "assistant" && /Echo|faux/i.test(text([i])));
	const back = at((i) => i.kind === "system" && i.text === "Helper is back on this Mac.");
	expect([away, hello, answer, back].every((n) => n >= 0)).toBe(true);
	expect(away < hello && hello < answer && answer < back).toBe(true);
	expect((await mac.memory.builtin.recall([`${ref.id}/owner`], "train")).map((h) => h.text)).toContain("Ana takes the 8:10 train");
	expect((await client.call<{ automations: { runsAs: string; cron?: string }[] }>("automations.list", {})).automations.filter((a) => a.runsAs === ref.id).map((a) => a.cron)).toEqual(["0 8 * * 1-5"]);
	expect(server.hosted.list()).toEqual([]);
	expect(server.automations!.list().filter((a) => a.runsAs === ref.id)).toEqual([]);
	expect(server.memory.builtin.banks().filter((b) => b.bank.startsWith(ref.id))).toEqual([]);
	await client.call("cloud.disconnect");
}, 120_000);

test("Rent one: sizes with prices, a machine that pairs with the Mac's own code, and Remove deletes it", async () => {
	await expect(client.call("cloud.rentOptions", { provider: "hetzner", apiToken: "wrong" })).rejects.toThrow(/Hetzner refused that token/);
	const options = await client.call<{ options: { id: string; monthlyEur?: number }[]; recommended?: { serverType: string; location: string }; locations: { label: string }[] }>("cloud.rentOptions", { provider: "hetzner", apiToken: "hz-token" });
	expect(options.options.map((o) => [o.id, o.monthlyEur])).toEqual([["cx11", 3.29], ["cx22", 4.59]]);
	expect(options.recommended).toEqual({ serverType: "cx22", location: "hel1" });
	expect(options.locations.map((l) => l.label)).toContain("Helsinki, FI");

	const status = await client.call<{ kind: string; machine: { name: string; location: string; monthlyEur: number }; fingerprint: string }>("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" });
	expect(status).toMatchObject({ kind: "server", fingerprint, machine: { location: "hel1", monthlyEur: 4.59 } });
	expect(status.machine.name).toMatch(/^piopio-hel1-/);
	// What the machine was made with: the image, the code, HTTPS only, and nothing else secret.
	const made = hetzner.created[0]!.body;
	expect(made).toMatchObject({ server_type: "cx22", location: "hel1", firewalls: [{ firewall: 7 }], labels: { "made-by": "piopio" } });
	expect(String(made.user_data)).toMatch(/docker run .* -p 443:8443 .*PIOPIO_PAIRING_CODE=\S+ ghcr\.io\/antonioaragues\/piopio-server:latest/);
	expect(String(made.user_data)).not.toContain("sk-or");
	// The Mac gave it its key once paired, as with a server started by hand.
	expect(await store.get("provider.openrouter.apiKey")).toBe("sk-or-test-not-a-real-key");
	// Its setup, step by step, kept until dismissed.
	type Op = { state: string; steps: { id: string; state: string }[]; error?: string; left?: { name: string } };
	const operation = async () => (await client.call<{ operation?: Op }>("cloud.operation")).operation;
	expect(await operation()).toMatchObject({ state: "done", steps: [{ id: "create", state: "done" }, { id: "install", state: "done" }, { id: "pair", state: "done" }, { id: "key", state: "done" }] });
	await client.call("cloud.dismiss");
	expect(await operation()).toBeUndefined();

	await client.call("cloud.remove");
	expect(hetzner.deleted).toEqual(["/servers/42"]);
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });

	// One that never takes the code is deleted again, and said so only because Hetzner confirmed it.
	boots = false;
	await expect(client.call("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" })).rejects.toThrow(/didn't come up .* Piopio deleted piopio-hel1-\w+ and Hetzner confirmed it/);
	expect(hetzner.deleted).toEqual(["/servers/42", "/servers/42"]);
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });
	expect(await operation()).toMatchObject({ state: "failed", steps: [{ state: "done" }, { state: "failed" }, { state: "pending" }, { state: "pending" }] });
	expect((await operation())?.left).toBeUndefined();

	// Cancelled while it installs itself (nothing answers at its address yet): it stops waiting, and it's deleted.
	hetzner.ip = "127.0.0.2";
	const renting = client.call("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" });
	await until(operation, (op) => op?.state === "running" && op.steps[1]!.state === "active");
	await client.call("cloud.cancel");
	await expect(renting).rejects.toThrow(/^Cancelled\. Piopio deleted piopio-hel1-\w+ and Hetzner confirmed it/);
	expect(await operation()).toMatchObject({ state: "cancelled" });
	expect(hetzner.deleted).toHaveLength(3);
	hetzner.ip = "127.0.0.1";

	// A delete Hetzner refuses isn't called done: the machine is named, still billed, and kept for Remove.
	hetzner.refuseDelete = true;
	await expect(client.call("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" })).rejects.toThrow(/couldn't delete piopio-hel1-\w+ .* still billed .* Remove in Settings › Cloud/);
	expect(await operation()).toMatchObject({ state: "failed", left: { name: expect.stringMatching(/^piopio-hel1-/) } });
	// Nothing new starts, and it isn't dismissed, while it may still be there; Remove takes it away.
	await expect(client.call("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" })).rejects.toThrow(/still there from the last setup/);
	await expect(client.call("cloud.dismiss")).rejects.toThrow(/Remove it first/);
	await expect(client.call("cloud.removeLeft")).rejects.toThrow(/still billed/);
	hetzner.refuseDelete = false;
	await client.call("cloud.removeLeft");
	expect(hetzner.deleted).toHaveLength(4);
	expect(await operation()).toBeUndefined();
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });

	// Paired, but the Mac has no model key to give: it says so, and keeps saying so with its status.
	boots = true;
	delete client.secrets["provider.openrouter.apiKey"];
	const keyless = await client.call<{ connected: boolean; error?: string }>("cloud.rent", { provider: "hetzner", apiToken: "hz-token", serverType: "cx22", location: "hel1" });
	expect(keyless).toMatchObject({ connected: true, error: expect.stringMatching(/no model yet/) });
	expect((await client.call<{ reachable: boolean; error?: string }>("cloud.status")).error).toMatch(/no model yet/);
	client.secrets["provider.openrouter.apiKey"] = "sk-or-test-not-a-real-key";
	await client.call("cloud.remove");
}, 60_000);

test("the command to start a server by hand: this Piopio's image, the address typed, nothing to edit", async () => {
	const { command } = await client.call<{ command: string }>("cloud.serverCommand", { address: " https://piopio.example.com/ " });
	const [piopio, workshop, ...more] = command.split(" && ");
	expect(more).toEqual([]);
	expect(piopio).toBe("docker run -d --name piopio --restart unless-stopped -p 443:8443 -v piopio:/data -v piopio-exec:/run/exec:ro -v piopio-proxy:/run/proxy -e PIOPIO_WORKSHOP=1 -e PIOPIO_PUBLIC_HOST=piopio.example.com ghcr.io/antonioaragues/piopio-server:latest");
	// The workshop has the projects' files, no network, and nothing of Piopio's data (docs/spec/56 SF37).
	expect(workshop).toMatch(/^docker run -d --name piopio-workshop .*--network none --read-only .* ghcr.io\/antonioaragues\/piopio-server:latest workshop$/);
	expect(workshop).toContain("--security-opt no-new-privileges --cap-drop ALL");
	expect(workshop).not.toMatch(/piopio:\/data|docker\.sock|unconfined|privileged /);
	expect((await client.call<{ command: string }>("cloud.serverCommand", { address: "2001:db8::1" })).command).toContain("PIOPIO_PUBLIC_HOST=2001:db8::1 ");
	for (const bad of ["", "host;rm -rf /", "$(id)", "-e X=1", "a b"]) await expect(client.call("cloud.serverCommand", { address: bad })).rejects.toThrow(/address/);
	// A port typed with it is the one the server answers on, and isn't in its certificate's name.
	expect((await client.call<{ command: string }>("cloud.serverCommand", { address: "203.0.113.7:8443" })).command).toMatch(/ -p 8443:8443 .* PIOPIO_PUBLIC_HOST=203\.0\.113\.7 /);
	expect((await client.call<{ command: string }>("cloud.serverCommand", { address: "[2001:db8::1]:9000" })).command).toMatch(/ -p 9000:8443 .* PIOPIO_PUBLIC_HOST=\[2001:db8::1\] /);
	await expect(client.call("cloud.serverCommand", { address: "203.0.113.7:70000" })).rejects.toThrow(/port/);
});

test("the address typed for SSH: user@host, an alias or a port, and nothing a shell would read", async () => {
	const { parseAddress } = await import("../src/host/ssh.js");
	expect(parseAddress("me@mini.local")).toEqual({ host: "mini.local", user: "me" });
	expect(parseAddress(" mini ")).toEqual({ host: "mini" });
	expect(parseAddress("root@10.0.0.2:2222")).toEqual({ host: "10.0.0.2", user: "root", port: 2222 });
	expect(parseAddress("me@[2001:db8::1]")).toEqual({ host: "[2001:db8::1]", user: "me" });
	for (const bad of ["-oProxyCommand=sh", "me@host;rm -rf /", "me@$(id)", "a b", "me@host:99999", "-l@host"]) expect(() => parseAddress(bad)).toThrow(/user@host/);
});

test("the system's ssh gets the whole script as one argument, quotes and all", async () => {
	const { SystemSsh } = await import("../src/host/ssh.js");
	const fake = join(machine.home, ".fake-ssh");
	// Like OpenSSH: options, then the host, then the command the remote login shell runs.
	writeFileSync(fake, `#!/bin/sh\nif [ "$1" = -G ]; then printf 'hostname 192.0.2.7\\nuser me\\nport 22\\n'; exit 0; fi\nfor a; do last=$a; done\nexec sh -c "$last"\n`);
	chmodSync(fake, 0o755);
	const ssh = new SystemSsh(fake);
	expect(await ssh.resolve({ host: "mini" })).toEqual({ hostname: "192.0.2.7", user: "me", port: 22 });
	const r = await ssh.run({ host: "mini" }, `X="it's"; echo "$X $(echo 'a b')"; cat`, (await import("node:stream")).Readable.from(["from stdin"]));
	expect(r).toMatchObject({ code: 0, stdout: "it's a b\nfrom stdin" });
});

test("Over SSH on Linux: checks the machine, asks before Docker, runs the image, and Remove", async () => {
	machine.env = { FAKE_OS: "Linux", FAKE_ARCH: "x86_64", FAKE_SUDO: "no" };
	// No Docker and no sudo: nothing Piopio can do there.
	expect(await client.call("cloud.sshCheck", { address: "me@box" })).toMatchObject({ name: "me@127.0.0.1", system: "linux", ready: false, problem: expect.stringMatching(/Docker isn't installed .* passwordless sudo/) });
	machine.env.FAKE_SUDO = "yes";
	expect(await client.call("cloud.sshCheck", { address: "me@box" })).toMatchObject({ ready: true, needsDocker: true });
	const port = Number(new URL(url).port);
	await expect(client.call("cloud.sshInstall", { address: "me@box", port })).rejects.toThrow(/Docker isn't installed on me@127.0.0.1. Let Piopio install it/);

	const status = await client.call<{ kind: string; machine: unknown; fingerprint: string }>("cloud.sshInstall", { address: "me@box", port, installDocker: true });
	expect(status).toMatchObject({ kind: "server", fingerprint, machine: { provider: "ssh", name: "me@127.0.0.1", system: "linux" } });
	const log = () => readFileSync(machine.log, "utf8");
	expect(log()).toMatch(/apt-get install -y -q docker.io/);
	expect(log()).toMatch(new RegExp(`docker run -d --name piopio --restart unless-stopped -p ${port}:8443 -v piopio:/data .*-e PIOPIO_PUBLIC_HOST=127.0.0.1 -e PIOPIO_PAIRING_CODE=\\S+ ghcr.io/antonioaragues/piopio-server:latest`));
	expect(await store.get("provider.openrouter.apiKey")).toBe("sk-or-test-not-a-real-key");

	// Update is the same for every server, however it was set up (server-upkeep.test.ts).

	await client.call("cloud.remove");
	expect(log()).toMatch(/docker rm -f piopio piopio-workshop\ndocker volume rm piopio\ndocker volume rm piopio-work\n/);
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });

	// One that never answers is removed again.
	machine.env.ANSWERS = "no";
	writeFileSync(machine.log, "");
	await expect(client.call("cloud.sshInstall", { address: "me@box", port })).rejects.toThrow(/didn't answer at https:\/\/127.0.0.1:\d+ .*\. Piopio removed it again/);
	expect(log()).toMatch(/docker volume rm piopio/);
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });
}, 60_000);

test("Over SSH on a Mac: this Piopio's bundle and Node as a launch agent, and Remove", async () => {
	machine.env = { FAKE_OS: "Darwin", FAKE_ARCH: process.arch === "arm64" ? "arm64" : "x86_64", FAKE_SUDO: "no" };
	const check = await client.call<{ ready: boolean; system: string; notes: string[] }>("cloud.sshCheck", { address: "me@mini" });
	expect(check).toMatchObject({ ready: true, system: "mac", needsDocker: false });
	expect(check.notes.join(" ")).toMatch(/runs natively on 127.0.0.1 as me, .* automatic login/);

	const port = Number(new URL(url).port);
	const status = await client.call("cloud.sshInstall", { address: "me@mini", port });
	expect(status).toMatchObject({ kind: "server", fingerprint, machine: { provider: "ssh", name: "me@127.0.0.1", system: "mac" } });
	const base = join(machine.home, "Library/Application Support/Piopio Server");
	// The server's files, not the app's engine or the Worker; its data private.
	expect(["server.js", "package.json", "node_modules/x.wasm", "node"].map((f) => existsSync(join(base, "app", f)))).toEqual([true, true, true, true]);
	expect(["main.js", "cloud-worker"].map((f) => existsSync(join(base, "app", f)))).toEqual([false, false]);
	const data = join(machine.home, ".piopio-server");
	expect(statSync(data).mode & 0o777).toBe(0o700);
	const plistFile = join(machine.home, "Library/LaunchAgents/app.piopio.server.plist");
	const plist = readFileSync(plistFile, "utf8");
	const strings = (xml = "") => [...xml.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
	expect(strings(/<key>ProgramArguments<\/key><array>(.*?)<\/array>/s.exec(plist)?.[1])).toEqual([join(base, "app/node"), join(base, "app/server.js"), "serve"]);
	const env = /<key>EnvironmentVariables<\/key><dict>(.*?)<\/dict>/s.exec(plist)?.[1] ?? "";
	expect(Object.fromEntries([...env.matchAll(/<key>([^<]*)<\/key><string>([^<]*)<\/string>/g)].map((m) => [m[1], m[2]]))).toMatchObject({ PIOPIO_HOME: data, PIOPIO_PORT: String(port), PIOPIO_PUBLIC_HOST: "127.0.0.1" });
	expect(plist).toContain("<key>KeepAlive</key><true/>");
	// macOS reads it as a property list too (plutil is only there).
	if (process.platform === "darwin") (await import("node:child_process")).execFileSync("plutil", ["-lint", plistFile]);
	expect(readFileSync(machine.log, "utf8")).toMatch(new RegExp(`launchctl bootstrap gui/1000 ${plistFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

	await client.call("cloud.remove");
	expect([existsSync(base), existsSync(data), existsSync(plistFile)]).toEqual([false, false, false]);
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });
}, 60_000);

test("a chat moves to the server, keeps talking through the Mac, and comes back with what it did there", async () => {
	const { code } = state.newCode();
	await client.call("cloud.pair", { url, code });
	const { ref } = await client.call<{ ref: { kind: "thread"; id: string } }>("sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } });
	await client.call("sessions.subscribe", { ref });
	await client.call("sessions.submit", { ref, input: { text: "First, on the Mac" }, whenBusy: "followUp" });
	const items = async () => text((await client.call<{ items: never[] }>("sessions.open", { ref })).items);
	const idle = () => until(async () => (await client.call<{ state: { status: string } }>("sessions.open", { ref })).state.status, (s) => s === "idle", 15_000);
	await until(items, (s) => /First, on the Mac/.test(s) && /Echo|faux/i.test(s), 15_000);
	await idle();
	const sessionFile = (mac.sessions as unknown as { entries: Map<string, { sessionFile?: string }> }).entries.get(ref.id)!.sessionFile!;

	const moved = await client.call<{ location?: string }>("sessions.moveToCloud", { ref });
	expect(moved.location).toBe("cloud");
	// Its file left the Mac; the server has the chat, with its history.
	expect(existsSync(sessionFile)).toBe(false);
	expect((await client.call<{ sessions: { ref: { id: string }; location?: string }[] }>("sessions.list", { kind: "thread" })).sessions.find((s) => s.ref.id === ref.id)?.location).toBe("cloud");
	expect(text((await server.sessions.runtime(ref)).snapshot().items as never[])).toMatch(/First, on the Mac/);

	// Talking to it through the Mac: the reply comes from the server.
	await client.call("sessions.submit", { ref, input: { text: "Second, on the server" }, whenBusy: "followUp" });
	await until(items, (s) => (s.match(/Echo|faux/gi) ?? []).length >= 2 && /Second, on the server/.test(s), 15_000);
	expect(text((await server.sessions.runtime(ref)).snapshot().items as never[])).toMatch(/Second, on the server/);
	// Any other call goes there as it is, and the Mac's list follows the server's.
	await idle();
	await client.call("sessions.rename", { ref, title: "Named on the server" });
	await until(
		async () => (await client.call<{ sessions: { ref: { id: string }; title: string }[] }>("sessions.list", { kind: "thread" })).sessions.find((s) => s.ref.id === ref.id)?.title,
		(t) => t === "Named on the server",
	);
	expect(server.sessions.list("thread").find((s) => s.ref.id === ref.id)?.title).toBe("Named on the server");

	const back = await client.call<{ location?: string; title: string }>("sessions.moveToMac", { ref });
	expect(back.location).toBeUndefined();
	expect(back.title).toBe("Named on the server");
	expect(server.sessions.list("thread").some((s) => s.ref.id === ref.id)).toBe(false);
	const history = await items();
	expect(history).toMatch(/First, on the Mac[\s\S]*Second, on the server/);
	// And it runs here again.
	await client.call("sessions.submit", { ref, input: { text: "Third, home again" }, whenBusy: "followUp" });
	await until(items, (s) => (s.match(/Echo|faux/gi) ?? []).length >= 3, 15_000);
	await idle();

	// Deleted while it's there: gone on both.
	await client.call("sessions.moveToCloud", { ref });
	await client.call("sessions.delete", { ref });
	expect(server.sessions.list("thread").some((s) => s.ref.id === ref.id)).toBe(false);
	expect((await client.call<{ sessions: { ref: { id: string } }[] }>("sessions.list", { kind: "thread" })).sessions.some((s) => s.ref.id === ref.id)).toBe(false);
	await client.call("cloud.disconnect");
}, 90_000);

test("a Build session continues on the server on its branch, and comes back to a worktree with what it did there", async () => {
	const { execFileSync } = await import("node:child_process");
	const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	// "GitHub" is a folder of bare repositories here: git reads https://github.com/ as it.
	const root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-gh-")));
	const config = join(root, "gitconfig");
	writeFileSync(config, `[url "file://${root}/remotes/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
	const before = process.env.GIT_CONFIG_GLOBAL;
	process.env.GIT_CONFIG_GLOBAL = config;
	try {
		mkdirSync(join(root, "remotes/acme"), { recursive: true });
		sh(root, "init", "-q", "--bare", "remotes/acme/widgets.git");
		const seed = join(root, "seed");
		sh(root, "clone", "-q", "https://github.com/acme/widgets.git", seed);
		writeFileSync(join(seed, "README.md"), "Widgets\n");
		sh(seed, "add", "-A");
		sh(seed, "commit", "-q", "-m", "First");
		sh(seed, "push", "-q", "origin", "main");
		const project = join(root, "widgets");
		sh(root, "clone", "-q", "https://github.com/acme/widgets.git", project);
		await client.call("projects.add", { path: project });

		const { ref } = await client.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: project, model: { provider: "faux", id: "faux-1" }, workOn: { kind: "worktree", branch: "feature/notes" } });
		const macEntry = () => (mac.sessions as unknown as { entries: Map<string, { cwd?: string; worktree?: { branch: string } }> }).entries.get(ref.id)!;
		const macWorktree = macEntry().cwd!;
		writeFileSync(join(macWorktree, "notes.md"), "Started on the Mac\n");

		const { code } = state.newCode();
		await client.call("cloud.pair", { url, code });
		const moved = await client.call<{ location?: string }>("sessions.moveToCloud", { ref });
		expect(moved.location).toBe("cloud");
		// The work went by git, uncommitted file included; the Mac's worktree went to the Trash, the project as it was.
		expect(sh(join(root, "remotes/acme/widgets.git"), "show", "feature/notes:notes.md")).toBe("Started on the Mac");
		expect(existsSync(macWorktree)).toBe(false);
		expect(sh(project, "status", "--porcelain")).toBe("");
		// On the server: a clone of the repository, and the session in a worktree of its own on the branch.
		const there = (server.sessions as unknown as { entries: Map<string, { cwd?: string; projectPath?: string; worktree?: { branch: string } }> }).entries.get(ref.id)!;
		expect(there.worktree?.branch).toBe("feature/notes");
		expect(readFileSync(join(there.cwd!, "notes.md"), "utf8")).toBe("Started on the Mac\n");
		expect(sh(there.projectPath!, "config", "--get", "remote.origin.url")).toBe("https://github.com/acme/widgets.git");

		// Work there, seen from the Mac: git calls for its folder go to the server.
		writeFileSync(join(there.cwd!, "server.md"), "Done on the server\n");
		const status = await client.call<{ branch?: string; files: { path: string }[] }>("git.status", { cwd: there.cwd! });
		expect(status.branch).toBe("feature/notes");
		expect(status.files.map((f) => f.path)).toContain("server.md");

		// A pull request, made through the Mac: the server pushes and opens it, with its own sign-in.
		sh(there.cwd!, "add", "-A");
		sh(there.cwd!, "commit", "-q", "-m", "Notes from the server");
		await client.call("sessions.pr.create", { ref, title: "Notes", body: "From the server" });
		expect(githubApi!.pulls).toEqual([expect.objectContaining({ head: "feature/notes", base: "main", title: "Notes" })]);
		expect(sh(join(root, "remotes/acme/widgets.git"), "show", "feature/notes:server.md")).toBe("Done on the server");
		writeFileSync(join(there.cwd!, "later.md"), "Uncommitted on the server\n");

		// It asks for a permission there: it's with what waits for you on the Mac, whole, and answered from the Mac.
		type Waits = { id: string; hash: string; source: { ref: string; place: string }; content: { body: string } };
		const waiting = async () => (await client.call<{ decisions: Waits[] }>("decisions.list", {})).decisions.filter((d) => d.source.ref === ref.id);
		const turn = async () => (await client.call<{ state: { status: string } }>("sessions.open", { ref })).state.status;
		await client.call("sessions.configure", { ref, approvalMode: "ask" });
		await client.call("sessions.submit", { ref, input: { text: "$ touch allowed.txt" }, whenBusy: "followUp" });
		const [asked] = await until(waiting, (l) => l.length === 1, 15_000);
		expect(asked).toMatchObject({ source: { place: "cloud" }, content: { body: "touch allowed.txt" } });
		expect(client.notifications.some((n) => n.method === "decisions.changed" && n.params.added.some((d: Waits) => d.id === asked!.id))).toBe(true);
		// While it waits it can't move, and it says why.
		await expect(client.call("sessions.moveToMac", { ref })).rejects.toThrow(/waiting for your answer/);
		expect((await client.call<{ decision?: Waits }>("decisions.get", { id: asked!.id })).decision?.hash).toBe(asked!.hash);
		expect(await client.call("decisions.answer", { decision: asked!.id, answer: "allow", hash: "stale" })).toMatchObject({ result: "changed", decision: { source: { place: "cloud" } } });
		expect(await client.call("decisions.answer", { decision: asked!.id, answer: "allow", hash: asked!.hash })).toMatchObject({ result: "taken" });
		await until(() => existsSync(join(there.cwd!, "allowed.txt")), Boolean, 15_000);
		await until(waiting, (l) => l.length === 0);
		await until(turn, (s) => s === "idle", 15_000);
		expect(await client.call("decisions.answer", { decision: asked!.id, answer: "allow", hash: asked!.hash })).toEqual({ result: "already" });

		// Stopped instead of answered: it ends, the command never runs, and it can come back.
		await client.call("sessions.submit", { ref, input: { text: "$ touch stopped.txt" }, whenBusy: "followUp" });
		await until(waiting, (l) => l.length === 1, 15_000);
		await client.call("sessions.abort", { ref });
		await until(waiting, (l) => l.length === 0, 15_000);
		await until(turn, (s) => s === "idle", 15_000);
		expect(existsSync(join(there.cwd!, "stopped.txt"))).toBe(false);

		const back = await client.call<{ location?: string; worktree?: { branch: string } }>("sessions.moveToMac", { ref });
		expect(back.location).toBeUndefined();
		const home = macEntry();
		expect(home.worktree?.branch).toBe("feature/notes");
		expect(readFileSync(join(home.cwd!, "notes.md"), "utf8")).toBe("Started on the Mac\n");
		expect(readFileSync(join(home.cwd!, "server.md"), "utf8")).toBe("Done on the server\n");
		expect(readFileSync(join(home.cwd!, "later.md"), "utf8")).toBe("Uncommitted on the server\n");
		expect(server.sessions.list("build").some((s) => s.ref.id === ref.id)).toBe(false);
		await client.call("cloud.disconnect");
	} finally {
		if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
		else process.env.GIT_CONFIG_GLOBAL = before;
	}
}, 90_000);

test("Continue in Your Cloud: reviewed first, secrets kept off GitHub, moved when it finishes and sent on its way", async () => {
	const { execFileSync } = await import("node:child_process");
	const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-gh-")));
	const config = join(root, "gitconfig");
	writeFileSync(config, `[url "file://${root}/remotes/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
	const before = process.env.GIT_CONFIG_GLOBAL;
	process.env.GIT_CONFIG_GLOBAL = config;
	try {
		mkdirSync(join(root, "remotes/acme"), { recursive: true });
		const origin = join(root, "remotes/acme/secrets.git");
		sh(root, "init", "-q", "--bare", origin);
		const project = join(root, "secrets");
		sh(root, "clone", "-q", "https://github.com/acme/secrets.git", project);
		writeFileSync(join(project, "README.md"), "Hello\n");
		sh(project, "add", "-A");
		sh(project, "commit", "-q", "-m", "First");
		sh(project, "push", "-q", "origin", "main");
		await client.call("projects.add", { path: project });
		const { ref } = await client.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: project, model: { provider: "faux", id: "faux-1" }, workOn: { kind: "worktree", branch: "feature/keys" } });
		type Entry = { cwd?: string; model?: { id: string }; move?: { state: string; next?: string; problem?: string } };
		const entryOf = (e: Engine) => (e.sessions as unknown as { entries: Map<string, Entry> }).entries.get(ref.id)!;
		const listed = async () => (await client.call<{ sessions: (Entry & { ref: { id: string }; location?: string })[] }>("sessions.list", { kind: "build" })).sessions.find((s) => s.ref.id === ref.id)!;
		const cwd = entryOf(mac).cwd!;
		writeFileSync(join(cwd, "notes.md"), "Notes\n");
		writeFileSync(join(cwd, ".env"), "TOKEN=mac\n");
		const { code } = state.newCode();
		await client.call("cloud.pair", { url, code });

		type Review = { busy: boolean; checks: { status: string; text: string }[]; git: Record<string, unknown> };
		const review = await client.call<Review>("sessions.moveReview", { ref });
		expect(review.busy).toBe(false);
		expect(review.git).toMatchObject({ repo: "acme/secrets", branch: "feature/keys", files: ["notes.md"], count: 1, kept: [".env"], committed: [] });
		expect(review.checks).toContainEqual({ status: "ready", text: "Its model, faux-1" });
		// Nothing was pushed, and nothing here changed.
		expect(sh(origin, "branch", "--list")).toBe("* main");
		expect(sh(cwd, "status", "--porcelain").split("\n").map((l) => l.trim())).toEqual(["?? .env", "?? notes.md"]);

		// A key in a commit GitHub doesn't have: refused by name, and only what you agreed to goes.
		writeFileSync(join(cwd, "test.pem"), "a fixture\n");
		sh(cwd, "add", "test.pem");
		sh(cwd, "commit", "-q", "-m", "A fixture");
		expect((await client.call<Review>("sessions.moveReview", { ref })).git.committed).toEqual(["test.pem"]);
		await expect(client.call("sessions.moveToCloud", { ref, pushSecrets: ["other.pem"] })).rejects.toMatchObject({ data: { code: "SECRETS" }, message: expect.stringContaining("test.pem") });
		expect(sh(origin, "branch", "--list")).toBe("* main");
		expect((await listed()).move).toBeUndefined();

		// While it answers: refused, unless it may wait; a wait can be taken back.
		const long = "Take your time with this one. ".repeat(12);
		const status = async () => (await client.call<{ state: { status: string } }>("sessions.open", { ref })).state.status;
		await client.call("sessions.submit", { ref, input: { text: long }, whenBusy: "followUp" });
		await until(status, (s) => s === "running");
		await expect(client.call("sessions.moveToCloud", { ref, pushSecrets: ["test.pem"] })).rejects.toThrow(/is answering/);
		expect((await client.call<Entry>("sessions.moveToCloud", { ref, whenIdle: true, next: "Never sent" })).move).toEqual({ state: "waiting", next: "Never sent" });
		await client.call("sessions.cancelMove", { ref });
		expect((await listed()).move).toBeUndefined();
		// What wasn't agreed to is refused when its turn comes too, and says so on the conversation.
		await client.call("sessions.moveToCloud", { ref, whenIdle: true, next: "Go on" });
		const failed = await until(listed, (s) => s.move?.state === "failed", 40_000);
		expect(failed.move).toMatchObject({ next: "Go on", problem: expect.stringContaining("test.pem") });
		expect(failed.location).toBeUndefined();

		// Someone has it open all along: what they see goes with it.
		const { subscriptionId } = await client.call<{ subscriptionId: string }>("sessions.subscribe", { ref });
		const seen = () => client.events.filter((n) => n.subscriptionId === subscriptionId).flatMap((n) => n.events);
		await client.call("sessions.submit", { ref, input: { text: long }, whenBusy: "followUp" });
		await until(status, (s) => s === "running");
		await client.call("sessions.moveToCloud", { ref, whenIdle: true, next: "Now on the server", pushSecrets: ["test.pem"] });
		await until(listed, (s) => s.location === "cloud" && !s.move, 40_000);
		// The message ran there, after the whole conversation.
		const there = async () => text((await server.sessions.runtime(ref)).snapshot().items as never[]);
		await until(there, (s) => /Take your time[\s\S]*Now on the server/.test(s), 20_000);
		await until(async () => (await server.sessions.runtime(ref)).snapshot().state.status, (s) => s === "idle", 20_000);
		await until(async () => JSON.stringify(seen()), (s) => s.includes("resnapshot") && s.includes("Now on the server"), 10_000);
		// The work and the agreed key are on GitHub; the .env is in no commit there, and not on the server.
		expect(sh(origin, "ls-tree", "-r", "--name-only", "feature/keys").split("\n")).toEqual(["README.md", "notes.md", "test.pem"]);
		expect(sh(origin, "log", "--all", "--format=%h", "--", ".env")).toBe("");
		const cloud = entryOf(server).cwd!;
		expect(existsSync(join(cloud, ".env"))).toBe(false);

		// Back: secrets made there come straight here, not by GitHub, and this Mac's own keeps its name.
		writeFileSync(join(cloud, ".env"), "TOKEN=server\n");
		mkdirSync(join(cloud, "api"));
		writeFileSync(join(cloud, "api/.env"), "TOKEN=api\n");
		writeFileSync(join(cloud, "id_rsa"), "made there\n");
		sh(cloud, "add", "id_rsa");
		sh(cloud, "commit", "-q", "-m", "Oops");
		await expect(client.call("sessions.moveToMac", { ref })).rejects.toMatchObject({ data: { code: "SECRETS" }, message: expect.stringContaining("id_rsa") });
		expect((await listed()).location).toBe("cloud");
		const before = seen().length;
		await client.call("sessions.moveToMac", { ref, pushCommitted: true });
		await until(async () => seen().slice(before), (e) => e.some((x) => x.type === "resnapshot"), 10_000);
		await client.call("sessions.submit", { ref, input: { text: "Home again" }, whenBusy: "followUp" });
		await until(async () => JSON.stringify(seen().slice(before)), (s) => s.includes("Home again"), 10_000);
		await until(status, (s) => s === "idle", 20_000);
		const home = entryOf(mac).cwd!;
		expect(readFileSync(join(home, ".env"), "utf8")).toBe("TOKEN=mac\n");
		expect(readFileSync(join(home, ".env.from-cloud"), "utf8")).toBe("TOKEN=server\n");
		expect(readFileSync(join(home, "api/.env"), "utf8")).toBe("TOKEN=api\n");
		expect(sh(origin, "log", "--all", "--format=%h", "--", ".env", "api/.env")).toBe("");
		expect(readdirSync(join(enginePaths(mac.options.paths.home).home, "kept"))).toEqual([]);
		await client.call("cloud.disconnect");
	} finally {
		if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
		else process.env.GIT_CONFIG_GLOBAL = before;
	}
}, 180_000);

test("a conversation on a model the cloud doesn't have uses the cloud's there, and gets its own back", async () => {
	expect(modelThere({ provider: "anthropic", id: "claude-x" }, ["faux/faux-1"])).toEqual({ model: { provider: "faux", id: "faux-1" }, changed: true });
	expect(modelThere({ provider: "openrouter", id: "acme/big" }, ["faux/faux-1"])?.changed).toBe(false);
	const { code } = state.newCode();
	await client.call("cloud.pair", { url, code });
	const { ref } = await client.call<{ ref: { kind: "thread"; id: string } }>("sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } });
	const entry = (e: Engine) => (e.sessions as unknown as { entries: Map<string, { model?: { provider: string; id: string } }> }).entries.get(ref.id)!;
	entry(mac).model = { provider: "anthropic", id: "claude-x" };
	const review = await client.call<{ checks: { status: string; text: string }[] }>("sessions.moveReview", { ref });
	expect(review.checks).toContainEqual({ status: "limited", text: "Its model (claude-x) isn't in your cloud, so it uses faux-1 there. It gets claude-x back on this Mac." });
	await client.call("sessions.moveToCloud", { ref, next: "Hello there" });
	expect(entry(server).model).toEqual({ provider: "faux", id: "faux-1" });
	await until(async () => text((await server.sessions.runtime(ref)).snapshot().items as never[]), (s) => /Hello there[\s\S]*(Echo|faux)/i.test(s), 15_000);
	await until(async () => (await server.sessions.runtime(ref)).snapshot().state.status, (s) => s === "idle", 15_000);
	await client.call("sessions.moveToMac", { ref });
	expect(entry(mac).model).toEqual({ provider: "anthropic", id: "claude-x" });
	await client.call("cloud.disconnect");
}, 60_000);

test("sessions started on the server from the project's repository run side by side, on one clone, from GitHub's branch (PAR10)", async () => {
	const { execFileSync } = await import("node:child_process");
	const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-gh-")));
	const config = join(root, "gitconfig");
	writeFileSync(config, `[url "file://${root}/remotes/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
	const before = process.env.GIT_CONFIG_GLOBAL;
	process.env.GIT_CONFIG_GLOBAL = config;
	try {
		mkdirSync(join(root, "remotes/acme"), { recursive: true });
		sh(root, "init", "-q", "--bare", "remotes/acme/gadgets.git");
		const project = join(root, "gadgets");
		sh(root, "clone", "-q", "https://github.com/acme/gadgets.git", project);
		writeFileSync(join(project, "README.md"), "Gadgets\n");
		sh(project, "add", "-A");
		sh(project, "commit", "-q", "-m", "First");
		sh(project, "push", "-q", "origin", "main");
		await client.call("projects.add", { path: project });
		// Work on this Mac that isn't on GitHub stays out of it: the server starts from GitHub's main.
		writeFileSync(join(project, "draft.md"), "Only on the Mac\n");
		const { code } = state.newCode();
		await client.call("cloud.pair", { url, code });

		// Three at once, before the server has a clone: one clone, three branches, three worktrees.
		const started = await Promise.all(["Try the cache", "Try the index", ""].map((title) => client.call<{ ref: { kind: "build"; id: string }; location?: string; projectPath?: string; title: string }>("sessions.startOnCloud", { project, title, model: { provider: "faux", id: "faux-1" } })));
		expect(started.map((s) => s.location)).toEqual(["cloud", "cloud", "cloud"]);
		expect(started.map((s) => s.projectPath)).toEqual([project, project, project]);
		expect(started.map((s) => s.title)).toEqual(["Try the cache", "Try the index", "New session"]);
		type There = { cwd?: string; projectPath?: string; worktree?: { branch: string; base: string } };
		const there = started.map((s) => (server.sessions as unknown as { entries: Map<string, There> }).entries.get(s.ref.id)!);
		expect(new Set(there.map((t) => t.projectPath)).size).toBe(1);
		expect(server.projects.list().filter((p) => p.path.includes("gadgets"))).toHaveLength(1);
		const branches = there.map((t) => t.worktree!.branch);
		expect(new Set(branches).size).toBe(3);
		expect(branches[0]).toMatch(/^piopio\/try-the-cache-[0-9a-f]{6}$/);
		expect(branches[2]).toMatch(/^piopio\/session-[0-9a-f]{6}$/);
		for (const t of there) {
			expect(t.worktree!.base).toBe("main");
			expect(readFileSync(join(t.cwd!, "README.md"), "utf8")).toBe("Gadgets\n");
			expect(existsSync(join(t.cwd!, "draft.md"))).toBe(false);
		}
		// Nothing was pushed from the Mac.
		expect(sh(join(root, "remotes/acme/gadgets.git"), "branch", "--list")).toBe("* main");

		// Two answer at the same time, followed from the Mac.
		await Promise.all(started.slice(0, 2).map((s) => client.call("sessions.submit", { ref: s.ref, input: { text: `Go: ${s.title}` } })));
		for (const s of started.slice(0, 2)) {
			const deadline = Date.now() + 20_000;
			for (;;) {
				const snap = await client.call<{ items: { kind: string }[]; state: { status: string } }>("sessions.open", { ref: s.ref });
				if (snap.items.some((i) => i.kind === "assistant") && snap.state.status === "idle") break;
				if (Date.now() > deadline) throw new Error("no answer");
				await new Promise((r) => setTimeout(r, 100));
			}
		}

		// One comes back to this Mac, in a worktree of the project here, on its branch.
		writeFileSync(join(there[0]!.cwd!, "cache.md"), "Tried on the server\n");
		const back = await client.call<{ location?: string; worktree?: { branch: string } }>("sessions.moveToMac", { ref: started[0]!.ref });
		expect(back.location).toBeUndefined();
		expect(back.worktree?.branch).toBe(branches[0]);
		const home = (mac.sessions as unknown as { entries: Map<string, { cwd?: string }> }).entries.get(started[0]!.ref.id)!;
		expect(readFileSync(join(home.cwd!, "cache.md"), "utf8")).toBe("Tried on the server\n");

		// A project without GitHub can't start there.
		const local = realpathSync(mkdtempSync(join(tmpdir(), "piopio-local-")));
		sh(local, "init", "-q");
		await client.call("projects.add", { path: local });
		await expect(client.call("sessions.startOnCloud", { project: local })).rejects.toThrow(/no GitHub repository/);
		// The other two are still there: they go before the server is left.
		for (const { ref } of started.slice(1)) await client.call("sessions.delete", { ref });
		await client.call("cloud.disconnect");
	} finally {
		if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
		else process.env.GIT_CONFIG_GLOBAL = before;
	}
}, 120_000);

test("MCP servers set up for the server from the Mac land there, not here", async () => {
	const { code } = state.newCode();
	await client.call("cloud.pair", { url, code });
	await client.call("mcp.add", { on: "server", scope: "global", name: "notes", command: "node", args: ["notes-mcp.js"], chat: true });
	const there = await client.call<{ servers: { name: string; chat?: boolean }[] }>("mcp.list", { on: "server" });
	expect(there.servers).toEqual([expect.objectContaining({ name: "notes", chat: true })]);
	expect(readFileSync(join(serverHome, "pi-agent", "mcp.json"), "utf8")).toContain("notes-mcp.js");
	expect((await client.call<{ servers: { name: string }[] }>("mcp.list", {})).servers.map((s) => s.name)).not.toContain("notes");
	await client.call("mcp.remove", { on: "server", scope: "global", name: "notes" });
	expect((await client.call<{ servers: unknown[] }>("mcp.list", { on: "server" })).servers).toEqual([]);
	await client.call("cloud.disconnect");
	// Without a server, nowhere to send it.
	await expect(client.call("mcp.list", { on: "server" })).rejects.toThrow(/No cloud is connected/);
});

test("Private only: the server joins the tailnet, the Mac checks it reaches it there, then the door closes", async () => {
	const { code } = state.newCode();
	await client.call("cloud.pair", { url, code });
	// A tailnet address this Mac can't reach: nothing changes.
	process.env.FAKE_TS_IP = "10.255.255.1";
	await expect(client.call("cloud.private", { on: true })).rejects.toThrow(/can't reach it there .* Nothing changed: it's still public/);
	expect(state.privateMode()).toBeUndefined();
	expect(doorMoves).toEqual([]);

	process.env.FAKE_TS_IP = "127.0.0.1";
	const status = await client.call<{ url: string; private?: { address: string }; reachable: boolean }>("cloud.private", { on: true });
	expect(status).toMatchObject({ private: { address: "127.0.0.1" }, reachable: true });
	expect(state.privateMode()).toEqual({ mode: "host", address: "127.0.0.1" });
	await until(() => doorMoves, (m) => m.length === 1);
	expect(doorMoves).toEqual(["127.0.0.1"]);
	// It answers there, through the new sockets.
	expect((await client.call<{ servers: unknown[] }>("mcp.list", { on: "server" })).servers).toEqual([]);

	const open = await client.call<{ private?: unknown; url: string }>("cloud.private", { on: false });
	expect(open.private).toBeUndefined();
	expect(open.url).toBe(url);
	expect(state.privateMode()).toBeUndefined();
	await until(() => doorMoves, (m) => m.length === 2);
	expect(doorMoves[1]).toBe("0.0.0.0");
	delete process.env.FAKE_TS_IP;
	await client.call("cloud.disconnect");
}, 60_000);

test("Remove and Disconnect refuse while a moved chat or Build session is there; a server that's gone can still be left", async () => {
	const { execFileSync } = await import("node:child_process");
	const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const root = realpathSync(mkdtempSync(join(tmpdir(), "piopio-gh-")));
	const config = join(root, "gitconfig");
	writeFileSync(config, `[url "file://${root}/remotes/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n`);
	const before = process.env.GIT_CONFIG_GLOBAL;
	process.env.GIT_CONFIG_GLOBAL = config;
	const port = Number(new URL(url).port);
	const connected = async () => (await client.call<{ connected: boolean }>("cloud.status")).connected;
	const listed = async (ref: { kind: string; id: string }) => (await client.call<{ sessions: { ref: { id: string }; location?: string }[] }>("sessions.list", { kind: ref.kind })).sessions.find((s) => s.ref.id === ref.id);
	try {
		mkdirSync(join(root, "remotes/acme"), { recursive: true });
		sh(root, "init", "-q", "--bare", "remotes/acme/leaving.git");
		const project = join(root, "leaving");
		sh(root, "clone", "-q", "https://github.com/acme/leaving.git", project);
		writeFileSync(join(project, "README.md"), "Leaving\n");
		sh(project, "add", "-A");
		sh(project, "commit", "-q", "-m", "First");
		sh(project, "push", "-q", "origin", "main");
		await client.call("projects.add", { path: project });

		// A server Piopio installed, so Remove would delete it with its data.
		machine.env = { FAKE_OS: "Linux", FAKE_ARCH: "x86_64", FAKE_SUDO: "yes" };
		await client.call("cloud.sshInstall", { address: "me@box", port, installDocker: true });
		writeFileSync(machine.log, "");
		const { ref: chat } = await client.call<{ ref: { kind: "thread"; id: string } }>("sessions.create", { kind: "thread", model: { provider: "faux", id: "faux-1" } });
		await client.call("sessions.rename", { ref: chat, title: "Trip to Lisbon" });
		const { ref: build } = await client.call<{ ref: { kind: "build"; id: string } }>("sessions.create", { kind: "build", cwd: project, model: { provider: "faux", id: "faux-1" }, workOn: { kind: "worktree", branch: "feature/leaving" } });
		await client.call("sessions.rename", { ref: build, title: "Faster search" });

		// Each kind on its own, then both: refused, named, with the way back.
		await client.call("sessions.moveToCloud", { ref: chat });
		for (const method of ["cloud.remove", "cloud.disconnect"]) await expect(client.call(method)).rejects.toMatchObject({ data: { code: "INVALID" }, message: expect.stringMatching(/“Trip to Lisbon” is on your server\. .*Bring Back to This Mac/) });
		await client.call("sessions.moveToCloud", { ref: build });
		for (const method of ["cloud.remove", "cloud.disconnect"]) await expect(client.call(method)).rejects.toThrow(/“Trip to Lisbon” and “Faster search” are on your server/);
		await client.call("sessions.moveToMac", { ref: chat });
		for (const method of ["cloud.remove", "cloud.disconnect"]) await expect(client.call(method)).rejects.toThrow(/“Faster search” is on your server\. .*Bring Back to This Mac/);
		// A server that answers isn't left behind, even when asked to.
		await expect(client.call("cloud.disconnect", { leaveBehind: true })).rejects.toMatchObject({ data: { code: "INVALID" } });
		expect(await connected()).toBe(true);
		expect(readFileSync(machine.log, "utf8")).not.toMatch(/docker (rm|volume)/);

		// It stops answering: Remove still refuses, and Disconnect says what's lost, then does it once that's accepted.
		await client.call("sessions.moveToCloud", { ref: chat });
		await door.close();
		await expect(client.call("cloud.remove")).rejects.toMatchObject({ data: { code: "INVALID" }, message: expect.stringMatching(/doesn't answer.*“Faster search”.*Disconnect/) });
		await expect(client.call("cloud.disconnect")).rejects.toMatchObject({ data: { code: "CONFLICT" }, message: expect.stringMatching(/doesn't answer.*“Trip to Lisbon”.*lose/) });
		expect(await connected()).toBe(true);
		await client.call("cloud.disconnect", { leaveBehind: true });
		expect(await connected()).toBe(false);
		expect(readFileSync(machine.log, "utf8")).not.toMatch(/docker (rm|volume)/);

		// They stay listed: one can be deleted from here, and the same server paired again gives the other back.
		expect((await listed(build))?.location).toBe("cloud");
		await client.call("sessions.delete", { ref: chat });
		expect(await listed(chat)).toBeUndefined();
		await door.listen(port, "127.0.0.1");
		await client.call("cloud.pair", { url, code: state.newCode().code });
		await client.call("sessions.moveToMac", { ref: build });
		expect((await listed(build))?.location).toBeUndefined();
		await client.call("cloud.disconnect");
	} finally {
		if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
		else process.env.GIT_CONFIG_GLOBAL = before;
	}
}, 120_000);

test("an agent on a server that's gone can be left behind too, and comes back once the server does", async () => {
	const port = Number(new URL(url).port);
	await client.call("cloud.pair", { url, code: state.newCode().code });
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Keeper", owner: "Ana", template: "personal-assistant", model: { provider: "anthropic", id: "claude-sonnet-5-5" } });
	await client.call("agents.move", { ref, to: "cloud" });
	await expect(client.call("cloud.disconnect")).rejects.toThrow(/Keeper runs on your server\. Move it to this Mac first/);
	await door.close();
	await expect(client.call("cloud.disconnect")).rejects.toMatchObject({ data: { code: "CONFLICT" }, message: expect.stringMatching(/doesn't answer.*Keeper is still there/) });
	await client.call("cloud.disconnect", { leaveBehind: true });
	await door.listen(port, "127.0.0.1");
	await client.call("cloud.pair", { url, code: state.newCode().code });
	await client.call("agents.move", { ref, to: "local" });
	await client.call("cloud.disconnect");
}, 60_000);

test("Slack goes to your server with its agent, one place listening at a time, and is set up there from the Mac (63 §5.2)", async () => {
	await client.call("cloud.pair", { url, code: state.newCode().code });
	const { ref } = await client.call<{ ref: { kind: "agent"; id: string } }>("agents.create", { name: "Rita", owner: "Ana", template: "personal-assistant", model: { provider: "anthropic", id: "claude-sonnet-5-5" } });
	const listening = async (here: number, there: number) => {
		for (const end = Date.now() + 5000; hereSlack.sockets.length !== here || thereSlack.sockets.length !== there; await new Promise((r) => setTimeout(r, 20))) {
			if (Date.now() > end) throw new Error(`listening: ${hereSlack.sockets.length} here, ${thereSlack.sockets.length} there`);
		}
	};
	await client.call("channels.slackKeys", { agent: ref.id, keys: SLACK_KEYS, owner: "T1/U1" });
	await listening(1, 0);
	expect((await client.call<{ checks: { status: string; text: string }[] }>("agents.moveReview", { ref, to: "cloud" })).checks).toContainEqual({ status: "ready", text: "Slack" });
	await client.call("agents.move", { ref, to: "cloud" });
	await listening(0, 1);
	expect(await client.call("channels.status", { agent: ref.id })).toMatchObject({ preferred: "slack", channels: [{}, { connected: true, paired: true, place: "Acme" }] });
	await client.call("channels.approve", { agent: ref.id, channel: "slack", on: true });
	await client.call("channels.disconnect", { agent: ref.id, channel: "slack" });
	await listening(0, 0);
	await client.call("channels.slackKeys", { agent: ref.id, keys: SLACK_KEYS, owner: "T1/U1" });
	await listening(0, 1);
	await client.call("agents.move", { ref, to: "local" });
	await listening(1, 0);
	await client.call("channels.disconnect", { agent: ref.id, channel: "slack" });
	await listening(0, 0);
	await client.call("cloud.disconnect");
}, 60_000);

test("a socket with a bad token is refused at the door, and the address is locked out after a few", async () => {
	const { pinnedWebSocket } = await import("../src/host/pinned.js");
	const pem = (await (await import("../src/host/pinned.js")).presentedCertificate(url)).pem;
	const open = (token: string) =>
		new Promise<string>((resolve) => {
			const ws = pinnedWebSocket(pem)(`${url.replace("https", "wss")}/v1/ws?agent=agt_x`, token) as unknown as import("ws").WebSocket;
			ws.on("open", () => (ws.close(), resolve("open")));
			ws.on("unexpected-response", (_req, res) => resolve(String(res.statusCode)));
			ws.on("error", () => resolve("error"));
		});
	// A right token first: it clears what this address got wrong before (the refused code above).
	expect(await open(state.ownerToken() ?? "")).toBe("open");
	expect(await open("nope")).toBe("401");
	expect(await open("nope")).toBe("401");
	expect(await open("nope")).toBe("401");
	// Locked out now, even with the right token.
	expect(await open(state.ownerToken() ?? "")).toBe("429");
});
