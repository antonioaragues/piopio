/**
 * A server's projects in its Back Up and Restore (docs/spec/56 SF38, 33 §18). Their files are in the workshop, which
 * the engine doesn't open, so each project packs its own folder there, as its own user, and unpacks it there again.
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import type { Workshop } from "../workshop/client.js";

/** In the data folder while a backup is made; a restore puts it there under the other name, for the next start. */
export const PACKED = "workshop-files";
export const RESTORED = "workshop-files.restored";
const NAME = /^([a-z0-9][a-z0-9-]{0,63})\.tgz$/;
/** What was there before a restore stays, set aside, as the data folder's does; a later backup leaves it out. */
const ASIDE = ".before-restore-";

/** Packs each project's folder (its repository, worktrees and checkpoints) into the data folder; the engine stopped. */
export async function packWorkshop(home: string, workshop: Workshop, projects: readonly string[]): Promise<void> {
	const dir = join(home, PACKED);
	rmSync(dir, { recursive: true, force: true });
	if (!projects.length) return;
	mkdirSync(dir, { mode: 0o700 });
	try {
		for (const project of projects) {
			await workshop.stop(project);
			const file = createWriteStream(join(dir, `${project}.tgz`), { mode: 0o600 });
			let err = "";
			const r = await workshop.run(project, `exec tar -czf - --exclude=./tmp --exclude='./${ASIDE}*' .`, { cwd: "..", onOutput: (d, from) => void (from === "out" ? file.write(d) : (err = (err + d.toString()).slice(-2000))) });
			file.end();
			await finished(file);
			if (r.exit !== 0) throw new Error(`The files of ${project} couldn't be backed up: ${err.trim() || `tar exited ${r.exit}`}`);
		}
	} catch (error) {
		rmSync(dir, { recursive: true, force: true });
		throw error;
	}
}

/** After a restore, before the engine starts: each project's files put back, one at a time, so a stop half way goes on. */
export async function unpackWorkshop(home: string, workshop: Workshop, log: (line: string) => void): Promise<void> {
	rmSync(join(home, PACKED), { recursive: true, force: true });
	const dir = join(home, RESTORED);
	if (!existsSync(dir)) return;
	const aside = `${ASIDE}${new Date().toISOString().replace(/[:.]/g, "-")}`;
	for (const name of readdirSync(dir)) {
		const project = NAME.exec(name)?.[1];
		if (!project) continue;
		const r = await workshop.run(project, `mkdir -p ${aside} && for f in repo worktrees checkpoints; do [ ! -e "$f" ] || mv "$f" ${aside}/ || exit 1; done; exec tar -xzf -`, { cwd: "..", input: createReadStream(join(dir, name)) });
		if (r.exit !== 0) {
			log(`piopio-server: the files of ${project} couldn't be restored (${r.err.toString().trim()}); they're still in ${join(dir, name)}`);
			continue;
		}
		rmSync(join(dir, name));
	}
	if (!readdirSync(dir).length) rmSync(dir, { recursive: true });
}
