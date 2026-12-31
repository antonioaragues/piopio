/**
 * The engine's `comments.*` methods (docs/spec/71): a conversation's comments on what you see. server.ts checks the
 * params against the protocol before calling them. A new `comments.*` method in packages/protocol goes here:
 * handlers/index.ts doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import { submitInput } from "./sessions.js";
import type { Handlers } from "./types.js";

export function commentsHandlers(engine: Engine): Handlers<"comments"> {
	return {
		"comments.list": async (params, _call) => {
			const p = params as Params<"comments.list">;
			return engine.sessions.comments.list(p.ref) satisfies Result<"comments.list">;
		},
		"comments.send": async (params, _call) => {
			const p = params as Params<"comments.send">;
			const comments = engine.sessions.comments;
			let composed;
			try {
				composed = comments.compose(p.ref, p.surface, p.comments, p.note, p.page);
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
			const undo = comments.keep(p.ref, composed);
			try {
				const { disposition } = await submitInput(engine, p.ref, { text: composed.text, attachments: composed.attachments }, "followUp");
				return { ids: composed.batch.ids, disposition } satisfies Result<"comments.send">;
			} catch (error) {
				undo();
				throw error;
			}
		},
		"comments.after": async (params, _call) => {
			const p = params as Params<"comments.after">;
			try {
				engine.sessions.comments.after(p.ref, p.id, p.answer, p.data);
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
			return {} satisfies Result<"comments.after">;
		},
		"comments.viewing": async (params, _call) => {
			const p = params as Params<"comments.viewing">;
			engine.sessions.comments.viewing(p.ref, p.surface, p.open);
			return {} satisfies Result<"comments.viewing">;
		},
		"comments.resolve": async (params, _call) => {
			const p = params as Params<"comments.resolve">;
			engine.sessions.comments.resolve(p.ref, p.ids, p.resolved);
			return {} satisfies Result<"comments.resolve">;
		},
		"comments.delete": async (params, _call) => {
			const p = params as Params<"comments.delete">;
			engine.sessions.comments.delete(p.ref, p.id);
			return {} satisfies Result<"comments.delete">;
		},
	};
}
