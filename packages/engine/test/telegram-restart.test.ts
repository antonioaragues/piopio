/**
 * An answer owed to Telegram goes out after the engine is killed (docs/spec/63 CN9): in the middle of the turn, and
 * after it, while Telegram couldn't be reached. The engine is a real process, ended with SIGKILL.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { enginePaths } from "../src/paths.js";
import { TestClient } from "./client.js";

const TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER = 4242424;
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// Inside the package, so its imports are found.
const bundle = here(`../node_modules/.cache/telegram-engine-${process.pid}.mjs`);

const sent: { chat_id: number; text: string }[] = [];
const updates: { update_id: number }[] = [];
/** The first update Telegram would still give: what's before it was confirmed. */
let confirmed = 0;
let down = false;
let telegram: Server;
let child: ChildProcess | undefined;
let client: TestClient | undefined;
const home = mkdtempSync(join(tmpdir(), "piopio-tgk-"));
const paths = enginePaths(home);
const secrets: Record<string, string> = {};

beforeAll(async () => {
	mkdirSync(here("../node_modules/.cache"), { recursive: true });
	await build({ entryPoints: [here("fixtures/telegram-engine.ts")], outfile: bundle, bundle: true, packages: "external", platform: "node", format: "esm", logLevel: "error" });
	telegram = createServer((request, response) => {
		let raw = "";
		request.on("data", (d) => (raw += d));
		request.on("end", () => {
			const body = JSON.parse(raw || "{}") as { offset?: number; chat_id: number; text: string };
			const method = request.url!.split("/").pop();
			const answer = (result: unknown, status = 200) => {
				response.writeHead(status, { "content-type": "application/json" });
				response.end(JSON.stringify(status === 200 ? { ok: true, result } : { ok: false, description: "Bad Gateway" }));
			};
			if (method === "getMe") return answer({ id: 1, username: "piopio_test_bot" });
			if (method === "getUpdates") {
				confirmed = Math.max(confirmed, body.offset ?? 0);
				return void setTimeout(() => answer(updates.filter((u) => u.update_id >= confirmed)), 20);
			}
			if (method === "sendMessage") {
				if (down) return answer(null, 502);
				sent.push(body);
				return answer({ message_id: sent.length });
			}
			answer(true);
		});
	});
	telegram.listen(0, "127.0.0.1");
	await once(telegram, "listening");
});

afterAll(async () => {
	client?.close();
	child?.kill("SIGKILL");
	telegram?.close();
	rmSync(bundle, { force: true });
});

async function startEngine(): Promise<TestClient> {
	child = spawn(process.execPath, ["--no-warnings", bundle], { env: { ...process.env, PIOPIO_HOME: home, TELEGRAM_API: `http://127.0.0.1:${(telegram.address() as AddressInfo).port}` }, stdio: ["ignore", "pipe", "pipe"] });
	let errors = "";
	child.stderr!.on("data", (d) => (errors += d));
	await Promise.race([once(child.stdout!, "data"), once(child, "exit").then(() => Promise.reject(new Error(`the engine ended: ${errors.slice(-2000)}`)))]);
	const c = await TestClient.connect(paths.socket);
	c.secrets = secrets;
	await c.call("engine.hello", { token: readFileSync(paths.tokenFile, "utf8").trim(), client: "test", protocolVersion: "1.0", services: ["secrets.set"] });
	return (client = c);
}

async function kill(): Promise<void> {
	const ended = once(child!, "exit");
	child!.kill("SIGKILL");
	await ended;
	client!.close();
}

async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const v = await get();
		if (ok(v)) return v;
		if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(v).slice(0, 600)}`);
		await new Promise((r) => setTimeout(r, 20));
	}
}

const write = (text: string) => void updates.push({ update_id: updates.length + 1, message: { message_id: updates.length + 1, chat: { id: OWNER, type: "private" }, from: { id: OWNER, first_name: "Antonio" }, text } } as never);
const answers = (text: string) => sent.filter((m) => m.chat_id === OWNER && m.text.includes(text));

test("the engine is killed in the middle of a turn, and while Telegram is out of reach: each answer still arrives, once", async () => {
	const first = await startEngine();
	const { ref } = await first.call("agents.create", { name: "Coach", owner: "Antonio", model: { provider: "faux", id: "faux-1" } });
	await first.call("sessions.submit", { ref, input: { text: TOKEN } });
	const state = join(home, "channels", "telegram", `${ref.id}.json`);
	write(`/start ${JSON.parse(readFileSync(state, "utf8")).pairing.code}`);
	await until(() => answers("I'm Coach"), (a) => a.length === 1);

	// At 40 tokens a second this answer takes seconds; the message was confirmed to Telegram before it's written.
	const long = `first ${"word ".repeat(120)}end-of-first`;
	write(long);
	const status = async (c: TestClient) => ((await c.call("sessions.open", { ref })) as { state: { status: string } }).state.status;
	await until(() => status(first), (s) => s === "running");
	await until(() => confirmed, (n) => n === updates.length + 1);
	expect(answers("Echo: first")).toEqual([]);
	await kill();
	expect(answers("Echo: first")).toEqual([]);

	const second = await startEngine();
	await until(() => answers("end-of-first"), (a) => a.length === 1, 30_000);

	// Answered, with nowhere to send it yet.
	down = true;
	write("second");
	await until(() => second.call("sessions.open", { ref }), (s: { items: unknown[] }) => JSON.stringify(s.items).includes("Echo: second"));
	await kill();
	down = false;
	const third = await startEngine();
	await until(() => answers("Echo: second"), (a) => a.length === 1, 30_000);

	await new Promise((r) => setTimeout(r, 500));
	expect(answers("Echo: first")).toHaveLength(1);
	expect(answers("Echo: second")).toHaveLength(1);
	const items = ((await third.call("sessions.open", { ref })) as { items: { kind: string; text?: string }[] }).items;
	expect(items.filter((i) => i.kind === "user" && i.text === "second")).toHaveLength(1);
	expect(items.filter((i) => i.kind === "user" && i.text?.startsWith("first"))).toHaveLength(1);
}, 90_000);
