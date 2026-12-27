/**
 * K1 end to end (docs/spec/30 §3.2): the Mac's engine connects to the Worker (Miniflare here), moves an agent up with
 * its memory and automations, relays its conversation, and brings it back. The engine is the real one, from source.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare, Response as MfResponse, WebSocketPair } from "miniflare";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../../engine/src/paths.js";
import { Engine } from "../../engine/src/server.js";
import { TestClient } from "../../engine/test/client.js";
import { fakeSlack, SLACK_KEYS } from "../../runtime/test/fake-slack.js";

const TOKEN = "engine-move-token";
const config = JSON.parse(readFileSync(new URL("../wrangler.json", import.meta.url), "utf8")) as { name: string; compatibility_date: string; compatibility_flags: string[] };

let mf: Miniflare;
let base: string;
let engine: Engine;
let client: TestClient;
let home: string;
/** One pretend Slack for the Mac and the Worker. */
const slack = fakeSlack();
let listening = 0;

async function outbound(request: Request): Promise<unknown> {
	if (request.headers.get("upgrade") === "websocket") {
		const [client, server] = Object.values(new WebSocketPair()) as unknown as [never, { accept(): void; send(data: string): void; addEventListener(type: string, on: () => void): void }];
		server.accept();
		listening++;
		server.addEventListener("close", () => void listening--);
		setTimeout(() => server.send('{"type":"hello"}'), 5);
		return new MfResponse(null, { status: 101, webSocket: client });
	}
	const reply = await slack.fetch(request.url, { method: "POST", headers: { "content-type": request.headers.get("content-type")!, authorization: request.headers.get("authorization")! }, body: await request.text() });
	return new MfResponse((await reply.text()).replace("wss://slack.test", "ws://slack.fake"), { status: reply.status, headers: { "x-oauth-scopes": slack.scopes } });
}

beforeAll(async () => {
	mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			modules: true,
			scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
			compatibilityDate: config.compatibility_date,
			compatibilityFlags: config.compatibility_flags,
			durableObjects: { AGENT: { className: "AgentDO", useSQLite: true }, REGISTRY: { className: "RegistryDO", useSQLite: true } },
			bindings: { OWNER_TOKEN: TOKEN, PIOPIO_FAUX_MODEL: "1", PIOPIO_FAUX_TPS: "200", PIOPIO_TEST_SLACK_API: "http://slack.fake/api" },
			outboundService: outbound as never,
		}),
	);
	base = (await mf.ready).href.replace(/\/$/, "");
	home = mkdtempSync(join(tmpdir(), "piopio-k1-"));
	const paths = enginePaths(home);
	engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, slack: { fetch: slack.fetch, socket: slack.socket } });
	await engine.listen();
	client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
}, 60_000);

