import { describe, expect, test } from "vitest";
import { LIMITS, buildInput, sdkContent, sdkUser, sdkWithWords } from "../src/input.js";
import { htmlToMarkdown } from "@piopio/runtime";
import { fetchPage, isPrivateHost, isPrivateAddress, parseSearchResponse, publicFetch, readCapped, readWithin } from "../src/tools/web.js";

describe("htmlToMarkdown", () => {
	test("keeps the main content as markdown and drops page chrome", () => {
		const html = `<html><head><title>Doc  Title</title><style>x{}</style></head><body>
			<nav><a href="/">Home</a></nav>
			<main><h1>Hello</h1><p>Some <strong>bold</strong> and <a href="/rel">a link</a>.</p>
			<ul><li>one</li><li>two</li></ul><pre>code  here</pre><script>evil()</script></main>
			<footer>footer</footer></body></html>`;
		const { title, markdown } = htmlToMarkdown(html, "https://example.com/a/");
		expect(title).toBe("Doc Title");
		expect(markdown).toContain("# Hello");
		expect(markdown).toContain("Some **bold** and [a link](https://example.com/rel).");
		expect(markdown).toContain("- one\n- two");
		expect(markdown).toContain("```\ncode  here\n```");
		expect(markdown).not.toMatch(/Home|footer|evil/);
	});

	// Tags closed and left open; <b> and <blockquote> also add characters at every level.
	test.each(["div", "span", "b", "blockquote"])("reads a page nested 100,000 <%s> deep", (tag) => {
		const deep = `<${tag}>`.repeat(100_000);
		const inside = "caf&eacute; <i>deep</i><script>evil()</script><p hidden>secret</p>";
		for (const close of [`</${tag}>`.repeat(100_000), ""]) {
			const { title, markdown } = htmlToMarkdown(`<title>Doc</title><body><p>Before</p>${deep}${inside}${close}</body>`, "https://example.com/");
			expect(title).toBe("Doc");
			expect(markdown).toContain("Before");
			expect(markdown).toMatch(/café\s+deep/);
			expect(markdown).not.toMatch(/evil|secret/);
		}
	});

	test("keeps links and formatting at the depth real pages have", () => {
		const { markdown } = htmlToMarkdown(`${"<div>".repeat(200)}<a href="/x">a <b>link</b></a>${"</div>".repeat(200)}`, "https://example.com/");
		expect(markdown).toBe("[a **link**](https://example.com/x)");
	});
});

test("parses OpenRouter web plugin citations", () => {
	const json = {
		choices: [{ message: { content: "Summary text.", annotations: [
			{ type: "url_citation", url_citation: { url: "https://a.example", title: "A", content: "first   snippet" } },
			{ type: "url_citation", url_citation: { url: "https://a.example", title: "A again" } },
			{ type: "other" },
			{ type: "url_citation", url_citation: { url: "https://b.example" } },
		] } }],
	};
	expect(parseSearchResponse(json)).toEqual({
		summary: "Summary text.",
		sources: [{ title: "A", url: "https://a.example", snippet: "first snippet" }, { title: "https://b.example", url: "https://b.example", snippet: "" }],
	});
});

test("private and local addresses are recognized", () => {
	for (const a of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "2001::1"]) expect(isPrivateAddress(a), a).toBe(true);
	for (const a of ["8.8.8.8", "172.32.0.1", "2001:4860:4860::8888"]) expect(isPrivateAddress(a), a).toBe(false);
});

test("fetching refuses local addresses, including through redirects", async () => {
	const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8080/admin" } })) as typeof fetch;
	expect(await fetchPage("http://localhost:3000", { allowPrivate: false, fetchImpl })).toEqual({ error: expect.stringContaining("private network") });
	expect(await fetchPage("http://93.184.215.14/", { allowPrivate: false, fetchImpl })).toEqual({ error: expect.stringContaining("127.0.0.1") });
	expect(await fetchPage("file:///etc/passwd", { allowPrivate: false, fetchImpl })).toEqual({ error: expect.stringContaining("http") });
});

test("attachments become content blocks with the words last; edits keep them", () => {
	const input = buildInput("What's in these?", [
		{ kind: "text", name: "notes.txt", text: "hello" },
		{ kind: "image", name: "a.png", mimeType: "image/png", data: "AAAA" },
	]);
	expect(input.content).toEqual([
		{ type: "text", text: '<attachment name="notes.txt">\nhello\n</attachment>' },
		{ type: "image", data: "AAAA", mimeType: "image/png" },
		{ type: "text", text: "What's in these?" },
	]);
	expect(input.entry).toEqual({ kind: "piopio.user", data: { text: "What's in these?", attachments: [{ name: "notes.txt", kind: "text", size: 5 }, { name: "a.png", kind: "image", mimeType: "image/png", size: 3 }] } });
	expect(buildInput("plain")).toEqual({ content: "plain" });
});

