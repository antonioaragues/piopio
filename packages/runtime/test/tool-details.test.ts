/** What a background command's terminal card holds (protocol ToolDetails "terminal"). */
import { expect, test } from "vitest";
import { endDetails } from "../src/timeline/tool-details.js";

test("a background command's card names its process and says how it ended, or that it was left running", () => {
	const args = { command: "npm test", background: true };
	expect(endDetails("bash", args, { details: { background: { id: "p1", status: "running" } } } as never, "Started in the background as p1", false)).toMatchObject({ type: "terminal", process: "p1" });
	expect(endDetails("bash", args, { details: { background: { id: "p1", status: "exited", exitCode: 3 } } } as never, "", false)).toMatchObject({ process: "p1", ended: { exitCode: 3 } });
	expect(endDetails("bash", args, { details: { ended: { exitCode: 0 } } } as never, "", false)).toMatchObject({ ended: { exitCode: 0 } });
	expect(endDetails("bash", { command: "serve" }, { details: { leftRunning: true } } as never, "", false)).toMatchObject({ leftRunning: true });
	expect(endDetails("bash", { command: "ls" }, undefined, "ok", false)).toEqual({ type: "terminal", command: "ls", exitCode: 0 });
});
