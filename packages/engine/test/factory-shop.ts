import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { enginePaths } from "../src/paths.js";
import { Engine } from "../src/server.js";
import { TestClient } from "./client.js";

// A real engine with a project and a local stand-in for GitHub's API that counts what's asked of it, for the factory
// tests that need more than the runner: drafts (factory-drafts) and a trial's confinement (factory-trial-confined).

type Raw = { number: number; title: string; body?: string; association?: string; login?: string; label?: string };
export const open: { engine: Engine; client: TestClient }[] = [];
const servers: Server[] = [];
afterEach(async () => {
	for (const o of open.splice(0)) {
		o.client.close();
		await o.engine.stop();
	}
	for (const s of servers.splice(0)) s.close();
});

export async function github() {
	const state = { issues: [] as Raw[], prs: [] as { number: number; title: string; body: string; head: string }[], status: 200, broken: new Set<number>(), asked: [] as string[] };
	const server = createServer((req, res) => {
		const url = new URL(req.url!, "http://x");
		state.asked.push(`${req.method} ${url.pathname}${url.searchParams.get("page") ? ` ${url.searchParams.get("page")}` : ""}`);
		const send = (status: number, json: unknown) => {
			res.writeHead(status, { "Content-Type": "application/json" });
			res.end(JSON.stringify(json));
		};
		if (state.status !== 200) return send(state.status, { message: "Bad credentials" });
		const page = Number(url.searchParams.get("page") ?? 1);
		const slice = <T>(all: T[]) => all.slice((page - 1) * 100, page * 100);
		const raw = (i: Raw) => ({ number: i.number, title: i.title, body: i.body ?? "", user: { login: i.login ?? "ana" }, author_association: i.association ?? "MEMBER", html_url: `https://github.com/o/shop/issues/${i.number}`, labels: [{ name: i.label ?? "bug" }], comments: 0, updated_at: "2026-12-20T10:00:00Z" });
		if (url.pathname === "/repos/o/shop/issues") return send(200, slice(state.issues.filter((i) => (i.label ?? "bug") === url.searchParams.get("labels"))).map(raw));
		if (url.pathname === "/repos/o/shop/pulls") return send(200, slice(state.prs).map((p) => ({ number: p.number, title: p.title, body: p.body, head: { ref: p.head, sha: "a" }, base: { ref: "main" }, html_url: "", state: "open" })));
		const one = /^\/repos\/o\/shop\/issues\/(\d+)(\/comments)?$/.exec(url.pathname);
		const found = one && state.issues.find((i) => i.number === Number(one[1]));
		if (one && found && !state.broken.has(found.number)) return send(200, one[2] ? [] : raw(found));
		return send(404, { message: "Not Found" });
	});
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	return { state, api: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

export async function engineAt(home: string, api: string) {
	const paths = enginePaths(home);
	const engine = new Engine({ paths, faux: true, piSessionDir: join(home, "pi-sessions"), piAgentDir: join(home, "pi-agent"), trashDir: join(home, "trash"), agentsDir: join(home, "Agents"), teamsDir: join(home, "Teams"), hooksPort: 0, log: () => {}, github: { api, token: "t0ken", gh: false } });
	await engine.listen();
	const client = await TestClient.connect(paths.socket);
	open.push({ engine, client });
	await client.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: [] });
	await client.call("settings.set", { experimental: { factories: true } });
	return { engine, client };
}

/** A project called shop, whose origin says GitHub, but whose pushes go to `<home>/nowhere`, which isn't there unless a test makes it. */
export async function shop(o: { origin?: string; trust?: boolean } = {}) {
	const home = mkdtempSync(join(tmpdir(), "piopio-drafts-"));
	const gh = await github();
	const { engine, client } = await engineAt(home, gh.api);
	const repo = join(home, "shop");
	mkdirSync(repo);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: repo });
	git("init", "-q", "-b", "main");
	writeFileSync(join(repo, "README.md"), "shop\n");
	git("add", "-A");
	git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first");
	git("remote", "add", "origin", o.origin ?? "https://github.com/o/shop.git");
	git("config", `url.${join(home, "nowhere")}/.insteadOf`, "https://github.com/");
	const { project } = (await client.call("projects.add", { path: repo })) as { project: { id: string } };
	await client.call("projects.configure", { id: project.id, check: "", ...(o.trust === false ? {} : { trust: true }) });
	return { home, engine, client, repo, project: project.id, github: gh.state, api: gh.api };
}
export type Shop = Awaited<ReturnType<typeof shop>>;

export async function draft(s: Shop, label: string | undefined = "bug") {
	const { factory } = (await s.client.call("factories.create", { project: s.project })) as { factory: { id: string; state: string } };
	if (label) await s.client.call("factories.update", { id: factory.id, github: { label } });
	return factory.id;
}
