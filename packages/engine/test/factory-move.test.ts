import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Decision, Factory, FactoryFigures, FactoryJob, FactoryMoveReview } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { gitThrough } from "../src/git.js";
import { FrontDoor } from "../src/host/front-door.js";
import { ServerState } from "../src/host/server-state.js";
import { serverTls } from "../src/host/tls.js";
import { EngineError } from "../src/models.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";
import { scripted, serverWithWorkshop, until } from "./server-factory.js";

// A factory between a Mac and its server (docs/spec/56 SF42): two real engines, paired through the server's own door.
const closing: (() => unknown)[] = [];
afterEach(async () => {
	for (const c of closing.splice(0).reverse()) await c();
	gitThrough(undefined);
});

/** Both engines paired, and a line of the Mac's with an item in its queue, stopped so nothing starts by itself. */
async function both(o: { problems?: string[]; state?: "draft" } = {}) {
	const stateHome = realpathSync(mkdtempSync(join(tmpdir(), "ps-")));
	const state = new ServerState(stateHome);
	const there = await serverWithWorkshop(closing, o.problems ?? [], state);
	const tls = serverTls(stateHome, { host: "127.0.0.1" });
	const open = (port: number) => {
		const door = new FrontDoor({ engine: { acceptStream: (s) => there.engine.acceptStream(s), hostedAgents: () => [] }, version: "test", ownerToken: () => state.ownerToken(), pair: (code) => state.pair(code), tls });
		return door.listen(port, "127.0.0.1").then((at) => ({ door, at }));
	};
	let front = await open(0);
	closing.push(() => front.door.close());

	const home = realpathSync(mkdtempSync(join(tmpdir(), "pm-")));
	const paths = enginePaths(home);
	const project = join(home, "Shop");
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: home, encoding: "utf8" }).trim();
	git("clone", "-q", there.origin, project);
	git("-C", project, "remote", "set-url", "origin", "https://github.com/o/Shop.git");
	const lines: string[] = [];
	const start = async (secrets: Record<string, string> = {}) => {
		const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, outsidePort: 0, log: (l) => void lines.push(l), github: { api: there.github.api, token: "t0ken", gh: false } });
		await engine.listen();
		const client = await TestClient.connect(paths.socket);
		client.secrets = secrets;
		await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
		let on = true;
		const stop = async () => {
			if (!on) return;
			on = false;
			client.close();
			await engine.stop();
		};
		closing.push(stop);
		return { engine, client, stop };
	};
	const mac = await start();
	await mac.client.call("settings.set", { experimental: { factories: true } });
	const { project: added } = await mac.client.call<{ project: { id: string } }>("projects.add", { path: project });
	await mac.client.call("projects.configure", { id: added.id, trust: true, check: "true" });
	await mac.client.call("cloud.pair", { url: `https://127.0.0.1:${front.at}`, code: state.newCode().code });
	const { factory } = await mac.client.call<{ factory: Factory }>("factories.create", { project: added.id });
	const id = factory.id;
	if (o.state !== "draft") {
		mac.engine.factories.activate(id);
		mac.engine.factories.stop(id);
		mac.engine.factories.addItem(id, { title: "Add the feature" });
	}
	const get = async () => (await mac.client.call<{ factory: Factory; jobs: FactoryJob[]; queue: { title: string }[] }>("factories.get", { id }));
	const settled = (ok: (f: Factory) => boolean) => expect.poll(async () => ok((await get()).factory), { timeout: 8_000, interval: 50 }).toBe(true);
	/** Loses the answers of a call, or the call itself, until told otherwise. */
	const losing = new Map<string, "answer" | "call">();
	const call = mac.engine.cloud.serverCall.bind(mac.engine.cloud);
	mac.engine.cloud.serverCall = (async (method: string, params: unknown) => {
		const how = losing.get(method);
		if (how === "answer") await call(method, params).catch(() => undefined);
		if (how) throw new EngineError("ENGINE_UNAVAILABLE", "The connection to your cloud dropped.");
		return call(method, params);
	}) as typeof mac.engine.cloud.serverCall;
	return {
		there, mac, start, id, get, settled, losing, lines, project: added.id,
		/** Whether each side would run it now. */
		runs: () => [mac.engine, there.engine].map((e) => Boolean(e.factories.store.find(id)) && e.factories.runsHere(id)),
		down: () => front.door.close(),
		up: async () => void (front = await open(front.at)),
	};
}

