import { describe as group, expect, test } from "vitest";
import { AGENT_TOOL_ACCESS, allowKey, alwaysAsks, alwaysLabel, matches, Safety, toolAccess } from "../src/agents/safety.js";
import { approvalRules } from "../src/agents/remote-mcp.js";
import { APPLE_TOOLS } from "../src/agents/apple.js";

group("approval rules (06 §9 AS1)", () => {
	test("tool names, recipients, methods and MCP tools", () => {
		expect(matches("send_message", "send_message", { to: "owner" }, "owner")).toBe(true);
		expect(matches("send_message:to_non_owner", "send_message", { to: "owner" }, "owner")).toBe(false);
		expect(matches("send_message:to_non_owner", "send_message", { to: "maria" }, "owner")).toBe(true);
		expect(matches("send_message:to_owner", "send_message", { to: "owner" }, "owner")).toBe(true);
		expect(matches("send_message:to:maria", "send_message", { to: "luis" }, "owner")).toBe(false);
		expect(matches("http_request:POST", "http_request", { method: "post" }, "owner")).toBe(true);
		expect(matches("http_request:POST", "http_request", {}, "owner")).toBe(false);
		expect(matches("*", "remember", {}, "owner")).toBe(true);
		expect(matches("sched*", "schedule", {}, "owner")).toBe(true);
		expect(matches("sched*", "send_message", {}, "owner")).toBe(false);
		expect(matches("mcp:*:write", "notion_write", {}, "owner")).toBe(true);
		expect(matches("mcp:notion:*", "github_write", {}, "owner")).toBe(false);
		expect(matches("remember:something_new", "remember", {}, "owner")).toBe(true);
	});

	test("what Always allow remembers", () => {
		expect(allowKey("send_message", { to: "maria", text: "hi" })).toBe("send_message:to:maria");
		expect(allowKey("http_request", { method: "post" })).toBe("http_request:POST");
		// Audit M-16: "Always allow" covers one site and one shortcut, not every one.
		expect(allowKey("http_request", { method: "post", url: "https://API.example.com:8443/v1" })).toBe("http_request:POST:api.example.com:8443");
		expect(allowKey("shortcuts_run", { name: "Lights off", input: "x" })).toBe("shortcuts_run:name:Lights off");
		const def = { contacts: [] } as unknown as Parameters<typeof alwaysLabel>[1];
		expect(alwaysLabel("http_request:POST:api.example.com:8443", def)).toBe("Always allow POST requests to api.example.com:8443 (http_request)");
		expect(alwaysLabel("shortcuts_run:name:Lights off", def)).toBe("Always allow the shortcut “Lights off”");
		expect(allowKey("schedule", { when: "x" })).toBe("schedule");
	});

	test("sending an email or deleting an event can't be always (12 §1)", () => {
		const def = { contacts: [] } as unknown as Parameters<typeof alwaysLabel>[1];
		for (const tool of ["mail_send", "gmail_send_message", "gmail_reply", "gmail_forward", "calendar_delete_event"]) {
			expect(alwaysLabel(allowKey(tool, {}), def)).toBe("");
			// An argument it doesn't have can't make it another key.
			expect(alwaysAsks(allowKey(tool, { method: "GET" }))).toBe(true);
		}
		expect(alwaysLabel("mail_draft", def)).toBe("Always allow mail_draft");
		expect(alwaysAsks("send_message:to:maria")).toBe(false);
	});

	test.each(["mail_send", "calendar_delete_event"])("a yes remembered before that, or asked for by an old client, doesn't cover the next %s", async (tool) => {
		let state: Record<string, unknown> = { allowed: [tool] };
		const safety = new Safety({
			harness: { usage: async () => ({ models: {}, tools: {} }) },
			context: {},
			definition: () => ({ name: "Ada", contacts: [{ id: "owner", name: "Me", role: "owner" }], policies: { requireApproval: [tool] } }),
			now: () => Date.parse("2026-12-21T12:00:00Z"),
			read: async () => state,
			write: async (change: (s: Record<string, unknown>) => void) => { const next = structuredClone(state); change(next); state = next; },
			whose: async () => ({ contact: { id: "owner", name: "Me", role: "owner" } }),
		} as never);
		expect(await safety.allows(tool)).toBe(false);
		await safety.beforeTool({ id: "c1", name: tool, arguments: { draft_id: "d" } }, { conversationId: "conv", readSignal: async () => undefined } as never, {} as never);
		const [asked] = state.approvals as { id: string; status: string; taskId?: string }[];
		expect(asked).toMatchObject({ status: "pending" });
		state = { approvals: [{ ...asked, taskId: undefined }] };
		await safety.decide(asked!.id, { approve: true, always: true });
		expect(state.allowed).toBeUndefined();
	});
});

