import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectInfo, Snapshot } from "@piopio/protocol";
import { afterEach, describe, expect, test } from "vitest";
import { promptDecision } from "../src/conversation-decisions.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

// A Build session in a project you haven't trusted (docs/spec/39): its commands go through the network filter.
type Ctx = { engine: Engine; client: TestClient };
const open: Ctx[] = [];

async function start(): Promise<Ctx> {
	const home = mkdtempSync(join(tmpdir(), "piopio-netb-"));
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {} });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0" });
	const ctx = { engine, client };
	open.push(ctx);
	return ctx;
}

afterEach(async () => {
	for (const ctx of open.splice(0)) {
		ctx.client.close();
		await ctx.engine.stop();
	}
});

type State = Snapshot["state"];
async function stateWhere(a: Ctx, sub: string, predicate: (s: State) => boolean): Promise<State> {
	const latest = () => a.client.events.filter((n) => n.subscriptionId === sub).flatMap((n) => n.events).filter((e) => e.type === "state").at(-1) as { state: State } | undefined;
	await a.client.waitFor(() => Boolean(latest() && predicate(latest()!.state)), 20_000);
	return latest()!.state;
}

test("away from the card, the title names the sites a command connects to", () => {
	const w = { ref: { kind: "thread", id: "t1" }, title: "Maps", prompts: [], approvals: [] } as unknown as Parameters<typeof promptDecision>[0];
	const p = { id: "p1", kind: "approval" as const, title: "Run a command", tool: "bash", detail: "curl https://one.example", at: "2026-12-23T10:00:00Z" };
	expect(promptDecision(w, p).title).toBe("Run a command");
	expect(promptDecision(w, { ...p, sites: ["one.example"] })).toMatchObject({ title: "Run a command and connect to one.example", line: "Connects to one.example · curl https://one.example" });
});

