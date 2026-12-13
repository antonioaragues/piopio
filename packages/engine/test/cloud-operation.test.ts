/**
 * Setting up your cloud as it goes (docs/spec/30 §3.3, 33 §4): steps in order, kept in a file, so a setup the engine
 * didn't finish is known as interrupted afterwards, with what it left (a rented machine) still there to remove.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CloudOperations } from "../src/cloud-operation.js";

const steps = [
	{ id: "create", label: "Server made" },
	{ id: "install", label: "Installed" },
];

test("steps go in order; an engine that stopped halfway leaves it interrupted, with what it made", async () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-op-")), "cloud-operation.json");
	const seen: string[] = [];
	const ops = new CloudOperations(file, (op) => seen.push(`${op.state}:${op.steps.map((s) => s.state[0]).join("")}`));
	let release!: () => void;
	const going = ops.run("rent", "Renting", steps, async (run) => {
		run.step("create");
		run.left({ provider: "hetzner", serverId: 42, name: "piopio-hel1-ab12" });
		run.step("install", "It installs itself.");
		await new Promise<void>((r) => (release = r));
	});
	await new Promise((r) => setImmediate(r));
	expect(seen).toEqual(["running:pp", "running:ap", "running:ap", "running:da"]);
	expect(ops.get()).toMatchObject({ state: "running", detail: "It installs itself.", left: { provider: "hetzner", name: "piopio-hel1-ab12" } });
	// The file has what Remove needs, never a secret.
	expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ leftDetail: { serverId: 42 } });
	await expect(ops.run("ssh", "Another", steps, async () => undefined)).rejects.toThrow(/still going/);

	// The engine stops here: a new one reads it as interrupted, the machine still to remove.
	const after = new CloudOperations(file);
	expect(after.get()).toMatchObject({ state: "interrupted", steps: [{ state: "done" }, { state: "failed" }], left: { name: "piopio-hel1-ab12" }, error: expect.stringMatching(/stopped halfway .* piopio-hel1-ab12 may still be there/) });
	expect(after.left()).toEqual({ provider: "hetzner", serverId: 42, name: "piopio-hel1-ab12" });
	expect(() => after.dismiss()).toThrow(/Remove it first/);
	after.dismiss(true);
	expect(existsSync(file)).toBe(false);
	release();
	await going;
});

test("cancel stops the work at its next step, and the operation says cancelled", async () => {
	const file = join(mkdtempSync(join(tmpdir(), "piopio-op-")), "cloud-operation.json");
	const ops = new CloudOperations(file);
	let next!: () => void;
	const going = ops.run("setup", "Setting up", steps, async (run) => {
		run.step("create");
		await new Promise<void>((r) => (next = r));
		run.step("install");
	});
	await new Promise((r) => setImmediate(r));
	ops.cancel();
	next();
	await expect(going).rejects.toThrow("Cancelled.");
	expect(ops.get()).toMatchObject({ state: "cancelled", steps: [{ state: "failed" }, { state: "pending" }] });
	expect(() => ops.cancel()).toThrow(/Nothing is being set up/);
});
