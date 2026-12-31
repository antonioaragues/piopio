/**
 * How the engine runs a project's own command by itself, with no tool call and nobody asked: the check after the
 * agent's edits (diagnostics) and a factory's trial. They run the repository's scripts
 * (`npm test` is whatever its package.json says, and a sandboxed agent may have just edited it), so they run inside
 * the same sandbox and network as the project's commands (packages/extensions sandbox.ts), never unconfined unless
 * the project is in Full access or the sandbox is off. One place, so a new way of running project code starts here
 * (security audit 2026-12-11, H-5).
 */
import { confine, proxyEnv, sandboxCacheEnv, sandboxProfile, sandboxShims, sandboxUnavailable, signedOut, type ApprovalMode } from "@piopio/pi-extensions";

export type ProjectCommandPolicy = {
	/** Settings › Approvals › Sandbox (on unless turned off). */
	sandbox: boolean;
	mode: ApprovalMode;
	/** The project's network (docs/spec/39). */
	network: "open" | "filtered" | "off";
	/** The network filter's proxy, when the caller has one running; without it a filtered command reaches only this Mac. */
	filterPort?: number;
	/** None of your sign-ins (a factory's trial, docs/spec/56 SF21): then it runs confined, whatever the settings say, or not at all. */
	signedOut?: boolean;
	/** For someone else (docs/spec/65 PA16): no reading or writing files that hold secrets; only where Seatbelt can (macOS). */
	hideSecrets?: boolean;
	shell: string;
};

/**
 * The command line that runs `command` in `cwd` as `policy` says: confined unless Full access or the sandbox is off.
 * Confined, it finds `swift` and `xcodebuild` through the same wrappers as the session's commands, which turn off their
 * own sandbox (it can't start inside Piopio's): without them a Swift package or an iOS build fails to resolve its
 * packages (found on a real simulator build, docs/spec/68 S0).
 */
export function projectCommandLine(command: string, cwd: string, policy: ProjectCommandPolicy): string {
	const filtered = policy.network !== "open";
	const env = { ...sandboxCacheEnv(), ...(filtered && policy.filterPort ? proxyEnv(policy.filterPort) : {}) };
	if (policy.hideSecrets && process.platform !== "darwin") throw new Error("This conversation was started for someone else, and here Piopio can't keep files that hold secrets out of its commands.");
	if (policy.signedOut) {
		const unavailable = sandboxUnavailable();
		if (unavailable) throw new Error(`A trial runs only in Piopio's sandbox, which can't start here (${unavailable}).`);
		return confine(signedOut(command), sandboxProfile(cwd, { filtered, signedOut: true, ...(policy.hideSecrets ? { secrets: true } : {}) }), policy.shell, sandboxShims(), env);
	}
	const confined = policy.sandbox && policy.mode !== "full_auto" && !sandboxUnavailable();
	if (!confined) return command;
	return confine(command, sandboxProfile(cwd, { filtered }), policy.shell, sandboxShims(), env);
}
