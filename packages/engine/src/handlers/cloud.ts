/**
 * The engine's `cloud.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `cloud.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

/** “A”, “B” and “C”; past five, how many more. */
function listed(names: string[]): string {
	const shown = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names;
	return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
}

/**
 * Refuses to leave the cloud while agents or conversations live there: they'd be lost with it. One that doesn't answer
 * can't give them back, so Disconnect can leave them behind (`leaveBehind`) once the person has read what's lost; Remove
 * deletes the data, so it never does.
 */
async function checkNothingLeft(engine: Engine, leaving: "remove" | "disconnect", leaveBehind = false): Promise<void> {
	const { sessions } = engine;
	const agentsThere = () => sessions.agents.agentList().filter((a) => sessions.agents.isCloud(a.id));
	sessions.noneMoving();
	const factoriesThere = () => engine.factoryMoves.names();
	if (!agentsThere().length && !sessions.remoteTitles().length && !factoriesThere().length) return;

	// Asked there now: what was deleted there, or belongs to a cloud left behind earlier, doesn't hold this one.
	const status = await engine.cloud.status();
	let problem = status.reachable ? undefined : (status.error ?? "no answer");
	if (!problem && sessions.remoteTitles().length) problem = await sessions.syncRemote().then(() => undefined, (error: unknown) => (error as Error).message);
	const up = new Set(status.agents.map((a) => a.id));
	const agents = agentsThere().filter((a) => problem || up.has(a.id)).map((a) => a.name);
	const chats = sessions.remoteTitles().map((t) => `“${t}”`);
	const factories = factoriesThere();
	const count = agents.length + chats.length + factories.length;
	if (!count) return;

	const server = engine.cloud.kind === "server";
	const place = server ? "your server" : "your cloud";
	if (!problem) {
		const lines: string[] = [];
		if (agents.length) lines.push(`${listed(agents)} ${agents.length === 1 ? "runs" : "run"} ${server ? "on" : "in"} ${place}. Move ${agents.length === 1 ? "it" : "them"} to this Mac first.`);
		if (chats.length) lines.push(`${listed(chats)} ${chats.length === 1 ? "is" : "are"} ${server ? "on" : "in"} ${place}. Choose Bring Back to This Mac in ${chats.length === 1 ? "its" : "each one's"} … menu first, or delete ${chats.length === 1 ? "it" : "them"}.`);
		if (factories.length) lines.push(`${listed(factories)} ${factories.length === 1 ? "runs" : "run"} on your server. Bring ${factories.length === 1 ? "it" : "them"} back from ${factories.length === 1 ? "its" : "each one's"} Setup first.`);
		throw new EngineError("INVALID", lines.join(" "));
	}
	const still = `${place[0]!.toUpperCase()}${place.slice(1)} doesn't answer (${problem.replace(/\.$/, "")}), and ${listed([...agents, ...chats, ...factories])} ${count === 1 ? "is" : "are"} still there.`;
	const them = count === 1 ? "it" : "them";
	if (leaving === "remove") throw new EngineError("INVALID", `${still} Removing the server would delete ${them} for good. Try again when it answers. If it won't, Disconnect leaves it as it is.`);
	if (leaveBehind) return;
	const rented = engine.cloud.config()?.machine?.provider === "hetzner";
	throw new EngineError("CONFLICT", `${still} If you disconnect, you lose ${them}, unless ${place} comes back and you connect this Mac to it again before setting up another. Work already pushed to GitHub stays there.${rented ? " Hetzner keeps billing the server until you delete it in its console." : ""}`);
}

