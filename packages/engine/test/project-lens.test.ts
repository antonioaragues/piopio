import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { detectLens } from "../src/projects.js";

/** A new folder holding these files and folders (a name ending in / is a folder). */
function folder(...names: string[]): string {
	const dir = mkdtempSync(join(tmpdir(), "piopio-lens-"));
	for (const name of names) {
		if (name.endsWith("/")) mkdirSync(join(dir, name), { recursive: true });
		else writeFileSync(join(dir, name), "");
	}
	return dir;
}

it("knows a project by its build files, without git: Android Studio's Kotlin ones and an Xcode project too", () => {
	for (const marks of [["build.gradle.kts"], ["settings.gradle.kts", "app/"], ["settings.gradle"], ["Birds.xcodeproj/"], ["Birds.xcworkspace/"], ["project.yml"], ["pubspec.yaml"], ["package.json"]]) {
		expect(detectLens(folder(...marks)), marks.join(" ")).toBe("build");
	}
});

it("takes other folders for other work, and a folder it can't read too", () => {
	expect(detectLens(folder("Kitchen.md", "photos/"))).toBe("chat");
	expect(detectLens(folder("notes.xcodeproj.txt"))).toBe("chat");
	expect(detectLens(join(tmpdir(), "piopio-no-such-folder"))).toBe("chat");
});
