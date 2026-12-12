/**
 * How the engine runs a project's own command by itself, with no tool call and nobody asked: the check after the
 * agent's edits (diagnostics) and the work board's checks after a merge. Both run the repository's scripts
 * (`npm test` is whatever its package.json says, and a sandboxed agent may have just edited it), so they run inside
 * the same sandbox and network as the project's commands (packages/extensions sandbox.ts), never unconfined unless
 * the project is in Full access or the sandbox is off. One place, so a new way of running project code starts here
 * (security audit 2026-12-11, H-5: the work board ran its checks unconfined).
 */
import { confine, proxyEnv, sandboxCacheEnv, sandboxProfile, sandboxUnavailable, type ApprovalMode } from "@piopio/pi-extensions";

export type ProjectCommandPolicy = {
	/** Settings › Approvals › Sandbox (on unless turned off). */
	sandbox: boolean;
	mode: ApprovalMode;
	/** The project's network (docs/spec/39). */
	network: "open" | "filtered" | "off";
	/** The network filter's proxy, when the caller has one running; without it a filtered command reaches only this Mac. */
	filterPort?: number;
	shell: string;
};

/** The command line that runs `command` in `cwd` as `policy` says: confined unless Full access or the sandbox is off. */
export function projectCommandLine(command: string, cwd: string, policy: ProjectCommandPolicy): string {
	const confined = policy.sandbox && policy.mode !== "full_auto" && process.platform === "darwin" && !sandboxUnavailable();
	if (!confined) return command;
	const filtered = policy.network !== "open";
	return confine(command, sandboxProfile(cwd, { filtered }), policy.shell, undefined, { ...sandboxCacheEnv(), ...(filtered && policy.filterPort ? proxyEnv(policy.filterPort) : {}) });
}
