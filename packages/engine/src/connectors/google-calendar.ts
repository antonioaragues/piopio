/**
 * Google Calendar through Google's Calendar MCP server (docs/spec/12 C2, research/connectors-google-slack-2026-12):
 * from 2027-02-01 Google expects external AI agents to reach Workspace data through its MCP servers, and REST callers
 * drop to its lowest quota. It stays an API app for the rest of Piopio (one `Calendar` with Outlook's: the calendar
 * tools, Apps, the calendars card), and signs in with Piopio's Google agent client, as Gmail and Drive do
 * (setup.md §7.7).
 *
 * The endpoint is `/mcp/v1self`, for hosts without MCP's form elicitation: Piopio asks before changes itself. It has
 * no `delete_event` (only `/mcp/v1` does, behind elicitation), so deleting an event is a REST call.
 *
 * Google refuses some calendars to AI tools ("restricted by DLP or grounding policies", seen 2026-12-11 with a family
 * calendar shared with the user), and one of them makes `list_calendars` refuse the whole list. Then the list (names
 * and colours, never events) comes from the Calendar API, and each calendar's events are read apart, so a refused one
 * is named as unread and the others still show.
 */
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import type { ApiConnector, AuthorizedFetch, Calendar, CalendarEntry, CalendarEvent, CalendarEvents, EventInput } from "./types.js";

export const CALENDAR_MCP = "https://calendarmcp.googleapis.com/mcp/v1self";

type GTime = { dateTime?: string; date?: string; timeZone?: string };
type GPerson = { email?: string; displayName?: string };
type GEvent = {
	id: string;
	status?: string;
	summary?: string;
	description?: string;
	location?: string;
	htmlLink?: string;
	start?: GTime;
	end?: GTime;
	attendees?: GPerson[];
	organizer?: GPerson;
};
/** list_calendars documents id, summary, description and timeZone; the rest is read when it's there. */
type GCalendar = { id: string; summary?: string; summaryOverride?: string; primary?: boolean; selected?: boolean; backgroundColor?: string };

/** Google refusing a calendar to AI tools: "…restricted by DLP or grounding policies". */
const RESTRICTED = /DLP|grounding polic/i;

type CallResult = { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean };
type Call = <T>(tool: string, args: Record<string, unknown>, what: string) => Promise<T>;

/** A tool's answer: its structured content, else the JSON in its text. */
function answer<T>(result: CallResult, what: string): T {
	const text = (result.content ?? [])
		.flatMap((c) => (c.type === "text" && c.text ? [c.text] : []))
		.join("\n")
		.trim();
	if (result.isError) throw new Error(`Google Calendar couldn't ${what}: ${text.slice(0, 300) || "it didn't say why"}`);
	if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent as T;
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(`Google Calendar answered “${what}” in a form Piopio doesn't read: ${text.slice(0, 200)}`);
	}
}

/**
 * One connection to the server for `work`, closed after: reads go across several calendars in one session. Requests go
 * through the account's authorized fetch, which adds the token and renews it.
 */
async function session<T>(fetch: AuthorizedFetch, url: string, work: (call: Call) => Promise<T>): Promise<T> {
	const client = new McpClient({ name: "Piopio", version: "1.0.0", requestTimeoutMs: 60_000 });
	await client.connect(new StreamableHttpTransport({ url, openGetStream: false, fetch: (input, init) => fetch(String(input), init) }));
	try {
		return await work(async (tool, args, what) => answer(await client.callTool(tool, args), what));
	} finally {
		await client.close().catch(() => undefined);
	}
}

/** Event ids carry their calendar so updates find it: `<calendarId>|<eventId>`. */
const eventId = (calendar: string, id: string) => `${calendar}|${id}`;
const split = (id: string) => {
	const at = id.lastIndexOf("|");
	return at < 0 ? { calendar: "primary", id } : { calendar: id.slice(0, at), id: id.slice(at + 1) };
};

/** Times as the server takes them: ISO 8601 without fractions of a second; an all-day event's day at midnight. */
const when = (value: string, allDay?: boolean) => (allDay ? `${value.slice(0, 10)}T00:00:00` : value.replace(/\.\d+(?=Z|[+-]\d\d:?\d\d$|$)/, ""));

