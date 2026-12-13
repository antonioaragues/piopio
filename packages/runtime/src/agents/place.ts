/**
 * Where an agent away from the Mac runs, and what that means (docs/spec/30 K4: tools say where they run), so it never
 * promises what it can't do there: the web and the apps connected there are at hand; the Mac's apps go through the
 * owner's Mac while it's on (the Mac Bridge); the Mac's files aren't reachable. One text for both clouds.
 */
import { defineExtension, section } from "@earendil-works/pi-durable";

export type AwayPlace = "cloud" | "server";

const WHERE: Record<AwayPlace, string> = {
	cloud: "You run in the owner's own cloud (their Cloudflare account), so you keep working while their Mac is off. Here you can search the web, read pages, and use the apps connected for the cloud.",
	server: "You run on the owner's own server, so you keep working while their Mac is off. Here you can search the web, read pages, and use the apps and MCP servers set up for the server.",
};

const BROWSER: Record<AwayPlace, string> = {
	cloud: "your browser, when your setup has it on, is in the cloud and has none of the owner's sign-ins.",
	server: "your browser, when your setup has it on, runs on the server and has none of the owner's sign-ins.",
};

/** What the prompt says about where it runs. */
export function placeText(place: AwayPlace): string {
	return `${WHERE[place]} The Mac's apps (Calendar, Reminders, Notes, Mail and Shortcuts) work through the owner's Mac while it's on; when it's away their tools say so: then tell the owner you'll do it when their Mac is back, or set a reminder to try again. The Mac's files aren't reachable from here; ${BROWSER[place]}`;
}

/** The prompt section, as an extension an agent's host installs. */
export function placeExtension(place: AwayPlace) {
	return defineExtension({ name: `piopio-${place}-place`, sections: [section(`${place}-place`, () => placeText(place))] });
}
