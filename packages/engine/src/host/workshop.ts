/** The server's side of its workshop (docs/spec/56 SF37, SF41): opens the way out for its commands and checks it holds. */
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NetworkFilter } from "../network-filter.js";
import { Workshop, workshopProblems } from "../workshop/client.js";
import { WORKSHOP_PROTOCOL } from "../workshop/service.js";

/** `problems`: what keeps factories from running here; none means "Ready for factories". `usable`: it answers, and speaks as this engine does. */
export async function startWorkshop(home: string, log: (line: string) => void, o: { waitMs?: number } = {}): Promise<{ workshop: Workshop; problems: string[]; usable: boolean }> {
	const workshop = new Workshop();
	const secret = { path: join(home, "workshop-check"), text: randomBytes(16).toString("hex") };
	let problems: string[];
	let usable = false;
	try {
		await workshop.start();
		// Both containers start at once: the other may need a moment.
		for (const until = Date.now() + (o.waitMs ?? 20_000); Date.now() < until; await new Promise((r) => setTimeout(r, 250))) {
			if (await workshop.hello().then((p) => ((usable = p === WORKSHOP_PROTOCOL), true), () => false)) break;
		}
		writeFileSync(secret.path, secret.text, { mode: 0o600 });
		problems = await workshopProblems(workshop, secret, new NetworkFilter({ rules: () => [], ask: async () => "deny", addRule: () => {} }));
	} catch (error) {
		problems = [`The workshop couldn't be checked: ${(error as Error).message}`];
	} finally {
		rmSync(secret.path, { force: true });
	}
	log(problems.length ? `piopio-server: not ready for factories. ${problems.join(" ")}` : "piopio-server: ready for factories");
	return { workshop, problems, usable };
}
