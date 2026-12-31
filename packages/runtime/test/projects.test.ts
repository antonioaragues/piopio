/** An agent asks Piopio for work in the projects it was given (docs/spec/65): who may ask, what's passed on, and where the answer goes. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, describe, expect, test } from "vitest";
import { AgentCore, type AgentDefinition, type Asker, levelFor, newDefinition, offeredIn, type ProjectAsk, type ProjectsBridge, refusalFor, slackAdapter, slackInbound, validate } from "../src/index.js";
import { echoModel } from "./echo-model.js";
import { fakeSlack, SLACK_KEYS } from "./fake-slack.js";

const ctx = BACKGROUND_CONTEXT;
const SHOP = "prj_shop";

function definition(projects: AgentDefinition["projects"]): AgentDefinition {
	const { definition } = newDefinition({ id: "agt_1", slug: "rita", name: "Rita", owner: "Ana", model: "faux:echo" });
	definition.tools = { builtin: ["send_message"] };
	definition.channels = { slack: { bot: "secret:BOT", app: "secret:APP", team: "T1", place: "Acme", places: [{ id: "C1", name: "#shop", since: "2026-12-27T10:00:00.000Z" }] } };
	const owner = definition.contacts.find((c) => c.role === "owner")!;
	owner.channels = { slack: "T1/U1" };
	owner.preferred = "slack";
	definition.contacts.push({ id: "marta", name: "Marta", role: "contact", channels: { slack: "T1/U7" } });
	definition.projects = projects;
	return definition;
}

describe("who may ask (PA5)", () => {
	const def = definition([{ project: SHOP, level: "questions", others: [{ who: "marta", level: "questions" }] }]);
	const owner: Asker = { kind: "owner", contactId: "owner", name: "Ana" };
	const marta: Asker = { kind: "contact", contactId: "marta", name: "Marta" };
	const inShop = (more: Partial<Extract<Asker, { kind: "place" }>> = {}): Asker => ({ kind: "place", placeId: "place:slack_C1", place: "#shop", by: "Someone", ...more });

	test("the owner at the project's level, a contact only when named, nobody in another project", () => {
		expect(levelFor(def, SHOP, owner)).toBe("questions");
		expect(levelFor(def, SHOP, marta)).toBe("questions");
		expect(levelFor(def, SHOP, { kind: "contact", contactId: "dani", name: "Dani" })).toBeUndefined();
		expect(levelFor(def, "prj_other", owner)).toBeUndefined();
	});

	test("in a channel: the channel's level, or a named contact's by account, never a name; even the owner is the channel", () => {
		// The channel isn't named: only Marta, recognised by Slack's id, may ask there.
		expect(levelFor(def, SHOP, inShop({ by: "Marta" }))).toBeUndefined();
		expect(levelFor(def, SHOP, inShop({ by: "Marta", contactId: "marta" }))).toBe("questions");
		expect(levelFor(def, SHOP, inShop({ by: "Ana", contactId: "owner" }))).toBeUndefined();
		const open = definition([{ project: SHOP, level: "questions", others: [{ who: "place:slack_C1", level: "questions" }] }]);
		expect(levelFor(open, SHOP, inShop())).toBe("questions");
	});

	test("changes: never above the project's, and a channel's or a contact's own level counts there", () => {
		const both = definition([{ project: SHOP, level: "changes", others: [{ who: "marta", level: "changes" }, { who: "place:slack_C1", level: "questions" }] }]);
		expect(levelFor(both, SHOP, owner)).toBe("changes");
		expect(levelFor(both, SHOP, marta)).toBe("changes");
		expect(levelFor(both, SHOP, inShop({ by: "Pedro" }))).toBe("questions");
		expect(levelFor(both, SHOP, inShop({ by: "Marta", contactId: "marta" }))).toBe("changes");
		// Questions in the project caps what others were given.
		const capped = definition([{ project: SHOP, level: "questions", others: [{ who: "marta", level: "changes" }] }]);
		expect(levelFor(capped, SHOP, marta)).toBe("questions");
		expect(levelFor(capped, SHOP, owner)).toBe("questions");
	});

	test("the tools are offered where someone may ask", () => {
		expect(offeredIn(def, { id: "owner", role: "owner", place: false })).toEqual([SHOP]);
		expect(offeredIn(def, { id: "marta", role: "contact", place: false })).toEqual([SHOP]);
		expect(offeredIn(def, { id: "place:slack_C1", role: "contact", place: true })).toEqual([SHOP]);
		expect(offeredIn(definition([{ project: SHOP, level: "questions" }]), { id: "place:slack_C1", role: "contact", place: true })).toEqual([]);
	});

	test("a definition names each project once, and only contacts and channels it has", () => {
		const twice = definition([
			{ project: SHOP, level: "questions" },
			{ project: SHOP, level: "questions", others: [{ who: "owner", level: "questions" }, { who: "nobody", level: "questions" }, { who: "place:slack_C9", level: "questions" }] },
		]);
		expect(validate(twice).map((e) => e.path)).toEqual(["/projects/1/project", "/projects/1/others/0/who", "/projects/1/others/1/who", "/projects/1/others/2/who"]);
		expect(validate(definition([{ project: SHOP, level: "changes", draftPrs: true }]))).toEqual([]);
		expect(validate(definition([{ project: SHOP, level: "anything" as never }])).length).toBeGreaterThan(0);
		expect(validate(def)).toEqual([]);
	});
});

const open: Harness[] = [];
afterEach(async () => {
	for (const h of open.splice(0)) await h.close(ctx).catch(() => undefined);
});

async function until(ok: () => unknown, ms = 5000): Promise<void> {
	const end = Date.now() + ms;
	while (!(await ok())) {
		if (Date.now() > end) throw new Error(`timed out waiting for ${ok}`);
		await new Promise((r) => setTimeout(r, 5));
	}
}

async function start(def: AgentDefinition) {
	const slack = fakeSlack();
	const asks: ProjectAsk[] = [];
	const bridge: ProjectsBridge = {
		projects: () => [{ id: SHOP, name: "Shop" }],
		ask: async (input) => (asks.push(input), { id: `ses_${asks.length}` }),
		send: async () => undefined,
		stop: async () => undefined,
		list: async () => [],
	};
	const registry = createRegistry();
	const harness = await Harness.open(await openNodeSqliteStorage(join(mkdtempSync(join(tmpdir(), "piopio-pj-")), "agent.db")), { models: echoModel({}) as never, registry }, ctx);
	open.push(harness);
	const w = { definition: def };
	const core: AgentCore = new AgentCore({
		harness,
		definition: () => w.definition,
		instructions: () => "Be brief.",
		memory: () => ({ capabilities: {} }) as never,
		extensions: () => [],
		context: ctx,
		projects: () => bridge,
		channels: {
			adapters: [slackAdapter({ fetch: slack.fetch })],
			secrets: async () => SLACK_KEYS,
			keep: async () => ({}) as never,
			pairing: async () => undefined,
			paired: async () => undefined,
			save: async () => undefined,
			retryMs: 20,
		},
	});
	registry.install(core.extension as never);
	await core.configureAll();
	harness.resume();
	await core.start();
	return { core, slack, asks, harness, w };
}

const mention = (user: string, text: string, ts: string) =>
	slackInbound({ type: "events_api", payload: { team_id: "T1", authorizations: [{ user_id: "UBOT", is_bot: true }], event: { type: "app_mention", channel: "C1", user, text: `<@UBOT> ${text}`, ts } } })!;
const im = (user: string, text: string, ts: string) => slackInbound({ type: "events_api", envelope_id: `e-${ts}`, payload: { team_id: "T1", event: { type: "message", channel_type: "im", channel: user.replace("U", "D"), user, team: "T1", text, ts } } })!;
const ASK = `call: project_ask | {"project":"shop","title":"Export button","brief":"Why does the export button do nothing?"}`;

describe("asking from Slack", () => {
	test("in a channel, what Marta wrote goes on as she wrote it, with who and where, and Piopio's report is answered in her thread", async () => {
		const { core, slack, asks } = await start(definition([{ project: SHOP, level: "questions", others: [{ who: "marta", level: "questions" }] }]));
		await core.channels.receive("slack", mention("U7", ASK, "1.5"));
		await until(() => asks.length === 1);
		expect(asks[0]).toMatchObject({
			project: SHOP,
			level: "questions",
			brief: "Why does the export button do nothing?",
			said: { text: ASK, by: "Marta", where: "Slack, in #shop" },
			from: { contactId: "place:slack_C1", asker: { kind: "place", placeId: "place:slack_C1", by: "Marta", contactId: "marta" }, reply: { channel: "slack", to: "C1/1.5" } },
		});
		await until(() => slack.sent.some((s) => s.to === "C1/1.5"));
		expect(slack.sent.find((s) => s.to === "C1/1.5")!.text).toContain("Asked Piopio in Shop");

		await core.projectReport({ contactId: "place:slack_C1", reply: { channel: "slack", to: "C1/1.5" }, text: "[Project] Piopio answered: the handler is missing.", line: "Piopio answered in Shop · Export button", requestId: "ses_1:done" });
		// Once, after a stop too.
		await core.projectReport({ contactId: "place:slack_C1", reply: { channel: "slack", to: "C1/1.5" }, text: "[Project] Piopio answered: the handler is missing.", line: "Piopio answered in Shop · Export button", requestId: "ses_1:done" });
		await until(() => slack.sent.filter((s) => s.to === "C1/1.5").length === 2);
		await new Promise((r) => setTimeout(r, 150));
		const thread = slack.sent.filter((s) => s.to === "C1/1.5").map((s) => s.text);
		expect(thread).toHaveLength(2);
		expect(thread[1]).toBe("Echo: [Project] Piopio answered: the handler is missing.");
	});

	test("a change from someone who may only ask questions is refused, and nothing is asked", async () => {
		const { core, slack, asks } = await start(definition([{ project: SHOP, level: "changes", others: [{ who: "marta", level: "questions" }] }]));
		await core.channels.receive("slack", mention("U7", `call: project_ask | {"project":"Shop","title":"Fix export","brief":"Fix it","change":true}`, "4.5"));
		await until(() => slack.sent.some((s) => s.to === "C1/4.5"));
		expect(asks).toEqual([]);
		expect(slack.sent.find((s) => s.to === "C1/4.5")!.text).toContain("can only ask questions in Shop");
	});

	test("a change from someone allowed asks for it at the changes level", async () => {
		const { core, asks } = await start(definition([{ project: SHOP, level: "changes", others: [{ who: "marta", level: "changes" }] }]));
		await core.channels.receive("slack", mention("U7", `call: project_ask | {"project":"Shop","title":"Fix export","brief":"Fix it","change":true}`, "5.5"));
		await until(() => asks.length === 1);
		expect(asks[0]).toMatchObject({ level: "changes", from: { asker: { contactId: "marta" } } });
	});

	test("someone the project doesn't name is told why, and nothing is asked", async () => {
		const { core, slack, asks } = await start(definition([{ project: SHOP, level: "questions", others: [{ who: "marta", level: "questions" }] }]));
		await core.channels.receive("slack", mention("U8", ASK, "2.5"));
		await until(() => slack.sent.some((s) => s.to === "C1/2.5"));
		expect(asks).toEqual([]);
		expect(slack.sent.find((s) => s.to === "C1/2.5")!.text).toContain("can't ask Piopio in Shop");
	});

	test("the owner, in their DM: at the project's level, answered in the DM", async () => {
		const { core, slack, asks } = await start(definition([{ project: SHOP, level: "questions" }]));
		await core.channels.receive("slack", im("U1", ASK, "3.5"));
		await until(() => asks.length === 1);
		expect(asks[0]!.from).toMatchObject({ contactId: "owner", asker: { kind: "owner" }, reply: { channel: "slack", to: "D1" } });
		expect(asks[0]!.said).toEqual({ text: ASK, by: "Ana", where: "Slack" });
	});

	test("another agent can't make it ask: it'd ask with nobody behind it", () => {
		expect(refusalFor("peer", "project_ask", {}, { name: "Rita" })).toMatch(/can't make you use project_ask/);
		expect(refusalFor("contact", "project_ask", {}, { name: "Marta" })).toBeUndefined();
	});
});
