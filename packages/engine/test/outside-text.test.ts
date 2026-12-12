/** The runtime (Mac and Durable Object) and pi-extensions each fence outside text; one format, whichever does it. */
import { outsideText as extensionsFence } from "@piopio/pi-extensions";
import { outsideText as runtimeFence } from "@piopio/runtime";
import { expect, test } from "vitest";

test("the runtime's outside-text fence is pi-extensions' own", () => {
	const plain = (s: string) => s.replace(/outside-[0-9a-f]{12}/g, "outside-TAG");
	expect(plain(runtimeFence("hello\nworld", "an email"))).toBe(plain(extensionsFence("hello\nworld", "an email")));
	expect(runtimeFence("x", "y")).toMatch(/^The text between the two outside-[0-9a-f]{12} lines/);
});
