/** This Mac's name as the owner knows it ("Ana's MacBook Pro"), or the host's. */
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";

export function computerName(): string {
	if (process.platform === "darwin") {
		try {
			const name = execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8", timeout: 2_000 }).trim();
			if (name) return name;
		} catch {
			// The host's, below.
		}
	}
	return hostname().replace(/\.local$/, "");
}
