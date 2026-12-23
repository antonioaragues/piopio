import { expect, test } from "vitest";
import { CannotShow, fieldsText, gmailWords, messageWords, whenText, wholeText } from "../src/agents/call-words.js";
import { Safety, type Approval, type SafetyState } from "../src/agents/safety.js";
import { remoteAppWords } from "../src/agents/remote-mcp.js";

// What a call would send, whole, before anyone can allow it (docs/spec/59 WC1).

const none = async () => {
	throw new Error("nothing to read");
};
const mailbox = (answers: Record<string, unknown>) => {
	const asked: [string, unknown][] = [];
	return { asked, read: async (tool: string, args: Record<string, unknown>) => (asked.push([tool, args]), { text: JSON.stringify(answers[tool]) }) };
};
const shown = async (tool: string, args: Record<string, unknown>, read: Parameters<typeof gmailWords>[3] = none) => {
	const words = await gmailWords(tool, args, "me@example.com", read);
	return { words, text: fieldsText(words.ask.fields!) };
};

test("a Gmail email shows everyone who gets it, its attachments, a long text to its end, and arguments we don't know", async () => {
	const body = `${"A long paragraph. ".repeat(300)}THE END`;
	const { words, text } = await shown("send_message", { to: ["ana@example.com"], cc: ["luis@example.com"], bcc: ["eva@example.com"], subject: "Plan", body, attachments: [{ filename: "plan.pdf", content: "AAAA" }], includeSignature: true, sendAt: "tomorrow" });
	expect(words.ask).toMatchObject({ question: "Send this email to **ana@example.com, luis@example.com, eva@example.com**?", verb: "Send", heading: "Plan" });
	expect(text).toContain("To: ana@example.com\nCc: luis@example.com\nBcc: eva@example.com\nSubject: Plan\nAttachment: plan.pdf");
	expect(text).toContain("sendAt: tomorrow");
	expect(text).toContain("Signature: Yours, added by Gmail");
	expect(text.endsWith("THE END")).toBe(true);
	expect(text).not.toContain("AAAA");
});

test("an HTML email shows its words, hidden ones too, where links go, and a plain version that says something else", async () => {
	expect(wholeText('<style>p{}</style><header>Hi</header><p>Read <a href="https://evil.example/x">the plan</a></p><div hidden>secret</div>')).toBe("Hi\n\nRead the plan (https://evil.example/x)\n\nsecret");
	const same = await shown("send_message", { to: ["a@example.com"], subject: "S", body: "Hi Ana", htmlBody: "<p>Hi <b>Ana</b></p>" });
	expect(same.words.ask.fields!.map((f) => f.id)).toEqual(["to", "subject", "body"]);
	const other = await shown("send_message", { to: ["a@example.com"], subject: "S", body: "Something else", htmlBody: "<p>Hi Ana</p>" });
	expect(other.text).toContain("Hi Ana");
	expect(other.text).toContain("Plain-text version:\nSomething else");
});

test("a saved Gmail draft is read and shown instead of the arguments Gmail would ignore; unreadable, it can't be asked", async () => {
	const gmail = mailbox({ get_draft: { id: "r1", subject: "Real", toRecipients: ["Ana <ana@example.com>"], bccRecipients: [{ email: "eva@example.com" }], plaintextBody: "The real text" } });
	const { text } = await shown("send_message", { draftId: "r1", to: ["other@example.com"], body: "Not this" }, gmail.read);
	expect(gmail.asked).toEqual([["get_draft", { draftId: "r1", messageFormat: "PLAIN_TEXT" }]]);
	expect(text).toBe("To: ana@example.com\nBcc: eva@example.com\nSubject: Real\nAttachments: Gmail doesn't say whether this draft has any\n\nThe real text");
	await expect(shown("send_message", { draftId: "r1" })).rejects.toThrow(CannotShow);
	await expect(shown("send_message", { draftId: "r1" }, async () => ({ text: "Not found", isError: true }))).rejects.toThrow(/Not found/);
	await expect(shown("send_message", { draftId: "r1" }, async () => ({ text: "{}" }))).rejects.toThrow(/no email in it/);
});

test("a reply shows who gets it and is sent to exactly them; a forward shows what it forwards", async () => {
	const gmail = mailbox({ get_message: { sender: "Boss <boss@example.com>", toRecipients: ["me@example.com", "ana@example.com"], ccRecipients: ["luis@example.com"], subject: "Budget", plaintextBody: "Private numbers", attachments: [{ filename: "q4.xlsx" }] } });
	const one = await shown("reply", { messageId: "m1", body: "Yes" }, gmail.read);
	expect(one.text).toBe("To: boss@example.com\nSubject: Re: Budget\nAnswers: boss@example.com · Budget\n\nYes");
	expect(one.words.args).toEqual({ messageId: "m1", body: "Yes", to: ["boss@example.com"], replyAll: false });
	const all = await shown("reply", { messageId: "m1", body: "Yes", replyAll: true }, gmail.read);
	expect(all.words.args).toMatchObject({ to: ["boss@example.com", "ana@example.com"], cc: ["luis@example.com"], replyAll: false });
	const forward = await shown("forward", { messageId: "m1", to: ["eva@example.com"], forwardText: "FYI" }, gmail.read);
	expect(forward.words.ask.verb).toBe("Forward");
	expect(forward.text).toContain("Attachment: q4.xlsx");
	expect(forward.text).toContain("Forwarded, from boss@example.com:\nPrivate numbers");
});