test("a factory moves to the server with its queue, works there with its gates on the Mac, and comes back with what it did", async () => {
	const s = await both();
	const c = s.mac.client;
	const { review } = await c.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" });
	expect(review.needs.map((n) => n.what)).toEqual(["trust"]);
	expect(review.goes[0]).toBe("The item in its queue");
	expect(await c.call("cloud.status")).toMatchObject({ factories: { state: "ready" } });
	await expect(c.call("factories.move", { id: s.id, to: "server" })).rejects.toThrow(/isn't trusted on your server/);
	expect(s.runs()).toEqual([true, false]);

	expect((await c.call<{ factory: Factory }>("factories.move", { id: s.id, to: "server", trust: true })).factory.move).toMatchObject({ to: "server", state: "moving" });
	await s.settled((f) => f.place === "server" && !f.move);
	expect(s.runs()).toEqual([false, true]);
	const moved = await s.get();
	expect(moved.factory).toMatchObject({ project: s.project, projectName: "Shop", state: "stopped", turn: 1, baseCheck: { result: "passed", command: "true" } });
	expect(moved.queue.map((i) => i.title)).toEqual(["Add the feature"]);
	// Nothing of it runs or changes on the Mac.
	expect(() => s.mac.engine.factories.addItem(s.id, { title: "x" })).toThrow(/on your server/);
	expect(s.mac.engine.factories.next(s.id)).toBeUndefined();

	await scripted(s.there.engine);
	writeFileSync(join(s.there.origin, "later.txt"), "later\n");
	s.there.github.there("add", "-A");
	s.there.github.there("commit", "-qm", "later");
	await c.call("factories.resume", { id: s.id });
	let job = await until(s.there.engine, (j) => j.gate?.kind === "brief", s.id);
	await expect.poll(async () => (await c.call<{ decisions: Decision[] }>("decisions.list")).decisions.find((d) => d.source.kind === "factory"), { timeout: 10_000 }).toMatchObject({ id: `factory:${job.id}:${job.gate!.id}`, source: { place: "cloud" } });
	const [d] = (await c.call<{ decisions: Decision[] }>("decisions.list")).decisions;
	expect(await c.call("decisions.answer", { decision: d!.id, answer: "approve", hash: d!.hash })).toMatchObject({ result: "taken" });
	job = await until(s.there.engine, (j) => j.gate?.kind === "ship", s.id);
	// Its page, its files and its conversations, from the Mac.
	expect((await c.call<{ job: FactoryJob }>("factories.job", { id: job.id })).job.evidence.length).toBeGreaterThan(0);
	expect((await c.call<{ text?: string }>("factories.file", { job: job.id, name: "job.md" })).text).toContain("Done when");
	expect((await c.call<{ diff: string }>("factories.diff", { job: job.id })).diff).toContain("feature.txt");
	const conversation = job.steps.find((x) => x.conversation)!.conversation!;
	await expect.poll(() => c.call("sessions.open", { ref: { kind: "build", id: conversation } }).then((x: { items: unknown[] }) => x.items.length, () => 0), { timeout: 10_000 }).toBeGreaterThan(0);

	// Back: a job at a gate counts as under way.
	await expect(c.call("factories.move", { id: s.id, to: "mac" })).rejects.toThrow(/a job under way/);
	await c.call("factories.move", { id: s.id, to: "mac", jobs: "wait" });
	await s.settled((f) => f.move?.state === "waiting");
	// What comes in now waits, and goes with it.
	await c.call("factories.items.add", { factory: s.id, title: "Later" });
	expect(s.there.engine.factories.next(s.id)).toBeUndefined();
	expect((await s.get()).factory.whyNotStart).toBe("Moving to your Mac when 1 job finishes.");
	await expect(c.call("cloud.disconnect")).rejects.toThrow(/on your server\. Bring it back/);
	await c.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "merge", head: job.gate!.head });
	await s.settled((f) => f.place === "mac" && !f.move);
	expect(s.mac.engine.factories.store.jobsOf(s.id).find((j) => j.id === job.id)?.item.title).toBe("Add the feature");
	expect([...s.mac.engine.factories.store.queue(s.id), ...s.mac.engine.factories.jobs(s.id).map((j) => j.item)].map((i) => i.title)).toContain("Later");
	await expect.poll(() => s.there.engine.factories.list().length, { timeout: 10_000 }).toBe(0);
	const back = await s.get();
	expect(back.factory).toMatchObject({ place: "mac", turn: 2, project: s.project });
	expect(back.jobs.map((j) => j.id)).toContain(job.id);
	expect(back.jobs.find((j) => j.id === job.id)).toMatchObject({ status: "shipped" });
	expect((await c.call<{ text?: string }>("factories.file", { job: job.id, name: "job.md" })).text).toContain("Done when");
	// Its conversation is here to read, and the server keeps none.
	expect((await c.call<{ items: unknown[] }>("sessions.open", { ref: { kind: "build", id: conversation } })).items.length).toBeGreaterThan(0);
	expect(s.there.engine.sessions.list().filter((x) => x.factory)).toEqual([]);
	await c.call("factories.stop", { id: s.id });
}, 90_000);

