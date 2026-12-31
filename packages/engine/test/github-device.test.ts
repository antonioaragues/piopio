import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ProviderAuthEvent } from "@piopio/protocol";
import { afterEach, expect, test } from "vitest";
import { GITHUB_CLIENT_ID, GitHub, SECRET_GITHUB } from "../src/github.js";

// Signing in with GitHub by device code (docs/spec/05-build G4) against a fake github.com and API.

const servers: Server[] = [];
afterEach(() => {
	for (const s of servers.splice(0)) s.close();
});

/** A fake GitHub: `answers` are what the token endpoint says, one per poll; the last one repeats. */
async function fakeGitHub(answers: Record<string, unknown>[]) {
	const asked: { path: string; form: URLSearchParams }[] = [];
	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (d) => (raw += d));
		req.on("end", () => {
			const send = (body: unknown, code = 200) => (res.writeHead(code, { "Content-Type": "application/json" }), res.end(JSON.stringify(body)));
			const form = new URLSearchParams(raw);
			asked.push({ path: req.url ?? "", form });
			if (req.url === "/login/device/code") return send({ device_code: "dev-1", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 });
			if (req.url === "/login/oauth/access_token") {
				const polls = asked.filter((a) => a.path === "/login/oauth/access_token").length;
				return send(answers[Math.min(polls, answers.length) - 1]);
			}
			if (req.url === "/user") return req.headers.authorization === "Bearer gho_new" ? send({ login: "octo" }) : send({ message: "Bad credentials" }, 401);
			send({ message: "Not Found" }, 404);
		});
	});
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return { url, asked };
}

function setup(url: string) {
	const saved = new Map<string, string>();
	const secrets = { get: async (n: string) => saved.get(n) ?? null, set: async (n: string, v: string) => void saved.set(n, v), delete: async (n: string) => void saved.delete(n) };
	const events: ProviderAuthEvent[] = [];
	let id = "";
	const github = new GitHub(secrets, { api: url, web: url, gh: false, pollMs: 5, emit: (loginId, event) => loginId === id && events.push(event) });
	const start = () => (id = github.signIn());
	const until = async (type: ProviderAuthEvent["type"]) => {
		for (let i = 0; i < 400 && !events.some((e) => e.type === type); i++) await new Promise((r) => setTimeout(r, 10));
		return events;
	};
	return { github, saved, events, start, until };
}

test("device code: the code is shown, GitHub is polled through pending and slow_down, and the token is kept", async () => {
	const gh = await fakeGitHub([{ error: "authorization_pending" }, { error: "slow_down", interval: 6 }, { access_token: "gho_new", token_type: "bearer", scope: "repo,read:org,workflow" }]);
	const s = setup(gh.url);
	s.start();
	await s.until("done");
	expect(s.events[0]).toEqual({ type: "device_code", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresInSeconds: 900 });
	expect(s.events.at(-1)).toEqual({ type: "done" });
	expect(s.saved.get(SECRET_GITHUB)).toBe("gho_new");
	const code = gh.asked.find((a) => a.path === "/login/device/code")!;
	expect(code.form.get("client_id")).toBe(GITHUB_CLIENT_ID);
	expect(code.form.get("scope")).toBe("repo read:org workflow project");
	const polls = gh.asked.filter((a) => a.path === "/login/oauth/access_token");
	expect(polls).toHaveLength(3);
	expect(polls[0]!.form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
	expect(polls[0]!.form.get("device_code")).toBe("dev-1");
	expect(await s.github.status()).toMatchObject({ connected: true, via: "token", login: "octo" });
});

test("device code: denied on GitHub says so, and nothing is kept", async () => {
	const gh = await fakeGitHub([{ error: "access_denied" }]);
	const s = setup(gh.url);
	s.start();
	await s.until("failed");
	expect(s.events.at(-1)).toEqual({ type: "failed", message: "Sign-in was cancelled on GitHub." });
	expect(s.saved.has(SECRET_GITHUB)).toBe(false);
});

test("device code: cancelling stops the polling, says nothing more, and keeps nothing", async () => {
	const gh = await fakeGitHub([{ error: "authorization_pending" }]);
	const s = setup(gh.url);
	const id = s.start();
	await s.until("device_code");
	s.github.cancelSignIn(id);
	const polled = gh.asked.length;
	await new Promise((r) => setTimeout(r, 150));
	expect(gh.asked.length).toBeLessThanOrEqual(polled + 1);
	expect(s.events.map((e) => e.type)).toEqual(["device_code"]);
	expect(s.saved.has(SECRET_GITHUB)).toBe(false);
});
