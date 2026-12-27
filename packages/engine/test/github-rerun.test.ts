import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { GitHub, type Check, type PrStatus } from "../src/github.js";

// Running a pull request's failed CI again (docs/spec/56 SF10).

test("each run with a failed job is asked once, and nothing is asked when a failed check isn't GitHub Actions'", async () => {
	const asked: string[] = [];
	const server = createServer((req, res) => {
		asked.push(`${req.method} ${req.url}`);
		const refused = req.url!.includes("/runs/9/");
		res.writeHead(refused ? 403 : 201, { "Content-Type": "application/json" }).end(JSON.stringify(refused ? { message: "This workflow is already running" } : {}));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	try {
		const github = new GitHub({ get: async () => null, set: async () => {}, delete: async () => {} } as never, { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "t0ken", gh: false });
		const job = (run: number, id: number, conclusion: string): Check => ({ name: `job ${id}`, status: "completed", conclusion, url: `https://github.com/acme/shop/actions/runs/${run}/job/${id}`, jobId: id });
		const status = (checks: Check[]) => ({ repo: "acme/shop", checks }) as PrStatus;
		expect(await github.rerunFailed(status([job(7, 1, "failure"), job(7, 2, "failure"), job(8, 3, "success")]))).toBe(true);
		expect(asked).toEqual(["POST /repos/acme/shop/actions/runs/7/rerun-failed-jobs"]);
		asked.length = 0;
		expect(await github.rerunFailed(status([job(7, 1, "failure"), { name: "external", status: "completed", conclusion: "failure", url: "https://ci.example.com/1" }]))).toBe(false);
		expect(await github.rerunFailed(status([job(7, 1, "success")]))).toBe(false);
		expect(asked).toEqual([]);
		await expect(github.rerunFailed(status([job(9, 4, "failure")]))).rejects.toThrow(/already running/);
	} finally {
		server.close();
	}
});
