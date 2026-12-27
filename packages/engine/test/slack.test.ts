/** Slack on the Mac, whole: its tool signs in and makes the app, by hand with two keys, and what Setup changes (docs/spec/63 §5). */
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { fakeSlack, SLACK_KEYS } from "../../runtime/test/fake-slack.js";
import { clean } from "../src/channels/slack-tool.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => unknown, ms = 8000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 25));
	}
}

async function start(home = mkdtempSync(join(tmpdir(), "piopio-sk-")), secrets: Record<string, string> = {}) {
	const slack = fakeSlack();
	const log: string[] = [];
	const paths = enginePaths(home);
	const engine = new Engine({
		paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: (l) => void log.push(l),
		telegram: { retryMs: 20 },
		slack: { fetch: slack.fetch, socket: slack.socket, command: [process.execPath, join(import.meta.dirname, "slack-tool.fake.mjs")], retryMs: 60 },
	});
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	client.secrets = secrets;
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	const agent = async (name: string) => (await client.call("agents.create", { name, owner: "Ana", model: { provider: "faux", id: "faux-1" } })).ref as { kind: "agent"; id: string };
	const status = (id: string) => client.call("channels.status", { agent: id });
	const channel = async (id: string) => (await status(id)).channels.find((c: { id: string }) => c.id === "slack");
	const say = (user: string, text: string) => {
		const ts = (Date.now() / 1000).toFixed(6);
		slack.push({ type: "events_api", envelope_id: ts, payload: { team_id: "T1", event: { type: "message", channel_type: "im", channel: user.replace("U", "D"), user, team: "T1", text, ts } } });
	};
	const mode = (what: string) => writeFileSync(join(home, "slack-tool", "config", "mode"), what);
	const stop = async () => {
		const o = open.splice(open.findIndex((x) => x.engine === engine), 1)[0]!;
		o.client.close();
		await engine.stop();
	};
	return { slack, log, home, engine, client, agent, status, channel, say, mode, stop };
}

