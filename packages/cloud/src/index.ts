/**
 * Worker `piopio-cloud`: routes `GET /v1/ws?agent=<id>` to that agent's AgentDO, or a chat's ChatDO (`thr_…`, K2).
 * Everything but `/v1/health`, Telegram's webhook and outside agents' MCP server needs the owner's token
 * (`Authorization: Bearer …`) before it reaches an object; `engine.hello` checks it again inside the socket.
 */
import { cloudVersion } from "./agent-do.js";
import { ownerOnly } from "./auth.js";
import { slackTurn } from "./slack.js";
import { SECRET_HEADER } from "./telegram.js";
import { outsideOwns } from "@piopio/runtime/outside-agents";
import type { Env } from "./env.js";
import type { RemoteConnector } from "@piopio/runtime";

export { AgentDO } from "./agent-do.js";
export { RegistryDO } from "./registry-do.js";
export { ChatDO } from "./chat-do.js";
export { BoxDO } from "./box-do.js";
import { REGISTRY_NAME } from "./registry-do.js";

/** A phone's own routes (docs/spec/57 §5.1): pairing, its socket, one request. */
const PHONE_ROUTES = ["/v1/phone/pair", "/v1/phone/ws", "/v1/phone/request"];
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The only shape of webhook secret Piopio sets (telegram.ts: 32 random bytes in hex). */
const WEBHOOK_SECRET = /^[0-9a-f]{64}$/;

/**
 * Over Cloudflare's rate limit for this address (security audit 2026-12-11, M-18): checked before any object wakes,
 * so nobody can keep the one registry object busy, or bill the account, with requests it will refuse anyway.
 */
