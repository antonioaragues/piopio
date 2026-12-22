import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * One temporary folder for each test run, deleted when it ends: tests make theirs with `mkdtemp(tmpdir())` and few
 * delete them, which filled a Mac's disk (15 GB in a day, 2026-12-22). A run that's killed can't delete its own, so the
 * next one does. On a Mac it's in /private/tmp, not the long folder `tmpdir()` gives: some tests open a Unix socket inside
 * theirs, and its whole path can't pass 103 characters.
 */
const NAME = /^pt-(\d+)$/;

function running(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** What a process a test left behind is still writing can stay for the next run. */
function remove(folder: string): void {
	try {
		rmSync(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
	} catch {}
}

export default function setup(): () => void {
	const outside = process.env.TMPDIR;
	const base = process.platform === "darwin" ? "/private/tmp" : tmpdir();
	for (const name of readdirSync(base)) {
		const pid = NAME.exec(name)?.[1];
		if (pid && (Number(pid) === process.pid || !running(Number(pid)))) remove(join(base, name));
	}
	const folder = join(base, `pt-${process.pid}`);
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	// Before the workers start, so they and what they launch get it.
	process.env.TMPDIR = folder;
	return () => {
		if (outside === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = outside;
		remove(folder);
	};
}