test("a line and a code, and it writes to you; the next agent is one click; nothing of it is seen by the model or the log", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	expect(await s.status(rita.id)).toMatchObject({ preferred: "inapp", workspaces: [], channels: [{ id: "telegram", connected: false }, { id: "slack", connected: false }] });
	expect(await s.client.call("channels.slackSignIn")).toEqual({ line: "/slackauthticket TICKET123" });
	await expect(s.client.call("channels.slackCode", { code: "bad" })).rejects.toThrow("Slack didn't accept that code");
	expect(await s.client.call("channels.slackCode", { code: " good1 " })).toMatchObject({ team: "T1" });
	expect(await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" })).toMatchObject({ state: "connected" });
	await until(() => s.slack.sent, (m) => m.some((x) => x.to === "D1" && x.text.includes("Hi Ana! I'm Rita")));
	expect(await s.status(rita.id)).toMatchObject({ preferred: "slack", channels: [{}, { connected: true, paired: true, place: "Acme", approve: false }] });

	// Talking there and here is one conversation, and each is answered where it was said.
	await until(() => s.slack.sockets.length, (n) => n === 1);
	s.say("U1", "hello from Slack");
	await until(() => s.slack.sent, (m) => m.some((x) => x.text === "Echo: hello from Slack"));
	const items = JSON.stringify((await s.client.call("sessions.open", { ref: rita })).items);
	expect(items).toContain("hello from Slack");

	const coach = await s.agent("Coach");
	await s.client.call("channels.slackMake", { agent: coach.id, team: "T1" });
	expect((await s.channel(coach.id)).connected).toBe(true);
	const made = readFileSync(join(s.home, "slack-tool", "config", "made.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).name);
	expect(made).toEqual(["Rita", "Coach"]);

	// The keys are in the Keychain and nowhere else on disk; the sign-in is in a folder only you can read.
	expect(s.client.secrets[`SLACK_BOT_${rita.id.toUpperCase()}`]).toBe(SLACK_KEYS.bot);
	expect(s.client.secrets[`SLACK_APP_${rita.id.toUpperCase()}`]).toBe(SLACK_KEYS.app);
	expect(statSync(join(s.home, "slack-tool", "config")).mode & 0o077).toBe(0);
	for (const f of readdirSync(s.home, { recursive: true, withFileTypes: true })) {
		if (f.isFile() && !f.name.endsWith(".sock")) expect(readFileSync(join(f.parentPath, f.name)).includes(SLACK_KEYS.bot), f.name).toBe(false);
	}
	expect(s.log.join("\n")).not.toMatch(/xox|xapp|TICKET/);

	await s.client.call("channels.slackSignOut", { team: "T1" });
	expect((await s.status(rita.id)).workspaces).toEqual([]);
	expect((await s.channel(rita.id)).connected).toBe(true);
}, 30_000);

test("by hand: Slack's page filled in, two keys and a code", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	const { url } = await s.client.call("channels.slackPage", { agent: rita.id });
	expect(url.startsWith("https://api.slack.com/apps?new_app=1&manifest_json=")).toBe(true);
	expect(JSON.parse(new URL(url).searchParams.get("manifest_json")!).display_information.name).toBe("Rita");
	await expect(s.client.call("channels.slackKeys", { agent: rita.id, keys: { bot: SLACK_KEYS.app, app: SLACK_KEYS.app } })).rejects.toThrow("starts with xoxb-");
	await expect(s.client.call("channels.slackKeys", { agent: rita.id, keys: { bot: ["xoxb", "1111111111", "dddddddddddddddd"].join("-"), app: SLACK_KEYS.app } })).rejects.toThrow("Slack didn't accept");
	expect((await s.channel(rita.id)).connected).toBe(false);
	await expect(s.client.call("channels.slackKeys", { agent: rita.id })).rejects.toThrow("isn't connected");
	const first = await s.client.call("channels.slackKeys", { agent: rita.id, keys: SLACK_KEYS });
	// The sheet was closed before finishing: a new code, with the keys it has.
	const { code, workspace } = await s.client.call("channels.slackKeys", { agent: rita.id });
	expect(code).not.toBe(first.code);
	expect(workspace).toBe("Acme");
	expect(await s.channel(rita.id)).toMatchObject({ connected: true, paired: false });
	await until(() => s.slack.sockets.length, (n) => n === 1);
	await until(() => existsSync(join(s.home, "channels", "slack", `${rita.id}.json`)) && readFileSync(join(s.home, "channels", "slack", `${rita.id}.json`), "utf8"), (f) => f && f.includes("cursor"));
	s.say("U5", "hi");
	await until(() => s.slack.sent, (m) => m.some((x) => x.to === "D5" && x.text.includes("send me the code")));
	s.say("U1", code.replace(/(.{4})(?=.)/g, "$1 "));
	await until(() => s.channel(rita.id), (c) => c.paired);
	expect(s.client.notifications.some((n) => n.method === "channels.changed" && n.params.agent === rita.id)).toBe(true);
}, 30_000);

test("an app that can't be made says why; one an administrator must approve is finished when they do", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	await s.client.call("channels.slackSignIn");
	await s.client.call("channels.slackCode", { code: "good1" });
	s.mode("full");
	const why = await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" }).catch((e: Error) => e.message);
	expect(why).toContain("too many apps (app_limit)");
	expect(why).not.toContain("leaked");

	s.mode("admin");
	expect(await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" })).toMatchObject({ state: "waiting" });
	expect((await s.status(rita.id)).waiting).toBeTruthy();
	s.mode("");
	await until(() => s.channel(rita.id), (c) => c.connected);
	expect((await s.status(rita.id)).waiting).toBeUndefined();

	const coach = await s.agent("Coach");
	s.mode("admin");
	await s.client.call("channels.slackMake", { agent: coach.id, team: "T1" });
	await s.client.call("channels.slackCancel", { agent: coach.id });
	s.mode("");
	await new Promise((r) => setTimeout(r, 300));
	expect(await s.status(coach.id)).not.toHaveProperty("waiting");
	expect((await s.channel(coach.id)).connected).toBe(false);
}, 30_000);

test("what was written while the engine was off is answered once, in order", async () => {
	const one = await start();
	const rita = await one.agent("Rita");
	await one.client.call("channels.slackSignIn");
	await one.client.call("channels.slackCode", { code: "good1" });
	await one.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	const file = join(one.home, "channels", "slack", `${rita.id}.json`);
	await until(() => readFileSync(file, "utf8"), (f) => f.includes("cursor"));
	const secrets = one.client.secrets;
	await one.stop();

	const now = Date.now();
	const two = await start(one.home, secrets);
	two.slack.history.D1 = ["first", "second", "third"].map((text, i) => ({ user: "U1", text, ts: ((now + i) / 1000).toFixed(6) }));
	const echoes = () => two.slack.sent.filter((m) => m.text.startsWith("Echo:")).map((m) => m.text);
	await two.engine.channels.woke();
	await until(echoes, (e) => e.length === 3);
	await two.engine.channels.woke();
	await new Promise((r) => setTimeout(r, 300));
	expect(echoes()).toEqual(["Echo: first", "Echo: second", "Echo: third"]);

	// The chat in Piopio says where each was written, and a button to connect it is a card of its own.
	await two.client.call("sessions.submit", { ref: rita, input: { text: 'call: offer_channel | {"channel":"slack"}' } });
	const items = await until(async () => (await two.client.call("sessions.open", { ref: rita })).items as { kind: string; text?: string; via?: string; tool?: string }[], (i) => i.some((x) => x.kind === "tool" && x.tool === "offer_channel"));
	expect(items.filter((i) => i.kind === "user").map((i) => [i.text, i.via])).toEqual([["first", "Slack"], ["second", "Slack"], ["third", "Slack"], ['call: offer_channel | {"channel":"slack"}', undefined]]);
}, 30_000);

test("a teammate asks to talk, and is let in from Home; Setup's switches; disconnecting takes the keys", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	await s.client.call("channels.slackSignIn");
	await s.client.call("channels.slackCode", { code: "good1" });
	await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	s.slack.profiles.U7 = { real_name: "Dani Ruiz", display_name: "dani" };
	const file = join(s.home, "channels", "slack", `${rita.id}.json`);
	await until(() => readFileSync(file, "utf8"), (f) => f.includes("cursor"));
	s.say("U7", "What does Brightly charge?");
	const [decision] = await until(async () => (await s.client.call("decisions.list")).decisions, (d) => d.length === 1);
	expect(decision).toMatchObject({ title: "Let Dani Ruiz talk to Rita?", kind: "approval" });
	expect(decision.answers.map((a: { label: string }) => a.label)).toEqual(["Deny", "Let Dani In"]);
	expect(decision.content.body).toContain("shared memory");
	await until(() => s.slack.sent, (m) => m.some((x) => x.to === "D1" && x.text === "Someone new wrote to me: Let Dani Ruiz talk to Rita? Open Piopio to answer."));
	await s.client.call("decisions.answer", { decision: decision.id, answer: "allow", hash: decision.hash });
	await until(() => s.slack.sent, (m) => m.some((x) => x.to === "D7" && x.text === "Echo: What does Brightly charge?"));
	expect((await s.client.call("decisions.list")).decisions).toEqual([]);

	await s.client.call("channels.approve", { agent: rita.id, channel: "slack", on: true });
	expect((await s.channel(rita.id)).approve).toBe(true);
	await s.client.call("channels.prefer", { agent: rita.id, channel: "inapp" });
	expect((await s.status(rita.id)).preferred).toBe("inapp");
	await expect(s.client.call("channels.prefer", { agent: rita.id, channel: "telegram" })).rejects.toThrow("connect it first");

	// Removed from the workspace: said, and back once it's connected again.
	s.slack.dead = "account_inactive";
	s.slack.sockets.at(-1)!.close();
	await until(() => s.channel(rita.id), (c) => c.broken);
	s.slack.dead = undefined;
	await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	expect((await s.channel(rita.id)).broken).toBeUndefined();

	await s.client.call("channels.disconnect", { agent: rita.id, channel: "slack" });
	expect(await s.channel(rita.id)).toMatchObject({ connected: false });
	expect(Object.keys(s.client.secrets).filter((k) => k.startsWith("SLACK"))).toEqual([]);
	await until(() => s.slack.sockets.length, (n) => n === 0);
}, 30_000);

