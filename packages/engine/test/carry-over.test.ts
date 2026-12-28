/** A saved MCP sign-in follows its app to a new address on the same server (Gmail and Drive, 2026-12-11). */
import { expect, test } from "vitest";
import { carryOver } from "../src/connectors/hub.js";
import { atlassian } from "../src/connectors/atlassian.js";

const state = { serverUrl: "https://gmailmcp.googleapis.com/mcp/v1self", tokens: { access_token: "a", token_type: "Bearer", refresh_token: "r" }, discovery: { authorizationServerUrl: "https://accounts.google.com" } } as never;

test("same server, new path: the tokens move, the old discovery doesn't", () => {
	expect(carryOver(state, "https://gmailmcp.googleapis.com/mcp/v1")).toEqual({ serverUrl: "https://gmailmcp.googleapis.com/mcp/v1", tokens: { access_token: "a", token_type: "Bearer", refresh_token: "r" } });
});

test("another server, or the same address, is left as it was", () => {
	expect(carryOver(state, "https://drivemcp.googleapis.com/mcp/v1")).toBe(state);
	expect(carryOver(state, "https://gmailmcp.googleapis.com/mcp/v1self")).toBe(state);
});

test("a sign-in for Atlassian's first server isn't taken to the second, which refuses it", () => {
	const old = { serverUrl: "https://mcp.atlassian.com/v1/mcp", tokens: { access_token: "a", token_type: "Bearer" } } as Parameters<typeof carryOver>[0];
	expect(carryOver(old, atlassian.mcp.url, atlassian.mcp.refusesFrom)).toBe(old);
	expect(atlassian.mcp.scope).not.toMatch(/delete|manage|trello|loom/);
});
