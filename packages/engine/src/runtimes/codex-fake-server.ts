/**
 * A pretend `codex app-server` (PIOPIO_FAKE_ACP=1, tests and captures), run as `node codex-fake-server.js`. It speaks
 * app-server's protocol over stdio in the shapes the real Codex 0.170 sent on 2026-12-31 (docs/research/
 * codex-app-server-p0-2026-12-31.md and its recordings), one process for many threads, and answers "Echo: <message>".
 * Lines of a message script items first, asking as the real one does for the thread's sandbox and approval policy:
 *   $ <command>                  a commandExecution (not run; its output says so)
 *   write: <path> | <content>    a fileChange adding the file (written once allowed)
 *   plan: <step> | <step>…       a turn/plan/updated, when the thread's config turns update_plan on
 *   call: <tool> | <JSON>        an mcpToolCall to the "piopio" server of the thread's config, by HTTP
 *   serve: <command>             a commandExecution that prints and never ends (a dev server)
 *   wait: <ms>                   a commandExecution that takes that long; a turn/steer meanwhile is accepted and echoed at
 *                                once, and read when the step ends ("Read: <message>" in the answer), as the real one does
 *   effort? / mode? / model?     answers with the turn's setting
 *   instructions? / process?     answers with the thread's developer instructions, or this process's id
 *   limit!                       fails the turn as the real one does at its plan's limit
 *   two messages                 two agent messages right after each other
 * Its plan (docs/spec/70 CX8): PIOPIO_FAKE_CODEX_PLAN="session=100,weekly=40" (used, in percent; the session resets in
 * two hours, the week in three days), read with account/rateLimits/read and sent as account/rateLimits/updated after
 * each turn, as the real one does. Unset, 0 % of each.
 * No imports from the project: Node runs it as it is.
 */
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