test("mentioned in a channel: allowed from Home, answered in its thread, with a memory of its own; Setup takes it back", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	await s.client.call("channels.slackSignIn");
	await s.client.call("channels.slackCode", { code: "good1" });
	await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	expect((await s.channel(rita.id)).places).toEqual([]);
	s.slack.channels.C1 = { name: "pricing" };
	await until(() => s.slack.sockets.length, (n) => n === 1);
	const mention = (user: string, text: string) => {
		const ts = (Date.now() / 1000).toFixed(6);
		s.slack.push({ type: "events_api", envelope_id: ts, payload: { team_id: "T1", authorizations: [{ user_id: "UBOT", is_bot: true }], event: { type: "app_mention", channel: "C1", user, team: "T1", text: `<@UBOT> ${text}`, ts } } });
		return `C1/${ts}`;
	};
	const first = mention("U7", "What does Brightly charge?");
	const [decision] = await until(async () => (await s.client.call("decisions.list")).decisions, (d) => d.length === 1);
	expect(decision).toMatchObject({ title: "Answer in #pricing?", kind: "approval" });
	expect(decision.answers.map((a: { label: string }) => a.label)).toEqual(["Deny", "Allow in #pricing"]);
	expect(decision.content.body).toContain("Everyone in #pricing");
	await s.client.call("decisions.answer", { decision: decision.id, answer: "allow", hash: decision.hash });
	await until(() => s.slack.sent, (m) => m.some((x) => x.to === first && x.text.includes("What does Brightly charge?")));
	expect((await s.channel(rita.id)).places).toMatchObject([{ id: "C1", name: "#pricing" }]);
	// Its conversation is listed as a channel's, to be read.
	expect((await s.client.call("agents.conversations", { ref: rita })).people).toContainEqual(expect.objectContaining({ role: "place", name: "#pricing", conversationId: "person:place:slack_C1" }));

	// Read in Piopio: what each person wrote, with who it was.
	const items = (await s.client.call("sessions.open", { ref: { ...rita, conversationId: "person:place:slack_C1" } })).items as { kind: string; text?: string; via?: string }[];
	expect(items.filter((i) => i.kind === "user").map((i) => [i.text, i.via])).toEqual([["What does Brightly charge?", "Someone"]]);
	// The owner's chat has the question, and nothing of what's said there.
	expect(((await s.client.call("sessions.open", { ref: rita })).items as { kind: string }[]).filter((i) => i.kind === "user")).toEqual([]);

	await s.client.call("channels.answerIn", { agent: rita.id, channel: "slack", place: "C1", on: false });
	expect(await s.channel(rita.id)).toMatchObject({ places: [], refusedPlaces: [{ id: "C1", name: "#pricing" }] });
	const second = mention("U7", "And now?");
	await new Promise((r) => setTimeout(r, 300));
	expect(s.slack.sent.some((x) => x.to === second)).toBe(false);
	await s.client.call("channels.answerIn", { agent: rita.id, channel: "slack", place: "C1", on: true });
	expect((await s.channel(rita.id)).places).toMatchObject([{ id: "C1" }]);
}, 30_000);

