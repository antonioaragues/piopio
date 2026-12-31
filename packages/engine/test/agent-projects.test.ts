import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { Snapshot } from "@piopio/protocol";
import { AgentProjects } from "../src/agent-projects.js";
import { confinedPathRefusal, QUESTION_TOOLS, withoutSecretLines } from "../src/confined.js";
import type { CatalogEntry } from "../src/sessions/catalog-entry.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

// An agent asks Piopio for work in a project it was given (docs/spec/65 PA-0): questions only. A conversation for
// someone other than you is confined (PA16): only reading tools, only the project's own files, no secrets.

describe("what a confined conversation reads", () => {
	const root = mkdtempSync(join(tmpdir(), "piopio-confined-"));
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "src", "a.ts"), "x");
	writeFileSync(join(root, ".env"), "KEY=1");
	writeFileSync(join(root, ".env.example"), "KEY=");
	const outside = mkdtempSync(join(tmpdir(), "piopio-outside-"));
	writeFileSync(join(outside, "notes.txt"), "mine");
	symlinkSync(outside, join(root, "out"));

	test("the project's files, but nothing outside it, by a link either, and no secrets", () => {
		expect(confinedPathRefusal(root, root, "read", "src/a.ts")).toBeUndefined();
		expect(confinedPathRefusal(root, root, "ls", undefined)).toBeUndefined();
		expect(confinedPathRefusal(root, join(root, "src"), "grep", "..")).toBeUndefined();
		expect(confinedPathRefusal(root, root, "read", ".env.example")).toBeUndefined();
		expect(confinedPathRefusal(root, root, "read", ".env")).toMatch(/holds secrets/);
		expect(confinedPathRefusal(root, root, "read", join(outside, "notes.txt"))).toMatch(/outside the project/);
		expect(confinedPathRefusal(root, root, "read", "out/notes.txt")).toMatch(/outside the project/);
		expect(confinedPathRefusal(root, root, "find", "~/.ssh")).toMatch(/outside the project/);
		expect(confinedPathRefusal(root, root, "ls", "../")).toMatch(/outside the project/);
		// Other tools take no path.
		expect(confinedPathRefusal(root, root, "web_search", "/etc")).toBeUndefined();
	});

	test("grep's lines from secrets files are left out", () => {
		expect(withoutSecretLines("src/a.ts:3: KEY\n.env:1: KEY=1\nconf/.env.local-2- other\nREADME.md:9: key")).toBe("src/a.ts:3: KEY\nREADME.md:9: key\n(Lines from files that hold secrets were left out.)");
		expect(withoutSecretLines("src/a.ts:3: x")).toBe("src/a.ts:3: x");
	});
});

const open: { engine: Engine; client: TestClient }[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
});

