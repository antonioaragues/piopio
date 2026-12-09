import { expect, test } from "vitest";
import type { ConnectorHub } from "../src/connectors/hub.js";
import { type Confirm, connectorTools } from "../src/connectors/tools.js";

// How a chat's card asks (docs/design/approvals, design 2): a sentence with the names in bold, what it will write as a
// quote, and the action's own verb. The one-line title stays for Build's prompt and agents.

/** One Outlook mailbox that asks before every write, and keeps what it was told to save. */
function outlook() {
	const saved: { to: string[]; subject: string }[] = [];
	const account = { id: "outlook:1", connector: "outlook", label: "m.ruiz@outlook.com" };
	const mailbox = {
		draft: async (d: { to: string[]; subject: string }) => (saved.push(d), { id: "d1", subject: d.subject }),
		read: async () => ({ id: "d1", subject: "Re: Q4", to: ["ana@example.com"], from: "", received: "", preview: "Hi Ana", body: "Hi Ana,\n\nthe numbers are ready." }),
		send: async () => {},
	};
	const hub = {
		definition: () => ({ name: "Outlook" }),
		permission: () => "ask",
		calendars: () => [],
		mailboxes: () => [{ account, mailbox, name: "Outlook" }],
		mcpUses: () => [],
		groupFor: () => ({ label: "Write drafts" }),
		allow: async () => {},
	} as unknown as ConnectorHub;
	return { tools: connectorTools(hub, "chat"), saved };
}

test("a draft asks with who it's for and where, quotes the subject and body, and says Save draft", async () => {
	const { tools, saved } = outlook();
	const asked: Parameters<Confirm>[0][] = [];
	const confirm: Confirm = async (request) => (asked.push(request), { approved: true });
	const subject = "Re: Q4 numbers for the board pack, revised forecast with the Lisbon office included";
	await tools.find((t) => t.name === "mail_draft")!.run({ to: ["ana.garcia@northwind-partners.com"], subject, body: "Hi Ana,\n\nThe Q4 numbers are ready." }, confirm);
	expect(asked[0]!.title).toBe(`Save a draft to ana.garcia@northwind-partners.com: “${subject}” in Outlook (m.ruiz@outlook.com)`);
	expect(asked[0]!.ask).toEqual({
		question: "Save a draft to **ana.garcia@northwind-partners.com** in **Outlook**?",
		done: "Saved a draft to **ana.garcia@northwind-partners.com** in Outlook",
		notDone: "Didn't save the draft to **ana.garcia@northwind-partners.com**",
		verb: "Save draft",
		heading: subject,
		text: "Hi Ana, The Q4 numbers are ready.",
		context: "m.ruiz@outlook.com",
	});
	expect(saved).toHaveLength(1);
});

test("sending asks with Send, and a long body is cut for the quote", async () => {
	const { tools } = outlook();
	const asked: Parameters<Confirm>[0][] = [];
	await tools.find((t) => t.name === "mail_send")!.run({ draft_id: "outlook:1#d1" }, async (request) => (asked.push(request), { approved: false }));
	expect(asked[0]!.ask).toMatchObject({ question: "Send this email to **ana@example.com**?", verb: "Send", heading: "Re: Q4", text: "Hi Ana, the numbers are ready." });
	expect(asked[0]!.canAllowAlways).toBe(false);

	const long = "word ".repeat(200);
	await tools.find((t) => t.name === "mail_draft")!.run({ to: ["a@b.c"], subject: "S", body: long }, async (request) => (asked.push(request), { approved: false }));
	expect(asked[1]!.ask!.text!.length).toBe(280);
	expect(asked[1]!.ask!.text!.endsWith("…")).toBe(true);
});
