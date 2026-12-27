import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { NetworkFilter } from "../src/network-filter.js";
import { Workshop, workshopProblems } from "../src/workshop/client.js";
import { WorkshopService } from "../src/workshop/service.js";

// The workshop (docs/spec/56 SF37, SF40) with both sides on this machine and one user: how commands, their input and
// their way out work. What only two containers can keep apart is scripts/workshop-check.sh's.
const closing: { close(): void }[] = [];
afterEach(() => {
	for (const c of closing.splice(0)) c.close();
});

async function made() {
	const dir = mkdtempSync(join(tmpdir(), "pw-"));
	const at = { exec: join(dir, "e.sock"), proxy: join(dir, "p.sock") };
	const workshop = new Workshop(at);
	await workshop.start();
	const service = new WorkshopService({ work: dir, ...at, proxyPort: 0, sameUser: true });
	await service.listen();
	closing.push(workshop, service);
	return { dir, workshop };
}

const filter = (rules: string[], port = 0) => new NetworkFilter({ rules: () => rules, ask: async () => "deny", addRule: () => {}, builtIn: [], route: () => ({ host: "127.0.0.1", port }) });

test("a command's input, output, errors and exit come through whole; its environment is only its own", async () => {
	const { workshop } = await made();
	process.env.WORKSHOP_TEST_KEY = "s3cret";
	const r = await workshop.run("shop", "cat; echo oops >&2; echo \"key=$WORKSHOP_TEST_KEY given=$GIVEN\"; exit 7", { input: "typed\n", env: { GIVEN: "yes" } });
	delete process.env.WORKSHOP_TEST_KEY;
	expect(r).toMatchObject({ exit: 7, timedOut: false });
	expect(r.out.toString()).toBe("typed\nkey= given=yes\n");
	expect(r.err.toString()).toBe("oops\n");
	const big = Buffer.alloc(5_000_000, "abcdefg\n");
	expect((await workshop.run("shop", "cat", { input: big })).out.equals(big)).toBe(true);
	// One that doesn't read its input still ends.
	expect((await workshop.run("shop", "exit 3", { input: big })).exit).toBe(3);
});

test("a command stops at its time, when it's told to, and with its children; it can't start outside its project", async () => {
	const { dir, workshop } = await made();
	const began = Date.now();
	expect(await workshop.run("shop", "sleep 30 & sleep 30", { timeoutMs: 200 })).toMatchObject({ exit: null, signal: "SIGKILL", timedOut: true });
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 200);
	expect(await workshop.run("shop", "sleep 30", { signal: stop.signal })).toMatchObject({ signal: "SIGKILL", timedOut: false });
	expect(Date.now() - began).toBeLessThan(5_000);
	await expect(workshop.run("shop", "pwd", { cwd: "../../blog" })).rejects.toThrow("isn't the project's");
	await expect(workshop.run("../x", "pwd")).rejects.toThrow("isn't a project's name");
	await workshop.run("blog", "true");
	expect(JSON.parse(readFileSync(join(dir, "users.json"), "utf8"))).toEqual({ shop: 20_000, blog: 20_001 });
});

test("each command goes out by its own filter; never to this machine or its network, and never without a token (SF40)", async () => {
	const web = createServer((q, r) => r.end(`web ${q.headers.host}`));
	await new Promise<void>((d) => web.listen(0, "127.0.0.1", () => d()));
	closing.push(web);
	const { port } = web.address() as { port: number };
	const { workshop } = await made();
	const networks: Record<string, NetworkFilter> = { shop: filter(["shop.test", "169.254.169.254", "localhost"], port), blog: filter([], port), nobody: filter([], port) };
	const get = async (network: string | undefined, url: string) => (await workshop.run("shop", `curl -s -o /dev/null -w '%{http_code}' --noproxy '' ${url}`, network ? { network: networks[network]! } : {})).out.toString();
	expect(await get("shop", "http://shop.test/")).toBe("200");
	expect(await get("blog", "http://shop.test/")).toBe("403");
	// Even where a rule names them: they'd be the engine's own container and the machine's boot script.
	for (const url of ["http://169.254.169.254/", "http://localhost/", "http://10.0.0.1/", "http://[::1]/"]) expect(await get("shop", `'${url}'`)).toBe("403");
	expect(await get("shop", "-p http://169.254.169.254/")).toBe("000");
	expect(await get(undefined, "http://shop.test/")).toBe("407");
	// As git does it: first without the token, then with it.
	const asGit = await workshop.run("shop", "curl -s -o /dev/null -w '%{http_connect}' --proxy-anyauth https://denied.test/", { network: networks.blog! });
	expect(asGit.out.toString()).toBe("403");
	// Two at once in one project: each its own way out (a trial beside a job).
	expect(await Promise.all([get("shop", "http://shop.test/"), get("blog", "http://shop.test/")])).toEqual(["200", "403"]);
});

test("the check names what isn't kept apart, and says when there's no workshop (SF41)", async () => {
	const { dir, workshop } = await made();
	const secret = { path: join(dir, "secret"), text: "only-here" };
	writeFileSync(secret.path, secret.text);
	// One user and no containers: nothing here is apart, and it says so.
	const problems = await workshopProblems(workshop, secret, filter([]));
	expect(problems).toEqual(expect.arrayContaining(["Commands there don't run as a user of their own.", "Commands there can read Piopio's keys."]));
	const none = new Workshop({ exec: join(dir, "none.sock") });
	expect(await workshopProblems(none, secret, filter([]))).toEqual([expect.stringMatching(/set up before factories/)]);
});