type Thread = { id: string; cwd: string; sandbox: string; approvalPolicy: string; model: string; instructions: string; config: any; cancelled: boolean; turn?: string; steers: string[] };
const threads = new Map<string, Thread>();
let counter = 0;
let nextId = 5000;
const waiting = new Map<number, (result: any) => void>();
const models = [
	{ id: "gpt-6.2-sol", displayName: "6.2 Sol", description: "Fast, go-to model", isDefault: true, supportedReasoningEfforts: ["low", "medium", "high", "xhigh"].map((reasoningEffort) => ({ reasoningEffort })) },
	{ id: "gpt-6.2-astra", displayName: "6.2 Astra", description: "Most capable", isDefault: false, supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"].map((reasoningEffort) => ({ reasoningEffort })) },
	{ id: "gpt-6-luna", displayName: "6 Luna", description: "Fast and affordable", isDefault: false, supportedReasoningEfforts: ["low", "medium", "high"].map((reasoningEffort) => ({ reasoningEffort })) },
];

const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
const notify = (method: string, params: unknown) => send({ jsonrpc: "2.0", method, params });
const ask = (method: string, params: unknown) =>
	new Promise<any>((resolve) => {
		const id = ++nextId;
		waiting.set(id, resolve);
		send({ jsonrpc: "2.0", id, method, params });
	});
const uuid = () => `fake-${process.pid}-${++counter}`;

/** The plan's `codex` bucket, in the real shape (recorded 2026-12-31). */
function rateLimits() {
	const used = Object.fromEntries((process.env.PIOPIO_FAKE_CODEX_PLAN ?? "").split(",").flatMap((part) => {
		const [k, v] = part.split("=").map((x) => x.trim());
		return k && v && Number.isFinite(Number(v)) ? [[k, Number(v)]] : [];
	})) as Record<string, number>;
	const now = Math.round(Date.now() / 1000);
	return {
		limitId: "codex",
		limitName: null,
		normalModelSlug: null,
		primary: { usedPercent: used.session ?? 0, windowDurationMins: 300, resetsAt: now + 7200 },
		secondary: { usedPercent: used.weekly ?? 0, windowDurationMins: 10080, resetsAt: now + 3 * 86400 },
		credits: { hasCredits: false, unlimited: false, balance: "0" },
		individualLimit: null,
		spendControlReached: null,
		planType: "plus",
		rateLimitReachedType: (used.session ?? 0) >= 100 || (used.weekly ?? 0) >= 100 ? "rate_limit_reached" : null,
	};
}

/** Calls a tool of the thread's "piopio" MCP server by HTTP, as Codex does. */
async function callPiopio(url: string, name: string, args: unknown): Promise<any> {
	const messages = [
		{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-codex", version: "1" } } },
		{ jsonrpc: "2.0", method: "notifications/initialized" },
		{ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
	];
	let result: any;
	for (const m of messages) {
		const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(m) });
		if (res.status === 202) continue;
		const body = await res.json();
		if (body.id === 2) result = body.result ?? { content: [{ type: "text", text: body.error?.message }], isError: true };
	}
	return result;
}

async function turn(t: Thread, turnId: string, text: string, effort: string | undefined, model: string) {
	t.cancelled = false;
	const base = { threadId: t.id, turnId };
	const read: string[] = [];
	/** A step ended: what was steered meanwhile is read now. */
	const take = () => read.push(...t.steers.splice(0));
	const item = (it: any) => {
		notify("item/started", { ...base, item: it });
	};
	const done = (it: any) => notify("item/completed", { ...base, item: it });
	const userId = uuid();
	item({ type: "userMessage", id: userId, clientId: null, content: [{ type: "text", text, text_elements: [] }] });
	done({ type: "userMessage", id: userId, clientId: null, content: [{ type: "text", text, text_elements: [] }] });
	for (const line of text.split("\n")) {
		if (t.cancelled) break;
		const plan = /^plan:\s*(.+)$/.exec(line);
		if (plan) {
			if (t.config?.tools?.update_plan?.enabled) notify("turn/plan/updated", { ...base, explanation: null, plan: plan[1]!.split("|").map((step, i) => ({ step: step.trim(), status: i === 0 ? "inProgress" : "pending" })) });
			continue;
		}
		const call = /^call:\s*([a-z_]+)\s*\|\s*(.*)$/.exec(line);
		if (call) {
			const id = `exec-${uuid()}`;
			const args = JSON.parse(call[2]!);
			const it = { type: "mcpToolCall", id, server: "piopio", tool: call[1], status: "inProgress", arguments: args, result: null, error: null, durationMs: null };
			item(it);
			if (t.approvalPolicy !== "never") {
				const answer = await ask("mcpServer/elicitation/request", { threadId: t.id, turnId, serverName: "piopio", mode: "form", _meta: { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"], tool_name: call[1], tool_params: args }, message: `Allow the piopio MCP server to run tool "${call[1]}"?`, requestedSchema: { type: "object", properties: {} } });
				if (answer?.action !== "accept") {
					done({ ...it, status: "failed", error: { message: "user rejected MCP tool call" } });
					continue;
				}
			}
			const url = t.config?.mcp_servers?.piopio?.url;
			const r = url ? await callPiopio(url, call[1]!, args) : { content: [{ type: "text", text: "No piopio server." }], isError: true };
			done({ ...it, status: r?.isError ? "failed" : "completed", result: r?.isError ? null : { content: r?.content ?? [], structuredContent: null, _meta: null }, error: r?.isError ? { message: (r?.content ?? []).map((c: any) => c.text).join("\n") } : null, durationMs: 5 });
			continue;
		}
		const wait = /^wait:\s*(\d+)$/.exec(line);
		if (wait) {
			const id = `call_${uuid()}`;
			const it = { type: "commandExecution", id, command: `sleep ${Number(wait[1]) / 1000}`, cwd: t.cwd, processId: null, status: "inProgress", commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
			item(it);
			await new Promise((r) => setTimeout(r, Number(wait[1])));
			done({ ...it, status: "completed", aggregatedOutput: "", exitCode: 0, durationMs: Number(wait[1]) });
			take();
			continue;
		}
		const serve = /^serve:\s*(.+)$/.exec(line);
		if (serve) {
			const id = `call_${uuid()}`;
			item({ type: "commandExecution", id, command: serve[1], cwd: t.cwd, processId: null, status: "inProgress", commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null });
			notify("item/commandExecution/outputDelta", { ...base, itemId: id, delta: "Shop ready at http://localhost:5173\n" });
			continue;
		}
		const bash = /^\$\s*(.+)$/.exec(line);
		const write = /^write:\s*(.+?)\s*\|\s*(.*)$/.exec(line);
		if (bash) {
			const id = `call_${uuid()}`;
			const it = { type: "commandExecution", id, command: bash[1], cwd: t.cwd, processId: null, status: "inProgress", commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
			item(it);
			const asks = t.approvalPolicy === "untrusted" || (t.approvalPolicy === "on-request" && t.sandbox === "read-only");
			const answer = asks ? await ask("item/commandExecution/requestApproval", { kind: "command", threadId: t.id, turnId, itemId: id, startedAtMs: Date.now(), command: bash[1], cwd: t.cwd, reason: null }) : { decision: "accept" };
			const allowed = answer?.decision === "accept" || answer?.decision === "acceptForSession";
			if (allowed) notify("item/commandExecution/outputDelta", { ...base, itemId: id, delta: `(pretend) ran ${bash[1]}\n` });
			done({ ...it, status: allowed ? "completed" : "declined", aggregatedOutput: allowed ? `(pretend) ran ${bash[1]}\n` : null, exitCode: allowed ? 0 : null, durationMs: 3 });
			continue;
		}
		if (write) {
			const id = `call_${uuid()}`;
			const path = isAbsolute(write[1]!) ? write[1]! : join(t.cwd, write[1]!);
			const it = { type: "fileChange", id, changes: [{ path, kind: { type: "add" }, diff: write[2] }], status: "inProgress" };
			item(it);
			const asks = t.approvalPolicy === "untrusted" || t.sandbox === "read-only";
			const answer = asks ? await ask("item/fileChange/requestApproval", { threadId: t.id, turnId, itemId: id, startedAtMs: Date.now(), reason: null }) : { decision: "accept" };
			const allowed = answer?.decision === "accept" || answer?.decision === "acceptForSession";
			if (allowed) writeFileSync(path, write[2]!);
			done({ ...it, status: allowed ? "completed" : "declined" });
			continue;
		}
	}
	if (t.cancelled) return { id: turnId, status: "interrupted", error: null };
	const q = text.trim();
	if (/^limit!/m.test(q)) {
		const id = `msg_${uuid()}`;
		item({ type: "agentMessage", id, text: "" });
		notify("item/agentMessage/delta", { ...base, itemId: id, delta: "You've hit your usage limit. Try again at 1:58 PM." });
		done({ type: "agentMessage", id, text: "You've hit your usage limit. Try again at 1:58 PM." });
		notify("error", { ...base, willRetry: false, error: { message: "You've hit your usage limit. Try again at 1:58 PM.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null } });
		return { id: turnId, status: "failed", error: { message: "You've hit your usage limit. Try again at 1:58 PM.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null } };
	}
	const say = (words: string) => {
		const id = `msg_${uuid()}`;
		item({ type: "agentMessage", id, text: "" });
		for (const piece of words.match(/.{1,12}/gs) ?? []) notify("item/agentMessage/delta", { ...base, itemId: id, delta: piece });
		done({ type: "agentMessage", id, text: words });
	};
	if (q === "two messages") {
		say("Step 2 done.");
		say("Halfway there.");
	} else {
		const reasoning = `rs_${uuid()}`;
		item({ type: "reasoning", id: reasoning, summary: [], content: [] });
		notify("item/reasoning/summaryTextDelta", { ...base, itemId: reasoning, delta: "Thinking it over.", summaryIndex: 0 });
		done({ type: "reasoning", id: reasoning, summary: ["Thinking it over."], content: [] });
		take();
		const echo = `Echo: ${text}${read.length ? `\nRead: ${read.join(" | ")}` : ""}`;
		say(q === "instructions?" ? `Instructions: ${t.instructions || "none"}` : q === "effort?" ? `Effort: ${effort ?? "medium"}` : q === "mode?" ? `Mode: ${t.sandbox} · ${t.approvalPolicy}` : q === "model?" ? `Model: ${model}` : q === "process?" ? `Process: ${process.pid}` : echo);
	}
	notify("thread/tokenUsage/updated", { ...base, tokenUsage: { total: { totalTokens: 1215, inputTokens: 1210, cachedInputTokens: 1000, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 }, last: { totalTokens: 15, inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningOutputTokens: 0 }, modelContextWindow: 200000 } });
	return { id: turnId, status: "completed", error: null };
}

function settingsOf(p: any, t: Partial<Thread> = {}): Thread {
	return {
		id: t.id ?? p.threadId ?? uuid(),
		cwd: p.cwd ?? t.cwd ?? process.cwd(),
		sandbox: p.sandbox ?? t.sandbox ?? "read-only",
		approvalPolicy: p.approvalPolicy ?? t.approvalPolicy ?? "on-request",
		model: p.model ?? t.model ?? models[0]!.id,
		instructions: p.developerInstructions ?? t.instructions ?? "",
		config: p.config ?? t.config ?? {},
		cancelled: false,
		steers: [],
	};
}

async function handle(m: any): Promise<unknown> {
	const p = m.params ?? {};
	switch (m.method) {
		case "initialize":
			return { userAgent: "codex-fake/0.170.0", codexHome: "/tmp/codex-fake", platformFamily: "unix", platformOs: "macos" };
		case "account/read":
			return { account: { type: "chatgpt", email: "someone@example.com", planType: "plus", workspaceName: null }, requiresOpenaiAuth: true };
		case "model/list":
			return { data: models, nextCursor: null };
		case "account/rateLimits/read":
			return { ordinaryUsageAllowed: true, rateLimits: rateLimits(), rateLimitsByLimitId: { codex: rateLimits() }, rateLimitResetCredits: null, accountId: null, rateLimitUpsell: null };
		case "config/read":
			return { config: { mcp_servers: {} } };
		case "thread/start": {
			const t = settingsOf(p, { id: `fake-thread-${process.pid}-${++counter}` });
			threads.set(t.id, t);
			return { thread: { id: t.id, preview: "", turns: [] }, model: t.model };
		}
		case "thread/resume": {
			const known = threads.get(p.threadId);
			// A thread from another run of this pretend server, or one codex-acp made: resumed all the same.
			const t = settingsOf(p, { ...(known ?? {}), id: p.threadId });
			threads.set(t.id, t);
			return { thread: { id: t.id, preview: "", turns: [] }, model: t.model };
		}
		case "thread/delete":
			threads.delete(p.threadId);
			return {};
		case "turn/start": {
			const t = threads.get(p.threadId);
			if (!t) throw Object.assign(new Error("thread not found"), { code: -32600 });
			const turnId = `fake-turn-${++counter}`;
			const text = (p.input ?? []).filter((i: any) => i.type === "text").map((i: any) => i.text).join("\n");
			if (p.model) t.model = p.model;
			t.turn = turnId;
			setTimeout(async () => {
				notify("turn/started", { threadId: t.id, turn: { id: turnId, items: [], status: "inProgress", error: null } });
				const result = await turn(t, turnId, text, p.effort, t.model);
				t.turn = undefined;
				notify("turn/completed", { threadId: t.id, turn: { ...result, items: [] } });
				notify("account/rateLimits/updated", { rateLimits: rateLimits() });
			}, 5);
			return { turn: { id: turnId, items: [], status: "inProgress", error: null } };
		}
		case "turn/steer": {
			// As the real one: accepted and echoed at once with the client's id, read when the step it's on ends.
			const t = threads.get(p.threadId);
			if (!t || !t.turn || t.turn !== p.expectedTurnId) throw Object.assign(new Error("no active turn to steer"), { code: -32600 });
			const text = (p.input ?? []).filter((i: any) => i.type === "text").map((i: any) => i.text).join("\n");
			const message = { type: "userMessage", id: uuid(), clientId: p.clientUserMessageId ?? null, content: [{ type: "text", text, text_elements: [] }] };
			notify("item/started", { threadId: t.id, turnId: t.turn, item: message });
			notify("item/completed", { threadId: t.id, turnId: t.turn, item: message });
			t.steers.push(text);
			return { turnId: t.turn };
		}
		case "turn/interrupt": {
			const t = threads.get(p.threadId);
			if (t) t.cancelled = true;
			return {};
		}
		default:
			throw Object.assign(new Error(`Method not found: ${m.method}`), { code: -32601 });
	}
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d: string) => {
	buf += d;
	let i: number;
	while ((i = buf.indexOf("\n")) >= 0) {
		const line = buf.slice(0, i).trim();
		buf = buf.slice(i + 1);
		if (!line) continue;
		const m = JSON.parse(line);
		if (m.method && m.id !== undefined) {
			handle(m).then(
				(result) => send({ jsonrpc: "2.0", id: m.id, result }),
				(e) => send({ jsonrpc: "2.0", id: m.id, error: { code: e.code ?? -32603, message: e.message } }),
			);
		} else if (m.id !== undefined && waiting.has(m.id)) {
			waiting.get(m.id)!(m.result);
			waiting.delete(m.id);
		}
	}
});
process.stdin.on("end", () => process.exit(0));
