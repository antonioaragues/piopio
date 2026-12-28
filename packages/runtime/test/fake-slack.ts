/** A Slack of its own for the tests: its Web API as a `fetch`, and its Socket Mode as a socket. Nothing leaves this process. */
// Joined, so that nothing here is shaped like a real key: GitHub refuses a push that has one.
export const SLACK_KEYS = { bot: ["xoxb", "0000000000", "aaaaaaaaaaaaaaaaaaaaaaaa"].join("-"), app: ["xapp", "1", "A000", "0000000000", "bbbbbbbbbbbbbbbbbbbbbb"].join("-"), team: "T1" };

type Written = { user: string; text: string; ts: string; bot_id?: string; subtype?: string };
type FakeSocket = EventTarget & { send(data: string): void; close(): void };

export function fakeSlack() {
	const slack = {
		sent: [] as { id: string; to: string; text: string; buttons: { label: string; value: string }[] }[],
		edits: [] as { id: string; text: string; buttons: unknown[] }[],
		refuse: [] as { status: number; retryAfter?: number }[],
		calls: [] as { method: string; key: string; body: Record<string, unknown> }[],
		/** What each conversation has, by its id. */
		history: {} as Record<string, Written[]>,
		profiles: {} as Record<string, Record<string, string>>,
		/** What its app may do, and the channels it's in. */
		scopes: "chat:write,channels:read,groups:read",
		channels: {} as Record<string, Record<string, unknown>>,
		sockets: [] as FakeSocket[],
		confirmed: [] as string[],
		/** Every call fails with this. */
		dead: undefined as string | undefined,
		/** Sends an envelope by the newest connection. */
		push: (envelope: Record<string, unknown>) => void slack.sockets.at(-1)!.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(envelope) })),
		socket: (_url: string): never => {
			const socket = Object.assign(new EventTarget(), {
				send: (data: string) => void slack.confirmed.push(JSON.parse(data).envelope_id),
				close: () => void (slack.sockets.includes(socket) && (slack.sockets.splice(slack.sockets.indexOf(socket), 1), socket.dispatchEvent(new Event("close")))),
			}) as FakeSocket;
			slack.sockets.push(socket);
			setTimeout(() => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "hello" }) })), 1);
			return socket as never;
		},
		fetch: (async (url: string, init: RequestInit) => {
			if (url.startsWith("https://files.slack.test/")) return new Response("OK");
			const method = url.split("/").pop()!;
			const headers = init.headers as Record<string, string>;
			const body = (headers["content-type"]!.startsWith("application/json") ? JSON.parse(String(init.body)) : Object.fromEntries(new URLSearchParams(String(init.body)))) as Record<string, any>;
			const key = headers.authorization!.replace("Bearer ", "");
			slack.calls.push({ method, key, body });
			const answer = (reply: object) => new Response(JSON.stringify(reply), { headers: { "x-oauth-scopes": slack.scopes } });
			if (slack.dead) return answer({ ok: false, error: slack.dead });
			const wants = method === "apps.connections.open" ? SLACK_KEYS.app : SLACK_KEYS.bot;
			if (key !== wants) return answer({ ok: false, error: "invalid_auth" });
			const blocks = (body.blocks ?? []) as { type: string; text?: { text: string }; elements?: { text: { text: string }; value: string }[] }[];
			const text = body.markdown_text ?? blocks.filter((b) => b.type === "section").map((b) => b.text!.text).join("");
			const buttons = blocks.flatMap((b) => b.elements ?? []).map((b) => ({ label: b.text.text, value: b.value }));
			switch (method) {
				case "auth.test":
					return answer({ ok: true, team: "Acme", team_id: "T1", user: "rita", user_id: "UBOT", bot_id: "B1" });
				case "apps.connections.open":
					return answer({ ok: true, url: "wss://slack.test/link" });
				case "chat.postMessage": {
					const no = slack.refuse.shift();
					if (no) return no.status === 429 ? new Response("", { status: 429, headers: { "retry-after": String(no.retryAfter ?? 0) } }) : answer({ ok: false, error: "not_in_channel" });
					const ts = `1800000000.${String(slack.sent.length + 1).padStart(6, "0")}`;
					slack.sent.push({ id: ts, to: body.thread_ts ? `${body.channel}/${body.thread_ts}` : body.channel, text, buttons });
					return answer({ ok: true, ts });
				}
				case "chat.update":
					slack.edits.push({ id: body.ts, text, buttons });
					return answer({ ok: true });
				case "conversations.list":
					return answer({ ok: true, channels: Object.keys(slack.history).map((id) => ({ id, user: id.replace("D", "U") })) });
				case "conversations.history":
					return answer({ ok: true, messages: (slack.history[body.channel] ?? []).filter((m) => Number(m.ts) > Number(body.oldest)).reverse() });
				case "conversations.info":
					return answer(slack.channels[body.channel] ? { ok: true, channel: slack.channels[body.channel] } : { ok: false, error: "missing_scope" });
				case "conversations.open":
					return answer({ ok: true, channel: { id: String(body.users).replace("U", "D") } });
				case "users.profile.get":
					return answer({ ok: true, profile: slack.profiles[body.user] ?? {} });
				case "files.getUploadURLExternal":
					return answer({ ok: true, upload_url: "https://files.slack.test/up", file_id: "F1" });
				default:
					return answer({ ok: true });
			}
		}) as unknown as typeof fetch,
	};
	return slack;
}
