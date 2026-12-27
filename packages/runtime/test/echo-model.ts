import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";

/** Echoes; `call: <tool> | <json>` calls a tool; `slow` waits for `release`. */
export function echoModel(gate: { release?: () => void }) {
	const faux = fauxProvider({ provider: "faux", models: [{ id: "echo" }] });
	const textOf = (c: unknown) => (typeof c === "string" ? c : (c as { text?: string }[]).map((b) => b.text ?? "").join(""));
	const step = async (context: { messages: readonly { role: string; content: unknown }[] }, options?: { signal?: AbortSignal }) => {
		faux.appendResponses([step as never]);
		const last = context.messages.at(-1)!;
		if (last.role === "toolResult") return fauxAssistantMessage([fauxText(`Done: ${textOf(last.content)}`)]);
		const text = textOf([...context.messages].reverse().find((m) => m.role === "user")!.content).replace(/^\[Sent [^\]\n]*\](\n\n)?/, "");
		const call = /^(?:[^\n]+ wrote in [^\n]+:\n)?call: (\w+) \| (\{.*\})$/s.exec(text.trim());
		if (call) return fauxAssistantMessage([fauxToolCall(call[1]!, JSON.parse(call[2]!) as never)], { stopReason: "toolUse" });
		if (text.startsWith("slow")) await new Promise<void>((r, stopped) => {
			gate.release = r;
			// A real model's request ends when the engine stops.
			options?.signal?.addEventListener("abort", () => stopped(new Error("aborted")), { once: true });
		});
		return fauxAssistantMessage([fauxText(`Echo: ${text}`)]);
	};
	faux.setResponses([step as never]);
	const models = createModels();
	models.setProvider(faux.provider);
	return models;
}
