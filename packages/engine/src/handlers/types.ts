/** The shape of a method's handler (handlers/index.ts). */
import type { MethodName, Params, Result } from "@piopio/protocol";
import type { RpcConnection } from "../rpc/connection.js";

/** The connection a call came on, and the subscriptions it owns (closed with it). */
export type Call = { conn: RpcConnection; owned: Set<string> };

export type Handler<M extends MethodName> = (params: Params<M>, call: Call) => Promise<Result<M>>;

/**
 * Every method has a handler here. The ones a cloud answers (`agents.deploy`, `export`, `retire`, `definition`,
 * `status`, `server.secrets`) are answered by an engine running as a Piopio Server (docs/spec/33), and refused by the
 * Mac's, which calls them on its cloud instead.
 */
export type LocalMethod = MethodName;

/** The handlers of the methods whose name starts with `prefix.`, every one of them. */
export type Handlers<Prefix extends string> = { [M in Extract<LocalMethod, `${Prefix}.${string}`>]: Handler<M> };

/** Every method's handler but `engine.hello`, which server.ts answers itself (it signs the connection in). */
export type AllHandlers = { [M in Exclude<LocalMethod, "engine.hello">]: Handler<M> };
