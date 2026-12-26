import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { UndoableTrash } from "../src/trash.js";

describe("Undo for what went to the Trash", () => {
	const setup = () => {
		const home = mkdtempSync(join(tmpdir(), "piopio-trash-"));
		const file = join(home, "extensions", "hook-lint.ts");
		mkdirSync(join(home, "extensions"));
		writeFileSync(file, "lint");
		return { file, trash: join(home, "Trash"), bin: new UndoableTrash() };
	};

	test("goes to the Trash, and comes back out of it", () => {
		const { file, trash, bin } = setup();
		const id = bin.move(file, trash);
		expect(existsSync(file)).toBe(false);
		expect(readdirSync(trash)).toEqual(["hook-lint.ts"]);
		bin.restore(id);
		expect(readFileSync(file, "utf8")).toBe("lint");
		expect(readdirSync(trash)).toEqual([]);
		expect(() => bin.restore(id)).toThrow(/too late/);
	});

	test("comes back when the Trash can't be read or was emptied", () => {
		const { file, trash, bin } = setup();
		const id = bin.move(file, trash);
		rmSync(trash, { recursive: true });
		bin.restore(id);
		expect(readFileSync(file, "utf8")).toBe("lint");
	});

	test("never over a new file, and still possible once that one is gone", () => {
		const { file, trash, bin } = setup();
		const id = bin.move(file, trash);
		writeFileSync(file, "new");
		expect(() => bin.restore(id)).toThrow(/new hook-lint.ts/);
		expect(readFileSync(file, "utf8")).toBe("new");
		rmSync(file);
		bin.restore(id);
		expect(readFileSync(file, "utf8")).toBe("lint");
	});

	test("nothing to undo after the engine stops", () => {
		const { file, trash, bin } = setup();
		const id = bin.move(file, trash);
		bin.close();
		expect(() => bin.restore(id)).toThrow(/too late/);
		expect(readdirSync(trash)).toEqual(["hook-lint.ts"]);
	});
});
