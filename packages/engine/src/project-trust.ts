/**
 * Whether a coding agent may load a project's own setup (docs/spec/31 CA2). A coding agent's project files can run code
 * as soon as a session starts (pi-extensions paths.ts `CODING_AGENT_SETUP`): Claude Code's hooks in
 * .claude/settings*.json and MCP servers in .mcp.json, Codex's MCP servers and hooks in .codex/, Antigravity CLI's
 * hooks, MCP servers and plugins in .agents/. A repository you just cloned shouldn't get that without your say, as pi's
 * own .pi setup doesn't (ProjectTrustStore). Claude Code is told to leave the project's settings out; Codex and
 * Antigravity can't be, so they don't start there until it's trusted (runtimes/acp.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { ProjectTrustStore, SettingsManager } from "@earendil-works/pi-coding-agent";
import { CODING_AGENT_SETUP, type CodingAgentId } from "@piopio/pi-extensions";

/** The files of `agent`'s own setup that `dir` has (relative), in `CODING_AGENT_SETUP` order. */
export function agentSetupIn(dir: string, agent: CodingAgentId): string[] {
	return CODING_AGENT_SETUP[agent].filter((file) => existsSync(join(dir, file)));
}

export function hasClaudeCodeSetup(dir: string): boolean {
	return agentSetupIn(dir, "claude-code").length > 0;
}

/** Codex's own "trusted" answer for `dir` or a folder above it (`[projects."<dir>"] trust_level = "trusted"`). */
export function codexTrusted(dir: string, configFile = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "config.toml")): boolean {
	let text: string;
	try {
		text = readFileSync(configFile, "utf8");
	} catch {
		return false;
	}
	const trusted = new Set<string>();
	let table: string | undefined;
	for (const line of text.split(/\r?\n/)) {
		const header = /^\s*\[\s*projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*\]\s*(?:#.*)?$/.exec(line);
		if (header) table = header[1] !== undefined ? header[1].replace(/\\(["\\])/g, "$1") : header[2];
		else if (/^\s*\[/.test(line)) table = undefined;
		else if (table !== undefined && /^\s*trust_level\s*=\s*["']trusted["']\s*(?:#.*)?$/.test(line)) trusted.add(table);
	}
	for (let d = dir; ; d = dirname(d)) {
		if (trusted.has(d)) return true;
		if (d === dirname(d)) return false;
	}
}

/** Claude Code's own "trust this folder" answer, for `dir` or a folder above it (its config, ~/.claude.json). */
export function claudeCodeTrusted(dir: string, configFile = join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), ".claude.json")): boolean {
	let projects: Record<string, { hasTrustDialogAccepted?: boolean }>;
	try {
		projects = (JSON.parse(readFileSync(configFile, "utf8")) as { projects?: typeof projects }).projects ?? {};
	} catch {
		return false;
	}
	for (let d = dir; ; d = dirname(d)) {
		if (projects[d]?.hasTrustDialogAccepted) return true;
		if (d === dirname(d)) return false;
	}
}

/** pi's decision for `dir` or the closest folder above it with one, else its default ("always" trusts). */
export function piTrust(dir: string, agentDir: string): boolean | null {
	const store = new ProjectTrustStore(agentDir);
	for (let d = dir; ; d = dirname(d)) {
		const decision = store.get(d);
		if (decision !== null) return decision;
		if (d === dirname(d)) break;
	}
	return SettingsManager.create(dir, agentDir).getDefaultProjectTrust() === "always" ? true : null;
}

/**
 * May Claude Code load the project's settings in `cwd` (the project's folder or its worktree, `project` the folder trust
 * is decided for)? Yes when you trusted the project in Piopio or in Claude Code, or when it has nothing that runs code;
 * no when you chose not to trust it, or haven't decided and it has hooks or MCP servers of its own.
 */
export function claudeCodeProjectAllowed(cwd: string, project: string, agentDir: string, configFile?: string): boolean {
	return agentProjectAllowed("claude-code", cwd, project, agentDir, configFile);
}

/** The agent's own trust for `dir`, where Piopio can read it (Antigravity CLI keeps its own where Piopio can't). */
export function agentTrusted(agent: CodingAgentId, dir: string, configFile?: string): boolean {
	if (agent === "claude-code") return claudeCodeTrusted(dir, configFile);
	if (agent === "codex-cli") return codexTrusted(dir, configFile);
	return false;
}

/**
 * May `agent` load its project setup in `cwd` (the project's folder or its worktree, `project` the folder trust is
 * decided for)? pi's decision for the project wins either way; undecided, yes when the agent itself trusts the folder or
 * when `cwd` has none of its files that run code (`CODING_AGENT_SETUP`). Read at every start: a file the agent wrote
 * during one session counts at the next.
 */
export function agentProjectAllowed(agent: CodingAgentId, cwd: string, project: string, agentDir: string, configFile?: string): boolean {
	const pi = piTrust(project, agentDir);
	if (pi !== null) return pi;
	if (agentTrusted(agent, project, configFile)) return true;
	return agentSetupIn(cwd, agent).length === 0;
}

/**
 * The setup files that keep Codex or Antigravity CLI from starting in `cwd` (none: it may start). Unlike Claude Code,
 * they can't be told to leave a project's setup out, so where it isn't allowed and there is some, they don't start.
 */
export function agentSetupBlocking(agent: CodingAgentId, cwd: string, project: string, agentDir: string, configFile?: string): string[] {
	const setup = agentSetupIn(cwd, agent);
	return setup.length && !agentProjectAllowed(agent, cwd, project, agentDir, configFile) ? setup : [];
}
