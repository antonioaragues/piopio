/**
 * Not a test: a cloud and a Mac for the real iPhone code to talk to (PhoneCloudTests in apps/mac, or the app in the
 * simulator), with a model that echoes. Runs only with PIOPIO_PHONE_STAGE=<an empty folder>; it writes `ready.json`
 * there, then does what it finds in `do` (a line: code, ask, phones, decisions, asleep, awake, remove, stop) and answers in `did`.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { phoneCloud } from "./phone-cloud.js";
import { until } from "./phone-journey.js";

const dir = process.env.PIOPIO_PHONE_STAGE;
const LIFE_MS = Number(process.env.PIOPIO_PHONE_STAGE_MS ?? 60_000);

test.skipIf(!dir)("a stage for the iPhone", { timeout: LIFE_MS + 60_000 }, async () => {
	const { mac, app, close } = await phoneCloud(process.env.PIOPIO_PHONE_STAGE_HOST);
	const put = (name: string, value: unknown) => {
		writeFileSync(join(dir!, `${name}.part`), JSON.stringify(value));
		renameSync(join(dir!, `${name}.part`), join(dir!, name));
	};
	const project = realpathSync(mkdtempSync(join(tmpdir(), "bakery-site-")));
	await app.call("projects.add", { path: project });
	const say = (ref: unknown, text: string) => app.call("sessions.submit", { ref, input: { text }, clientRequestId: crypto.randomUUID() });
	const { ref: chat } = await app.call<{ ref: { id: string } }>("sessions.create", { kind: "thread" });
	await say(chat, "Which flour is best for focaccia?");
	const { ref: build } = await app.call<{ ref: { id: string } }>("sessions.create", { kind: "build", cwd: project });
	await app.call("sessions.configure", { ref: build, approvalMode: "ask" });
	const code = async () => (await app.call<{ code: string }>("phones.pair")).code;
	const phones = async () => (await app.call<{ phones: { id: string; name: string }[] }>("phones.list")).phones;
	const does: Record<string, () => Promise<unknown>> = {
		code,
		phones,
		ask: () => say(build, "$ touch opening-hours.txt"),
		decisions: () => app.call("decisions.list"),
		asleep: async () => mac.bridge.stop(),
		awake: async () => {
			mac.bridge.start();
			await until(() => mac.bridge.status, (s) => s === "connected");
		},
		remove: async () => {
			for (const p of await phones()) await app.call("phones.remove", { id: p.id });
		},
	};
	put("ready.json", { code: await code(), chat: chat.id, build: build.id });
	const end = Date.now() + LIFE_MS;
	while (Date.now() < end) {
		await new Promise((r) => setTimeout(r, 50));
		if (!existsSync(join(dir!, "do"))) continue;
		const line = readFileSync(join(dir!, "do"), "utf8").trim();
		if (!line) continue;
		rmSync(join(dir!, "do"));
		if (line === "stop") break;
		put("did", await (does[line]?.() ?? Promise.reject(new Error(line))).then((ok) => ({ ok: ok ?? null }), (e) => ({ error: String(e) })));
	}
	await close();
});
