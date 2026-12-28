import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { GitHub } from "../src/github.js";

// A factory's Merge (docs/spec/56 SF12): a draft is marked ready through GraphQL (REST can't), and the merge names
// the verified commit, so GitHub refuses if the branch moved; the method is one the repository allows.

const servers: Server[] = [];
afterEach(() => {
	for (const s of servers.splice(0)) s.close();
});

async function api(handle: (method: string, path: string, body: Record<string, unknown>) => { status?: number; json: unknown }) {
	const seen: { method: string; path: string; body: Record<string, unknown> }[] = [];
	const server = createServer((req, res) => {
		let text = "";
		req.on("data", (d: Buffer) => (text += d.toString("utf8")));
		req.on("end", () => {
			const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
			seen.push({ method: req.method!, path: req.url!, body });
			const out = handle(req.method!, req.url!, body);
			res.writeHead(out.status ?? 200, { "Content-Type": "application/json" });
			res.end(JSON.stringify(out.json));
		});
	});
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const secrets = { get: async () => null, set: async () => {}, delete: async () => {} };
	const github = new GitHub(secrets, { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "t0ken", gh: false });
	return { github, seen };
}

test("a draft is marked ready through GraphQL with its node id; one that isn't a draft is left alone", async () => {
	let draft = true;
	const { github, seen } = await api((method, path) => {
		if (method === "GET" && path === "/repos/o/shop/pulls/4") return { json: { node_id: "PR_node4", draft } };
		if (method === "POST" && path === "/graphql") return { json: { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } } };
		return { status: 404, json: { message: "Not Found" } };
	});
	await github.markReady("o/shop", 4);
	expect(seen.at(-1)).toMatchObject({ method: "POST", path: "/graphql", body: { variables: { id: "PR_node4" } } });
	expect(String(seen.at(-1)!.body.query)).toContain("markPullRequestReadyForReview");
	draft = false;
	const before = seen.length;
	await github.markReady("o/shop", 4);
	expect(seen.slice(before).map((s) => s.method)).toEqual(["GET"]);
});

test("GraphQL errors come back as a refusal, not a success", async () => {
	const { github } = await api((method) => (method === "GET" ? { json: { node_id: "n", draft: true } } : { json: { errors: [{ message: "Resource not accessible by integration" }] } }));
	await expect(github.markReady("o/shop", 4)).rejects.toThrow(/didn't mark #4 ready: Resource not accessible/);
});

test("the merge names the commit and a method the repository allows; a moved head is refused", async () => {
	const { github, seen } = await api((method, path, body) => {
		if (path === "/repos/o/shop") return { json: { allow_squash_merge: false, allow_merge_commit: true, allow_rebase_merge: true } };
		if (method === "PUT" && path === "/repos/o/shop/pulls/4/merge") {
			if (body.sha !== "abc123") return { status: 409, json: { message: "Head branch was modified. Review and try the merge again." } };
			return { json: { merged: true, sha: "m3rg3", message: "Pull Request successfully merged" } };
		}
		return { status: 404, json: { message: "Not Found" } };
	});
	expect(await github.mergeMethods("o/shop")).toEqual(["merge", "rebase"]);
	expect(await github.mergePullRequest("o/shop", 4, { sha: "abc123", method: "merge" })).toEqual({ sha: "m3rg3" });
	expect(seen.at(-1)!.body).toEqual({ sha: "abc123", merge_method: "merge" });
	await expect(github.mergePullRequest("o/shop", 4, { sha: "old", method: "merge" })).rejects.toThrow(/409: Head branch was modified/);
});

test("a question is posted as a comment, and found again on any page by its marker (56 SF6, SF14)", async () => {
	const filler = Array.from({ length: 100 }, (_, i) => ({ user: { login: "ana" }, body: `c${i}`, created_at: "2026-12-20T10:00:00Z" }));
	const { github, seen } = await api((method, path) => {
		if (method === "POST") return { status: 201, json: { id: 1 } };
		if (path === "/repos/o/shop/issues/7/comments?per_page=100") return { json: filler };
		if (path === "/repos/o/shop/issues/7/comments?per_page=100&page=2") return { json: [{ user: { login: "me" }, body: "Which?\n\n<!-- piopio:j:op -->", created_at: "2026-12-20T11:00:00Z" }] };
		return { status: 502, json: { message: "Bad Gateway" } };
	});
	await github.comment("o/shop", 7, "Which?");
	expect(seen[0]).toMatchObject({ method: "POST", path: "/repos/o/shop/issues/7/comments", body: { body: "Which?" } });
	expect(await github.commentThere("o/shop", 7, "piopio:j:op")).toBe(true);
	expect(await github.commentThere("o/shop", 7, "piopio:j:other")).toBe(false);
	// Unreadable isn't "not there": posting again would ask twice.
	await expect(github.commentThere("o/shop", 8, "x")).rejects.toThrow();
});

test("the checks a branch requires come from its protection and from the rules, and a plan without rules has none (56 SF56)", async () => {
	let rules: { status?: number; json: unknown } = { json: [{ type: "deletion" }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "lint" }, { context: "test" }] } }] };
	let level = "non_admins";
	const { github, seen } = await api((_method, path) => {
		if (path === "/repos/o/shop/branches/release%2F1") return { json: { protected: true, protection: { enabled: true, required_status_checks: { enforcement_level: level, contexts: ["test"], checks: [{ context: "test", app_id: null }] } } } };
		if (path.startsWith("/repos/o/shop/rules/branches/release%2F1")) return rules;
		return { status: 404, json: { message: "Not Found" } };
	});
	expect(await github.requiredChecks("o/shop", "release/1")).toEqual(["test", "lint"]);
	expect(seen.every((s) => s.method === "GET")).toBe(true);
	rules = { status: 403, json: { message: "Upgrade to GitHub Pro or make this repository public to enable this feature." } };
	expect(await github.requiredChecks("o/shop", "release/1")).toEqual(["test"]);
	level = "off";
	expect(await github.requiredChecks("o/shop", "release/1")).toEqual([]);
	// One that can't be read now isn't one that requires nothing.
	rules = { status: 502, json: { message: "Bad gateway" } };
	await expect(github.requiredChecks("o/shop", "release/1")).rejects.toThrow("502");
	rules = { status: 403, json: { message: "API rate limit exceeded" } };
	await expect(github.requiredChecks("o/shop", "release/1")).rejects.toThrow("rate limit");
});

test("whether a pull request still needs someone's review", async () => {
	let decision: string | null = null;
	const { github } = await api(() => ({ json: { data: { repository: { pullRequest: { reviewDecision: decision } } } } }));
	expect(await github.needsReview("o/shop", 4)).toBe(false);
	decision = "APPROVED";
	expect(await github.needsReview("o/shop", 4)).toBe(false);
	for (decision of ["REVIEW_REQUIRED", "CHANGES_REQUESTED"]) expect(await github.needsReview("o/shop", 4)).toBe(true);
	const gone = await api(() => ({ json: { data: { repository: null }, errors: [{ message: "Could not resolve" }] } }));
	await expect(gone.github.needsReview("o/shop", 4)).rejects.toThrow("Could not resolve");
});