group("budget (06 §9 AS3)", () => {
	const safetyWith = (harnessUsd: number, extraUsd: number | undefined, budget: number) => {
		let state: Record<string, unknown> = {};
		const host = {
			harness: { usage: async () => ({ models: { m: { cost: { total: harnessUsd } } }, tools: {} }) },
			context: {},
			definition: () => ({ name: "Ada", contacts: [], policies: { budgetUsdPerMonth: budget } }),
			now: () => Date.parse("2026-11-06T12:00:00Z"),
			read: async () => state,
			write: async (change: (s: Record<string, unknown>) => void) => { const next = structuredClone(state); change(next); state = next; },
			...(extraUsd === undefined ? {} : { extraSpend: (month: string) => (month === "2026-11" ? extraUsd : 0) }),
		};
		return new Safety(host as never);
	};

	test("web search and utility requests outside the harness count toward the monthly budget", async () => {
		expect(await safetyWith(0.4, 0.2, 1).spend()).toBeCloseTo(0.6);
		expect(await safetyWith(0.7, 0.4, 1).gate()).toMatchObject({ ok: false, reason: "budget" });
		expect(await safetyWith(0.7, undefined, 1).gate()).toEqual({ ok: true });
	});
});

// Re-audit 2026-11-25 V4: a contact's message could make the agent read pages in a browser signed in for the owner.
group("what a contact can't make the agent do (06 §9 AS2)", () => {
	const safetyFor = (who: { contact?: { id: string; name: string; role: string }; peerId?: string }) => {
		let state: Record<string, unknown> = {};
		const host = {
			harness: { usage: async () => ({ models: {}, tools: {} }) },
			context: {},
			definition: () => ({ name: "Ada", contacts: [{ id: "owner", name: "Antonio", role: "owner" }, { id: "maria", name: "María", role: "contact" }], policies: {} }),
			now: () => Date.parse("2026-11-25T12:00:00Z"),
			read: async () => state,
			write: async (change: (s: Record<string, unknown>) => void) => { const next = structuredClone(state); change(next); state = next; },
			whose: async () => who,
		};
		return new Safety(host as never);
	};
	const before = (safety: Safety, name: string) => safety.beforeTool({ id: "c1", name, arguments: { url: "https://bank.example/" } }, { conversationId: "conv", taskId: "t" } as never, {} as never);

	test("use the browser: it's signed in for the owner", async () => {
		const maria = safetyFor({ contact: { id: "maria", name: "María", role: "contact" } });
		for (const tool of ["browser_open", "browser_read", "browser_screenshot", "browser_click"]) {
			expect(await before(maria, tool), tool).toEqual({ block: expect.stringContaining("can't make you use the browser") });
		}
	});
	// Security audit 2026-12-11 (C-2, C-3): a short blocklist let contacts reach connected apps, Apple apps, files and
	// reminders that ran with the owner's rights, and let other agents set those up or message anyone.
	const maria = () => safetyFor({ contact: { id: "maria", name: "María", role: "contact" } });
	const scout = () => safetyFor({ contact: { id: "owner", name: "Antonio", role: "owner" }, peerId: "scout" });
	const call = (safety: Safety, name: string, args: Record<string, unknown> = {}) => safety.beforeTool({ id: "c1", name, arguments: args }, { conversationId: "conv", taskId: "t" } as never, {} as never);
	test("a contact gets only what's on the list: talk, their own memory, the public web, messages to them or the owner", async () => {
		for (const tool of ["remember", "recall", "forget", "web_search", "web_fetch", "ask_owner", "show_visual"]) expect(await call(maria(), tool), tool).toBeUndefined();
		expect(await call(maria(), "send_message", { to: "maria", text: "hi" })).toBeUndefined();
		expect(await call(maria(), "send_message", { to: "owner", text: "hi" })).toBeUndefined();
		expect(await call(maria(), "send_message", { to: "luis", text: "hi" })).toEqual({ block: expect.stringContaining("can't make you write to other people") });
		for (const tool of ["gmail_search", "calendar_events", "linear_create_issue", "apple_notes_read", "shortcuts_run", "read_file", "list_files", "schedule", "watch", "automate", "http_request", "make_image", "codemode", "some_tool_added_later"]) {
			expect(await call(maria(), tool), tool).toEqual({ block: expect.stringContaining("can't make you use") });
		}
		expect(await call(maria(), "ask_agent", { agent: "scout" })).toEqual({ block: expect.stringContaining("can't make you contact other agents") });
	});
	test("another agent uses this one's tools, but sets nothing up to run later and writes only to the owner", async () => {
		for (const tool of ["web_fetch", "gmail_search", "apple_calendar_events", "browser_read", "recall", "ask_agent", "tell_agent"]) expect(await call(scout(), tool), tool).toBeUndefined();
		for (const tool of ["schedule", "watch", "automate", "change_automation", "set_up", "shortcuts_run"]) {
			expect(await call(scout(), tool), tool).toEqual({ block: expect.stringContaining("Another agent's request can't") });
		}
		expect(await call(scout(), "send_message", { to: "owner", text: "done" })).toBeUndefined();
		expect(await call(scout(), "send_message", { to: "maria", text: "hi" })).toEqual({ block: expect.stringContaining("anyone but your owner") });
	});
	test("every Apple tool has an access rule; a tool the engine adds is the owner's, other agents' but never a contact's", () => {
		for (const t of APPLE_TOOLS) expect(AGENT_TOOL_ACCESS[t.name], t.name).toBeDefined();
		expect(toolAccess("gmail_search")).toEqual({ contact: false, peer: true });
		expect(toolAccess("web_fetch")).toEqual({ contact: true, peer: true });
		expect(toolAccess("read_file")).toEqual({ contact: false, peer: false });
	});
	test("the owner, the agent's own runs and other agents of the owner still browse", async () => {
		for (const who of [{ contact: { id: "owner", name: "Antonio", role: "owner" } }, { runId: "run_1" }, { contact: { id: "maria", name: "María", role: "contact" }, peerId: "scout" }]) {
			expect(await before(safetyFor(who), "browser_read"), JSON.stringify(who)).toBeUndefined();
		}
		// Nobody known: someone taken out while it worked, a channel it no longer answers in (63 CN15). Never the owner's rights.
		expect(await before(safetyFor({}), "browser_read")).toEqual({ block: expect.any(String) });
	});
});