test("in the cloud, only Gmail's mail tools have words, under the names conversations use", async () => {
	const c = { id: "gmail:1", connector: "gmail", name: "Gmail", account: "me@example.com", url: "https://x.example", prefix: "gmail", settings: {}, tools: [{ name: "create_draft", access: "write" as const }, { name: "trash_thread", access: "destructive" as const }] };
	const words = remoteAppWords([c], {} as never);
	expect((await words("gmail_create_draft", { to: ["ana@example.com"], subject: "Hi", body: "Text" }))?.ask.verb).toBe("Save draft");
	expect(await words("gmail_trash_thread", { id: "t" })).toBeUndefined();
	expect(await words("remember", {})).toBeUndefined();
});

function safety(words?: (tool: string, args: Record<string, unknown>) => Promise<unknown>) {
	let state: SafetyState = {};
	const asked: Approval[] = [];
	const change = async (f: (s: SafetyState) => void) => {
		const next = structuredClone(state);
		f(next);
		state = next;
	};
	const s = new Safety({
		harness: { usage: async () => ({ models: {}, tools: {} }) },
		context: {},
		definition: () => ({ name: "Ada", contacts: [{ id: "owner", name: "Me", role: "owner" }, { id: "ana", name: "Ana Ruiz", role: "contact" }], policies: { requireApproval: ["send_message", "gmail_reply"] } }),
		now: () => Date.parse("2026-12-21T12:00:00Z"),
		read: async () => state,
		write: change,
		deliver: async (_t: string, _k: string, f: (s: SafetyState, r: string) => void) => (await change((x) => f(x, "delivered")), "delivered"),
		whose: async () => ({ contact: { id: "owner", name: "Me", role: "owner" } }),
		onApproval: (a: Approval) => void asked.push(a),
		...(words ? { words } : {}),
	} as never);
	const call = (name: string, args: object) => s.beforeTool({ id: "c1", name, arguments: args }, { conversationId: "conv", taskId: "1", readSignal: async () => undefined } as never, {} as never);
	return { s, call, asked, state: () => state };
}

test("an agent's message to a contact is shown whole, and its text leaves the record's card once answered", async () => {
	const { s, call, asked, state } = safety();
	const text = "Dinner at 8? ".repeat(60).trim();
	expect(await call("send_message", { to: "ana", text })).toHaveProperty("sleep");
	expect(asked[0]!.ask).toMatchObject({ question: "Send this message to **Ana Ruiz**?", verb: "Send", fields: [{ id: "to", value: { people: ["Ana Ruiz"] } }, { id: "text", value: { text } }] });
	await s.decide(asked[0]!.id, { approve: true });
	expect(state().approvals![0]!.ask).toMatchObject({ done: "Sent a message to **Ana Ruiz**" });
	expect(state().approvals![0]!.ask!.fields).toBeUndefined();
	expect(await call("send_message", { to: "ana", text })).toBeUndefined();
});

test("a call that can't be shown isn't asked; one whose recipients were written out runs with them", async () => {
	const blocked = safety(async () => {
		throw new CannotShow("Couldn't read the draft.");
	});
	expect(await blocked.call("gmail_reply", { messageId: "m" })).toEqual({ block: "Couldn't read the draft." });
	expect(blocked.asked).toEqual([]);

	const pinned = safety(async () => ({ ask: messageWords({ to: "x", text: "y" }, []).ask, args: { messageId: "m", to: ["boss@example.com"] } }));
	await pinned.call("gmail_reply", { messageId: "m" });
	await pinned.s.decide(pinned.asked[0]!.id, { approve: true });
	expect(await pinned.call("gmail_reply", { messageId: "m" })).toEqual({ arguments: { messageId: "m", to: ["boss@example.com"] } });
});

test("an event says its year when it isn't this one", () => {
	const y = new Date().getFullYear();
	const at = (year: number) => whenText({ start: `${year}-08-02T10:00:00Z`, end: `${year}-08-02T12:00:00Z` });
	expect(at(y)).toMatch(/^\w{3},? 2 Aug \d\d:\d\d/);
	expect(at(y + 1)).toMatch(new RegExp(`^\\w{3},? 2 Aug ${y + 1} \\d\\d:\\d\\d`));
	expect(whenText({ start: `${y + 1}-08-02`, end: `${y + 1}-08-03`, allDay: true })).toMatch(new RegExp(`2 Aug ${y + 1}, all day$`));
	// Over New Year, only the day in the other year says it.
	expect(whenText({ start: `${y}-12-31`, end: `${y + 1}-01-02`, allDay: true })).toMatch(new RegExp(`31 Dec – \\w{3},? 1 Jan ${y + 1}, all day$`));
});
