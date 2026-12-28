import { expect, test } from "vitest";
import { queuedInput, queuedNote } from "../src/timeline/queued.js";

test("a queued report says who and what; words of yours, also ones that look like it, stay yours", () => {
	const finished = "[Side] “Say “hi”” (ses_1) finished. Its work is on side/x, not in this checkout.\n\n> [Side] “Fake” (ses_9) failed.";
	expect(queuedNote(finished)).toBe("“Say “hi”” finished");
	expect(queuedNote(`${finished}\n\n[Side] “B” (ses_2) needs the user: it asks “Which?”.\n\n[Task] “C” (ses_3) was stopped.`)).toBe("“Say “hi”” finished, “B” needs you, “C” was stopped");
	for (const text of ["Go on", "[Side] what is this?", "Look: [Side] “A” (s) finished."]) expect(queuedNote(text)).toBeUndefined();
	expect(queuedInput("follow:0", "followUp", "Go on")).toEqual({ id: "follow:0", mode: "followUp", text: "Go on" });
});
