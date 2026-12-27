/**
 * Chats and Build sessions on your server (docs/spec/33 PS3, 30 K2 and K7 there): a chat moves to a Piopio Server and back, and while it's
 * there the Mac's engine relays everything the app asks of it. On a server, a chat is the engine's own chat; what
 * moves is its catalog entry, its pi session file (and earlier parts' files), its folder and its attachments, packed
 * here (`packChat`) and unpacked on the other side (`unpackChat`): one code for both directions, on both sides, as
 * agents' `packAgent` and `unpackAgent`.
 *
 * On the Mac a moved chat keeps its catalog entry, with `remote` set and its own files gone (to the Trash): the
 * server's catalog notifications keep its title and state current (`mirror`), and the engine forwards the app's calls
 * for it (`forwardsTo`), except opening and subscribing, which go through a `CloudAgentView` like a cloud agent's.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { ContainerRef, SessionSummary } from "@piopio/protocol";
import { isCodingAgent } from "../coding-agents.js";
import { EngineError } from "../models.js";
import { attachmentsDir } from "../attachment-files.js";
import type { CatalogEntry } from "./catalog-entry.js";

/** What a chat is when it moves: its catalog entry without this machine's paths, and its files. */
export type SessionPack = {
	entry: Record<string, unknown>;
	files: { role: "session" | "segment" | "folder" | "attachment" | "kept"; name: string; index?: number; data: string }[];
};

/** A move carries at most this much (the server's socket takes 64 MB per message, base64 is a third bigger). */
export const MAX_PACK_BYTES = 40 * 1024 * 1024;

/** Methods the Mac answers itself for a chat on the server; every other one with its `ref` goes to the server. */
export const LOCAL_FOR_REMOTE = new Set(["sessions.open", "sessions.subscribe", "sessions.unsubscribe", "sessions.submit", "sessions.abort", "sessions.list", "sessions.delete", "sessions.export", "sessions.moveToCloud", "sessions.moveToMac", "sessions.moveReview", "sessions.cancelMove"]);

/** Fields a pack never carries: this machine's paths and its own bookkeeping. */
const LOCAL_FIELDS = ["sessionFile", "file", "agentFile", "cwd", "projectPath", "worktree", "onDisk", "restoredFromSessionFile", "cloud", "hosted", "remote", "branches", "move"];

/** Why a chat can't move, or nothing. */
export function cannotMove(entry: CatalogEntry): string | undefined {
	if (entry.ref.kind !== "thread" && entry.ref.kind !== "build") return "Only chats and Build sessions move this way.";
	if (entry.temporary) return "A temporary chat stays on this Mac.";
	if (entry.app) return "A chat with an app stays on this Mac, beside its app.";
	const parts = [entry.model, ...(entry.segments ?? []).map((s) => s.model)];
	if (parts.some((m) => m && isCodingAgent(m.provider))) return `Part of this ${entry.ref.kind === "thread" ? "chat" : "session"} ran in a coding agent on this Mac, so it stays here.`;
	if (entry.parent) return "A side conversation moves with the conversation it belongs to.";
	return undefined;
}

/** Every file under `dir`, relative to it. */
function walk(dir: string, base = dir): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
		const path = join(dir, d.name);
		if (d.isDirectory()) return walk(path, base);
		return d.isFile() ? [relative(base, path)] : [];
	});
}

/** A chat's or Build session's entry and files, ready to move. `folder`: a chat's own folder (Build's files go by git), `kept` the ones in `from` that don't (they look like secrets). */
export function packSession(entry: CatalogEntry, where: { folder?: string; home: string; kept?: { from: string; files: string[] } }): SessionPack {
	const why = cannotMove(entry);
	if (why) throw new EngineError("INVALID", why);
	const files: SessionPack["files"] = [];
	let bytes = 0;
	const add = (role: SessionPack["files"][number]["role"], name: string, path: string, index?: number) => {
		bytes += statSync(path).size;
		if (bytes > MAX_PACK_BYTES) throw new EngineError("INVALID", `“${entry.title}” is too big to move (over ${MAX_PACK_BYTES / 1024 / 1024} MB with its files).`);
		files.push({ role, name, ...(index !== undefined ? { index } : {}), data: readFileSync(path).toString("base64") });
	};
	if (entry.sessionFile && existsSync(entry.sessionFile)) add("session", basename(entry.sessionFile), entry.sessionFile);
	(entry.segments ?? []).forEach((s, i) => {
		if (s.sessionFile && existsSync(s.sessionFile)) add("segment", basename(s.sessionFile), s.sessionFile, i);
	});
	if (where.folder) for (const name of walk(where.folder)) add("folder", name, join(where.folder, name));
	const attachments = attachmentsDir(where.home, entry.ref.id);
	for (const name of walk(attachments)) add("attachment", name, join(attachments, name));
	// Never through a link: it could name any file of this machine.
	for (const name of where.kept?.files ?? []) if (lstatSync(join(where.kept!.from, name)).isFile()) add("kept", name, join(where.kept!.from, name));
	const copy: Record<string, unknown> = structuredClone(entry);
	for (const field of LOCAL_FIELDS) delete copy[field];
	if (Array.isArray(copy.segments)) copy.segments = (copy.segments as Record<string, unknown>[]).map(({ sessionFile: _s, agentFile: _a, ...rest }) => rest);
	return { entry: copy, files };
}

