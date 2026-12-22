import { afterEach, describe, expect, test } from "vitest";
import { cronError, newDefinition, offSwitchesNote, partitionsFor, switchesChangedNote, TEMPLATES, validate } from "../src/index.js";

describe("agent definitions", () => {
	test("every template makes a valid definition", () => {
		for (const t of TEMPLATES) {
			const { definition, instructions } = newDefinition({ id: "agt_1", slug: "coach", name: "Coach", owner: "Antonio", model: "anthropic/claude-haiku-5.5", template: t.id });
			expect(validate(definition, { unsupported: true })).toEqual([]);
			expect(instructions).toContain("Antonio");
		}
	});

	describe("a template's schedule is in the person's time zone", () => {
		const TZ = process.env.TZ;
		afterEach(() => {
			if (TZ === undefined) delete process.env.TZ;
			else process.env.TZ = TZ;
		});
		const make = (template: string, extra: { schedule?: string | null; timezone?: string } = {}) => newDefinition({ id: "agt_1", slug: "a", name: "A", owner: "Ana", model: "m", template, ...extra }).definition.schedules;
		const scheduled = TEMPLATES.filter((t) => t.definition.schedules?.length);

		for (const zone of ["America/New_York", "Asia/Tokyo"]) {
			test(`the system's, ${zone}, with its own schedule or another one`, () => {
				process.env.TZ = zone;
				expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
				expect(scheduled.map((t) => t.id)).toEqual(["daily-briefing", "habit-coach", "research-watcher"]);
				for (const t of scheduled) {
					expect(make(t.id)).toEqual(t.definition.schedules!.map((s) => ({ ...s, tz: zone })));
					expect(make(t.id, { schedule: "30 7 * * *" })?.[0]).toMatchObject({ cron: "30 7 * * *", tz: zone });
				}
				expect(make("daily-briefing", { schedule: null })).toBeUndefined();
			});
		}

		test("the one given, over the system's (a cloud's is UTC)", () => {
			process.env.TZ = "UTC";
			for (const t of scheduled) {
				expect(make(t.id, { timezone: "America/New_York" })?.map((s) => s.tz)).toEqual(["America/New_York"]);
				expect(make(t.id, { timezone: "America/New_York", schedule: "30 7 * * *" })?.map((s) => s.tz)).toEqual(["America/New_York"]);
			}
		});
	});

	test("planned fields that nothing runs yet load, but a save refuses them", () => {
		const { definition } = newDefinition({ id: "agt_1", slug: "coach", name: "Coach", owner: "Antonio", model: "m" });
		const planned = {
			...definition,
			tools: { ...definition.tools, builtin: [...definition.tools.builtin, "http_request"], mcp: [{ name: "notion", url: "https://example.com/mcp" }] },
			channels: { telegram: { bot: "secret:telegram_bot" }, whatsapp: { phoneNumberId: "1", token: "secret:wa" } },
		};
		expect(validate(planned)).toEqual([]);
		const n = definition.tools.builtin.length;
		expect(validate(planned, { unsupported: true }).map((e) => e.path)).toEqual([`/tools/builtin/${n}`, "/tools/mcp", "/channels/whatsapp"]); // Telegram works from the Mac (docs/spec/19 S4); files are kept (06 §14)
	});

	test("schema and semantic errors carry paths", () => {
		const { definition } = newDefinition({ id: "agt_1", slug: "coach", name: "Coach", owner: "Antonio", model: "m" });
		expect(validate({ ...definition, slug: "Not A Slug" })[0]!.path).toBe("/slug");
		const bad = {
			...definition,
			contacts: [...definition.contacts, { id: "owner", name: "Again", role: "owner" as const, channels: { whatsapp: "600111222" } }],
			schedules: [{ id: "x", cron: "61 8 * * *", prompt: "hi", deliverTo: "nobody" }],
			tools: { builtin: ["memory" as const], agents: ["agt_1", "agt_ghost"] },
		};
		expect(validate(bad, { knownAgents: ["agt_1"], knownModels: () => false })).toEqual([
			{ path: "/contacts/1/id", message: "Two contacts have the id “owner”." },
			{ path: "/contacts", message: "Only one contact can be the owner." },
			{ path: "/contacts/1/channels/whatsapp", message: "A WhatsApp number in international format, like +34600111222." },
			{ path: "/schedules/0/cron", message: "The minute must be between 0 and 59." },
			{ path: "/schedules/0/deliverTo", message: "No contact “nobody”." },
			{ path: "/tools/agents/0", message: "An agent can't contact itself." },
			{ path: "/tools/agents/1", message: "No agent “agt_ghost”." },
			{ path: "/models/default", message: "Unknown model “m”." },
		]);
		expect(cronError("0 8 * * 1-5")).toBeUndefined();
		expect(cronError("*/15 9-17 * * mon")).toBe("The day of week field “mon” isn't valid.");
		expect(cronError("0 8 * *")).toContain("five fields");
	});

	test("with Apps on this Mac on, an app whose own tools are off is used by hand, not sent to Setup (docs/spec/23 U4)", () => {
		const note = offSwitchesNote({ tools: { builtin: ["memory"], computer: { use: "asks" } } }, { mac: true });
		expect(note).toContain("“Notes”");
		expect(note).toContain("you can still use those apps themselves with your computer tools");
		expect(note).not.toContain("When the owner asks for something one of these does");
		// Without computer use, the old advice stands.
		expect(offSwitchesNote({ tools: { builtin: ["memory"] } }, { mac: true })).toContain("turn on “Title” in your Setup tab");
	});

	test("the prompt names the Setup switches that are off, so a request for one gets “turn it on”", () => {
		const tools = { builtin: ["web_search", "web_fetch", "memory", "send_message"] as const, apple: ["calendar"] as const };
		const mac = offSwitchesNote({ tools: { builtin: [...tools.builtin], apple: [...tools.apple] } }, { mac: true });
		expect(mac).toContain("“Make its own automations”");
		expect(mac).toContain("“Reminders”");
		expect(mac).not.toContain("“Calendar”");
		expect(mac).not.toContain("“Remember things”");
		// Without a Mac there are no Apple apps to turn on.
		expect(offSwitchesNote({ tools: { builtin: [...tools.builtin] } }, { mac: false })).not.toContain("“Reminders”");
		// All on: no list, but the tools it has now still win over what it said before.
		const allOn = offSwitchesNote({ tools: { builtin: [...tools.builtin, "schedule"] } }, { mac: false });
		expect(allOn).not.toContain("Switched off");
		expect(allOn).toContain("check your tools again");
	});

	test("switching tools on or off makes a note for the owner's chat; nothing when no switch moved", () => {
		const before = { builtin: ["memory" as const, "web_search" as const] };
		const note = switchesChangedNote(before, { builtin: ["memory", "schedule"] }, "Pinpin", { mac: false });
		expect(note?.text).toBe("Pinpin can now use “Make its own automations”. “Search and read the web” switched off.");
		expect(note?.forModel).toContain("no longer holds");
		expect(switchesChangedNote(before, { ...before, shortcuts: ["Log water"] }, "Pinpin", { mac: false })).toBeUndefined();
	});

	test("partitions keep contacts apart", () => {
		expect(partitionsFor({ id: "owner", role: "owner" })).toEqual({ read: ["owner", "shared"], write: ["owner", "shared"], home: "owner" });
		expect(partitionsFor({ id: "maria", role: "contact" })).toEqual({ read: ["shared", "contacts/maria"], write: ["contacts/maria"], home: "contacts/maria" });
	});
});
