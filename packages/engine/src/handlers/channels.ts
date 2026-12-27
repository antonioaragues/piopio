/** The engine's `channels.*` methods (docs/spec/63 §4.4, §5.1): channels/service.ts does the work. */
import type { Params, Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function channelsHandlers(engine: Engine): Handlers<"channels"> {
	// Asked for when it's used: the handlers are made before the engine has it.
	const service = () => engine.channelsService;
	return {
		"channels.status": async (params, _call) => (await service().status((params as Params<"channels.status">).agent)) satisfies Result<"channels.status">,
		"channels.slackSignIn": async (_params, _call) => {
			try {
				return { line: await engine.slackTool.signIn() } satisfies Result<"channels.slackSignIn">;
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
		},
		"channels.slackCode": async (params, _call) => (await service().code((params as Params<"channels.slackCode">).code)) satisfies Result<"channels.slackCode">,
		"channels.slackSignOut": async (params, _call) => {
			await engine.slackTool.signOut((params as Params<"channels.slackSignOut">).team);
			return {} satisfies Result<"channels.slackSignOut">;
		},
		"channels.slackMake": async (params, _call) => {
			const p = params as Params<"channels.slackMake">;
			return (await service().make(p.agent, p.team)) satisfies Result<"channels.slackMake">;
		},
		"channels.slackCancel": async (params, _call) => {
			service().cancel((params as Params<"channels.slackCancel">).agent);
			return {} satisfies Result<"channels.slackCancel">;
		},
		"channels.slackPage": async (params, _call) => ({ url: service().page((params as Params<"channels.slackPage">).agent) }) satisfies Result<"channels.slackPage">,
		"channels.slackKeys": async (params, _call) => {
			const p = params as Params<"channels.slackKeys">;
			return (await service().keys(p.agent, p.keys, p.owner)) satisfies Result<"channels.slackKeys">;
		},
		"channels.disconnect": async (params, _call) => {
			const p = params as Params<"channels.disconnect">;
			await service().disconnect(p.agent, p.channel);
			return {} satisfies Result<"channels.disconnect">;
		},
		"channels.approve": async (params, _call) => {
			const p = params as Params<"channels.approve">;
			await service().approve(p.agent, p.channel, p.on);
			return {} satisfies Result<"channels.approve">;
		},
		"channels.prefer": async (params, _call) => {
			const p = params as Params<"channels.prefer">;
			await service().prefer(p.agent, p.channel);
			return {} satisfies Result<"channels.prefer">;
		},
		"channels.answerIn": async (params, _call) => {
			const p = params as Params<"channels.answerIn">;
			await service().answerIn(p.agent, p.channel, p.place, p.on);
			return {} satisfies Result<"channels.answerIn">;
		},
		"channels.letIn": async (params, _call) => {
			const p = params as Params<"channels.letIn">;
			await service().letIn(p.agent, p.channel, p.person);
			return {} satisfies Result<"channels.letIn">;
		},
	};
}
