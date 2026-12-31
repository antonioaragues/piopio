import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import type { Board, IssueRef } from "../src/factories/model.js";
import { FactoryWriteBack } from "../src/factories/write-back.js";
import { GitHub } from "../src/github.js";
import { setup as line } from "./factory-line.js";

// A factory's GitHub issues on a Projects board (docs/spec/56 SF34): the Status field's option for each moment, only for
// an issue that's on the board, never back to an earlier option; and what GitHub says without the project permission.

const BOARD: Board = { project: { id: "PVT_1", name: "Roadmap" }, field: { id: "F_status", name: "Status" }, move: { started: { id: "o2", name: "In progress" }, review: { id: "o3", name: "In review" }, done: { id: "o4", name: "Done" } } };
const ISSUE: IssueRef = { repo: "o/shop", number: 7, url: "https://github.com/o/shop/issues/7", author: "ana", trusted: true, labels: ["factory"], updatedAt: "2026-12-31T10:00:00Z", commentsLeftOut: 0 };

function setup(o: { onBoard?: boolean; option?: string } = {}) {
	const l = line();
	const board = { option: o.option, onBoard: o.onBoard ?? true, sets: [] as string[], fail: undefined as Error | undefined };
	const back = new FactoryWriteBack(l.factories, {} as never, { on: () => true, log: () => {} }, {
		item: async (repo, number, project, field) => {
			if (board.fail) throw board.fail;
			expect([repo, number, project, field]).toEqual(["o/shop", 7, "PVT_1", "Status"]);
			return board.onBoard ? { item: "PVTI_7", ...(board.option ? { option: board.option } : {}), options: ["o1", "o2", "o3", "o4"] } : undefined;
		},
		set: async (project, item, field, option) => {
			board.sets.push(`${project}:${item}:${field}:${option}`);
			board.option = option;
		},
	});
	l.factories.update(l.factory.id, { github: { label: "factory", board: BOARD } });
	const start = async () => {
		await l.runner.checkBase(l.factory.id);
		l.factories.addItem(l.factory.id, { title: "Add the feature", issue: ISSUE, source: "github" });
		await l.runner.kick(l.factory.id);
		return l.settled(l.factories.jobs(l.factory.id).at(-1)!.id);
	};
	return { ...l, board, back, start };
}

test("a GitHub issue moves on its board as the job goes: started, its pull request opened, merged", async () => {
	const s = setup({ option: "o1" });
	let job = await s.start();
	expect(job.gate?.kind).toBe("brief");
	await s.back.look(s.factory.id);
	expect(s.board.sets).toEqual(["PVT_1:PVTI_7:F_status:o2"]);
	job = await s.answer(job, "approve");
	expect(job.gate?.kind).toBe("ship");
	await s.back.look(s.factory.id);
	expect(s.board.option).toBe("o3");
	await s.answer(job, "merge");
	await s.back.look(s.factory.id);
	expect(s.board.option).toBe("o4");
	// Nothing more to write.
	await s.back.look(s.factory.id);
	expect(s.board.sets).toHaveLength(3);
});

test("an issue that isn't on the board, or that someone moved further, is left as it is; a failure is said once", async () => {
	const off = setup({ onBoard: false });
	await off.start();
	await off.back.look(off.factory.id);
	expect(off.board.sets).toEqual([]);

	const further = setup({ option: "o3" });
	const job = await further.start();
	await further.back.look(further.factory.id);
	expect(further.board.sets).toEqual([]);
	expect(further.board.option).toBe("o3");

	const failing = setup({ option: "o1" });
	const j = await failing.start();
	failing.board.fail = new Error("GitHub needs the project permission for Projects boards.");
	await failing.back.look(failing.factory.id);
	expect(failing.back.problem(failing.factory.id)).toBe("#7: GitHub needs the project permission for Projects boards.");
	expect(j.id).not.toBe(job.id);
});

test("a board is kept with its label, changed, or taken away; one that moves nothing isn't saved", async () => {
	const s = setup();
	const f = () => s.factories.get(s.factory.id).sources!.github!;
	expect(f().board).toEqual(BOARD);
	s.factories.update(s.factory.id, { github: { label: "factory" } });
	expect(f().board).toEqual(BOARD);
	s.factories.update(s.factory.id, { github: { label: "bugs" } });
	expect(f()).toMatchObject({ label: "bugs", board: BOARD });
	s.factories.update(s.factory.id, { github: { label: "bugs", board: null } });
	expect(f().board).toBeUndefined();
	expect(() => s.factories.update(s.factory.id, { github: { label: "bugs", board: { ...BOARD, move: {} } } })).toThrow(/Pick where it moves the issue/);
});

const servers: Server[] = [];
afterEach(() => {
	for (const s of servers.splice(0)) s.close();
});

async function api(handle: (body: { query: string; variables: Record<string, unknown> }) => unknown) {
	const server = createServer((req, res) => {
		let text = "";
		req.on("data", (d: Buffer) => (text += d.toString("utf8")));
		req.on("end", () => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify(handle(JSON.parse(text))));
		});
	});
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const secrets = { get: async () => null, set: async () => {}, delete: async () => {} };
	return new GitHub(secrets, { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "t0ken", gh: false });
}

test("GitHub's boards: open ones with their single-select fields, an issue's option there, and a sign-in without project", async () => {
	let scopes = true;
	const github = await api(({ query, variables }) => {
		if (!scopes) return { errors: [{ type: "INSUFFICIENT_SCOPES", message: "Your token has not been granted the required scopes to execute this query. The 'id' field requires one of the following scopes: ['read:project']" }] };
		if (query.includes("projectsV2"))
			return { data: { repository: { projectsV2: { nodes: [
				{ id: "PVT_2", title: "Zeta", closed: false, fields: { nodes: [{}, { id: "F_s", name: "Status", options: [{ id: "a", name: "Todo" }, { id: "b", name: "Done" }] }] } },
				{ id: "PVT_old", title: "Old", closed: true, fields: { nodes: [] } },
				{ id: "PVT_1", title: "Alpha", closed: false, fields: { nodes: [] } },
			] } } } };
		if (query.includes("projectItems")) {
			expect(variables).toMatchObject({ owner: "o", name: "shop", number: 7, project: "PVT_1", field: "Status" });
			return { data: { repository: { issue: { projectItems: { nodes: [{ id: "I_other", project: { id: "PVT_9" } }, { id: "I_7", project: { id: "PVT_1" }, fieldValueByName: { optionId: "b" } }] } } }, node: { field: { options: [{ id: "a" }, { id: "b" }] } } } };
		}
		if (query.includes("updateProjectV2ItemFieldValue")) return { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: variables.item } } } };
		return { errors: [{ message: "unexpected" }] };
	});
	expect(await github.projectBoards("o/shop")).toEqual([
		{ id: "PVT_1", name: "Alpha", fields: [] },
		{ id: "PVT_2", name: "Zeta", fields: [{ id: "F_s", name: "Status", options: [{ id: "a", name: "Todo" }, { id: "b", name: "Done" }] }] },
	]);
	expect(await github.projectItem("o/shop", 7, "PVT_1", "Status")).toEqual({ item: "I_7", option: "b", options: ["a", "b"] });
	await github.setProjectOption("PVT_1", "I_7", "F_s", "a");
	scopes = false;
	await expect(github.projectBoards("o/shop")).rejects.toThrow("GitHub needs the project permission for Projects boards. Sign in to GitHub again in Settings › Connectors, or use a token that has project.");
});
