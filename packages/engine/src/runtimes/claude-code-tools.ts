/**
 * Piopio's own tools for a conversation on Claude Code (docs/spec/31 CA8): earlier conversations, About me, connected
 * apps, the browser and visuals, served to Claude Code as an in-process MCP server named "piopio" (its tools are
 * `mcp__piopio__<name>`). They come from the same pi extensions Build sessions load: each is run once against a small
 * stand-in for pi's extension API that keeps what it registers (tools, and the sections it adds to the system prompt).
 * The tools ask the user themselves where they need to (a connector's change, acting on a site), as in Build.
 *
 * Each turn of the agent fires the turn's events the extensions listen to (31 A5): `agent_start`, and the user's
 * `message_start`, so what an extension keeps per turn (make_image's cap, which words were the user's) is right. The
 * events only an agent's own loop has (`tool_result`, steering) don't reach them: tools that need those stay Build's.
 */
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PromptOptions } from "../tools/prompt-sections.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

export const PIOPIO_MCP = "piopio";
export const PIOPIO_MCP_PREFIX = `mcp__${PIOPIO_MCP}__`;

const LOADED: ReadonlySet<string> = new Set(["task", "task_wait", "task_send", "task_merge"]);

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type ToolResult = { content?: Content[]; isError?: boolean; details?: unknown };
/** A tool as an extension registers it (pi's `ToolDefinition`, the parts Piopio's tools use). */
export type CapturedTool = {
	name: string;
	description: string;
	parameters: unknown;
	execute: (callId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: (() => void) | undefined, ctx: unknown) => Promise<ToolResult>;
};
type PromptHandler = (event: { systemPrompt: string; systemPromptOptions: PromptOptions }, ctx: unknown) => unknown;

/** Runs the extensions against a stand-in for pi's API: their tools, and what they add to the system prompt. */
export function collectTools(factories: readonly ExtensionFactory[]): { tools: CapturedTool[]; prompt: () => Promise<string>; turn: (text: string) => void } {
	const tools: CapturedTool[] = [];
	const prompts: PromptHandler[] = [];
	const starts: (() => unknown)[] = [];
	const turnStarts: ((event: unknown, ctx: unknown) => unknown)[] = [];
	const messages: ((event: unknown, ctx: unknown) => unknown)[] = [];
	// The tools an extension turns on and off (the calendar's only with a calendar): only those on are served.
	const active = new Set<string>();
	const api = new Proxy(
		{
			registerTool: (tool: CapturedTool) => {
				tools.push(tool);
				active.add(tool.name);
			},
			getAllTools: () => tools.map((t) => ({ name: t.name })),
			getActiveTools: () => [...active],
			setActiveTools: (names: string[]) => {
				active.clear();
				for (const name of names) active.add(name);
			},
			on: (event: string, handler: PromptHandler) => {
				if (event === "before_agent_start") prompts.push(handler);
				if (event === "session_start") starts.push(() => handler({ systemPrompt: "", systemPromptOptions: {} as PromptOptions }, {}));
				if (event === "agent_start") turnStarts.push(handler as never);
				if (event === "message_start") messages.push(handler as never);
			},
		} as Record<string, unknown>,
		// Commands, shortcuts, flags and the rest have no place in Claude Code.
		{ get: (target, key) => (key in target ? target[key as string] : () => undefined) },
	);
	for (const factory of factories) void (factory as unknown as (pi: unknown) => unknown)(api);
	for (const start of starts) {
		try {
			void start();
		} catch {
			// An extension's start that needs more of pi than this stand-in has.
		}
	}
	// The handlers write pi's named prompt sections (prompt-sections.ts): each one's sections, rendered as pi does.
	const prompt = async () => {
		const options: PromptOptions = { selectedTools: [], hiddenTools: [], toolSnippets: {}, toolGuidelines: {}, promptGuidelines: [], sections: {} };
		const parts: string[] = [];
		for (const handler of prompts) {
			const result = (await Promise.resolve()
				.then(() => handler({ systemPrompt: "", systemPromptOptions: options }, {}))
				.catch(() => undefined)) as { systemPrompt?: string } | undefined;
			const text = result?.systemPrompt?.trim();
			if (text) parts.push(text);
		}
		for (const [name, text] of Object.entries(options.sections)) if (text.trim()) parts.push(`<${name}>\n${text}\n</${name}>`);
		return parts.join("\n\n");
	};
	// A turn of the agent starts with the user's words: what pi's loop would tell its extensions.
	const turn = (text: string) => {
		const call = (handler: (event: unknown, ctx: unknown) => unknown, event: unknown) => {
			try {
				void Promise.resolve(handler(event, {})).catch(() => undefined);
			} catch {
				// A handler that needs more of pi than this stand-in has.
			}
		};
		for (const h of turnStarts) call(h, { type: "agent_start" });
		for (const h of messages) call(h, { type: "message_start", message: { role: "user", content: text, timestamp: Date.now() } });
	};
	return { tools: tools.filter((t) => active.has(t.name)), prompt, turn };
}

/**
 * An MCP server with the tools, in-process (the Agent SDK's `{ type: "sdk", instance }`). `callIdFor` finds the tool
 * call Claude Code made (its id keys the transcript's card, and the approvals the tool asks for).
 */
export function piopioServer(tools: readonly CapturedTool[], callIdFor: (name: string, args: Record<string, unknown>) => string, signal: () => AbortSignal | undefined) {
	const mcp = new McpServer({ name: PIOPIO_MCP, version: "1.0.0" }, { capabilities: { tools: {} } });
	mcp.server.setRequestHandler(ListToolsRequestSchema, async () => ({
		// Claude Code finds most tools by searching. Handing work on it must see: asked for Codex, it looked for its command
		// line instead (docs/spec/60 §11).
		tools: tools.map((t) => ({ ...(LOADED.has(t.name) ? { _meta: { "anthropic/alwaysLoad": true } } : {}), name: t.name, description: t.description, inputSchema: { type: "object", ...(t.parameters as object) } as { type: "object" } })),
	}));
	mcp.server.setRequestHandler(CallToolRequestSchema, async (request) => {
		const tool = tools.find((t) => t.name === request.params.name);
		if (!tool) return { content: [{ type: "text", text: `No tool ${request.params.name}.` }], isError: true };
		const args = (request.params.arguments ?? {}) as Record<string, unknown>;
		try {
			const r = await tool.execute(callIdFor(tool.name, args), args, signal(), undefined, {});
			type Out = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
			const content = (r.content ?? []).flatMap((c): Out[] =>
				c.type === "image" && c.data ? [{ type: "image", data: c.data, mimeType: c.mimeType ?? "image/png" }] : c.type === "text" ? [{ type: "text", text: c.text ?? "" }] : [],
			);
			return { content: content.length ? content : [{ type: "text" as const, text: "Done." }], ...(r.isError ? { isError: true } : {}) };
		} catch (error) {
			return { content: [{ type: "text" as const, text: (error as Error).message }], isError: true };
		}
	});
	return { type: "sdk" as const, name: PIOPIO_MCP, instance: mcp };
}
