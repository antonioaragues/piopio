import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { Job } from "../src/factories/model.js";
import { FileSecretStore } from "../src/host/secret-store.js";
import type { ServerState } from "../src/host/server-state.js";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { Workshop } from "../src/workshop/client.js";
import { WorkshopProjects } from "../src/workshop/projects.js";
import { WorkshopService } from "../src/workshop/service.js";
import { TestClient } from "./client.js";

// A factory's job on a server whose projects are in its workshop (docs/spec/56 §17), from the issue to the merge:
// GitHub is a stand-in and the models are scripted; git, the worktrees and the commands are real.

/** The repository at `origin`, and GitHub's API over it, with one issue. */
export async function githubAt(origin: string) {
	mkdirSync(origin, { recursive: true });
	const there = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: origin, encoding: "utf8" }).trim();
	there("init", "-q", "-b", "trunk");
	writeFileSync(join(origin, "package.json"), '{"scripts":{"check":"true"}}\n');
	there("add", "-A");
	there("commit", "-qm", "first");
	const prs: { head: string; base: string; draft: boolean; merged: boolean }[] = [];
	const issue = { number: 1, title: "Add the feature", body: "", user: { login: "ana" }, author_association: "MEMBER", html_url: "https://github.com/o/Shop/issues/1", labels: [{ name: "bug" }], comments: 0, updated_at: "2026-12-20T10:00:00Z" };
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", () => {
			const send = (json: unknown, status = 200) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(json));
			const url = new URL(req.url!, "http://x");
			const at = `${req.method} ${url.pathname.replace("/repos/o/Shop", "")}`;
			const pr = (n: number) => {
				const p = prs[n - 1]!;
				return { number: n, title: "t", body: "", node_id: `n${n}`, head: { ref: p.head, sha: there("rev-parse", p.head) }, base: { ref: p.base }, html_url: `https://github.com/o/Shop/pull/${n}`, state: p.merged ? "closed" : "open", merged: p.merged, draft: p.draft, user: { login: "piopio" } };
			};
			if (at === "GET /issues") return send(url.searchParams.get("page") === "1" || !url.searchParams.has("page") ? [issue] : []);
			if (at === "GET /issues/1") return send(issue);
			if (at === "GET /pulls") return send(prs.map((_, i) => pr(i + 1)).filter((p) => !url.searchParams.has("head") || url.searchParams.get("head") === `o:${p.head.ref}`));
			if (at === "POST /pulls") {
				const o = JSON.parse(body) as { head: string; base: string; draft: boolean };
				prs.push({ head: o.head, base: o.base, draft: o.draft, merged: false });
				return send(pr(prs.length));
			}
			const [, n, merging] = /^(?:GET|PUT) \/pulls\/(\d+)(\/merge)?$/.exec(at) ?? [];
			if (n && !merging && req.method === "GET") return send(pr(Number(n)));
			if (n && merging && req.method === "PUT") {
				const p = prs[Number(n) - 1]!;
				if ((JSON.parse(body) as { sha: string }).sha !== there("rev-parse", p.head)) return send({ message: "Head branch was modified" }, 409);
				there("merge", "-q", "--no-ff", "-m", `Merge ${n}`, p.head);
				p.merged = true;
				return send({ merged: true, sha: there("rev-parse", "trunk") });
			}
			if (url.pathname === "/graphql") {
				prs[Number(/"n(\d+)"/.exec(body)![1]) - 1]!.draft = false;
				return send({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } });
			}
			if (at === "GET ") return send({});
			if (at.endsWith("/check-runs")) return send({ check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "success" }] });
			if (at.endsWith("/status")) return send({ statuses: [] });
			send(at.startsWith("GET") ? [] : { message: `Not here: ${at}` }, at.startsWith("GET") ? 200 : 404);
		});
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	return { there, prs, api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

/** What Implement does: its feature, and `tries`, whose output ends up in out.log on the branch. */
const work = (tries: string) => `echo on > feature.txt; { ${tries}; } > out.log 2>&1; git add -A && git commit -qm feature`;

/** The models' answers, station by station. */
export async function scripted(engine: Engine, tries = "true") {
	const answer = (context: unknown) => {
		const text = JSON.stringify(context);
		if (text.includes("Write the brief for this item")) return fauxAssistantMessage("## Done when\n1. **critical** The feature file exists. Check: `test -f feature.txt`\n2. What came later is still there (**keeps working**). Check: `test -f later.txt`");
		if (text.includes("Review the job's diff")) return fauxAssistantMessage("Nothing blocking.\nVerdict: ship");
		if (text.includes("Make the change the approved brief")) return text.includes("toolResult") ? fauxAssistantMessage("Done.") : fauxAssistantMessage([fauxToolCall("bash", { command: work(tries) })], { stopReason: "toolUse" });
		return fauxAssistantMessage("It's clear.\nVerdict: accept");
	};
	engine.hub.faux!.setResponses(Array.from({ length: 40 }, () => answer) as never);
}

export async function until(engine: Engine, ok: (job: Job) => boolean, factory?: string): Promise<Job> {
	let job: Job | undefined;
	for (let i = 0; i < 300; i++) {
		job = engine.factories.list().filter((f) => !factory || f.id === factory).flatMap((f) => [...engine.factories.jobs(f.id), ...engine.factories.trials(f.id)]).at(-1);
		if (job && ok(job)) return job;
		if (job && ["failed", "paused"].includes(job.status)) break;
		if (job?.status === "waiting_ci") await engine.factoryRunner.watchPullRequests();
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`stuck: ${JSON.stringify(job, null, 1)}`);
}

/** The project cloned into the workshop, trusted, and a draft on it that takes issues labeled bug. */
export async function factoryOn(client: TestClient): Promise<{ id: string; repo: string }> {
	await client.call("sessions.startFromRepo", { repo: "o/Shop", title: "First" });
	const [project] = ((await client.call("projects.list", {})) as { projects: { id: string; path: string }[] }).projects;
	await client.call("projects.configure", { id: project!.id, trust: true });
	const { factory } = (await client.call("factories.create", { project: project!.id })) as { factory: { id: string } };
	await client.call("factories.update", { id: factory.id, github: { label: "bug" } });
	return { id: factory.id, repo: project!.path };
}

/** A server's engine and its workshop, both on this machine; `problems`: what the check of its walls found, or no workshop at all. */
export async function serverWithWorkshop(closing: (() => unknown)[], problems?: string[], state?: ServerState) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pf-")));
	const work = realpathSync(mkdtempSync(join(tmpdir(), "pw-")));
	const at = { exec: join(work, "e.sock"), proxy: join(work, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	const origin = join(home, "origin");
	const github = await githubAt(origin);
	closing.push(() => workshop.close(), () => service.close(), () => github.close());
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), hooksPort: 0, log: () => {}, github: { api: github.api, token: "t0ken", gh: false }, host: { secrets: new FileSecretStore(home), ownerToken: () => state?.ownerToken() } });
	const asked: string[] = [];
	const projects = new WorkshopProjects(workshop, { work, mirrors: join(home, "mirrors"), git: async (cwd, args) => (asked.push(args.join(" ")), execFileSync("git", ["-c", `url.${origin}.insteadOf=https://github.com/o/Shop.git`, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) });
	if (problems) engine.useWorkshop(projects, problems);
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	closing.push(() => engine.stop(), () => client.close());
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	return { engine, client, home, github, origin, projects, asked };
}
