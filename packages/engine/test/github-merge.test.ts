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
