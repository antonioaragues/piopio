import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxUnavailable } from "@piopio/pi-extensions";
import { describe, expect, test } from "vitest";
import { projectCommandLine } from "../src/project-commands.js";

const policy = { sandbox: true, mode: "auto_edit" as const, network: "open" as const, shell: "/bin/sh" };

test("a project's own command runs as it is only in Full access or with the sandbox off", () => {
	expect(projectCommandLine("npm test", "/p", { ...policy, mode: "full_auto" })).toBe("npm test");
	expect(projectCommandLine("npm test", "/p", { ...policy, sandbox: false })).toBe("npm test");
});

// Security audit 2026-12-11 (H-5): the work board ran a project's checks unconfined after every merge.
describe.skipIf(Boolean(sandboxUnavailable()))("in the sandbox", () => {
	test("a trial's command is confined and signed out even in Full access with the sandbox off (56 SF21)", () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-projcmd-")));
		const line = projectCommandLine("echo token=$NPM_TOKEN; git config remote.origin.pushurl", project, { ...policy, sandbox: false, mode: "full_auto", network: "filtered", signedOut: true });
		expect(spawnSync("/bin/sh", ["-c", line], { cwd: project, encoding: "utf8", env: { ...process.env, NPM_TOKEN: "s3cret" } }).stdout).toBe("token=\nno_push\n");
	});

	test("it writes only inside the project, and a filtered project's reaches only this Mac", () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-projcmd-")));
		const outside = join(homedir(), `.piopio-projcmd-${process.pid}`);
		const run = (command: string, network: "open" | "filtered" = "open") => spawnSync("/bin/sh", ["-c", projectCommandLine(command, project, { ...policy, network })], { cwd: project, encoding: "utf8" });
		expect(run("echo ok > inside.txt && cat inside.txt").stdout).toBe("ok\n");
		expect(run(`touch ${outside}`).status).not.toBe(0);
		expect(existsSync(outside)).toBe(false);
		expect(run("curl -s -m 5 -o /dev/null -w '%{http_code}' https://example.com", "filtered").stdout).not.toBe("200");
	});

	// 68 S0: xcodebuild resolving packages inside the sandbox failed with "sandbox_apply: Operation not permitted".
	// The wrappers are macOS's only (sandboxShims): Linux has no xcodebuild, and swift's sandbox there isn't Seatbelt.
	test.skipIf(process.platform !== "darwin")("it finds swift and xcodebuild through the wrappers that turn their own sandbox off", () => {
		const project = realpathSync(mkdtempSync(join(tmpdir(), "piopio-projcmd-")));
		const found = spawnSync("/bin/sh", ["-c", projectCommandLine("command -v xcodebuild; command -v swift", project, policy)], { cwd: project, encoding: "utf8" }).stdout.trim().split("\n");
		expect(found).toHaveLength(2);
		for (const path of found) expect(path).toMatch(/sandbox-bin\/(xcodebuild|swift)$/);
	});
});