afterAll(async () => {
	client?.close();
	await engine?.stop();
	await mf?.dispose();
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

test("connect, move up, talk through the Mac's engine, move back", async () => {
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });
	await expect(client.call("cloud.connect", { url: base, token: "wrong" })).rejects.toThrow(/refused that owner token/);
	await expect(client.call("cloud.connect", { url: "ftp://nope", token: TOKEN })).rejects.toThrow(/https/);
	expect(await client.call("cloud.connect", { url: base, token: TOKEN })).toMatchObject({ connected: true, reachable: true, url: base, agents: [] });
	expect(client.secrets.CLOUD_OWNER_TOKEN).toBe(TOKEN);

	const { ref } = await client.call("agents.create", { name: "Helper", owner: "Ana", template: "personal-assistant", model: { provider: "faux", id: "faux-1" } });
	await client.call("automations.add", { runsAs: ref.id, when: "0 8 * * 1-5", prompt: "Tell me what's ahead today" });
	await client.call("automations.add", { runsAs: ref.id, on: "folder", folder: join(home, "Inbox"), prompt: "Sort the new file" });
	await engine.memory.builtin.retain(`${ref.id}/owner`, { content: "Ana lives in Bilbao", kind: "fact", createdBy: "agent" });

	// On Slack here: it goes along, with its keys (63 §8).
	Object.assign(client.secrets, { SLACK_BOT_X: SLACK_KEYS.bot, SLACK_APP_X: SLACK_KEYS.app });
	const entry = { bot: "secret:SLACK_BOT_X", app: "secret:SLACK_APP_X", team: "T1", place: "Acme" };
	await engine.sessions.agents.changeAgent(ref.id, (d) => {
		d.channels = { slack: entry };
		Object.assign(d.contacts.find((c) => c.role === "owner")!, { channels: { slack: "T1/U1" }, preferred: "slack" });
	}, "Slack");
	await until(() => slack.sockets.length, (n) => n === 1);
	expect((await client.call<{ checks: { status: string; text: string }[] }>("agents.moveReview", { ref, to: "cloud" })).checks).toContainEqual({ status: "ready", text: "Slack" });

	// Up: its time automation becomes a schedule there; the folder one stays here, off; memory goes along.
	const up = await client.call<{ lines: string[] }>("agents.move", { ref, to: "cloud" });
	expect(up.lines[0]).toBe("Helper runs in your cloud now: it keeps going with your Mac off.");
	expect(up.lines).toEqual(expect.arrayContaining([expect.stringMatching(/needs this Mac, so it uses echo there/), expect.stringMatching(/watches a folder on this Mac/), "Automations: 1 now run in the cloud.", "Memory: 1 record."]));
	const listed = (await client.call<{ sessions: { ref: { id: string }; agent?: { location: string } }[] }>("sessions.list", { kind: "agent" })).sessions.find((s) => s.ref.id === ref.id);
	expect(listed?.agent?.location).toBe("cloud");
	expect((await client.call("cloud.status")).agents).toEqual([expect.objectContaining({ id: ref.id, name: "Helper" })]);
	expect((await client.call<{ automations: { runsAs: string }[] }>("automations.list", {})).automations.filter((a) => a.runsAs === ref.id)).toEqual([]);
	expect(engine.memory.builtin.banks().filter((b) => b.bank.startsWith(ref.id))).toEqual([]);
	await expect(client.call("agents.move", { ref, to: "cloud" })).rejects.toThrow(/already runs in your cloud/);
	// The Worker's own time zone is UTC: the agent took this Mac's, which its definition here doesn't keep.
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const there = async () => ((await engine.sessions.cloud!.call(ref.id, "agents.definition", { ref })).definition as { timezone?: string }).timezone;
	expect(await there()).toBe(zone);
	// Slack is listened to there, and no longer here; Setup asks the cloud.
	expect(slack.sockets).toHaveLength(0);
	await until(() => listening, (n) => n === 1);
	const reached = await client.call("channels.status", { agent: ref.id });
	expect(reached).toMatchObject({ preferred: "slack", channels: [{ id: "telegram" }, { id: "slack", connected: true, paired: true, place: "Acme", team: "T1" }] });
	expect(reached).not.toHaveProperty("noSlack");
	expect(JSON.stringify((await engine.sessions.cloud!.call(ref.id, "agents.definition", { ref })).definition)).not.toContain(SLACK_KEYS.app);

	// Its conversation, through this engine: the snapshot and answers come from the cloud.
	const people = await client.call<{ people: { contactId: string; name: string }[] }>("agents.conversations", { ref });
	expect(people.people.map((p) => p.name)).toEqual(["Ana"]);
	const mine = { ...ref, conversationId: `person:${people.people[0]!.contactId}` };
	await client.call("sessions.subscribe", { ref: mine });
	await client.call("sessions.submit", { ref: mine, input: { text: "Hello from the Mac" } });
	await until(() => client.call<{ items: never[] }>("sessions.open", { ref: mine }).then((s) => text(s.items)), (s) => s.includes("Echo: Hello from the Mac"));
	// Connecting again (Set Up Again) replaces the sockets: the subscription already open keeps getting answers
	// (2026-11-20: after it, sending worked and nothing came back).
	await client.call("cloud.connect", { url: base, token: TOKEN });
	await client.call("sessions.submit", { ref: mine, input: { text: "After connecting again" } });
	await client.waitFor((n) => JSON.stringify(n.events).includes("Echo: After connecting again"), 15_000);
	const runs = await client.call<{ upcoming: { kind: string; cron?: string }[] }>("agents.runs", { ref });
	expect(runs.upcoming).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "schedule", cron: "0 8 * * 1-5" })]));
	// Pause, Run now and the Inbox reach it up there; its status shows in the catalog.
	await client.call("agents.pause", { ref, paused: true });
	const agentOf = async () => (await client.call<{ sessions: { ref: { id: string }; agent?: { status?: { paused: boolean } } }[] }>("sessions.list", { kind: "agent" })).sessions.find((s) => s.ref.id === ref.id)?.agent;
	expect((await agentOf())?.status?.paused).toBe(true);
	await client.call("agents.pause", { ref, paused: false });
	expect((await agentOf())?.status?.paused).toBe(false);
	const { runId } = await client.call<{ runId: string }>("agents.runNow", { ref, prompt: "Run your usual check now." });
	await until(() => client.call<{ runs: { id: string; status: string }[] }>("agents.runs", { ref }), (r) => r.runs.some((x) => x.id === runId && x.status === "done"));
	const run = await until(() => client.call<{ items: never[] }>("sessions.open", { ref: { ...ref, conversationId: `run:${runId}` } }).then((s) => text(s.items)), (s) => s.includes("Echo:"));
	expect(run).toContain("Run your usual check now.");
	expect((await client.call<{ items: { agent: { id: string } }[] }>("inbox.list")).items.filter((i) => i.agent.id === ref.id)).toEqual(expect.any(Array));
	// Its memory view reads and changes the memory kept up there (30 §13's gap, closed 2026-12-12).
	const memory = await client.call<{ provider: string; partitions: { bank: string }[] }>("agents.memory", { ref });
	expect(memory.provider).toBe("cloud");
	const bank = memory.partitions[0]!.bank;
	await client.call("memory.add", { provider: "cloud", bank, text: "Ana takes the 8:10 train" });
	const records = await client.call<{ records: { text: string }[] }>("memory.list", { provider: "cloud", bank });
	expect(records.records.map((r) => r.text)).toEqual(expect.arrayContaining(["Ana lives in Bilbao", "Ana takes the 8:10 train"]));
	await expect(client.call("memory.list", { provider: "cloud", bank: "agt_nobody/owner" })).rejects.toThrow(/isn't in your cloud/);
	// It changes itself up there (19 S2's set_up): the Mac reads the change into its folder, with its own history line.
	await client.call("sessions.submit", { ref: mine, input: { text: '/call set_up {"name":"Ayudante"}' } });
	await client.waitFor((n) => JSON.stringify(n.events).includes("Done: Set up as Ayudante"), 15_000);
	await client.call("agents.pause", { ref, paused: false }); // reads its status, as the minute tick does
	const renamed = await client.call<{ definition: { name: string }; history: { message: string }[] }>("agents.get", { ref });
	expect(renamed.definition.name).toBe("Ayudante");
	expect(renamed.definition).not.toHaveProperty("timezone");
	expect(renamed.history[0]?.message).toBe("In your cloud: Change its name or line");
	// An edit made on the Mac from before its latest change of its own is refused, and that change is read in.
	await client.call("sessions.submit", { ref: mine, input: { text: '/call set_up {"description":"Keeps Ana on time"}' } });
	await client.waitFor((n) => JSON.stringify(n.events).includes("Done: Updated how I"), 15_000);
	const stale = await client.call<{ definition: Record<string, unknown>; instructions: string }>("agents.get", { ref });
	await expect(client.call("agents.save", { ref, definition: { ...stale.definition, description: "From the Mac" }, instructions: stale.instructions })).rejects.toThrow(/changed itself in your cloud since/);
	expect((await client.call<{ definition: { description?: string } }>("agents.get", { ref })).definition.description).toBe("Keeps Ana on time");
	// Read in, the Mac's edit goes up.
	const fresh = await client.call<{ definition: Record<string, unknown>; instructions: string }>("agents.get", { ref });
	expect(await client.call("agents.save", { ref, definition: { ...fresh.definition, name: "Helper" }, instructions: fresh.instructions.replace("# Ayudante", "# Helper") })).toMatchObject({ saved: true });
	// Automations for it are its own, up there: the Mac's list refuses one.
	await expect(client.call("automations.add", { runsAs: ref.id, when: "0 9 * * *", prompt: "Stretch" })).rejects.toThrow(/runs in your cloud, which keeps its own automations/);

	// Disconnecting is refused while it's up there.
	await expect(client.call("cloud.disconnect")).rejects.toThrow(/Helper runs in your cloud/);

	// Back: memory, the schedule as an automation again, the parked folder one; the cloud's conversation in its chat.
	const down = await client.call<{ lines: string[] }>("agents.move", { ref, to: "local" });
	expect(down.lines[0]).toBe("Helper runs on this Mac again: it stops while your Mac sleeps or is off.");
	// Memory comes back with what was said up there too (four messages and their answers, and the fact added from the Mac).
	expect(down.lines).toEqual(expect.arrayContaining(["Its conversations up there are in its chat here, after a note that says where they happened.", "Memory: 10 records.", "Automations: 2 run on this Mac again."]));
	const back = (await client.call<{ automations: { runsAs: string; on: string; cron?: string }[] }>("automations.list", {})).automations.filter((a) => a.runsAs === ref.id);
	expect(back.map((a) => a.on).sort()).toEqual(["folder", "time"]);
	expect(back.find((a) => a.on === "time")?.cron).toBe("0 8 * * 1-5");
	expect((await engine.memory.builtin.recall([`${ref.id}/owner`], "Bilbao")).map((h) => h.text)).toContain("Ana lives in Bilbao");
	expect((await client.call("cloud.status")).agents).toEqual([]);
	const def = await client.call<{ folder: string; definition: { schedules?: unknown } }>("agents.get", { ref });
	expect(def.definition).not.toHaveProperty("schedules");
	expect(def.definition).not.toHaveProperty("timezone");
	expect(def.definition).toMatchObject({ channels: { slack: { team: "T1", place: "Acme" } }, contacts: [{ channels: { slack: "T1/U1" }, preferred: "slack" }] });
	// Slack too: its keys here again, and nobody listens there.
	await until(() => [slack.sockets.length, listening], ([here, there]) => here === 1 && there === 0);
	// What was said up there, between a note that it went and one that it's back; no copy as text any more.
	expect(existsSync(join(def.folder, "cloud-conversations"))).toBe(false);
	const chat = (await client.call<{ items: { kind: string; text?: string; parts?: { text: string }[] }[] }>("sessions.open", { ref })).items;
	const at = (match: (i: (typeof chat)[number]) => boolean) => chat.findIndex(match);
	const away = at((i) => i.kind === "system" && i.text === "Helper moved to your cloud. What follows happened there.");
	const hello = at((i) => i.kind === "user" && text([i] as never).includes("Hello from the Mac"));
	const echo = at((i) => i.kind === "assistant" && text([i] as never).includes("Echo: Hello from the Mac"));
	const returned = at((i) => i.kind === "system" && i.text === "Helper is back on this Mac.");
	expect([away, hello, echo, returned].every((n) => n >= 0)).toBe(true);
	expect(away < hello && hello < echo && echo < returned).toBe(true);
	// The spend was counted up there: the copies here cost nothing.
	expect(chat.filter((i) => i.kind === "assistant").every((i) => !((i as { usage?: { costUsd?: number } }).usage?.costUsd))).toBe(true);

	// On the Mac again, it answers here.
	await client.call("agents.pause", { ref, paused: false });

	// One whose Slack keys can't be read goes without it, and has it again when it's back.
	const other = (await client.call("agents.create", { name: "Coach", owner: "Ana", model: { provider: "faux", id: "faux-1" } })).ref;
	const kept = { bot: "secret:SLACK_BOT_GONE", app: "secret:SLACK_APP_GONE", team: "T1", place: "Acme" };
	await engine.sessions.agents.changeAgent(other.id, (d) => {
		d.channels = { slack: kept };
		Object.assign(d.contacts[0]!, { channels: { slack: "T1/U1" }, preferred: "slack" });
	}, "Slack");
	expect((await client.call("agents.move", { ref: other, to: "cloud" })).lines).toContain("Slack stays on this Mac: its keys couldn't be read.");
	expect(await client.call("channels.status", { agent: other.id })).toMatchObject({ preferred: "inapp", channels: [{}, { id: "slack", connected: false }] });
	await client.call("agents.move", { ref: other, to: "local" });
	expect((await client.call("agents.get", { ref: other })).definition).toMatchObject({ channels: { slack: kept }, contacts: [{ channels: { slack: "T1/U1" }, preferred: "slack" }] });

	await client.call("cloud.disconnect");
	expect(await client.call("cloud.status")).toEqual({ connected: false, agents: [] });
}, 90_000);