test("images are capped together, not only one by one", () => {
	const image = (name: string, bytes: number) => ({ kind: "image" as const, name, mimeType: "image/jpeg", data: "A".repeat(bytes) });
	const each = LIMITS.imageBase64Bytes - 1;
	const fit = Math.floor(LIMITS.totalImageBase64Bytes / each);
	expect(() => buildInput("look", Array.from({ length: fit }, (_, i) => image(`${i}.jpg`, each)))).not.toThrow();
	expect(() => buildInput("look", Array.from({ length: fit + 1 }, (_, i) => image(`${i}.jpg`, each)))).toThrow(/too large together/);
});

test("a pi session's message carries its files as tags, read back as chips; an edit keeps them", () => {
	const sent = sdkContent("What's in these?", [
		{ kind: "text", name: "notes.txt", text: "hello\n</attachment> not the end", stored: "a1/notes.txt" },
		{ kind: "image", name: "a.png", mimeType: "image/png", data: "AAAA", stored: "b2/a.png" },
	]);
	expect(sent).toEqual({ text: expect.stringMatching(/^<attachment name="notes.txt" stored="a1\/notes.txt">\n[\s\S]*\n<attachment name="a.png" type="image\/png" stored="b2\/a.png"\/>\nWhat's in these\?$/), images: [{ type: "image", data: "AAAA", mimeType: "image/png" }] });
	// As pi keeps it: one text, then the images.
	const stored = typeof sent === "string" ? sent : [{ type: "text" as const, text: sent.text }, ...sent.images];
	expect(sdkUser(stored)).toEqual({ text: "What's in these?", attachments: [
		{ name: "notes.txt", kind: "text", stored: "a1/notes.txt", size: 31 },
		{ name: "a.png", kind: "image", mimeType: "image/png", stored: "b2/a.png", size: 3 },
	] });
	const edited = sdkWithWords(stored, "Only the notes");
	expect(sdkUser(typeof edited === "string" ? edited : [{ type: "text", text: edited.text }, ...edited.images])).toMatchObject({ text: "Only the notes", attachments: [{ name: "notes.txt" }, { name: "a.png" }] });
	// pi's notes on the images it resized follow the words: the model's, not yours.
	const hinted = [{ type: "text" as const, text: `${typeof sent === "string" ? sent : sent.text}\n\n[Image: original 2048x1166, displayed at 2000x1139. Multiply coordinates by 1.02 to map to original image.]\n[Image converted from image/heic to image/jpeg.]` }, ...(typeof sent === "string" ? [] : sent.images)];
	expect(sdkUser(hinted).text).toBe("What's in these?");
	expect(sdkUser([{ type: "text", text: "see\n\n[Image: a note of mine]" }]).text).toBe("see\n\n[Image: a note of mine]");
	expect(sdkContent("plain")).toBe("plain");
	// Chats moved from pi-durable: tags without attributes, images without a tag.
	expect(sdkUser([{ type: "text", text: '<attachment name="old.md">\nhi\n</attachment>\nwords' }, { type: "image", data: "AAAA", mimeType: "image/jpeg" }])).toEqual({ text: "words", attachments: [{ name: "old.md", kind: "text", size: 2 }, { name: "image", kind: "image", mimeType: "image/jpeg", size: 3 }] });
});

test("canonical IPv4-mapped IPv6 cannot bypass local network protection", async () => {
	for (const url of ["http://[::ffff:127.0.0.1]/", "http://[::ffff:192.168.1.1]/", "http://[::ffff:7f00:1]/", "http://2130706433/", "http://0x7f000001/"]) {
		expect(await isPrivateHost(new URL(url).hostname), url).toBe(true);
		let called = false;
		const result = await fetchPage(url, { allowPrivate: false, fetchImpl: (async () => { called = true; return new Response("bad"); }) as typeof fetch });
		expect(result).toHaveProperty("error"); expect(called).toBe(false);
	}
	expect(isPrivateAddress("::ffff:808:808")).toBe(false);
	expect(await isPrivateHost("does-not-exist.invalid")).toBe(true);
	const redirect = (async () => new Response(null, { status: 302, headers: { location: "http://[::ffff:7f00:1]/" } })) as typeof fetch;
	expect(await fetchPage("http://8.8.8.8/", { allowPrivate: false, fetchImpl: redirect })).toHaveProperty("error");
});

test("the public-only transport refuses local names and every private range before connecting", async () => {
	for (const url of ["https://localhost./x", "https://app.localhost/x", "https://printer.local/x", "https://127.1/x", "https://0.0.0.0/x", "https://172.16.0.1/x", "https://100.64.0.1/x", "https://[::]/x", "https://[::ffff:127.0.0.1]/x", "file:///etc/passwd"]) {
		await expect(publicFetch(url), url).rejects.toThrow();
	}
	expect(await isPrivateHost("localhost.")).toBe(true);
});

test("capped reads: the start of a long body, or nothing when it must fit whole", async () => {
	const body = () => new Response("x".repeat(5000));
	expect(await readCapped(body(), 100)).toBe("x".repeat(100));
	expect(await readWithin(body(), 100)).toBeUndefined();
	expect(await readWithin(body(), 5000)).toBe("x".repeat(5000));
});