function toEvent(e: GEvent, calendarId: string, calendarName: string): CalendarEvent {
	const allDay = Boolean(e.start?.date && !e.start?.dateTime);
	return {
		id: eventId(calendarId, e.id),
		calendar: calendarName,
		title: e.summary ?? "(no title)",
		start: e.start?.dateTime ?? e.start?.date ?? "",
		end: e.end?.dateTime ?? e.end?.date ?? "",
		allDay,
		...(e.location ? { location: e.location } : {}),
		...(e.attendees?.length ? { attendees: e.attendees.map((a) => a.displayName ?? a.email ?? "").filter(Boolean) } : {}),
		...(e.organizer ? { organizer: e.organizer.displayName ?? e.organizer.email ?? "" } : {}),
		...(e.htmlLink ? { link: e.htmlLink } : {}),
		...(e.description ? { description: e.description.slice(0, 500) } : {}),
	};
}

/** What create_event and update_event take from Piopio's event fields. */
function toArgs(input: Partial<EventInput>) {
	return {
		...(input.title !== undefined ? { summary: input.title } : {}),
		...(input.start !== undefined ? { startTime: when(input.start, input.allDay) } : {}),
		...(input.end !== undefined ? { endTime: when(input.end, input.allDay) } : {}),
		...(input.allDay !== undefined && input.start !== undefined && input.end !== undefined ? { allDay: input.allDay } : {}),
		...(input.location !== undefined ? { location: input.location } : {}),
		...(input.description !== undefined ? { description: input.description } : {}),
	};
}

/** Calendars Google adds that nobody reads as their own (holidays, contacts' birthdays, week numbers): off until you turn them on. */
const EXTRA = /#(holiday|contacts|weeknum)@group\.v\.calendar\.google\.com$/;

