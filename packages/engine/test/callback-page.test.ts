/** The page a browser shows when a sign-in comes back to Piopio (src/connectors/callback-page.ts). */
import { expect, test } from "vitest";
import { CALLBACK_HEADERS, callbackPage } from "../src/connectors/callback-page.js";

test("a sign-in's page escapes its words and may run or load nothing", () => {
	const html = callbackPage(`Not "connected"`, `<img src=x onerror=alert(1)> & <script>alert(2)</script>`);
	expect(html).not.toMatch(/<img|<script/);
	expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; &lt;script&gt;");
	expect(html).toContain("<title>Not &quot;connected&quot;</title>");
	expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`);
	expect(CALLBACK_HEADERS["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'");
});
