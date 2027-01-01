/**
 * The engine's `connectors.*` methods (docs/spec/03-engine-protocol.md), one handler each. server.ts checks the params
 * against the protocol before calling them. A new `connectors.*` method in packages/protocol goes here: handlers/index.ts
 * doesn't compile until it has one.
 */
import { type Params, type Result } from "@piopio/protocol";
import { ConnectorHub } from "../connectors/hub.js";
import { EngineError } from "../models.js";
import type { Engine } from "../server.js";
import type { Handlers } from "./types.js";

export function connectorsHandlers(engine: Engine): Handlers<"connectors"> {
	return {
		"connectors.list": async (_params, _call) => {
			// Not waited for: what changes comes as connectors.changed.
			void engine.connectors.checkSignIns();
			return { connectors: await engine.connectorInfos() } satisfies Result<"connectors.list">;
		},
		"connectors.adopt": async (params, _call) => {
			const p = params as Params<"connectors.adopt">;
			if (!engine.options.host) throw new EngineError("INVALID", "Only a Piopio Server takes a sign-in made elsewhere.");
			try {
				const account = await engine.connectors.adoptMcp(p.connector, p.state as never);
				return { account: { id: account.id, label: account.label } } satisfies Result<"connectors.adopt">;
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
		},
		"connectors.cloudApps": async (_params, _call) => {
			return (await engine.cloud.cloudApps()) satisfies Result<"connectors.cloudApps">;
		},
		"connectors.cloudRemove": async (params, _call) => {
			const p = params as Params<"connectors.cloudRemove">;
			await engine.cloud.removeCloudApp(p.id);
			return {} satisfies Result<"connectors.cloudRemove">;
		},
		"connectors.connect": async (params, _call) => {
			const p = params as Params<"connectors.connect">;
			try {
				// For your cloud (K4): its own sign-in, whose tokens go to the Worker.
				if (p.forCloud) {
					if (!engine.cloud.connected) throw new Error("Connect your cloud first, in Settings › Cloud.");
					// Your own server takes the apps its factories read issues from (56 FA-1).
					if (engine.cloud.kind === "server" && !(ConnectorHub.FOR_SERVER as readonly string[]).includes(p.connector)) throw new Error("Your server takes Linear and Atlassian for now.");
					return { loginId: engine.connectors.connectForCloud(p.connector, (app, state) => engine.cloud.addCloudApp(app, state)) } satisfies Result<"connectors.connect">;
				}
				return { loginId: engine.connectors.connect(p.connector) } satisfies Result<"connectors.connect">;
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
		},
		"connectors.cancel": async (params, _call) => {
			engine.connectors.cancel((params as Params<"connectors.cancel">).loginId);
			return {};
		},
		"connectors.disconnect": async (params, _call) => {
			await engine.connectors.disconnect((params as Params<"connectors.disconnect">).accountId);
			return {};
		},
		"connectors.configure": async (params, _call) => {
			const p = params as Params<"connectors.configure">;
			await engine.connectors.configure(p.connector, p);
			return {};
		},
		"connectors.calendars": async (params, _call) => {
			const p = params as Params<"connectors.calendars">;
			try {
				return { calendars: (await engine.connectors.calendarList(p.accountId)).map((c) => ({ id: c.id, name: c.name, primary: c.primary, enabled: c.enabled, ...(c.color ? { color: c.color } : {}) })) } satisfies Result<"connectors.calendars">;
			} catch (error) {
				throw new EngineError("INVALID", (error as Error).message);
			}
		},
		"connectors.setCalendar": async (params, _call) => {
			const p = params as Params<"connectors.setCalendar">;
			engine.connectors.setCalendar(p.accountId, p.calendarId, p.enabled);
			return {};
		},
	};
}
