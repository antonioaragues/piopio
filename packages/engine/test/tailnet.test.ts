/**
 * Private only's tailnet (docs/spec/33 §5): on a machine without Tailscale, the server runs its own tailscaled in
 * userspace mode and joins with the auth key, which goes by a file only this user reads, removed right after.
 * Fakes for `tailscale` and `tailscaled` note what they were given.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { bindAddress, Tailnet } from "../src/host/tailnet.js";

test("without Tailscale here, the server's own tailscaled joins with the key, given by a file", async () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-ts-")));
	const log = join(dir, "log");
	const cli = join(dir, "fake-tailscale");
	const daemon = join(dir, "fake-tailscaled");
	// The system's Tailscale isn't there (no --socket: fails); the server's answers once it's up.
	writeFileSync(
		cli,
		`#!/bin/sh
echo "tailscale $*" >> "${log}"
[ "$1" = --socket ] || exit 1
shift 2
case "$1" in
  status) [ -f "${dir}/daemon" ] && exit 0; exit 1;;
  up) key=$(echo "$2" | sed 's/^--auth-key=file://'); echo "key $(cat "$key") mode $(stat -c %a "$key" 2>/dev/null || stat -f %Lp "$key")" >> "${log}"; touch "${dir}/up"; exit 0;;
  ip) [ -f "${dir}/up" ] && echo 100.64.0.7 && exit 0; exit 1;;
esac
exit 1
`,
	);
	writeFileSync(daemon, `#!/bin/sh\necho "tailscaled $*" >> "${log}"\ntouch "${dir}/daemon"\nexec sleep 30\n`);
	chmodSync(cli, 0o755);
	chmodSync(daemon, 0o755);
	const tailnet = new Tailnet(dir, cli, daemon);
	await expect(tailnet.join()).rejects.toThrow(/isn't on a tailnet yet. Paste a Tailscale auth key/);
	const mode = await tailnet.join("tskey-auth-test-not-real");
	tailnet.stop();
	expect(mode).toEqual({ mode: "userspace", address: "100.64.0.7" });
	expect(bindAddress(mode)).toBe("127.0.0.1");
	const lines = readFileSync(log, "utf8");
	expect(lines).toMatch(/tailscaled --tun=userspace-networking --state=.*tailscale\/state --socket=.*tailscaled.sock/);
	expect(lines).toContain("key tskey-auth-test-not-real mode 600");
	// The key was never an argument, and its file is gone.
	expect(lines.split("\n").filter((l) => l.startsWith("tailscale ")).join("\n")).not.toContain("tskey-auth");
	const keyFile = /--auth-key=file:(\S+)/.exec(lines)![1]!;
	expect(existsSync(keyFile)).toBe(false);
});

test("a machine on a tailnet already: the door listens on that address only", async () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "piopio-ts-")));
	const cli = join(dir, "fake-tailscale");
	writeFileSync(cli, `#!/bin/sh\n[ "$1" = ip ] && echo 100.101.102.103 && exit 0\nexit 1\n`);
	chmodSync(cli, 0o755);
	const mode = await new Tailnet(dir, cli, "/usr/bin/false").join();
	expect(mode).toEqual({ mode: "host", address: "100.101.102.103" });
	expect(bindAddress(mode)).toBe("100.101.102.103");
	expect(bindAddress(undefined)).toBe("0.0.0.0");
});
