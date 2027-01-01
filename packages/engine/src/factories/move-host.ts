/** What a factory's move needs of the engine around it (docs/spec/56 SF42): on this Mac (moves.ts) and on a server (arrivals.ts). */
import { CONNECTOR_OF, TRACKERS } from "./trackers.js";
import type { Tracker } from "./model.js";
import type { SessionPack } from "@piopio/protocol";
import { take } from "./lookback-host.js";
import { factoryView, rulesView } from "../handlers/factories.js";
import { serverProject } from "../handlers/sessions.js";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import { modelThere } from "../sessions/move-review.js";
import type { ArrivalsHost } from "./arrivals.js";
import { modelOf } from "./engine-host.js";
import type { MovesHost } from "./moves.js";

const conversationsOf = (engine: Engine, factory: string) => engine.sessions.list().filter((s) => s.factory?.factory === factory);

export function arrivalsHost(engine: Engine, log: (line: string) => void): ArrivalsHost {
	return {
		async project(repo, trust, setup) {
			if (!(await engine.github.token())) throw new EngineError("AUTH", "Your server isn't signed in to GitHub, so it can't get this project. Sign it in from Settings › Cloud.");
			const path = await serverProject(engine, repo);
			const project = engine.projects.list().find((p) => p.path === path)!;
			if (project.trust !== "trusted") {
				if (!trust) throw new EngineError("INVALID", `${project.name} isn't trusted on your server: a factory runs its scripts and checks with nobody asked.`);
				engine.projects.configure(project.id, { trust: true, ...(setup.network ? { network: setup.network } : {}) });
			}
			// What you set for it on the Mac, where it has nothing of its own here.
			const own = engine.projects.scriptsFor(path);
			engine.projects.configure(project.id, {
				...(setup.check !== undefined && project.check?.source !== "set" ? { check: setup.check } : {}),
				...(setup.setup && !own.setup ? { setup: setup.setup } : {}),
				...(setup.archive && !own.archive ? { archive: setup.archive } : {}),
			});
			const known = new Set(engine.projects.rulesFor(path).filter((r) => r.kind === "host").map((r) => r.pattern));
			for (const pattern of setup.hosts ?? []) if (!known.has(pattern)) engine.projects.addRule(path, { kind: "host", pattern });
			return project.id;
		},
		conversations: (factory) => conversationsOf(engine, factory).map((s) => s.ref.id),
		forget: (id) => engine.sessions.delete({ kind: "build", id }),
		log,
	};
}

/** On a server: whether a factory of `repo` could run here, and what's missing. */
export async function roomFor(engine: Engine, repo: string): Promise<{ why?: string; gitHub: boolean; trusted: boolean; models: string[]; scenarios: boolean; rules: boolean; trackers: Tracker[] }> {
	const why = engine.factoriesNotHere();
	let trusted = false;
	for (const p of engine.projects.list()) {
		if (!engine.workshop?.projectAt(p.path)) continue;
		const r = await engine.github.repoOf(p.path).catch(() => undefined);
		if (r && `${r.owner}/${r.name}`.toLowerCase() === repo.toLowerCase()) trusted = p.trust === "trusted";
	}
	return { ...(why ? { why } : {}), gitHub: Boolean(await engine.github.token()), trusted, models: [`${engine.hub.defaultModel.provider}/${engine.hub.defaultModel.id}`], scenarios: true, rules: true, trackers: TRACKERS.filter((t) => engine.connectors.accounts(CONNECTOR_OF[t]).length > 0) };
}

export function movesHost(engine: Engine, log: (line: string) => void): MovesHost {
	return {
		cloud: () => (engine.cloud.connected ? (engine.cloud.config()?.kind === "server" ? "server" : "worker") : undefined),
		call: (method, params) => {
			if (!engine.cloud.connected) throw new EngineError("INVALID", "No server is connected. Set one up in Settings › Cloud.");
			return engine.cloud.serverCall(method, params);
		},
		ready: async () => (await engine.cloud.serverHello()).capabilities.factories,
		project: (id) => {
			const p = engine.projects.list().find((x) => x.id === id && !x.missing);
			return p && { id: p.id, name: p.name, path: p.path, branch: p.branch ?? "main" };
		},
		repoOf: async (path) => {
			const r = await engine.github.repoOf(path);
			return `${r.owner}/${r.name}`;
		},
		setupOf: async (path) => {
			const project = engine.projects.list().find((p) => p.path === path);
			const scripts = engine.projects.scriptsFor(path);
			const network = engine.projects.networkFor(path);
			const hosts = engine.projects.rulesFor(path).filter((r) => r.kind === "host").map((r) => r.pattern);
			return { ...(project?.check?.source === "set" ? { check: project.check.command ?? "" } : project?.check?.source === "off" ? { check: "" } : {}), ...(scripts.setup ? { setup: scripts.setup } : {}), ...(scripts.archive ? { archive: scripts.archive } : {}), ...(network !== "open" ? { network } : {}), ...(hosts.length ? { hosts } : {}) };
		},
		there: (model, offered) => {
			const got = modelThere(modelOf(model), offered)!;
			return { model: `${got.model.provider}/${got.model.id}`, changed: got.changed };
		},
		view: (factory) => factoryView(engine, factory),
		rules: (factory, there) => rulesView(engine, factory, there),
		take: (factory, give) => take(engine, factory, give),
		changed: (factory) => {
			engine.factories.announce(factory);
			void engine.decisions?.refresh("factory");
		},
		watch: () => engine.sessions.watchServer(),
		keepConversation: (pack, project) => engine.sessions.keepHistory(pack as SessionPack, project),
		dropConversations: (factory) => engine.sessions.dropRemote(factory),
		log,
	};
}
