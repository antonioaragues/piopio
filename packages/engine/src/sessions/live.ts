/**
 * What each open conversation is doing now (running, waiting on you), kept from its own events: a list says it without
 * opening any (the phone's Running, docs/spec/57 PP9). One that isn't open isn't doing anything.
 */
import type { ContainerRef, SessionEvent, SessionStatus } from "@piopio/protocol";

export class LiveStatuses {
	private readonly by = new Map<string, { ref: ContainerRef; status: SessionStatus }>();

	constructor(
		private readonly isOpen: (id: string) => boolean,
		private readonly changed: (ref: ContainerRef, status: SessionStatus) => void,
	) {}

	set(ref: ContainerRef, status: SessionStatus): void {
		const before = this.by.get(ref.id)?.status ?? "idle";
		if (status === "idle") this.by.delete(ref.id);
		else this.by.set(ref.id, { ref: { kind: ref.kind, id: ref.id }, status });
		if (status !== before) this.changed({ kind: ref.kind, id: ref.id }, status);
	}

	observe(ref: ContainerRef, events: readonly SessionEvent[]): void {
		const last = events.findLast((e) => e.type === "state" || e.type === "resnapshot");
		if (last?.type === "state") this.set(ref, last.state.status);
		else if (last?.type === "resnapshot") this.set(ref, last.snapshot.state.status);
	}

	/** Every conversation doing something. */
	list(): { ref: ContainerRef; status: SessionStatus }[] {
		return [...this.by.values()].filter((x) => this.isOpen(x.ref.id));
	}
}
