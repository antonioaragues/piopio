/**
 * Google Calendar through Google's Calendar MCP server (docs/spec/12 C2, research/connectors-google-slack-2026-12):
 * from 2027-02-01 Google expects external AI agents to reach Workspace data through its MCP servers, and REST callers
 * drop to its lowest quota. It stays an API app for the rest of Piopio (one `Calendar` with Outlook's: the calendar
 * tools, Apps, the calendars card), and signs in with Piopio's Google agent client, as Gmail and Drive do
 * (setup.md §7.7).
 *
 * The endpoint is `/mcp/v1`, with MCP's form elicitation: before an AI tool reads events owned outside the account
 * (an invitation from another organization, a shared calendar, a subscribed one) Google asks the user, and
 * Piopio puts the question on the conversation's approval card (`ask`). "Always allow" there is remembered by Google
 * for Piopio's agent client. Deleting an event is still a REST call: Google asks for each delete, and Piopio already
 * has.
 *
 * When a question is declined, or no one is there to answer it, Google refuses what it asked about: one such event
 * makes it refuse a whole `list_events` range ("restricted by DLP or grounding policies"), and one such calendar the
 * whole `list_calendars` list (seen 2026-12-11 on `/mcp/v1self`, which can't ask). Then the read goes on around it:
 * the list (names and colours, never events) from the Calendar API, each calendar read apart, and a refused range read
 * a day at a time and halved until what Google withholds is narrowed to a few hours (`readAround`), said as hours.
 * Others found the same (nebari-dev/tapas#151, nightly-labs/openbot#27917).
 */