describe.skipIf(process.platform !== "darwin")("the network filter in Build", () => {
	test("a command in a project you just added asks before reaching a new site; no reaches the agent as a note", async () => {
		const a = await start();
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-netb-project-")));
		writeFileSync(join(folder, "package.json"), "{}");
		const { project } = (await a.client.call("projects.add", { path: folder })) as { project: ProjectInfo };
		expect(project.network).toBe("filtered");
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder });
		const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;

		await a.client.call("sessions.submit", { ref, input: { text: "$ SITE=not-allowed.example; curl -sS --max-time 15 -o /dev/null https://$SITE/" } });
		// Auto-edit asks about the command itself first; its text doesn't say which site, so the site asks on its own.
		const command = await stateWhere(a, sub, (st) => st.status === "waiting_approval" && st.prompts![0]!.tool === "bash");
		await a.client.call("sessions.respond", { ref, promptId: command.prompts![0]!.id, response: { decision: "allow" } });
		const site = await stateWhere(a, sub, (st) => st.status === "waiting_approval" && st.prompts![0]!.tool === "network");
		expect(site.prompts![0]).toMatchObject({ title: "Let this project's commands reach not-allowed.example", detail: "not-allowed.example", rule: { kind: "host", pattern: "not-allowed.example" } });
		await a.client.call("sessions.respond", { ref, promptId: site.prompts![0]!.id, response: { decision: "deny" } });
		await stateWhere(a, sub, (st) => st.status === "idle");
		const snap: Snapshot = await a.client.call("sessions.open", { ref });
		const tool = snap.items.find((i) => i.kind === "tool" && i.tool === "bash") as { output?: string } | undefined;
		expect(tool?.output).toContain("Piopio's network filter kept this command from reaching not-allowed.example");

		// Trusting the project opens its network: the next command isn't filtered.
		const trusted = (await a.client.call("projects.configure", { id: project.id, trust: true })) as { project: ProjectInfo };
		expect(trusted.project.network).toBe("open");
	}, 60_000);

	test("a command that names its site asks once, for both; only always keeps the site", async () => {
		const a = await start();
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-netb-one-")));
		writeFileSync(join(folder, "package.json"), "{}");
		await a.client.call("projects.add", { path: folder });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder });
		const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;
		const rules = async () => ((await a.client.call("projects.list", {})) as { projects: ProjectInfo[] }).projects.flatMap((p) => p.rules.map((r) => `${r.kind}:${r.pattern}`));
		const run = async (command: string, response: Record<string, unknown>) => {
			const seen = a.client.events.length;
			await a.client.call("sessions.submit", { ref, input: { text: `$ ${command}` } });
			const st = await stateWhere(a, sub, (s) => s.status === "waiting_approval");
			await a.client.call("sessions.respond", { ref, promptId: st.prompts![0]!.id, response });
			await stateWhere(a, sub, (s) => s.status === "idle");
			const asked = a.client.events.slice(seen).filter((n) => n.subscriptionId === sub).flatMap((n) => n.events).flatMap((e) => (e.type === "state" ? ((e as { state: State }).state.prompts ?? []) : []));
			return { prompt: st.prompts![0]!, tools: [...new Set(asked.map((p) => p.tool))] };
		};
		const curl = (site: string) => `curl -sS --max-time 15 -o /dev/null https://${site}/`;

		// Denied: the site wasn't answered, so it's named again.
		const denied = await run(curl("one.example"), { decision: "deny" });
		expect(denied).toMatchObject({ prompt: { tool: "bash", sites: ["one.example"] }, tools: ["bash"] });
		const once = await run(curl("one.example"), { decision: "allow" });
		expect(once).toMatchObject({ prompt: { sites: ["one.example"] }, tools: ["bash"] });
		// Allowed in this conversation: only the command asks.
		expect((await run(curl("one.example"), { decision: "allow" })).prompt.sites).toBeUndefined();
		expect(await rules()).toEqual([]);
		await run(curl("two.example"), { decision: "allow", alwaysSites: true });
		expect(await rules()).toEqual(["host:two.example"]);
	}, 60_000);

	test("with the project's network off, a command can't reach even a package registry, nobody is asked, and the agent hears why", async () => {
		const a = await start();
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-netb-off-")));
		writeFileSync(join(folder, "package.json"), "{}");
		const { project } = (await a.client.call("projects.add", { path: folder })) as { project: ProjectInfo };
		const off = (await a.client.call("projects.configure", { id: project.id, network: "off" })) as { project: ProjectInfo };
		expect(off.project.network).toBe("off");
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder });
		const sub = (await a.client.call("sessions.subscribe", { ref })).subscriptionId as string;

		await a.client.call("sessions.submit", { ref, input: { text: "$ curl -sS --max-time 15 -o /dev/null https://registry.npmjs.org/" } });
		const command = await stateWhere(a, sub, (st) => st.status === "waiting_approval" && st.prompts![0]!.tool === "bash");
		expect(command.prompts![0]!.sites).toBeUndefined();
		await a.client.call("sessions.respond", { ref, promptId: command.prompts![0]!.id, response: { decision: "allow" } });
		// No question about the site: straight to the end of the turn.
		const end = await stateWhere(a, sub, (st) => st.status === "idle" || (st.status === "waiting_approval" && st.prompts![0]!.tool === "network"));
		expect(end.status).toBe("idle");
		const snap: Snapshot = await a.client.call("sessions.open", { ref });
		const tool = snap.items.find((i) => i.kind === "tool" && i.tool === "bash") as { output?: string } | undefined;
		expect(tool?.output).toContain("couldn't reach registry.npmjs.org: the user turned this project's network off");

		// Trusting the project leaves it off.
		const trusted = (await a.client.call("projects.configure", { id: project.id, trust: true })) as { project: ProjectInfo };
		expect(trusted.project.network).toBe("off");
	}, 60_000);

	test("a session can't be put in Full access while its project is filtered, and doesn't start in it", async () => {
		const a = await start();
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "piopio-netb-fa-")));
		writeFileSync(join(folder, "package.json"), "{}");
		await a.client.call("projects.add", { path: folder });
		const { ref } = await a.client.call("sessions.create", { kind: "build", cwd: folder, approvalMode: "full_auto" });
		const snap: Snapshot = await a.client.call("sessions.open", { ref });
		expect(snap.state.approvalMode).toBe("auto_edit");
		await expect(a.client.call("sessions.configure", { ref, approvalMode: "full_auto" })).rejects.toMatchObject({ data: { code: "INVALID" } });
	}, 60_000);
});