async function limited(request: Request, env: Env): Promise<boolean> {
	if (!env.REQUEST_LIMIT) return false;
	const address = request.headers.get("cf-connecting-ip") ?? "unknown";
	return !(await env.REQUEST_LIMIT.limit({ key: address })).success;
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/v1/health") return Response.json({ ok: true, version: cloudVersion(env) });
		if (await limited(request, env)) return new Response("Too many requests", { status: 429, headers: { "retry-after": "60" } });

		// Telegram's webhook: no owner token (Telegram can't send one), so Telegram's secret header, checked here against
		// the one the agent set: any name would otherwise start a new agent object, pi and all, before the agent said no.
		// A header that isn't a secret Piopio could have set is turned away without asking the registry.
		const telegram = /^\/v1\/channels\/telegram\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
		if (telegram) {
			const given = request.headers.get(SECRET_HEADER);
			if (request.method !== "POST" || !given || !WEBHOOK_SECRET.test(given) || !(await env.REGISTRY.getByName(REGISTRY_NAME).webhookAllowed(telegram[1]!, given))) return new Response("Unauthorized", { status: 401 });
			return env.AGENT.getByName(telegram[1]!).fetch(request);
		}

		// Outside agents (docs/spec/41 MS3): the MCP server and its OAuth sign-in, for clients signing in with grants of
		// their own (never the owner's token). The registry serves them while they're on, and answers 404 while off.
		if (outsideOwns(url.pathname)) return env.REGISTRY.getByName(REGISTRY_NAME).fetch(request);
		// …and their switch and grants, for the Mac's Settings › Outside agents (owner only).
		if (url.pathname.startsWith("/v1/outside/")) {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			return env.REGISTRY.getByName(REGISTRY_NAME).fetch(request);
		}

		// The agents deployed here (docs/spec/30 K1), for the Mac's Settings › Cloud.
		if (url.pathname === "/v1/agents") {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
			// As before outside agents: what an agent does is kept for their list_agents (41 MS3), not shown here.
			return Response.json({ agents: (await env.REGISTRY.getByName(REGISTRY_NAME).list()).map(({ description: _, ...agent }) => agent) });
		}

		// The build machine (K7): its status and the server bundle the Mac sends it (owner only).
		if (url.pathname === "/v1/box" || url.pathname === "/v1/box/bundle" || url.pathname === "/v1/box/start") {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			if (!env.BOX) return new Response("This Worker has no build machine. Update it from Settings › Cloud.", { status: 404 });
			return env.BOX.getByName("box").fetch(request);
		}

		// The Mac Bridge (K5): the owner's Mac keeps one outbound socket to the registry, for what only the Mac has.
		if (url.pathname === "/v1/bridge") {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			return env.REGISTRY.getByName(REGISTRY_NAME).fetch(request);
		}

		// The phones' gateway (docs/spec/57 PP2): the owner's routes for the Mac's Settings, and the phones' own, which carry
		// a phone's token (or a pairing code) and never the owner's; the registry checks those.
		if (url.pathname === "/v1/phones" || url.pathname.startsWith("/v1/phones/")) {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			return env.REGISTRY.getByName(REGISTRY_NAME).fetch(request);
		}
		if (PHONE_ROUTES.includes(url.pathname)) return env.REGISTRY.getByName(REGISTRY_NAME).fetch(request);

		// Connected apps for cloud agents (K4): the Mac sends one it signed in for the cloud, lists them, removes one.
		const app = /^\/v1\/connectors(?:\/([^/]{1,300}))?$/.exec(url.pathname);
		if (app) {
			if (app[1]) app[1] = decodeURIComponent(app[1]);
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			const registry = env.REGISTRY.getByName(REGISTRY_NAME);
			if (request.method === "GET" && !app[1]) return Response.json({ apps: ((await registry.apps()) as unknown as { apps: RemoteConnector[] }).apps.map(({ id, connector, name, account, tools }) => ({ id, connector, name, account, tools: tools.length })) });
			if (request.method === "POST" && !app[1]) {
				const body = (await request.json().catch(() => undefined)) as { app?: RemoteConnector; state?: unknown } | undefined;
				const a = body?.app;
				if (!a || typeof a.id !== "string" || typeof a.url !== "string" || !a.url.startsWith("https://") || !Array.isArray(a.tools) || !body?.state) return new Response("Bad connector", { status: 400 });
				await registry.putApp(a, body.state);
				return Response.json({ ok: true });
			}
			if (request.method === "DELETE" && app[1]) return (await registry.removeApp(app[1])) ? Response.json({ ok: true }) : new Response("Not found", { status: 404 });
			return new Response("Method not allowed", { status: 405 });
		}

		const ws = url.pathname === "/v1/ws";
		// Test routes exist only where PIOPIO_TEST_HOOKS is set (tests; the deploy script never sends it), and even
		// there they need the owner's token.
		const test = Boolean(env.PIOPIO_TEST_HOOKS) && url.pathname.startsWith("/__test/");
		if (!ws && !test) return new Response("Not found", { status: 404 });

		const refused = await ownerOnly(request, env.OWNER_TOKEN);
		if (refused) return refused;

		const agent = url.searchParams.get("agent") ?? "default";
		if (!AGENT_ID.test(agent)) return new Response("Bad agent id", { status: 400 });
		if (ws && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
		// Build sessions here (K7) live on the build machine, reached by its own socket name.
		if (agent === "_box") {
			if (!env.BOX) return new Response("This Worker has no build machine. Update it from Settings › Cloud.", { status: 404 });
			return env.BOX.getByName("box").fetch(request);
		}
		// A chat moved here (K2) has an object of its own: chats' ids start with thr_, agents' never do.
		if (agent.startsWith("thr_")) return env.CHAT.getByName(agent).fetch(request);
		return env.AGENT.getByName(agent).fetch(request);
	},

	/** Every five minutes (wrangler.json `triggers`): the turn that listens to Slack for the agents here (docs/spec/63 §8.1). */
	async scheduled(event: ScheduledController, env: Env): Promise<void> {
		await slackTurn(env, event.scheduledTime);
	},
} satisfies ExportedHandler<Env>;