import { McpClient, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import { answerElicitation, ELICITING } from "./mcp-remote.js";
import type { ApiConnector, AuthorizedFetch, Calendar, CalendarEntry, CalendarEvent, CalendarEvents, Elicit, EventInput } from "./types.js";

export const CALENDAR_MCP = "https://calendarmcp.googleapis.com/mcp/v1";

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

/**
 * Google refusing a calendar or range to AI tools: "…restricted by DLP or grounding policies", or its approval
 * declined ("The user declined the confirmation request") or not askable ("requires user confirmation, which this
 * client does not support", where no one is there to answer).
 */
const RESTRICTED = /DLP|grounding polic|declined the confirmation|requires user confirmation/i;

/** Halving reads of one calendar, at most, after the range and its days; and the shortest window it halves to. */
const SPLITS = 20;
const SHORTEST_MS = 60 * 60_000;

export type Window = { from: number; to: number };

/** A range cut at local midnights (at most 14 days); undefined for a range within one day or longer than that. */
function days(range: Window): Window[] | undefined {
	const cuts: number[] = [];
	const next = new Date(range.from);
	next.setHours(24, 0, 0, 0);
	while (next.getTime() < range.to && cuts.length < 14) {
		cuts.push(next.getTime());
		next.setDate(next.getDate() + 1);
	}
	if (cuts.length === 0 || next.getTime() < range.to) return undefined;
	return [range.from, ...cuts].map((start, i) => ({ from: start, to: cuts[i] ?? range.to }));
}

/**
 * One calendar's events from `from` to `to`, read around what Google withholds: a refused range is read a day at a
 * time (a week is 7 reads, together), and a refused day is halved, a level at a time with the parts of a level read
 * together, until a part is an hour long or the reads run out. An event that crosses a split is refused in both
 * halves, so both go on narrowing. A calendar refused every day isn't read further: its refusal is all of the range.
 * Events are kept once (one that crosses a split comes back from both halves); `withheld` is what stayed refused,
 * joined where it touches.
 */
export async function readAround(read: (from: string, to: string) => Promise<GEvent[]>, from: string, to: string): Promise<{ events: GEvent[]; withheld: Window[] }> {
	const events = new Map<string, GEvent>();
	const refused: Window[] = [];
	let level: Window[] = [{ from: Date.parse(from), to: Date.parse(to) }];
	let reads = SPLITS + 15;
	let answered = false;
	for (let depth = 0; level.length > 0; depth++) {
		// After the range and its days (or halves), nothing read: the calendar is refused whole.
		if (depth >= 2 && !answered) {
			refused.push(...level);
			break;
		}
		const now = level.slice(0, reads);
		refused.push(...level.slice(reads));
		reads -= now.length;
		const results = await Promise.all(
			now.map((part) =>
				read(new Date(part.from).toISOString(), new Date(part.to).toISOString()).then(
					(found) => ({ part, found, error: undefined }),
					(error: unknown) => ({ part, found: undefined, error: error as Error }),
				),
			),
		);
		const next: Window[] = [];
		for (const { part, found, error } of results) {
			if (found) {
				for (const e of found) events.set(e.id, e);
				answered = true;
			} else if (!RESTRICTED.test(error!.message)) throw error;
			else if (part.to - part.from <= SHORTEST_MS) refused.push(part);
			else if (depth === 0 && days(part)) next.push(...days(part)!);
			else {
				// On a whole minute, so the times said back read cleanly.
				const middle = part.from + Math.floor((part.to - part.from) / 2 / 60_000) * 60_000;
				next.push({ from: part.from, to: middle }, { from: middle, to: part.to });
			}
		}
		level = next;
	}
	const withheld: Window[] = [];
	for (const w of refused.sort((a, b) => a.from - b.from)) {
		const last = withheld.at(-1);
		if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
		else withheld.push({ ...w });
	}
	return { events: [...events.values()], withheld };
}

/** Why, as the user can act on it: Google asks first for what's owned outside the account, or a policy keeps it back. */
const WHY = "Google asks you first for events owned by others, and you didn't allow it here, or a policy withholds them";

const moment = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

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
async function session<T>(fetch: AuthorizedFetch, url: string, ask: Elicit | undefined, work: (call: Call) => Promise<T>): Promise<T> {
	const client = new McpClient({ name: "Piopio", version: "1.0.0", requestTimeoutMs: 60_000, capabilities: ELICITING });
	client.setRequestHandler("elicitation/create", (params) => answerElicitation(params, "Google Calendar", ask));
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
		calendars: () => session(fetch, url, undefined, list),
		events: ({ from, to, query, include, ask }) =>
			session(fetch, url, ask, async (call): Promise<CalendarEvents> => {
				const calendars = (await list(call)).filter((c) => (include ? include(c.id, c.shown) : c.shown));
				const unread: string[] = [];
				const read = await Promise.allSettled(
					calendars.map(async (c) => {
						const range = (start: string, end: string) =>
							call<{ events?: GEvent[] }>("list_events", { calendarId: c.id, startTime: when(start), endTime: when(end), orderBy: "startTime", pageSize: 100, ...(query ? { fullText: query } : {}) }, "read events").then((d) => d.events ?? []);
						const { events, withheld } = await readAround(range, from, to);
						const whole = withheld.length === 1 && withheld[0]!.from <= Date.parse(from) && withheld[0]!.to >= Date.parse(to);
						if (whole) throw new Error(`Google didn't let Piopio read this calendar in this range (${WHY})`);
						if (withheld.length) unread.push(`${c.name}: Google withheld its events ${withheld.map((w) => `from ${moment(w.from)} to ${moment(w.to)}`).join(", ")} (${WHY})`);
						return events.filter((e) => e.status !== "cancelled").map((e) => toEvent(e, c.id, c.name));
					}),
				);
				// One calendar refused doesn't hide the others; all refused is a failure.
				const failed = read.flatMap((r, i) => (r.status === "rejected" ? [{ name: calendars[i]!.name, error: r.reason as Error }] : []));
				if (calendars.length > 0 && failed.length === calendars.length) throw failed[0]!.error;
				const events: CalendarEvents = read.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).sort((a, b) => a.start.localeCompare(b.start));
				const problems = [...failed.map((f) => `${f.name}: ${f.error.message}`), ...unread];
				if (problems.length) events.unread = problems;
				return events;
			}),
		get: (id, ask) =>
			session(fetch, url, ask, async (call) => {
				const { calendar: cal, id: raw } = split(id);
				return toEvent(await getRaw(call, cal, raw), cal, await nameOf(call, cal));
			}),
		create: (input, ask) =>
			session(fetch, url, ask, async (call) => {
				const cal = input.calendar ?? "primary";
				const args = { calendarId: cal, ...toArgs(input), ...(input.attendees?.length ? { attendees: input.attendees.map((email) => ({ email })) } : {}) };
				return toEvent(await call<GEvent>("create_event", args, "create the event"), cal, await nameOf(call, cal));
			}),
		update: (id, patch, ask) =>
			session(fetch, url, ask, async (call) => {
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
