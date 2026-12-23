/**
 * The projects you have in T3 Code and Orca (docs/spec/54 §3.5), so onboarding can offer them with the folders it
 * finds. Only where each project is: not their conversations, settings or keys. Their databases are read from a copy,
 * because SQLite writes beside a file it opens, even just to read it.
 *
 * - T3 Code: `~/.t3/userdata/statev2.sqlite` (`state.sqlite` before it), table `projection_projects`.
 * - Orca: `~/Library/Application Support/orca/profiles/<id>/profile-state.db`, whose `repos` document is a JSON list;
 *   `orca-data.json` in versions before it.
 */
import { constants, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type AppProject = { path: string; app: "T3 Code" | "Orca" };

const MAX_BYTES = 1_000_000_000;

function query(file: string, sql: string): Record<string, unknown>[] {
	if (statSync(file).size > MAX_BYTES) return [];
	const dir = mkdtempSync(join(tmpdir(), "piopio-look-"));
	try {
		const copy = join(dir, "copy.db");
		copyFileSync(file, copy, constants.COPYFILE_FICLONE);
		// What it hasn't folded into the file yet.
		if (existsSync(`${file}-wal`)) copyFileSync(`${file}-wal`, `${copy}-wal`, constants.COPYFILE_FICLONE);
		const db = new DatabaseSync(copy);
		try {
			return db.prepare(sql).all() as Record<string, unknown>[];
		} finally {
			db.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** An app that isn't here, or keeps its things another way by now, has nothing to offer. */
function attempt<T>(work: () => T[]): T[] {
	try {
		return work();
	} catch {
		return [];
	}
}

function t3Projects(folder: string): string[] {
	const file = ["statev2.sqlite", "state.sqlite"].map((n) => join(folder, "userdata", n)).find((f) => existsSync(f));
	if (!file) return [];
	const rows = attempt(() => query(file, "SELECT * FROM projection_projects ORDER BY updated_at DESC"));
	return rows
		.filter((r) => !r.deleted_at && !r.archived_at)
		.map((r) => String(r.workspace_root ?? ""))
		// Its own scratch folders and worktrees aren't projects of yours.
		.filter((p) => !p.startsWith(folder + sep));
}

type OrcaRepo = { path?: unknown; connectionId?: unknown; executionHostId?: unknown };

/** Orca's repositories on this Mac: not the ones on another machine. */
function orcaPaths(repos: unknown): string[] {
	if (!Array.isArray(repos)) return [];
	return (repos as OrcaRepo[]).filter((r) => r && typeof r.path === "string" && !r.connectionId && (!r.executionHostId || r.executionHostId === "local")).map((r) => r.path as string);
}

function orcaProjects(folder: string): string[] {
	const json = (file: string) => attempt(() => orcaPaths((JSON.parse(readFileSync(file, "utf8")) as { repos?: unknown }).repos));
	const profiles = attempt(() => readdirSync(join(folder, "profiles"))).map((id) => join(folder, "profiles", id));
	const found = profiles.flatMap((dir) => {
		const db = join(dir, "profile-state.db");
		if (!existsSync(db)) return json(join(dir, "orca-data.json"));
		return attempt(() => query(db, "SELECT payload FROM profile_state_documents WHERE domain = 'repos'")).flatMap((r) => attempt(() => orcaPaths(JSON.parse(String(r.payload)))));
	});
	return profiles.length ? found : json(join(folder, "orca-data.json"));
}

/** Each project once, if its folder is still there. */
export function otherAppsProjects(home = homedir(), t3 = process.env.T3CODE_HOME || join(home, ".t3")): AppProject[] {
	const all: AppProject[] = [
		...t3Projects(t3).map((path) => ({ path, app: "T3 Code" as const })),
		...orcaProjects(join(home, "Library", "Application Support", "orca")).map((path) => ({ path, app: "Orca" as const })),
	];
	const seen = new Set<string>();
	return all.filter(({ path }) => {
		if (!isAbsolute(path) || path === home || seen.has(path)) return false;
		seen.add(path);
		return attempt(() => [statSync(path).isDirectory()])[0] === true;
	});
}
