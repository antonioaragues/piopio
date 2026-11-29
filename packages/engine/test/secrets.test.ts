import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECRET_OPENROUTER } from "@piopio/protocol";
import { describe, expect, test } from "vitest";
import { HELPER_EXIT, keychainHelper, SecretBroker, type SecretReader } from "../src/secrets.js";

/** An in-memory stand-in for piopio-secrets that counts what it was asked. */
function memoryHelper(store: Record<string, string>, readable = true): SecretReader & { asked: string[] } {
	const asked: string[] = [];
	return {
		asked,
		status: async () => readable,
		read: async (name) => {
			asked.push(name);
			if (!readable) return undefined;
			return store[name] ?? null;
		},
	};
}

const app = { set: async () => undefined, delete: async () => undefined };

describe("SecretBroker with the helper", () => {
	test("with no client connected, the helper answers, once", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" });
		const secrets = new SecretBroker({}, helper);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-helper");
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-helper");
		expect(helper.asked).toEqual([SECRET_OPENROUTER]);
	});

	test("gets at the same time share one helper run", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" });
		const secrets = new SecretBroker({}, helper);
		const values = await Promise.all([1, 2, 3].map(() => secrets.get(SECRET_OPENROUTER, "automation")));
		expect(values).toEqual(["sk-helper", "sk-helper", "sk-helper"]);
		expect(helper.asked).toHaveLength(1);
	});

	test("a connected app answers first, and its 'none' is final", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper", "connector.x": "token" });
		const secrets = new SecretBroker({}, helper);
		secrets.addRequester(async (name) => (name === SECRET_OPENROUTER ? "sk-app" : null), app);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-app");
		expect(await secrets.get("connector.x", "connector")).toBeNull();
		expect(helper.asked).toEqual([]);
	});

	test("a client that doesn't own the Keychain (piopio-cli) missing still asks the helper", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" });
		const secrets = new SecretBroker({}, helper);
		secrets.addRequester(async () => null);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-helper");
	});

	test("an app that fails to answer falls back to the helper", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" });
		const secrets = new SecretBroker({}, helper);
		secrets.addRequester(async () => {
			throw new Error("timed out");
		}, app);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-helper");
	});

	test("the helper's 'none' is remembered until the app says it changed, or connects", async () => {
		const store: Record<string, string> = {};
		const helper = memoryHelper(store);
		const secrets = new SecretBroker({}, helper);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBeNull();
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBeNull();
		expect(helper.asked).toHaveLength(1);
		store[SECRET_OPENROUTER] = "sk-new";
		secrets.forget(SECRET_OPENROUTER);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBe("sk-new");
		const unregister = secrets.addRequester(async () => {
			throw new Error("not this client");
		});
		unregister();
		expect(await secrets.get("connector.y", "connector")).toBeNull();
		secrets.addRequester(async () => null);
		expect(await secrets.get("connector.y", "connector")).toBeNull();
		expect(helper.asked.filter((n) => n === "connector.y")).toHaveLength(2);
	});

	test("an unreadable helper (ad hoc build) leaves the dev env fallback, then nothing", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" }, false);
		expect(await new SecretBroker({}, helper).get(SECRET_OPENROUTER, "model")).toBeNull();
		const env = { PIOPIO_ALLOW_ENV_SECRETS: "1", OPENROUTER_API_KEY: "sk-env" };
		expect(await new SecretBroker(env, helper).get(SECRET_OPENROUTER, "model")).toBe("sk-env");
	});

	test("writes never reach the helper: a delete waits for the app and hides the helper's copy", async () => {
		const helper = memoryHelper({ [SECRET_OPENROUTER]: "sk-helper" });
		const secrets = new SecretBroker({}, helper);
		await secrets.delete(SECRET_OPENROUTER);
		expect(await secrets.get(SECRET_OPENROUTER, "model")).toBeNull();
		await secrets.set("connector.z", "refreshed");
		expect(await secrets.get("connector.z", "connector")).toBe("refreshed");
		expect(helper.asked).toEqual([]);
		const stored: [string, string | null][] = [];
		secrets.addRequester(async () => null, { set: async (n, v) => void stored.push([n, v]), delete: async (n) => void stored.push([n, null]) });
		await new Promise((r) => setTimeout(r, 0));
		expect(stored).toEqual([
			[SECRET_OPENROUTER, null],
			["connector.z", "refreshed"],
		]);
	});

	test("work waiting for secrets starts at once when the helper can read them", async () => {
		expect(await new SecretBroker({}, memoryHelper({})).whenReadable(60_000)).toBe(true);
		const waiting = new SecretBroker({}, memoryHelper({}, false));
		expect(await waiting.whenReadable(20)).toBe(false);
		const woken = waiting.whenReadable(60_000);
		waiting.addRequester(async () => null, app);
		expect(await woken).toBe(true);
	});
});