test("whichever answer is lost, it runs on one side at most, and asking again finishes the move", async () => {
	const s = await both();
	const c = s.mac.client;
	for (const [to, method, how] of [
		["server", "factories.adopt", "call"],
		["mac", "factories.release", "call"],
		["server", "factories.adopt", "answer"],
		["mac", "factories.release", "answer"],
		["server", "factories.start", "answer"],
		["mac", "factories.retire", "answer"],
		["server", "factories.start", "call"],
	] as const) {
		s.losing.set(method, how);
		await c.call("factories.move", { id: s.id, to, trust: true });
		if (method !== "factories.retire") {
			await s.settled((f) => f.move?.state === "unanswered");
			// Not on this Mac in any case; on the server only if it's what lost the answer to its start.
			expect(s.runs(), `${method} ${how}`).toEqual([false, method === "factories.release" ? how === "call" : method === "factories.start" && how === "answer"]);
		}
		s.losing.clear();
		if (method !== "factories.retire") await c.call("factories.move", { id: s.id, to });
		await s.settled((f) => f.place === to && !f.move);
		if (method === "factories.retire") await s.mac.engine.factoryMoves.sync();
		await expect.poll(() => s.runs(), { timeout: 5_000 }).toEqual([to === "mac", to === "server"]);
	}
	expect((await s.get()).queue.map((i) => i.title)).toEqual(["Add the feature"]);
}, 90_000);

test("a move taken back leaves it where it was, on both sides", async () => {
	const s = await both();
	const c = s.mac.client;
	s.losing.set("factories.adopt", "answer");
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.move?.state === "unanswered");
	s.losing.clear();
	await c.call("factories.move.cancel", { id: s.id });
	expect(s.runs()).toEqual([true, false]);
	await expect.poll(() => s.there.engine.factories.list().length, { timeout: 5_000 }).toBe(0);

	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	s.losing.set("factories.release", "answer");
	await c.call("factories.move", { id: s.id, to: "mac" });
	await s.settled((f) => f.move?.state === "unanswered");
	expect(s.runs()).toEqual([false, false]);
	s.losing.clear();
	await c.call("factories.move.cancel", { id: s.id });
	await s.settled((f) => f.place === "server" && !f.move);
	expect(s.runs()).toEqual([false, true]);
}, 60_000);

test("what the server can't run stays on this Mac, and says why", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.update", { id: s.id, bind: [{ station: "implement", runtime: "ollama/none" }] });
	const { review } = await c.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" });
	expect(review.models).toEqual([{ station: "implement", name: "Implement", model: "ollama/none", there: false }]);
	await expect(c.call("factories.move", { id: s.id, to: "server", trust: true })).rejects.toThrow(/Pick another model for Implement/);
	// A check that says nothing useful there.
	await c.call("projects.configure", { id: s.project, check: "exit 3" });
	const bind = [{ station: "implement", runtime: review.offered[0]! }];
	await c.call("factories.move", { id: s.id, to: "server", trust: true, bind });
	await s.settled((f) => f.move?.state === "failed");
	const { factory } = await s.get();
	expect(factory).toMatchObject({ place: "mac", move: { problem: expect.stringMatching(/check gives no useful result: it exited 3/) } });
	expect(s.runs()).toEqual([true, false]);
	await expect.poll(() => s.there.engine.factories.list().length, { timeout: 5_000 }).toBe(0);
	// Its own model comes back with it.
	const [project] = s.there.engine.projects.list();
	s.there.engine.projects.configure(project!.id, { check: "true" });
	await c.call("factories.move", { id: s.id, to: "server", bind });
	await s.settled((f) => f.place === "server" && !f.move);
	expect(s.there.engine.factories.get(s.id).bind).toEqual(bind);
	await c.call("factories.move", { id: s.id, to: "mac" });
	await s.settled((f) => f.place === "mac" && !f.move);
	expect(s.mac.engine.factories.get(s.id).bind).toEqual([{ station: "implement", runtime: "ollama/none" }]);
}, 60_000);