async function start() {
	const home = mkdtempSync(join(tmpdir(), "piopio-asked-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	return { home, engine, client };
}

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 1500)}`);
		await new Promise((r) => setTimeout(r, 80));
	}
}

type Summary = { ref: { kind: string; id: string }; title: string; startedBy?: { client: string; access: string } };
const textOf = (s: Snapshot) => JSON.stringify(s.items);

test("Marta asks Rita about the shop; Piopio answers confined, and Rita is woken to answer her", async () => {
	const { home, engine, client } = await start();
	const shop = join(home, "shop");
	mkdirSync(shop);
	writeFileSync(join(shop, "README.md"), "The export button calls exportOrders().");
	writeFileSync(join(shop, ".env"), "STRIPE_KEY=sk_live_nope");
	writeFileSync(join(home, "private.txt"), "the owner's own file");
	const { project } = (await client.call("projects.add", { path: shop })) as { project: { id: string } };

	const { ref } = (await client.call("agents.create", { name: "Rita", owner: "Toño", model: { provider: "faux", id: "faux-1" } })) as { ref: { kind: "agent"; id: string } };
	const got = (await client.call("agents.get", { ref })) as { definition: { contacts: object[] } & Record<string, unknown>; instructions: string };
	const definition = {
		...got.definition,
		interview: undefined,
		contacts: [...got.definition.contacts, { id: "marta", name: "Marta", role: "contact" }, { id: "pedro", name: "Pedro", role: "contact" }],
		projects: [{ project: project.id, level: "questions", others: [{ who: "marta", level: "questions" }] }],
	};
	expect(await client.call("agents.save", { ref, definition, instructions: got.instructions })).toEqual({ saved: true, errors: [] });

	// Pedro isn't named in the project: he isn't even offered the tools, and nothing starts.
	const pedro = { ...ref, conversationId: "person:pedro" };
	await client.call("sessions.subscribe", { ref: pedro });
	const ask = (brief: string) => `call: project_ask | ${JSON.stringify({ project: "shop", title: "Export button", brief })}`;
	await client.call("sessions.submit", { ref: pedro, input: { text: ask("What does the export button do?") } });
	await until(() => client.call("sessions.open", { ref: pedro }) as Promise<Snapshot>, (s) => textOf(s).includes("Tool project_ask is not available"));

	// Marta is. The brief scripts the faux model: a secret, a file of yours outside the project, then the README.
	const marta = { ...ref, conversationId: "person:marta" };
	await client.call("sessions.subscribe", { ref: marta });
	await client.call("sessions.submit", { ref: marta, input: { text: ask(`read: .env\nread: ${join(home, "private.txt")}\nread: README.md`) } });
	const listed = await until(
		() => client.call("sessions.list", {}) as Promise<{ sessions: Summary[] }>,
		(l) => l.sessions.some((s) => s.startedBy?.client === "Rita"),
	);
	const started = listed.sessions.find((s) => s.startedBy?.client === "Rita")!;
	expect(started).toMatchObject({ title: "Export button", startedBy: { client: "Rita", access: "read_only" } });

	const build = { kind: "build" as const, id: started.ref.id };
	const done = await until(
		() => client.call("sessions.open", { ref: build }) as Promise<Snapshot>,
		(s) => s.state.status === "idle" && s.items.some((i) => i.kind === "assistant" && i.parts.some((p) => p.type === "text" && p.text.startsWith("Echo:"))),
	);
	const transcript = textOf(done);
	// Marta's words, as she wrote them, framed as hers; then the brief.
	expect(transcript).toContain("[Asked through Rita] Marta wrote to Rita, word for word:");
	expect(transcript).toContain("This conversation was started for Marta, not for Toño");
	// Confined: the secret and the file outside weren't read; the README was.
	expect(transcript).toContain("holds secrets");
	expect(transcript).toContain("outside the project");
	expect(transcript).not.toContain("sk_live_nope");
	expect(transcript).not.toContain("the owner's own file");
	expect(transcript).toContain("exportOrders()");
	const runtime = (await engine.sessions.runtime(build)) as unknown as { session: { getActiveToolNames(): string[] } };
	expect(runtime.session.getActiveToolNames().every((t) => (QUESTION_TOOLS as readonly string[]).includes(t))).toBe(true);
	expect(runtime.session.getActiveToolNames()).not.toContain("bash");

	// Its report wakes Marta's conversation with Rita, with a grey line, and Rita answers her there.
	const back = await until(
		() => client.call("sessions.open", { ref: marta }) as Promise<Snapshot>,
		(s) => s.items.some((i) => i.kind === "system" && i.text.startsWith("Piopio answered in shop")) && s.state.status === "idle" && textOf(s).includes("Echo: [Project]"),
	);
	expect(textOf(back)).toContain("Piopio answered in shop · Export button");

	// Pedro can't add to it either, even naming its id; Marta sees it in her list.
	await client.call("sessions.submit", { ref: pedro, input: { text: `call: project_send | ${JSON.stringify({ conversation_id: started.ref.id, message: "and the CSV?" })}` } });
	await until(() => client.call("sessions.open", { ref: pedro }) as Promise<Snapshot>, (s) => textOf(s).includes("Tool project_send is not available"));
	await client.call("sessions.submit", { ref: marta, input: { text: `call: project_list | {}` } });
	await until(() => client.call("sessions.open", { ref: marta }) as Promise<Snapshot>, (s) => textOf(s).includes(`${started.ref.id} · shop · “Export button” · done`));
	// Its Setup shows what the month's requests there spent.
	expect(((await client.call("agents.get", { ref })) as { projectSpend?: Record<string, number> }).projectSpend).toEqual({ [project.id]: 0 });
}, 90_000);

describe("the limits (PA13)", () => {
	const def = (budgetUsd?: number) =>
		({
			id: "agt_1",
			name: "Rita",
			contacts: [
				{ id: "owner", name: "Toño", role: "owner" },
				{ id: "marta", name: "Marta", role: "contact" },
			],
			projects: [{ project: "prj_1", level: "questions", others: [{ who: "marta", level: "questions" }], ...(budgetUsd !== undefined ? { budgetUsd } : {}) }],
		}) as never;
	const make = (budgetUsd?: number, spent = 0) => {
		const entries: CatalogEntry[] = [];
		const projects = new AgentProjects({
			projects: () => [{ id: "prj_1", name: "Shop", path: "/shop" }],
			definition: () => def(budgetUsd),
			entries: () => entries,
			get: (id) => entries.find((e) => e.ref.id === id),
			create: async (p) => {
				const ref = { kind: "build" as const, id: `ses_${entries.length + 1}` };
				entries.push({ ref, title: p.title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), askedThrough: p.askedThrough, ...(p.confined ? { confined: p.confined } : {}) } as CatalogEntry);
				return ref;
			},
			submit: async () => undefined,
			abort: async () => undefined,
			spentUsd: () => spent,
			confinedModel: async () => ({ provider: "faux", id: "faux-1" }),
			report: async () => undefined,
			save: () => undefined,
			changed: () => undefined,
			log: () => undefined,
		});
		return { projects, entries };
	};
	const from = (who: "owner" | "marta") => ({ conversationId: "1", contactId: who, asker: who === "owner" ? ({ kind: "owner", contactId: "owner", name: "Toño" } as const) : ({ kind: "contact", contactId: "marta", name: "Marta" } as const) });
	const ask = (p: AgentProjects, who: "owner" | "marta") => p.ask({ agent: { id: "agt_1", name: "Rita" }, project: "prj_1", title: "Q", brief: "?", level: "questions", from: from(who) });
	const idle = (p: AgentProjects, e: CatalogEntry) => p.observe(e, [{ type: "state" } as never], () => ({ items: [], state: { status: "idle", queue: [] } }) as never);

	test("others get one working at a time and ten a day; you're never held behind them, and only yours aren't confined", async () => {
		const { projects, entries } = make();
		await ask(projects, "marta");
		expect(entries[0]).toMatchObject({ confined: "questions" });
		await expect(ask(projects, "marta")).rejects.toThrow(/still working/);
		for (let i = 0; i < 3; i++) await ask(projects, "owner");
		expect(entries.slice(1).every((e) => !e.confined)).toBe(true);
		for (let i = 1; i < 10; i++) {
			idle(projects, entries.at(-1)!);
			idle(projects, entries.find((e) => e.askedThrough!.from.contactId === "marta" && !e.askedThrough!.reported)!);
			await ask(projects, "marta");
		}
		idle(projects, entries.at(-1)!);
		await expect(ask(projects, "marta")).rejects.toThrow(/10 times in the last day/);
		await ask(projects, "owner");
	});

	test("past the project's cap, nothing more there this month", async () => {
		await expect(ask(make(5, 5).projects, "owner")).rejects.toThrow(/spent \$5.00 of its \$5.00/);
		await expect(ask(make(undefined, 19.99).projects, "owner")).resolves.toMatchObject({ id: "ses_1" });
		await expect(ask(make(undefined, 20).projects, "owner")).rejects.toThrow(/of its \$20.00/);
	});
});
