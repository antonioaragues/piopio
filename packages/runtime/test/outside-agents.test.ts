/**
 * What both outside-agent servers share (docs/spec/41): the redirect rules, the sign-in page, and the transcript a
 * client reads, which in an agent's conversation with a client names the client and the agent.
 */
import type { TimelineItem } from "@piopio/protocol";
import { expect, test } from "vitest";
import { authorizePage, outsideOwns, redirectAllowed, redirectLabel, sameRedirect, transcriptMarkdown, withParams } from "../src/outside-agents/index.js";

test("redirects: loopback http on any port, https, an app's scheme; never script, data or a fragment", () => {
	expect(redirectAllowed("http://127.0.0.1:5000/cb")).toBe(true);
	expect(redirectAllowed("https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
	expect(redirectAllowed("cursor://anysphere.cursor-mcp/oauth/callback")).toBe(true);
	expect(redirectAllowed("http://example.com/cb")).toBe(false);
	expect(redirectAllowed("javascript:alert(1)")).toBe(false);
	expect(redirectAllowed("https://example.com/cb#x")).toBe(false);
	expect(sameRedirect("http://localhost:33418/callback", "http://localhost:51200/callback")).toBe(true);
	expect(sameRedirect("https://a.example/cb", "https://a.example/other")).toBe(false);
	expect(redirectLabel("https://chatgpt.com/x")).toBe("chatgpt.com");
	expect(redirectLabel("cursor://anysphere/x")).toBe("cursor://");
	expect(new URL(withParams("https://a.example/cb?x=1", { code: "c", state: "s" })).searchParams.get("code")).toBe("c");
	expect(["/mcp", "/token", "/.well-known/oauth-protected-resource/mcp"].every(outsideOwns)).toBe(true);
	expect(outsideOwns("/v1/agents")).toBe(false);
});

test("the sign-in page escapes its title and keeps out of frames", () => {
	const { html, headers } = authorizePage("<b>", "Approve", "abc");
	expect(html).toContain("&lt;b&gt;");
	expect(html).toContain("/authorize/wait?id=abc");
	expect(headers["x-frame-options"]).toBe("DENY");
});

test("an agent's conversation with a client: the client's messages by its name, the agent's answers and steps by the agent's", () => {
	const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
	const items = [
		{ kind: "agent_msg", id: "1", at: at(1), fromAgent: { id: "outside:grt_1", name: "ChatGPT" }, toAgent: { id: "agt_1", name: "Helper" }, text: "What's next week?", direction: "in", mode: "ask" },
		{ kind: "steps", id: "2", at: at(2), tools: [{ kind: "tool", id: "t", at: at(2), callId: "c", tool: "calendar_list_events", args: {}, status: "done" }] },
		{ kind: "assistant", id: "3", at: at(3), parts: [{ type: "text", text: "Two meetings." }], status: "done" },
	] as unknown as TimelineItem[];
	const text = transcriptMarkdown("ChatGPT and Helper", items, { names: { assistant: "Helper" } });
	expect(text).toBe("# ChatGPT and Helper\n\n**ChatGPT:** What's next week?\n\n- `calendar_list_events` (done)\n\n**Helper:** Two meetings.");
	expect(transcriptMarkdown("x", items, { lastAnswerOnly: true })).toBe("Two meetings.");
	expect(transcriptMarkdown("x", items, { since: at(2) })).toBe("# x\n\n**Piopio:** Two meetings.");
});