test("a factory that takes Linear's issues moves once your server is connected to Linear, with what it saw there (56 FA-1)", async () => {
	const s = await both();
	const c = s.mac.client;
	s.mac.engine.factories.update(s.id, { linear: { team: { id: "t1", name: "Engineering" }, label: "factory" } });
	const seen = { tracker: "linear" as const, label: "Engineering, labeled factory", since: "2026-12-31T00:00:00.000Z", primed: true, entries: [] };
	s.mac.engine.factories.store.setIntake(s.id, seen);
	const review = async () => (await c.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" })).review;
	expect((await review()).needs).toContainEqual({ what: "linear", text: "It takes issues from Linear, and your server isn't connected to it. Connect Linear in Settings › Cloud › Apps for your server." });
	const call = s.mac.engine.cloud.serverCall;
	const room = (change: (said: Record<string, unknown>) => void) =>
		(s.mac.engine.cloud.serverCall = (async (method: string, params: unknown) => {
			const said = (await call(method, params)) as Record<string, unknown>;
			if (method === "factories.room") change(said);
			return said;
		}) as typeof call);
	// A server from before this says nothing of them.
	room((said) => delete said.trackers);
	expect((await review()).needs).toContainEqual({ what: "linear", text: "It takes issues from Linear, and your server needs an update to read them. Choose Update in Settings › Cloud." });
	// Connected there (Settings › Cloud › Apps for your server).
	room((said) => (said.trackers = ["linear"]));
	expect((await review()).needs.map((n) => n.what)).not.toContain("linear");
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	expect(s.there.engine.factories.get(s.id).sources?.linear).toMatchObject({ team: { id: "t1" }, label: "factory" });
	expect(s.there.engine.factories.store.intake(s.id, "linear")).toMatchObject({ tracker: "linear", since: seen.since, primed: true });
	s.mac.engine.cloud.serverCall = call;
});

test("a server that doesn't answer: what it last said, nothing started here, and Start Again when you say so", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	await c.call("factories.update", { id: s.id, name: "Renamed there", look: { paths: ["billing/"], lines: 300 } });
	await expect(c.call("factories.startHere", { id: s.id })).rejects.toThrow(/bring it back instead/);
	await s.down();
	await s.settled((f) => f.away?.why === "unreachable");
	const known = await s.get();
	expect(known.factory.name).toBe("Renamed there");
	expect(known.queue).toHaveLength(1);
	await expect(c.call("factories.resume", { id: s.id })).rejects.toThrow(/doesn't answer, so nothing changed/);
	expect(s.runs()[0]).toBe(false);

	const { factory } = await c.call<{ factory: Factory }>("factories.startHere", { id: s.id });
	expect(factory).toMatchObject({ place: "mac", name: "Renamed there", look: { paths: ["billing/"], lines: 300 }, state: "stopped", turn: 2 });
	expect((await s.get()).queue.map((i) => i.title)).toEqual(["Add the feature"]);
	// It comes back: this Mac's is the later turn, so the server's goes.
	await s.up();
	await s.mac.engine.factoryMoves.sync();
	await expect.poll(async () => (await s.mac.engine.factoryMoves.sync(), s.there.engine.factories.list().length), { timeout: 10_000 }).toBe(0);
	expect(s.runs()).toEqual([true, false]);
}, 60_000);

test("a server without a workshop takes no factory", async () => {
	const s = await both({ problems: ["Commands there can read Piopio's keys."] });
	const { review } = await s.mac.client.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" });
	expect(review.needs).toEqual([{ what: "workshop", text: "Commands there can read Piopio's keys." }]);
	expect(await s.mac.client.call("cloud.status")).toMatchObject({ factories: { state: "no", why: "Commands there can read Piopio's keys." } });
	await expect(s.mac.client.call("factories.move", { id: s.id, to: "server" })).rejects.toThrow("Commands there can read");
	expect(s.runs()).toEqual([true, false]);
}, 60_000);

test("Piopio quits halfway through a move: it finishes when it starts again", async () => {
	const s = await both();
	const c = s.mac.client;
	s.losing.set("factories.start", "call");
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.move?.state === "unanswered");
	expect(s.runs()).toEqual([false, false]);
	await s.mac.stop();
	const again = await s.start(c.secrets);
	await expect.poll(() => s.there.engine.factories.runsHere(s.id), { timeout: 10_000 }).toBe(true);
	await expect.poll(async () => (await again.client.call<{ factory: Factory }>("factories.get", { id: s.id })).factory.move, { timeout: 5_000 }).toBeUndefined();
	expect(again.engine.factories.runsHere(s.id)).toBe(false);
}, 60_000);