function calendar(fetch: AuthorizedFetch, context: { email: string; mcpUrl?: string }): Calendar {
	const url = context.mcpUrl ?? CALENDAR_MCP;
	let names: Map<string, string> | undefined;
	/** The list from the Calendar API, when the server refuses it because of a restricted calendar. */
	const listFromApi = async (): Promise<GCalendar[]> => {
		const response = await fetch("/calendar/v3/users/me/calendarList");
		if (!response.ok) throw new Error(`Google Calendar couldn't list your calendars (${response.status}): ${(await response.text()).slice(0, 200)}`);
		return ((await response.json()) as { items?: GCalendar[] }).items ?? [];
	};
	const listFromMcp = async (call: Call): Promise<GCalendar[]> => {
		const all: GCalendar[] = [];
		let pageToken: string | undefined;
		for (let page = 0; page < 5; page++) {
			const data = await call<{ calendars?: GCalendar[]; nextPageToken?: string }>("list_calendars", { pageSize: 250, ...(pageToken ? { pageToken } : {}) }, "list your calendars");
			all.push(...(data.calendars ?? []));
			pageToken = data.nextPageToken;
			if (!pageToken) break;
		}
		return all;
	};
	const list = async (call: Call): Promise<CalendarEntry[]> => {
		const all = await listFromMcp(call).catch((error: unknown) => {
			if (RESTRICTED.test((error as Error).message)) return listFromApi();
			throw error;
		});
		const items = all.map((c) => {
			// Your own calendar's id is your address.
			const primary = c.primary ?? c.id.toLowerCase() === context.email.toLowerCase();
			return { id: c.id, name: c.summaryOverride ?? c.summary ?? c.id, primary, shown: c.selected ?? (primary || !EXTRA.test(c.id)), ...(c.backgroundColor ? { color: c.backgroundColor } : {}) };
		});
		names = new Map(items.map((c) => [c.id, c.name]));
		return items;
	};
	const nameOf = async (call: Call, id: string) => (id === "primary" ? context.email : ((names ?? new Map((await list(call)).map((c) => [c.id, c.name]))).get(id) ?? id));
	const getRaw = (call: Call, cal: string, raw: string) => call<GEvent>("get_event", { calendarId: cal, eventId: raw }, "read the event");
	return {
		calendars: () => session(fetch, url, list),
		events: ({ from, to, query, include }) =>
			session(fetch, url, async (call): Promise<CalendarEvents> => {
				const calendars = (await list(call)).filter((c) => (include ? include(c.id, c.shown) : c.shown));
				const read = await Promise.allSettled(
					calendars.map(async (c) => {
						const data = await call<{ events?: GEvent[] }>(
							"list_events",
							{ calendarId: c.id, startTime: when(from), endTime: when(to), orderBy: "startTime", pageSize: 100, ...(query ? { fullText: query } : {}) },
							"read events",
						);
						return (data.events ?? []).filter((e) => e.status !== "cancelled").map((e) => toEvent(e, c.id, c.name));
					}),
				);
				// One calendar refused (a restricted one) doesn't hide the others; all refused is a failure.
				const failed = read.flatMap((r, i) => (r.status === "rejected" ? [{ name: calendars[i]!.name, error: r.reason as Error }] : []));
				if (calendars.length > 0 && failed.length === calendars.length) throw failed[0]!.error;
				const events: CalendarEvents = read.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
				if (failed.length) events.unread = failed.map((f) => `${f.name}: ${RESTRICTED.test(f.error.message) ? "Google doesn't let AI tools read this calendar (a DLP or grounding policy)" : f.error.message}`);
				return events;
			}),
		get: (id) =>
			session(fetch, url, async (call) => {
				const { calendar: cal, id: raw } = split(id);
				return toEvent(await getRaw(call, cal, raw), cal, await nameOf(call, cal));
			}),
		create: (input) =>
			session(fetch, url, async (call) => {
				const cal = input.calendar ?? "primary";
				const args = { calendarId: cal, ...toArgs(input), ...(input.attendees?.length ? { attendees: input.attendees.map((email) => ({ email })) } : {}) };
				return toEvent(await call<GEvent>("create_event", args, "create the event"), cal, await nameOf(call, cal));
			}),
		update: (id, patch) =>
			session(fetch, url, async (call) => {
				const { calendar: cal, id: raw } = split(id);
				// Piopio's attendees are the whole list; the server takes who to add and who to remove.
				let people = {};
				if (patch.attendees) {
					const before = new Set((await getRaw(call, cal, raw)).attendees?.flatMap((a) => (a.email ? [a.email.toLowerCase()] : [])) ?? []);
					const after = new Set(patch.attendees.map((e) => e.toLowerCase()));
					const added = patch.attendees.filter((e) => !before.has(e.toLowerCase()));
					const removed = [...before].filter((e) => !after.has(e));
					people = { ...(added.length ? { addedAttendees: added.map((email) => ({ email })) } : {}), ...(removed.length ? { removedAttendeeEmails: removed } : {}) };
				}
				return toEvent(await call<GEvent>("update_event", { calendarId: cal, eventId: raw, ...toArgs(patch), ...people }, "change the event"), cal, await nameOf(call, cal));
			}),
		async remove(id) {
			// Not on /mcp/v1self: the Calendar API, which a token for the agent client also opens.
			const { calendar: cal, id: raw } = split(id);
			const response = await fetch(`/calendar/v3/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(raw)}`, { method: "DELETE" });
			if (!response.ok && response.status !== 410) throw new Error(`Google Calendar couldn't delete the event (${response.status}).`);
		},
	};
}

export const googleCalendar: ApiConnector = {
	id: "google-calendar",
	name: "Google Calendar",
	category: "calendar",
	description: "Read your calendars, find free time, and create or change events.",
	oauth: {
		authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
		tokenUrl: "https://oauth2.googleapis.com/token",
		// Each of these covers every tool the server has (list_calendars, list_events, get, create, update).
		scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
		extraParams: { access_type: "offline", prompt: "consent" },
		loopbackHost: "127.0.0.1",
		needsSecret: true,
	},
	apiBase: "https://www.googleapis.com",
	mcpUrl: CALENDAR_MCP,
	async identify(fetch) {
		const response = await fetch("/oauth2/v3/userinfo");
		if (!response.ok) throw new Error(`Google Calendar couldn't read who signed in (${response.status}): ${(await response.text()).slice(0, 200)}`);
		const me = (await response.json()) as { sub?: string; email?: string };
		return { id: me.sub ?? me.email ?? "google", label: me.email ?? "Google account" };
	},
	calendar,
	setupHelp: "Google Calendar signs in with Piopio's Google agent client. Until it ships in the app, add yours in Developer setup (a “Desktop app” client marked for an AI-powered agent).",
};
