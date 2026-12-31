/**
 * Coordinators (docs/spec/61): the conversation of a project that starts threads for what you ask, follows them and
 * tells you what matters. This holds which conversation it is (one per project) and its record: what you asked for, in
 * your words, with the threads that work on it and what was decided. How its threads run and report is
 * sessions/children.ts, as for any side conversation; what the model is told is tools/coordinator.ts.
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { ContainerRef, CoordinatorRequest, ModelRef } from "@piopio/protocol";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import { EngineError } from "../models.js";
import type { CatalogEntry } from "./catalog-entry.js";

type CoordinatorRecord = { next: number; requests: CoordinatorRequest[] };

/** Closed requests kept in the record; the context shows the last ten. */
const KEEP_CLOSED = 200;
const MAX_WORDS = 1_000;
const MAX_DECISION = 400;

export interface CoordinatorsHost {
	/** `<home>/coordinators`. */
	dir: string;
	all(): Iterable<CatalogEntry>;
	/** A conversation in the project's folder, on Piopio's own agent. */
	create(params: { kind: "build"; cwd: string; title: string; model: ModelRef }): Promise<ContainerRef>;
	entry(ref: ContainerRef): CatalogEntry;
	/** A model for Piopio's own agent: `wanted` when it is one, else the default or another that is. */
	model(wanted?: ModelRef): Promise<ModelRef | undefined>;
	save(): void;
	/** Which conversation coordinates a project changed: projects.list says it. */
	changed(): void;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export class Coordinators {
	private readonly records = new Map<string, CoordinatorRecord>();
	private readonly adding = new Set<string>();

	constructor(private readonly host: CoordinatorsHost) {}

	/** A project's coordinator, by the project's id. */
	of(project: string): CatalogEntry | undefined {
		return [...this.host.all()].find((e) => e.coordinator?.project === project);
	}

	/** What `projects.list` says about it. */
	info(project: string): { ref: ContainerRef; askFirst: boolean } | undefined {
		const entry = this.of(project);
		return entry && { ref: entry.ref, askFirst: entry.coordinator!.askFirst === true };
	}

	async add(project: { id: string; path: string }, wanted?: ModelRef, askFirst = false): Promise<ContainerRef> {
		if (this.of(project.id) || this.adding.has(project.id)) throw new EngineError("CONFLICT", "This project already has a coordinator.");
		this.adding.add(project.id);
		try {
			const model = await this.host.model(wanted);
			if (!model) throw new EngineError("INVALID", "The coordinator runs on Piopio's agent, which has no model yet: connect a provider in Settings › Models.");
			const ref = await this.host.create({ kind: "build", cwd: project.path, title: "Coordinator", model });
			// A record left by one that went without being removed (its conversation's files were deleted) isn't this one's.
			this.forget(project.id);
			this.host.entry(ref).coordinator = { project: project.id, ...(askFirst ? { askFirst: true as const } : {}) };
			this.host.save();
			this.host.changed();
			return ref;
		} finally {
			this.adding.delete(project.id);
		}
	}

	configure(project: string, change: { askFirst?: boolean }): void {
		const entry = this.need(project);
		if (change.askFirst === true) entry.coordinator!.askFirst = true;
		else if (change.askFirst === false) delete entry.coordinator!.askFirst;
		this.host.save();
		this.host.changed();
	}

	need(project: string): CatalogEntry {
		const entry = this.of(project);
		if (!entry) throw new EngineError("NOT_FOUND", "This project has no coordinator.");
		return entry;
	}

	/** Its record goes with it. */
	forget(project: string): void {
		this.records.delete(project);
		rmSync(this.file(project), { force: true });
	}

	// ── The record (§5.2) ─────────────────────────────────────────────────

	requests(project: string): readonly CoordinatorRequest[] {
		return this.record(project).requests;
	}

	/** An open request, or why there's none, for the model. */
	openRequest(entry: CatalogEntry, id: string): CoordinatorRequest {
		const request = this.record(entry.coordinator!.project).requests.find((r) => r.id === id);
		const open = this.record(entry.coordinator!.project).requests.filter((r) => r.state === "open").map((r) => r.id);
		const instead = "To suggest work the user didn't ask for, use side_propose.";
		if (!request) throw new EngineError("INVALID", `There's no request ${id || "(none given)"}. ${open.length ? `Open ones: ${open.join(", ")}.` : "None is open."} A thread needs one the user made. ${instead}`);
		if (request.state !== "open") throw new EngineError("INVALID", `Request ${id} is ${request.state}, so nothing new starts for it. ${instead}`);
		return request;
	}

	/**
	 * Adds what you asked for. `said` is your whole message: the record keeps your words, so a part the model quoted
	 * wrong (or made up) is replaced by the message itself.
	 */
	addRequest(entry: CatalogEntry, words: string, said: string): CoordinatorRequest {
		const part = squash(words);
		const all = squash(said);
		const kept = part && all.toLowerCase().includes(part.toLowerCase()) ? part : all;
		const record = this.record(entry.coordinator!.project);
		const request: CoordinatorRequest = { id: `r${record.next++}`, words: cut(kept, MAX_WORDS), at: new Date().toISOString(), state: "open", threads: [], decisions: [] };
		record.requests.push(request);
		this.write(entry.coordinator!.project);
		return request;
	}

	updateRequest(entry: CatalogEntry, id: string, change: { state?: CoordinatorRequest["state"]; decision?: string }): CoordinatorRequest {
		const project = entry.coordinator!.project;
		const request = this.record(project).requests.find((r) => r.id === id);
		if (!request) throw new EngineError("NOT_FOUND", `There's no request ${id}.`);
		if (change.decision?.trim()) request.decisions.push(cut(squash(change.decision), MAX_DECISION));
		if (change.state && change.state !== request.state) {
			request.state = change.state;
			if (change.state === "open") delete request.closedAt;
			else request.closedAt = new Date().toISOString();
		}
		this.write(project);
		return request;
	}

	/** A thread works on a request. */
	link(entry: CatalogEntry, id: string, thread: string): void {
		const project = entry.coordinator!.project;
		const request = this.record(project).requests.find((r) => r.id === id);
		if (!request || request.threads.includes(thread)) return;
		request.threads.push(thread);
		this.write(project);
	}

	/** A thread moved out of the coordinator (CO-2) no longer works on a request. */
	unlink(entry: CatalogEntry, id: string, thread: string): void {
		const project = entry.coordinator!.project;
		const request = this.record(project).requests.find((r) => r.id === id);
		if (!request?.threads.includes(thread)) return;
		request.threads = request.threads.filter((t) => t !== thread);
		this.write(project);
	}

	private file(project: string): string {
		return join(this.host.dir, `${project}.json`);
	}

	private record(project: string): CoordinatorRecord {
		let record = this.records.get(project);
		if (!record) {
			record = readJsonFile<CoordinatorRecord>(this.file(project), () => ({ next: 1, requests: [] }));
			this.records.set(project, record);
		}
		return record;
	}

	private write(project: string): void {
		const record = this.record(project);
		const closed = record.requests.filter((r) => r.state !== "open");
		if (closed.length > KEEP_CLOSED) {
			const gone = new Set([...closed].sort((a, b) => (a.closedAt ?? a.at).localeCompare(b.closedAt ?? b.at)).slice(0, closed.length - KEEP_CLOSED));
			record.requests = record.requests.filter((r) => !gone.has(r));
		}
		mkdirSync(this.host.dir, { recursive: true, mode: 0o700 });
		writeFileAtomic(this.file(project), JSON.stringify(record, null, "\t"), { mode: 0o600 });
	}
}