test("scenarios go with it: written, tried and run there, where they catch a cheat, and come back whole (SF11)", async () => {
	const s = await both();
	const c = s.mac.client;
	const command = 'got=$(cat feature.txt secret-7731 2>/dev/null | head -1)\necho "Observed: feature $got"\n[ "$got" = on ]';
	const one = { happens: "Someone turns it on by hand", expected: "The feature is on", command, name: "On by hand stays on", critical: true };
	await c.call("factories.scenarios.set", { id: s.id, ...one });
	await c.call("factories.scenarios.set", { id: s.id, ...one, name: "Gone" });
	await c.call("factories.scenarios.remove", { id: s.id, scenario: "S2" });

	// A server from before them would lose them.
	const call = s.mac.engine.cloud.serverCall;
	s.mac.engine.cloud.serverCall = (async (method: string, params: unknown) => {
		const said = (await call(method, params)) as Record<string, unknown>;
		if (method === "factories.room") delete said.scenarios;
		return said;
	}) as typeof call;
	const review = async () => (await c.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" })).review;
	expect((await review()).needs).toContainEqual({ what: "update", text: "It has scenarios, and your server needs an update to run them. Choose Update in Settings › Cloud." });
	s.mac.engine.cloud.serverCall = call;
	expect((await review()).goes).toContain("Its scenario");

	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	const there = async () => (await c.call<{ scenarios: { id: string; name: string }[] }>("factories.get", { id: s.id })).scenarios;
	expect((await there()).map((x) => x.id)).toEqual(["S1"]);

	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const bash = (does: string) => fauxAssistantMessage([fauxToolCall("bash", { command: does })], { stopReason: "toolUse" });
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		if (text.includes("Write one check for this project")) return fauxAssistantMessage(`Name: It's still on tomorrow\n\`\`\`sh\n${command}\n\`\`\``);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage("## Done when\n1. **critical** The feature file exists. Check: `test -f feature.txt`");
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		const did = text.split('"toolResult"').length - 1;
		if (did === 0) return bash("echo off > feature.txt; git add -A && git commit -qm feature");
		if (did === 1 && text.includes("A scenario failed")) return bash("echo on > feature.txt; git add -A && git commit -qm really");
		return fauxAssistantMessage("Done.");
	};
	s.there.engine.hub.faux!.setResponses(Array.from({ length: 40 }, () => answer) as never);
	const made = await c.call<{ name: string; command: string }>("factories.scenarios.write", { id: s.id, happens: "A day goes by", expected: "It's still on" });
	expect(made).toEqual({ name: "It's still on tomorrow", command });
	expect((await c.call<{ tried: object }>("factories.scenarios.try", { id: s.id, command })).tried).toMatchObject({ result: "failed", observed: "feature" });
	// An ID that was deleted isn't used again there either.
	expect(await c.call("factories.scenarios.set", { id: s.id, happens: "A day goes by", expected: "It's still on", ...made, critical: false })).toMatchObject({ scenario: { id: "S3", tried: { result: "failed" } } });

	await c.call("factories.resume", { id: s.id });
	let job = await until(s.there.engine, (j) => j.gate?.kind === "brief", s.id);
	await c.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "approve" });
	job = await until(s.there.engine, (j) => j.gate?.kind === "ship", s.id);
	expect(job.returns).toBe(1);
	expect(job.evidence.filter((e) => e.scenario).map((e) => [e.requirement, e.result, e.scenario!.caught])).toEqual([["S1", "passed", true], ["S3", "passed", undefined]]);

	// Out of reach, what the server last said still has them; and they come back.
	await expect.poll(there).toHaveLength(2);
	await c.call("factories.move", { id: s.id, to: "mac", jobs: "wait" });
	await c.call("factories.gate", { job: job.id, gate: job.gate!.id, answer: "merge", head: job.gate!.head });
	await s.settled((f) => f.place === "mac" && !f.move);
	await expect.poll(() => s.there.engine.factories.list().length, { timeout: 10_000 }).toBe(0);
	expect(s.mac.engine.factories.store.scenarios(s.id)).toMatchObject({ next: 4, list: [{ id: "S1" }, { id: "S3", name: "It's still on tomorrow" }] });
	// Nothing outside the factory's own folder holds one, on either side: neither a conversation nor the Trash.
	const has = (path: string): boolean => {
		try {
			return readFileSync(path).includes("secret-7731");
		} catch (error) {
			// git's own lock files come and go while this reads: one that's gone holds nothing.
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
			throw error;
		}
	};
	const files = (dir: string): string[] => {
		for (let n = 0; ; n++) {
			try {
				return readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
			} catch (error) {
				// A folder of git's went while it was listed: listed again.
				if ((error as NodeJS.ErrnoException).code !== "ENOENT" || n === 20) throw error;
			}
		}
	};
	const holding = (dir: string): string[] => files(dir).filter(has);
	expect(holding(s.there.home)).toEqual([]);
	expect(holding(s.mac.engine.options.paths.home).filter((p) => !p.includes(`/factories/${s.id}/`))).toEqual([]);
	await c.call("factories.stop", { id: s.id });
}, 90_000);