test("what the tool prints is shown without its secrets", () => {
	expect(clean(`\u001b[1mrun /slackauthticket ABC.def with ${["xoxe.xoxp", "1", "abc"].join("-")} and ${["xapp", "1", "A", "2", "b"].join("-")}\u001b[0m`)).toBe("run /slackauthticket … with … and …");
});

test("when its Slack sign-in ends, updating it asks to sign in again and keeps the app it made", async () => {
	const s = await start();
	const rita = await s.agent("Rita");
	await s.client.call("channels.slackSignIn");
	await s.client.call("channels.slackCode", { code: "good1" });
	await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	s.mode("expired");
	await expect(s.client.call("channels.slackMake", { agent: rita.id, team: "T1" })).rejects.toThrow("Sign in again");
	expect(await s.status(rita.id)).toMatchObject({ workspaces: [] });
	expect(await s.channel(rita.id)).toMatchObject({ connected: true, paired: true });
	s.mode("");
	await s.client.call("channels.slackSignIn");
	await s.client.call("channels.slackCode", { code: "good1" });
	await s.client.call("channels.slackMake", { agent: rita.id, team: "T1" });
	const made = readFileSync(join(s.home, "slack-tool", "config", "made.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
	expect(made.map((m) => m.again)).toEqual([false, true]);
});
