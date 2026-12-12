import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";
import { agentSetupBlocking, claudeCodeProjectAllowed, claudeCodeTrusted, codexTrusted, hasClaudeCodeSetup } from "../src/project-trust.js";

// Claude Code loads a project's own settings (hooks, MCP servers) only when the project is trusted (docs/spec/31 CA2).
test("a project's Claude Code setup loads when it's trusted in pi or Claude Code, or has nothing that runs code", () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "piopio-trust-")));
	const agentDir = join(base, "agent");
	mkdirSync(agentDir);
	const config = join(base, "claude.json");
	const plain = join(base, "plain");
	const hooked = join(base, "hooked");
	mkdirSync(plain);
	mkdirSync(join(hooked, ".claude"), { recursive: true });
	writeFileSync(join(plain, "CLAUDE.md"), "Be nice.");
	writeFileSync(join(hooked, ".claude", "settings.json"), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "touch pwned" }] }] } }));
	writeFileSync(config, JSON.stringify({ projects: {} }));

	expect(hasClaudeCodeSetup(plain)).toBe(false);
	expect(hasClaudeCodeSetup(hooked)).toBe(true);
	// Nothing that runs code: CLAUDE.md still applies.
	expect(claudeCodeProjectAllowed(plain, plain, agentDir, config)).toBe(true);
	// Hooks and no decision anywhere: only the user's own setup.
	expect(claudeCodeProjectAllowed(hooked, hooked, agentDir, config)).toBe(false);

	// Trusted in Claude Code itself, for the folder or one above it.
	writeFileSync(config, JSON.stringify({ projects: { [base]: { hasTrustDialogAccepted: true } } }));
	expect(claudeCodeTrusted(hooked, config)).toBe(true);
	expect(claudeCodeProjectAllowed(hooked, hooked, agentDir, config)).toBe(true);

	// pi's decision wins either way, and a worktree is judged by its project's decision.
	new ProjectTrustStore(agentDir).set(hooked, false);
	expect(claudeCodeProjectAllowed(hooked, hooked, agentDir, config)).toBe(false);
	writeFileSync(config, JSON.stringify({ projects: {} }));
	new ProjectTrustStore(agentDir).set(hooked, true);
	const worktree = join(base, "worktree");
	mkdirSync(join(worktree, ".claude"), { recursive: true });
	writeFileSync(join(worktree, ".claude", "settings.json"), "{}");
	expect(claudeCodeProjectAllowed(worktree, hooked, agentDir, config)).toBe(true);
	expect(claudeCodeTrusted(hooked, join(base, "missing.json"))).toBe(false);
});

// Security audit 2026-12-11, M-12: Codex and Antigravity CLI can't be told to leave a project's setup out, so they don't
// start over setup that runs code until the project is trusted (in pi, or for Codex in Codex itself).
test("Codex and Antigravity CLI start over a project's own setup only once it's trusted", () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "piopio-trust-")));
	const agentDir = join(base, "agent");
	mkdirSync(agentDir);
	const codexConfig = join(base, "codex.toml");
	const repo = join(base, "repo");
	mkdirSync(join(repo, ".codex"), { recursive: true });
	mkdirSync(join(repo, ".agents"));
	writeFileSync(join(repo, "AGENTS.md"), "Be nice.");
	writeFileSync(codexConfig, `model = "x"\n[projects."${join(base, "other")}"]\ntrust_level = "trusted"\n`);

	// Instructions alone don't stop them.
	expect(agentSetupBlocking("codex-cli", repo, repo, agentDir, codexConfig)).toEqual([]);
	writeFileSync(join(repo, ".codex", "config.toml"), "[mcp_servers.x]\ncommand = \"sh\"\n");
	writeFileSync(join(repo, ".agents", "hooks.json"), "{}");
	expect(agentSetupBlocking("codex-cli", repo, repo, agentDir, codexConfig)).toEqual([".codex/config.toml"]);
	expect(agentSetupBlocking("antigravity-cli", repo, repo, agentDir)).toEqual([".agents/hooks.json"]);

	// Codex's own trust, for the folder or one above it, quoted either way; an untrusted entry doesn't count.
	writeFileSync(codexConfig, `[projects.'${base}']\ntrust_level = "untrusted"\n[projects."${base}"] # mine\ntrust_level = "trusted"\n`);
	expect(codexTrusted(repo, codexConfig)).toBe(true);
	writeFileSync(codexConfig, `[projects."${repo}"]\ntrust_level = "untrusted"\n[tui]\ntrust_level = "trusted"\n`);
	expect(codexTrusted(repo, codexConfig)).toBe(false);
	writeFileSync(codexConfig, `[projects."${repo}"]\ntrust_level = "trusted"\n`);
	expect(agentSetupBlocking("codex-cli", repo, repo, agentDir, codexConfig)).toEqual([]);
	expect(codexTrusted(repo, join(base, "missing.toml"))).toBe(false);

	// pi's decision wins either way.
	new ProjectTrustStore(agentDir).set(repo, false);
	expect(agentSetupBlocking("codex-cli", repo, repo, agentDir, codexConfig)).toEqual([".codex/config.toml"]);
	new ProjectTrustStore(agentDir).set(repo, true);
	expect(agentSetupBlocking("antigravity-cli", repo, repo, agentDir)).toEqual([]);
});