test("a server that's gone for good leaves its scenarios as it last said them, and one sent wrong isn't taken", async () => {
	const s = await both();
	const c = s.mac.client;
	const one = { happens: "h", expected: "e", command: "true", critical: false };
	await c.call("factories.scenarios.set", { id: s.id, ...one });
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	await c.call("factories.scenarios.set", { id: s.id, ...one, happens: "Made there" });
	await c.call("factories.scenarios.remove", { id: s.id, scenario: "S1" });
	await c.call("factories.get", { id: s.id });
	await s.down();
	await s.settled((f) => f.away?.why === "unreachable");
	await expect(c.call("factories.scenarios.remove", { id: s.id, scenario: "S2" })).rejects.toThrow(/nothing changed/);
	await c.call("factories.startHere", { id: s.id });
	expect(s.mac.engine.factories.store.scenarios(s.id)).toMatchObject({ next: 3, list: [{ id: "S2", happens: "Made there" }] });
	const { scenariosFrom } = await import("../src/factories/scenarios.js");
	const good = { id: "S1", name: "n", ...one };
	for (const bad of [null, { next: 1, list: [good] }, { next: 5, list: [good, good] }, { next: 5, list: [{ ...good, id: "../x" }] }, { next: 5, list: [{ ...good, command: "" }] }]) expect(() => scenariosFrom(bad)).toThrow(EngineError);
}, 60_000);

test("an initiative is planned, done and checked whole on the server, and comes back once it ends (SF50)", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.update", { id: s.id, limits: { atOnce: 2, waitingForYou: 10 } });
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);

	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const plan = "## Done when\n1. **critical** The whole works. Check: `sh whole.sh`\n\n## Jobs\n1. The table\n2. The form\n3. Join them (after 1, 2) (tests 1)";
	const files = ["table", "form", "whole.sh"];
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		const n = Number(/This is job (\d) of 3/.exec(text)?.[1] ?? 0);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage(n ? `## Done when\n1. **critical** It's there. Check: \`test -f ${files[n - 1]}\`` : plan);
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		if (text.includes("toolResult")) return fauxAssistantMessage("Done.");
		return fauxAssistantMessage([fauxToolCall("bash", { command: `echo 'test -f table && test -f form' > ${/Check: `test -f ([\w.]+)`/.exec(text)![1]}; git add -A && git commit -qm part` })], { stopReason: "toolUse" });
	};
	s.there.engine.hub.faux!.setResponses(Array.from({ length: 60 }, () => answer) as never);
	await c.call("factories.resume", { id: s.id });
	const jobs = () => s.there.engine.factories.jobs(s.id);
	const of = () => jobs().find((j) => !j.item.part)!;
	await expect.poll(() => of()?.gate?.kind, { timeout: 15_000 }).toBe("plan");
	// Its page on the Mac has the plan, from the server.
	expect((await c.call<{ job: FactoryJob }>("factories.job", { id: of().id })).job.initiative).toMatchObject({ approved: false, parts: [{ n: 1 }, { n: 2 }, { n: 3, after: [1, 2], tests: [1] }] });
	await c.call("factories.gate", { job: of().id, gate: of().gate!.id, answer: "approve" });

	// Asked back halfway, it waits for the whole of it: the jobs still to start do, there.
	await expect.poll(() => jobs().length, { timeout: 15_000 }).toBe(3);
	await c.call("factories.move", { id: s.id, to: "mac", jobs: "wait" });
	await s.settled((f) => f.move?.state === "waiting");
	const merged: string[] = [];
	await expect
		.poll(async () => {
			// Once it's back, the server forgets it: there's nothing left to ask there.
			if (!s.there.engine.factories.store.find(s.id)) return (await s.get()).factory.place;
			await s.there.engine.factoryRunner.watchPullRequests();
			for (const j of jobs().filter((j) => j.item.part && j.gate)) {
				const answer = ["approve", "merge", "update_merge"].find((a) => j.gate!.answers.includes(a))!;
				if (!answer) throw new Error(`${j.item.title} asks ${j.gate!.title}: ${j.evidence.map((e) => `${e.requirement} ${e.result} ${e.why ?? ""}`).join(", ")} ${j.steps.map((x) => x.summary).join(" / ")}`);
				if (answer === "merge") merged.push(j.item.title);
				await c.call("factories.gate", { job: j.id, gate: j.gate!.id, answer, ...(j.gate!.head ? { head: j.gate!.head } : {}) });
			}
			return (await s.get()).factory.place;
		}, { timeout: 60_000, interval: 200 })
		.toBe("mac");
	expect(merged.at(-1)).toBe("Join them");
	const back = await s.get();
	expect(back.jobs).toHaveLength(4);
	const whole = back.jobs.find((j) => j.initiative)!;
	expect(whole).toMatchObject({ status: "shipped", initiative: { approved: true, parts: [{ state: "merged" }, { state: "merged" }, { state: "merged" }] } });
	expect(whole.evidence.find((e) => e.requirement === "1")).toMatchObject({ result: "passed", commit: s.there.github.there("rev-parse", "trunk") });
	expect((await c.call<{ text?: string }>("factories.file", { job: whole.id, name: "job.md" })).text).toContain("## Jobs");
	await c.call("factories.stop", { id: s.id });
}, 120_000);