group("events with guests always ask (12 §1)", () => {
	const plan = { title: "Gym", start: "2026-12-23T18:00:00Z", end: "2026-12-23T19:00:00Z" };
	const run = async (tool: string, args: Record<string, unknown>, o: { rule?: string; allowed?: string[]; guests?: () => Promise<boolean> }) => {
		let state: Record<string, unknown> = { allowed: o.allowed ?? [] };
		const safety = new Safety({
			harness: { usage: async () => ({ models: {}, tools: {} }) },
			context: {},
			definition: () => ({ name: "Ada", contacts: [{ id: "owner", name: "Me", role: "owner" }], policies: { requireApproval: [o.rule ?? tool] } }),
			now: () => Date.parse("2026-12-22T12:00:00Z"),
			read: async () => state,
			write: async (change: (s: Record<string, unknown>) => void) => { const next = structuredClone(state); change(next); state = next; },
			whose: async () => ({ contact: { id: "owner", name: "Me", role: "owner" } }),
			...(o.guests ? { guests: o.guests } : {}),
		} as never);
		await safety.beforeTool({ id: "c1", name: tool, arguments: args }, { conversationId: "conv", taskId: "t", readSignal: async () => undefined } as never, {} as never);
		const key = (state.approvals as { key: string }[] | undefined)?.[0]?.key;
		return key === undefined ? "ran" : alwaysLabel(key, { contacts: [] } as never) ? "asked, can be always" : "asked";
	};
	const [create, update] = ["calendar_create_event", "calendar_update_event"];
	const [has, none] = [async () => true, async () => false];

	test("a new event", async () => {
		expect(await run(create, plan, {})).toBe("asked, can be always");
		expect(await run(create, plan, { allowed: [create] })).toBe("ran");
		expect(await run(create, { ...plan, attendees: ["ana@example.com"] }, { allowed: [create] })).toBe("asked");
		// Google's own server, in the cloud.
		expect(await run(create, { ...plan, attendees: [{ email: "ana@example.com" }] }, { allowed: [create] })).toBe("asked");
	});

	test("a change: who it names, who the event has already, and yes when that can't be read", async () => {
		expect(await run(update, { id: "e" }, { allowed: [update], guests: none })).toBe("ran");
		expect(await run(update, { id: "e" }, { allowed: [update], guests: has })).toBe("asked");
		expect(await run(update, { id: "e", attendees: [] }, { allowed: [update], guests: has })).toBe("asked");
		expect(await run(update, { id: "e", addedAttendees: [{ email: "ana@example.com" }] }, { allowed: [update], guests: none })).toBe("asked");
		expect(await run(update, { id: "e" }, { allowed: [update] })).toBe("asked");
		expect(await run(update, { id: "e" }, { allowed: [update], guests: async () => { throw new Error("offline"); } })).toBe("asked");
	});

	test("when events run without asking, only those with guests ask", async () => {
		expect(await run(create, plan, { rule: `${create}:guests` })).toBe("ran");
		expect(await run(create, { ...plan, attendees: ["ana@example.com"] }, { rule: `${create}:guests` })).toBe("asked");
		expect(await run(update, { id: "e" }, { rule: `${update}:guests`, guests: none })).toBe("ran");
		expect(await run(update, { id: "e" }, { rule: `${update}:guests`, guests: has })).toBe("asked");
	});
});

