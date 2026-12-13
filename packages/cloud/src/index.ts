/**
 * Worker `piopio-cloud`: routes `GET /v1/ws?agent=<id>` to that agent's AgentDO, or a chat's ChatDO (`thr_…`, K2).
 * Everything but `/v1/health` needs the owner's token (`Authorization: Bearer …`) before it reaches an object;
 * `engine.hello` checks it again inside the socket.
 */
import { CLOUD_VERSION } from "./agent-do.js";
import { ownerOnly } from "./auth.js";
import { SECRET_HEADER } from "./telegram.js";
import type { Env } from "./env.js";

export { AgentDO } from "./agent-do.js";
export { RegistryDO } from "./registry-do.js";
export { ChatDO } from "./chat-do.js";
import { REGISTRY_NAME } from "./registry-do.js";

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
		if (url.pathname === "/v1/health") return Response.json({ ok: true, version: CLOUD_VERSION });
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

		// The agents deployed here (docs/spec/30 K1), for the Mac's Settings › Cloud.
		if (url.pathname === "/v1/agents") {
			const refused = await ownerOnly(request, env.OWNER_TOKEN);
			if (refused) return refused;
			if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
			return Response.json({ agents: await env.REGISTRY.getByName(REGISTRY_NAME).list() });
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
		// A chat moved here (K2) has an object of its own: chats' ids start with thr_, agents' never do.
		if (agent.startsWith("thr_")) return env.CHAT.getByName(agent).fetch(request);
		return env.AGENT.getByName(agent).fetch(request);
	},
} satisfies ExportedHandler<Env>;