/** A stand-in for piopio-secrets with its exit codes, logging each call. */
function fakeHelperBinary(mode: "readable" | "unavailable" | "hangs"): { path: string; calls: () => string[] } {
	const dir = mkdtempSync(join(tmpdir(), "piopio secrets-"));
	const log = join(dir, "calls.log");
	const path = join(dir, "piopio-secrets");
	const status = mode === "unavailable" ? HELPER_EXIT.unavailable : HELPER_EXIT.found;
	writeFileSync(
		path,
		`#!/bin/sh
echo "$*" >> '${log}'
${mode === "hangs" ? "sleep 5" : ""}
case "$1" in
status) exit ${status} ;;
get)
	[ ${status} = ${HELPER_EXIT.unavailable} ] && exit ${HELPER_EXIT.unavailable}
	[ "$2" = '${SECRET_OPENROUTER}' ] && { printf '%s' 'sk-or-test value'; exit 0; }
	exit ${HELPER_EXIT.missing} ;;
esac
exit 64
`,
	);
	chmodSync(path, 0o755);
	return { path, calls: () => readFileSync(log, "utf8").trim().split("\n") };
}

describe("keychainHelper", () => {
	test("runs the helper: the value as written, none, and its status", async () => {
		const fake = fakeHelperBinary("readable");
		const helper = keychainHelper(fake.path)!;
		expect(await helper.status()).toBe(true);
		expect(await helper.read(SECRET_OPENROUTER)).toBe("sk-or-test value");
		expect(await helper.read("connector.none")).toBeNull();
		expect(fake.calls()).toEqual(["status", `get ${SECRET_OPENROUTER}`, "get connector.none"]);
	});

	test("a helper without the access group can't tell", async () => {
		const helper = keychainHelper(fakeHelperBinary("unavailable").path)!;
		expect(await helper.read(SECRET_OPENROUTER)).toBeUndefined();
		expect(await helper.status()).toBe(false);
	});

	test("a missing or stuck helper can't tell either", async () => {
		expect(await keychainHelper("/nonexistent/piopio-secrets")!.read(SECRET_OPENROUTER)).toBeUndefined();
		expect(await keychainHelper("/nonexistent/piopio-secrets")!.status()).toBe(false);
		expect(await keychainHelper(fakeHelperBinary("hangs").path, 200)!.read(SECRET_OPENROUTER)).toBeUndefined();
		expect(keychainHelper(undefined)).toBeUndefined();
	});

	test("the broker finds the helper in PIOPIO_SECRETS_HELPER", async () => {
		const fake = fakeHelperBinary("readable");
		expect(await new SecretBroker({ PIOPIO_SECRETS_HELPER: fake.path }).get(SECRET_OPENROUTER, "model")).toBe("sk-or-test value");
		expect(await new SecretBroker({ PIOPIO_SECRETS_HELPER: "" }).get(SECRET_OPENROUTER, "model")).toBeNull();
	});
});