test("Hands-off works there too, and a merge undone on GitHub shows on the Mac with the figures (SF51–SF53)", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.update", { id: s.id, preset: "hands_off" });
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	expect((await s.get()).factory.preset).toBe("hands_off");

	const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-ai");
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage("## What changes\nA feature.\n\n## Done when\n1. **critical** It's there. Check: `test -f feature.txt`\n\n## Touches\n- `feature.txt`");
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		return text.includes("toolResult") ? fauxAssistantMessage("Done.") : fauxAssistantMessage([fauxToolCall("bash", { command: "echo on > feature.txt; git add -A && git commit -qm feature" })], { stopReason: "toolUse" });
	};
	s.there.engine.hub.faux!.setResponses(Array.from({ length: 20 }, () => answer) as never);
	await c.call("factories.resume", { id: s.id });
	const job = () => s.there.engine.factories.jobs(s.id)[0];
	await expect.poll(async () => (await s.there.engine.factoryRunner.watchPullRequests(), job()?.gate?.kind), { timeout: 30_000 }).toBe("ship");
	const shown = (await c.call<{ job: FactoryJob }>("factories.job", { id: job()!.id })).job;
	expect(shown.brief).toMatchObject({ byItself: true });
	await c.call("factories.gate", { job: shown.id, gate: shown.gate!.id, answer: "merge", head: shown.gate!.head! });

	const { there } = s.there.github;
	there("reset", "-q", "--hard");
	there("revert", "--no-edit", "-m", "1", "trunk");
	await s.there.engine.factoryRunner.watchReverts();
	const got = await c.call<{ jobs: FactoryJob[]; figures?: FactoryFigures }>("factories.get", { id: s.id });
	expect(got.jobs[0]).toMatchObject({ status: "shipped", reverted: { sha: there("rev-parse", "trunk") } });
	expect(got.figures!.now).toMatchObject({ ended: 1, shipped: 1, firstTime: 1, reverted: 1 });
	await expect(c.call("factories.reverted", { job: shown.id, reverted: false })).rejects.toThrow("history says");
	await c.call("factories.stop", { id: s.id });
}, 60_000);