export function cloudHandlers(engine: Engine): Handlers<"cloud"> {
	return {
		"cloud.status": async (_params, _call) => {
			return (await engine.cloud.status()) satisfies Result<"cloud.status">;
		},
		"cloud.setup": async (params, _call) => {
			const p = params as Params<"cloud.setup">;
			const r = await engine.cloud.setup(p.apiToken, p.accountId);
			if (r.status) void engine.sessions.agents.refreshCloudAgents();
			return r satisfies Result<"cloud.setup">;
		},
		"cloud.update": async (_params, _call) => {
			return (await engine.cloud.update()) satisfies Result<"cloud.update">;
		},
		"cloud.backup": async (params, _call) => {
			const p = params as Params<"cloud.backup">;
			return (await engine.cloud.backupServer(p.path, p.password)) satisfies Result<"cloud.backup">;
		},
		"cloud.restore": async (params, _call) => {
			const p = params as Params<"cloud.restore">;
			await engine.cloud.restoreServer(p.path, p.password);
			void engine.sessions.agents.refreshCloudAgents();
			return (await engine.cloud.status()) satisfies Result<"cloud.restore">;
		},
		"cloud.signInOffered": async (_params, _call) => {
			return { offered: engine.cloud.signInOffered() } satisfies Result<"cloud.signInOffered">;
		},
		"cloud.signIn": async (_params, _call) => {
			return (await engine.cloud.signIn()) satisfies Result<"cloud.signIn">;
		},
		"cloud.cancelSignIn": async (_params, _call) => {
			engine.cloud.cancelSignIn();
			return {} satisfies Result<"cloud.cancelSignIn">;
		},
		"cloud.operation": async (_params, _call) => {
			const operation = engine.cloud.operations.get();
			return (operation ? { operation } : {}) satisfies Result<"cloud.operation">;
		},
		"cloud.cancel": async (_params, _call) => {
			engine.cloud.operations.cancel();
			return {} satisfies Result<"cloud.cancel">;
		},
		"cloud.dismiss": async (_params, _call) => {
			engine.cloud.operations.dismiss();
			return {} satisfies Result<"cloud.dismiss">;
		},
		"cloud.removeLeft": async (_params, _call) => {
			await engine.cloud.removeLeft();
			return {} satisfies Result<"cloud.removeLeft">;
		},
		"cloud.connect": async (params, _call) => {
			const p = params as Params<"cloud.connect">;
			return (await engine.cloud.connect(p.url, p.token)) satisfies Result<"cloud.connect">;
		},
		"cloud.pair": async (params, _call) => {
			const p = params as Params<"cloud.pair">;
			return (await engine.cloud.pair(p.url, p.code)) satisfies Result<"cloud.pair">;
		},
		"cloud.rentOptions": async (params, _call) => {
			const p = params as Params<"cloud.rentOptions">;
			return (await engine.cloud.rentOptions(p.apiToken)) satisfies Result<"cloud.rentOptions">;
		},
		"cloud.rent": async (params, _call) => {
			const p = params as Params<"cloud.rent">;
			return (await engine.cloud.rent(p.apiToken, { serverType: p.serverType, location: p.location })) satisfies Result<"cloud.rent">;
		},
		"cloud.serverCommand": async (params, _call) => {
			const p = params as Params<"cloud.serverCommand">;
			return { command: engine.cloud.serverCommand(p.address) } satisfies Result<"cloud.serverCommand">;
		},
		"cloud.sshCheck": async (params, _call) => {
			const p = params as Params<"cloud.sshCheck">;
			return (await engine.cloud.sshCheck(p.address)) satisfies Result<"cloud.sshCheck">;
		},
		"cloud.sshInstall": async (params, _call) => {
			const p = params as Params<"cloud.sshInstall">;
			return (await engine.cloud.sshInstall(p.address, { ...(p.port !== undefined ? { port: p.port } : {}), ...(p.installDocker !== undefined ? { installDocker: p.installDocker } : {}) })) satisfies Result<"cloud.sshInstall">;
		},
		"cloud.remove": async (_params, _call) => {
			await checkNothingLeft(engine, "remove");
			await engine.phones?.forgetAll();
			await engine.cloud.removeServer();
			return {} satisfies Result<"cloud.remove">;
		},
		// Your server's own GitHub sign-in (docs/spec/33 PS3): its methods, on the server; its steps come back as
		// `github.auth` notifications, which this Mac passes on to the app.
		"cloud.private": async (params, _call) => {
			const p = params as Params<"cloud.private">;
			return (await engine.cloud.setPrivate(p.on, p.authKey)) satisfies Result<"cloud.private">;
		},
		"cloud.githubStatus": async (_params, _call) => {
			return await engine.cloud.serverCall<Result<"cloud.githubStatus">>("github.status", {});
		},
		"cloud.githubSignIn": async (_params, _call) => {
			engine.relayServerSignIns();
			return await engine.cloud.serverCall<Result<"cloud.githubSignIn">>("github.signIn", {});
		},
		"cloud.githubCancelSignIn": async (params, _call) => {
			const p = params as Params<"cloud.githubCancelSignIn">;
			await engine.cloud.serverCall("github.cancelSignIn", { loginId: p.loginId });
			return {};
		},
		"cloud.githubSignOut": async (_params, _call) => {
			await engine.cloud.serverCall("github.signOut", {});
			return {};
		},
		"cloud.disconnect": async (params, _call) => {
			const p = params as Params<"cloud.disconnect">;
			await checkNothingLeft(engine, "disconnect", p.leaveBehind);
			await engine.phones?.forgetAll();
			await engine.cloud.disconnect();
			return {} satisfies Result<"cloud.disconnect">;
		},
	};
}
