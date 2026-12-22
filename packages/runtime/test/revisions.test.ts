import type { ApprovalAsk, DecisionField } from "@piopio/protocol";
import { expect, test } from "vitest";
import { emailFields, gmailWords, lineField, peopleField } from "../src/agents/call-words.js";
import { BadEdit, changedArgs, changesNote, checkedEdits, doingWords, editable, revisedAsk, sameValues } from "../src/agents/revisions.js";

// Changing what waits before allowing it (docs/spec/59 WC4, WC6–WC8).

const mail = { to: ["ana@example.com"], cc: ["luis@example.com"], subject: "Offer", body: "Hi Anna,\n\nHere it is." };
const who = "ana@example.com, luis@example.com";
const email = (): ApprovalAsk => ({ question: `Send this email to **${who}**?`, done: `Sent an email to **${who}**`, notDone: `Didn't send the email to **${who}**`, verb: "Send", heading: "Offer", text: "Hi Anna, Here it is.", fields: editable(emailFields(mail), ["to", "cc", "subject", "body"]) });

test("an email's changes: its fields, its sentence and quote, its arguments, and what the asker is told", () => {
	const edits = checkedEdits(email().fields!, [{ id: "to", value: { people: [" eva@example.com ", "eva@example.com"] } }, { id: "cc", value: { people: [] } }, { id: "body", value: { text: "Hi Ana,\n\nHere it is." } }, { id: "subject", value: { text: "Offer" } }]);
	// The subject says what it said: not a change.
	expect(edits.map((e) => e.id)).toEqual(["to", "cc", "body"]);
	const ask = revisedAsk(email(), edits, "you");
	expect(ask).toMatchObject({ question: "Send this email to **eva@example.com**?", done: "Sent an email to **eva@example.com**", notDone: "Didn't send the email to **eva@example.com**", heading: "Offer", text: "Hi Ana, Here it is." });
	expect(ask.fields!.find((f) => f.id === "to")).toMatchObject({ value: { people: ["eva@example.com"] }, asked: { people: ["ana@example.com"] }, changedBy: "you" });
	expect(changedArgs("mail_draft", { ...mail, account: "me" }, edits)).toEqual({ to: ["eva@example.com"], subject: "Offer", body: "Hi Ana,\n\nHere it is.", account: "me" });
	expect(changesNote(ask)).toBe("[The user changed “To”, “Cc” and “Text” before allowing this, and it was done their way:\nTo: eva@example.com\nCc: nobody\nText: Hi Ana,\n\nHere it is.]");
	expect(changesNote(email())).toBeUndefined();
	expect(doingWords(ask.done)).toBe("Sending an email to **eva@example.com**…");
	expect(doingWords("Went ahead")).toBe("Allowed, working on it…");
});

test("values that can't be are refused with words for their field", () => {
	const when: DecisionField = { id: "when", label: "When", kind: "when", value: { when: { start: "2026-12-23T10:00:00Z", end: "2026-12-23T11:00:00Z", allDay: false } } };
	const fields = [...editable([when, lineField("title", "Title", "Sync"), peopleField("attendees", "Invites", ["ana@example.com"])], ["when", "title", "attendees"]), lineField("calendar", "Calendar", "Work")];
	const refused = (id: string, value: DecisionField["value"]) => {
		try {
			checkedEdits(fields, [{ id, value }]);
		} catch (error) {
			expect(error).toBeInstanceOf(BadEdit);
			return (error as Error).message;
		}
		return undefined;
	};
	expect(refused("when", { when: { start: "2026-12-23T10:00:00Z", end: "2026-12-23T09:00:00Z" } })).toMatch(/after the start/);
	expect(refused("when", { when: { start: "tomorrow", end: "" } })).toMatch(/needs a start/);
	expect(refused("when", { when: { start: "2026-12-23", end: "2026-12-24", allDay: true } })).toMatch(/all day/);
	expect(refused("title", { text: "  " })).toMatch(/can't be empty/);
	expect(refused("attendees", { people: [] })).toMatch(/at least one/);
	expect(refused("attendees", { people: ["Luis"] })).toBe("“Luis” isn't an email address.");
	expect(refused("calendar", { text: "Home" })).toBe("Calendar can't be changed here.");
	expect(refused("gone", { text: "x" })).toBe("That can't be changed here.");
	expect(refused("attendees", { people: ["Luis <luis@example.com>"] })).toBeUndefined();
});

test("an event's change keeps what the event is now beside a field it starts changing", () => {
	const at = (h: string) => ({ start: `2026-12-23T${h}:00:00Z`, end: `2026-12-23T${h}:30:00Z` });
	const ask: ApprovalAsk = { question: "Rename **Sync** to **Sync v2**?", done: "Renamed **Sync** to **Sync v2**", notDone: "Didn't change **Sync**", verb: "Rename", heading: "Sync v2", fields: editable([{ ...lineField("title", "Title", "Sync v2"), was: { text: "Sync" } }, { id: "when", label: "When", kind: "when", value: { when: at("10") } }], ["title", "when"]) };
	const out = revisedAsk(ask, [{ id: "title", value: { text: "Weekly" } }, { id: "when", value: { when: at("12") } }], "you");
	expect(out).toMatchObject({ question: "Rename **Sync** to **Weekly**?", heading: "Weekly" });
	expect(out.fields!.map((f) => f.was)).toEqual([{ text: "Sync" }, { when: at("10") }]);
	expect(changedArgs("calendar_update_event", { id: "e1", title: "Sync v2" }, [{ id: "when", value: { when: at("12") } }])).toEqual({ id: "e1", title: "Sync v2", ...at("12") });
	expect(sameValues(out.fields, [...out.fields!, lineField("location", "Where", "")])).toBe(true);
	expect(sameValues(out.fields, ask.fields)).toBe(false);
});

test("Gmail: what's in the call can change; formatted text, a saved draft and a reply's subject can't", async () => {
	const original = async () => ({ text: JSON.stringify({ sender: "ana@example.com", toRecipients: ["me@example.com"], subject: "Offer", plaintextBody: "Hello" }) });
	const can = async (tool: string, args: Record<string, unknown>) => {
		const { ask } = await gmailWords(tool, args, "me@example.com", original);
		return { ids: ask.fields!.filter((f) => f.editable).map((f) => f.id), locked: ask.locked };
	};
	expect(await can("send_message", { to: ["a@example.com"], subject: "S", body: "B" })).toEqual({ ids: ["to", "subject", "body"], locked: undefined });
	expect(await can("create_draft", { to: ["a@example.com"], subject: "S", htmlBody: "<b>B</b>" })).toEqual({ ids: ["to", "subject"], locked: expect.stringContaining("formatting") });
	expect(await can("reply", { messageId: "m1", body: "B" })).toEqual({ ids: ["to", "body"], locked: undefined });
	expect(await can("send_message", { draftId: "d1" })).toEqual({ ids: [], locked: expect.stringContaining("saved in Gmail") });
	expect(changedArgs("gmail_forward", { messageId: "m1", to: ["a@example.com"] }, [{ id: "body", value: { text: "See below" } }])).toEqual({ messageId: "m1", to: ["a@example.com"], forwardText: "See below" });
});
