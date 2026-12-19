/**
 * The two helpers every protocol file builds its schemas with (index.ts and the files beside it, such as factories.ts).
 */
import { Type, type TLiteral, type TSchema, type TUnion } from "typebox";

/** Union of string literals that keeps its literal types. */
export function literals<const T extends readonly string[]>(...values: T): TUnion<{ -readonly [K in keyof T]: TLiteral<T[K]> }> {
	return Type.Union(values.map((v) => Type.Literal(v))) as never;
}

/**
 * Names an exported schema: its JSON Schema `title`, which TypeBox keeps wherever the schema is used, so the Swift
 * generator (src/swift.ts) makes it one Swift type instead of a copy per place. `export const X = named("X", …)`;
 * test/swift.test.ts checks every exported schema is named after itself.
 */
export function named<T extends TSchema>(title: string, schema: T): T {
	return Object.assign(schema, { title });
}
