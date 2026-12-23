/** What onboarding brings from other assistants (docs/spec/54 §3.5, §3.7): notes, pasted answers, T3 Code's and Orca's projects. */
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { otherAppsProjects } from "../src/other-apps.js";
import { claudeCodeNotes, factLines, readFacts } from "../src/what-they-know.js";

const temp = () => mkdtempSync(join(tmpdir(), "piopio-know-"));

test("Claude Code's notes: about you and how you work, newest first, never a project's or a key", () => {
	const home = temp();
	const note = (project: string, name: string, front: string, age: number) => {
		const dir = join(home, "projects", project, "memory");
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, name), `---\nname: x\n${front}\n---\n\nThe body, which isn't shown.\n`);
		const at = Date.now() / 1000 - age;
		utimesSync(join(dir, name), at, at);
	};
	note("-a", "short.md", 'description: "Likes short answers, in \\"plain\\" Spanish"\ntype: user', 300);
	note("-a", "pnpm.md", "description: Uses pnpm, never npm\nmetadata:\n  node_type: memory\n  type: feedback", 100);
	note("-b", "again.md", "description: uses pnpm, never npm\ntype: feedback", 200);
	note("-b", "ships.md", "description: Ships on Thursdays\ntype: project", 10);
	note("-b", "key.md", "description: The API key is hunter2hunter2\ntype: user", 10);
	note("-b", "block.md", "description: >\n  folded\ntype: user", 10);
	note("-b", "MEMORY.md", "description: The index\ntype: user", 10);
	mkdirSync(join(home, "projects", "-c"));
	expect(claudeCodeNotes(home).map((n) => n.text)).toEqual(["Uses pnpm, never npm", 'Likes short answers, in "plain" Spanish']);
	expect(claudeCodeNotes(join(home, "nothing"))).toEqual([]);
});

test("a pasted answer: its bullets, or its lines, without headings, introductions or secrets", () => {
	expect(factLines("Here's what I remember:\n\n## Work\n- **Runs** a small shop\n* Learns the piano\n1. Learns the piano\n- Password: 1234\n- Tools:\n\nAnything else?")).toEqual(["Runs a small shop", "Learns the piano"]);
	expect(factLines("# You\nThis is what I know:\nYou like short answers\nYou live in Zaragoza")).toEqual(["You like short answers", "You live in Zaragoza"]);
	expect(factLines(`- ${"word ".repeat(100)}`)[0]!.length).toBeLessThanOrEqual(240);
});

test("the model reads it; without one, or when it fails, its lines do", async () => {
	let asked = "";
	const read = await readFacts("You like short answers.", async (_system, prompt) => ((asked = prompt), "- Likes short answers"));
	expect(read).toEqual({ facts: ["Likes short answers"] });
	expect(asked).toContain("You like short answers.");
	expect(await readFacts("What a day", async () => "NONE")).toEqual({ facts: [] });
	expect(await readFacts("- One fact")).toEqual({ facts: ["One fact"] });
	expect(await readFacts("- One fact", async () => Promise.reject(new Error("Plan limit reached")))).toEqual({ facts: ["One fact"], problem: "Plan limit reached" });
});

test("T3 Code's and Orca's projects: on this Mac, still there, once, and nothing written beside their files", () => {
	const home = temp();
	const folder = (...p: string[]) => (mkdirSync(join(home, ...p), { recursive: true }), join(home, ...p));
	const shop = folder("Work", "shop"), notes = folder("Work", "notes"), api = folder("Work", "api"), old = folder("Work", "old");
	const t3 = folder(".t3", "userdata");
	const db = new DatabaseSync(join(t3, "statev2.sqlite"));
	db.exec("PRAGMA journal_mode = WAL; CREATE TABLE projection_projects (workspace_root TEXT, updated_at TEXT, deleted_at TEXT, archived_at TEXT)");
	const add = db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?, ?)");
	add.run(shop, "2", null, null);
	add.run(old, "3", "2026-01-01", null);
	add.run(join(home, "gone"), "1", null, null);
	add.run(folder(".t3", "scratch", "hi"), "1", null, null);
	const support = ["Library", "Application Support", "orca", "profiles"];
	const orca = new DatabaseSync(join(folder(...support, "one"), "profile-state.db"));
	orca.exec("CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)");
	orca.prepare("INSERT INTO profile_state_documents VALUES ('repos', ?)").run(JSON.stringify([{ path: shop }, { path: notes, connectionId: null }, { path: old, connectionId: "ssh-1" }, { path: old, executionHostId: "ssh:x" }]));
	orca.close();
	writeFileSync(join(folder(...support, "two"), "orca-data.json"), JSON.stringify({ repos: [{ path: api }] }));
	const before = readdirSync(t3);
	expect(otherAppsProjects(home, join(home, ".t3"))).toEqual([{ path: shop, app: "T3 Code" }, { path: notes, app: "Orca" }, { path: api, app: "Orca" }]);
	expect(readdirSync(t3)).toEqual(before);
	db.close();
	writeFileSync(join(folder("other", ".t3", "userdata"), "statev2.sqlite"), "not a database");
	expect(otherAppsProjects(join(home, "other"), join(home, "other", ".t3"))).toEqual([]);
});