test("deleting in any connected app asks every time, whatever was allowed before and whichever rule comes first (12 §1)", async () => {
	const app = { prefix: "gmail", tools: [{ name: "trash_thread", access: "destructive" as const }, { name: "label_thread", access: "write" as const }, { name: "get_thread", access: "read" as const }] };
	const rules = approvalRules([app as never]);
	expect(rules).toEqual(["gmail_trash_thread:deletes", "gmail_label_thread"]);
	const asks = async (tool: string, requireApproval: string[]) => {
		let state: Record<string, unknown> = { allowed: [tool] };
		const safety = new Safety({
			harness: { usage: async () => ({ models: {}, tools: {} }) },
			context: {},
			definition: () => ({ name: "Ada", contacts: [{ id: "owner", name: "Me", role: "owner" }], policies: { requireApproval } }),
			now: () => Date.parse("2026-12-22T12:00:00Z"),
			read: async () => state,
			write: async (change: (s: Record<string, unknown>) => void) => { const next = structuredClone(state); change(next); state = next; },
			whose: async () => ({ contact: { id: "owner", name: "Me", role: "owner" } }),
		} as never);
		const ask = (id: string) => safety.beforeTool({ id, name: tool, arguments: { id } }, { conversationId: "conv", readSignal: async () => undefined } as never, {} as never);
		await ask("c1");
		const first = (state.approvals as { id: string; key: string; taskId?: string }[] | undefined)?.[0];
		if (!first) return "ran";
		expect(alwaysLabel(first.key, { contacts: [] } as never)).toBe("");
		// An old client's "always" allows this one only.
		state = { ...state, approvals: [{ ...first, taskId: undefined }] };
		await safety.decide(first.id, { approve: true, always: true });
		await ask("c2");
		return (state.approvals as unknown[]).length === 2 ? "asks each time" : "asked once";
	};
	expect(await asks("gmail_trash_thread", rules)).toBe("asks each time");
	expect(await asks("gmail_trash_thread", ["gmail_*", ...rules])).toBe("asks each time");
	expect(await asks("gmail_label_thread", rules)).toBe("ran");
});