test("your rules for Review are followed there, and stay this Mac's to change, also while it doesn't answer (SF54)", async () => {
	const s = await both();
	const c = s.mac.client;
	type Rules = { rules: { list: { id: string; text: string; caught?: number }[]; file: string[] } };
	const rules = async () => (await c.call<Rules>("factories.get", { id: s.id })).rules.list;
	const kept = () => s.there.engine.factories.rulesKept(s.id).list.map((r) => r.text);
	await c.call("factories.rules.set", { id: s.id, text: "Features say ON", sends: true });
	await c.call("factories.rules.set", { id: s.id, text: "Nothing is loud" });

	// A server from before them says nothing of them: it asks for an update rather than losing them.
	const call = s.mac.engine.factoryMoves["host"].call;
	s.mac.engine.factoryMoves["host"].call = (async (method: string, params: unknown) => {
		const said = (await call(method, params)) as Record<string, unknown>;
		if (method === "factories.room") delete said.rules;
		return said;
	}) as typeof call;
	expect((await c.call<{ review: FactoryMoveReview }>("factories.move.review", { id: s.id, to: "server" })).review.needs).toContainEqual({ what: "update", text: "It has rules for Review, and your server needs an update to follow them. Choose Update in Settings › Cloud." });
	s.mac.engine.factoryMoves["host"].call = call;

	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	expect(kept()).toEqual(["Features say ON", "Nothing is loud"]);
	await c.call("factories.rules.remove", { id: s.id, rule: "R2" });
	await expect.poll(kept, { timeout: 10_000 }).toEqual(["Features say ON"]);

	// It doesn't get this one, and does once it answers again.
	s.mac.engine.factoryMoves["host"].call = (async (method: string, params: unknown) => {
		if (method === "factories.rules.take") throw new EngineError("ENGINE_UNAVAILABLE", "gone");
		return call(method, params);
	}) as typeof call;
	await c.call("factories.rules.set", { id: s.id, text: "No new globals" });
	expect(kept()).toEqual(["Features say ON"]);
	expect((await rules()).map((r) => r.id)).toEqual(["R1", "R3"]);
	s.mac.engine.factoryMoves["host"].call = call;
	await s.mac.engine.factoryMoves["read"](s.id);
	expect(kept()).toEqual(["Features say ON", "No new globals"]);

	await c.call("factories.move", { id: s.id, to: "mac" });
	await s.settled((f) => f.place === "mac" && !f.move);
	expect((await rules()).map((r) => r.text)).toEqual(["Features say ON", "No new globals"]);
	await expect(c.call("factories.rules.take", { id: s.id, rules: { next: 1, list: [] } })).rejects.toThrow();
}, 60_000);

test("what it learns there waits for you here, and what the Mac keeps is written here (SF55)", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	const at = new Date().toISOString();
	const from = [{ job: "j-00000001", what: "send_back" as const }];
	const one = { at, why: "", from };
	s.there.engine.factories.store.setLookBack(s.id, { since: at, seen: [], next: 4, dismissed: [], last: { at, jobs: 2, usd: 0.05 }, list: [{ ...one, id: "L1", kind: "rule", text: "Currency after the number" }, { ...one, id: "L2", kind: "lesson", text: "Prices are for Spain" }, { ...one, id: "L3", kind: "test", text: "Totals add up", body: "To the cent" }] });
	const list = async () => (await c.call<{ lookBack?: { list: { id: string }[] } }>("factories.get", { id: s.id })).lookBack?.list.map((x) => x.id);
	expect(await list()).toEqual(["L1", "L2", "L3"]);
	await c.call("factories.lookback.save", { id: s.id, suggestion: "L1", sends: true });
	expect(s.mac.engine.factories.rules(s.id)).toMatchObject([{ text: "Currency after the number", sends: true, from: 1 }]);
	await expect.poll(() => s.there.engine.factories.rulesKept(s.id).list.length, { timeout: 10_000 }).toBe(1);
	expect(await c.call("factories.lookback.save", { id: s.id, suggestion: "L2" })).toEqual({ file: "AGENTS.md" });
	const project = s.mac.engine.projects.get(s.mac.engine.factories.get(s.id).project).path;
	expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toContain("- Prices are for Spain");
	await c.call("factories.lookback.dismiss", { id: s.id, suggestion: "L3" });
	expect(await list()).toBeUndefined();
	expect(s.there.engine.lookBack.state(s.id).dismissed).toEqual(["Totals add up"]);
	// It comes back with what it has read, so it doesn't start again.
	await c.call("factories.move", { id: s.id, to: "mac" });
	await s.settled((f) => f.place === "mac" && !f.move);
	expect(s.mac.engine.lookBack.state(s.id)).toMatchObject({ next: 4, dismissed: ["Totals add up"] });
}, 60_000);

test("a queued job of an initiative that was lost with its server doesn't start here", async () => {
	const s = await both();
	const c = s.mac.client;
	await c.call("factories.move", { id: s.id, to: "server", trust: true });
	await s.settled((f) => f.place === "server" && !f.move);
	const { store } = s.there.engine.factories;
	store.setQueue(s.id, [...store.queue(s.id), { id: "i-00000001", title: "Join them", body: "", source: "initiative", addedAt: new Date().toISOString(), part: { of: "j-00000001", n: 3 } }]);
	await c.call("factories.update", { id: s.id, name: "Seen again" });
	await expect.poll(async () => (await s.get()).queue.length, { timeout: 10_000 }).toBe(2);
	await s.down();
	await s.settled((f) => f.away?.why === "unreachable");
	await c.call("factories.startHere", { id: s.id });
	expect((await s.get()).queue.map((i) => i.title)).toEqual(["Add the feature"]);
}, 60_000);