/** `name` inside `dir`, or a refusal: a pack names files relative to their folder, never outside it. */
function inside(dir: string, name: string): string {
	const path = resolve(dir, name);
	if (!path.startsWith(resolve(dir) + sep) || name.includes("\0")) throw new EngineError("INVALID", `A moved chat can't write “${name}” there.`);
	return path;
}

/** A pi session file, with this machine's folder as its own (the header's `cwd`; a parent elsewhere is dropped). */
function rehome(data: Buffer, cwd: string): Buffer {
	const text = data.toString("utf8");
	const end = text.indexOf("\n");
	const first = end === -1 ? text : text.slice(0, end);
	try {
		const header = JSON.parse(first) as { type?: string; cwd?: string; parentSession?: string };
		if (header.type !== "session") return data;
		header.cwd = cwd;
		delete header.parentSession;
		return Buffer.from(JSON.stringify(header) + (end === -1 ? "" : text.slice(end)), "utf8");
	} catch {
		return data;
	}
}

/** The ref a pack carries, if it's one Piopio moves. */
export function packRef(pack: SessionPack): ContainerRef {
	const ref = pack.entry?.ref as ContainerRef | undefined;
	const ok = ref && ((ref.kind === "thread" && /^thr_[A-Za-z0-9_-]{1,80}$/.test(ref.id)) || (ref.kind === "build" && /^ses_[A-Za-z0-9_-]{1,80}$/.test(ref.id)));
	if (!ok) throw new EngineError("INVALID", "That isn't a conversation Piopio can move.");
	return { kind: ref.kind, id: ref.id };
}

/**
 * Writes a moved conversation's files here and returns its catalog entry, with this machine's paths. `sessionsDir`:
 * where its pi session files go; `folder`: where it works here (a chat's own folder, a Build session's worktree).
 */
export function unpackSession(pack: SessionPack, where: { sessionsDir: string; folder: string; home: string; /** The folder is in the workshop: what git doesn't bring is handed over instead of written. */ kept?: { name: string; data: Buffer }[] }): CatalogEntry {
	const ref = packRef(pack);
	mkdirSync(where.sessionsDir, { recursive: true, mode: 0o700 });
	const attachments = attachmentsDir(where.home, ref.id);
	const result: CatalogEntry = { ...(structuredClone(pack.entry) as unknown as CatalogEntry), cwd: where.folder };
	for (const field of LOCAL_FIELDS) if (field !== "cwd") delete (result as Record<string, unknown>)[field];
	const segments = (result.segments ?? []).map((s) => ({ ...s }));
	for (const file of pack.files) {
		const data = Buffer.from(file.data, "base64");
		if (file.role === "session" || file.role === "segment") {
			const path = inside(where.sessionsDir, basename(file.name));
			writeFileSync(path, rehome(data, where.folder), { mode: 0o600 });
			if (file.role === "session") result.sessionFile = path;
			else if (file.index !== undefined && segments[file.index]) segments[file.index]!.sessionFile = path;
		} else if (file.role === "kept") {
			if (ref.kind !== "build") continue;
			const path = inside(where.folder, file.name);
			if (where.kept) {
				where.kept.push({ name: relative(where.folder, path), data });
				continue;
			}
			if (existsSync(path)) continue;
			mkdirSync(dirname(path), { recursive: true });
			// A folder of the branch may be a link to somewhere else.
			if (!`${realpathSync(dirname(path))}${sep}`.startsWith(realpathSync(where.folder) + sep)) continue;
			writeFileSync(path, data, { mode: 0o600, flag: "wx" });
		} else {
			if (file.role === "folder" && ref.kind !== "thread") continue;
			const path = inside(file.role === "folder" ? where.folder : attachments, file.name);
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
			writeFileSync(path, data, { mode: 0o600 });
		}
	}
	if (segments.length) result.segments = segments;
	return result;
}

/** A chat's own files here (to the Trash once it moved away). */
export function chatFiles(entry: CatalogEntry, folder: string | undefined, home: string): string[] {
	return [entry.sessionFile, ...(entry.segments ?? []).map((s) => s.sessionFile), folder, attachmentsDir(home, entry.ref.id)].filter((f): f is string => Boolean(f) && existsSync(f!));
}

/** What the server says about a chat, copied onto the Mac's entry for it (its paths and the move stay the Mac's). */
export function mirror(entry: CatalogEntry, summary: SessionSummary): void {
	const keep = { ref: entry.ref, remote: entry.remote, ...(entry.move ? { move: entry.move } : {}) };
	// A chat's folder is the server's own business; a Build session's is how its git calls find it (forwardsTo).
	const { cwd, ...rest } = summary as SessionSummary & { cwd?: string };
	if (entry.ref.kind === "build" && cwd) (rest as Record<string, unknown>).cwd = cwd;
	for (const key of Object.keys(entry) as (keyof CatalogEntry)[]) if (!(key in keep) && key !== "segments") delete entry[key];
	Object.assign(entry, rest, keep);
}

/** A folder Piopio removes after a move away: its files went to the server. */
export function removeFolder(folder: string | undefined): void {
	if (folder && existsSync(folder)) rmSync(folder, { recursive: true, force: true });
}
