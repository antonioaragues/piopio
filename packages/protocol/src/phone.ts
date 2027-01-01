/**
 * What a paired phone may ask (docs/spec/57 PP5, §5.4), and what it signs (PP3, §5.2). Your cloud's gateway and the
 * Mac read the same table: the gateway to refuse early, the Mac because it doesn't trust the gateway. index.ts spreads
 * the `phones.*` methods in; the gateway is packages/runtime/src/phones.ts, the Mac's side packages/engine/src/phones.ts.
 */
import { Type, type Static, type TSchema } from "typebox";
import type { MethodName } from "./index.js";
import { named } from "./schema-kit.js";

/** A phone paired with this Mac, for Settings › Cloud › Phones. */
export const PhoneInfo = named("PhoneInfo", Type.Object({
	id: Type.String(),
	/** As the phone named itself ("Ana's iPhone"). */
	name: Type.String(),
	addedAt: Type.String(),
	/** The last request this Mac took from it. */
	lastSeen: Type.Optional(Type.String()),
	/** Its app is open and reaching this Mac now. */
	connected: Type.Boolean(),
}));
export type PhoneInfo = Static<typeof PhoneInfo>;

export const phoneMethods = {
	"phones.list": { params: Type.Object({}), result: Type.Object({ phones: Type.Array(PhoneInfo) }) },
	/** Add a phone (57 §5.1): what its QR code says, good for one scan until `expiresAt`. A new one replaces the last. */
	"phones.pair": { params: Type.Object({}), result: Type.Object({ code: Type.String(), expiresAt: Type.String() }) },
	/** The code on screen stops working (its sheet was closed). */
	"phones.cancelPair": { params: Type.Object({}), result: Type.Object({}) },
	/** Forgets a phone (PP16): this Mac refuses it at once. `cloud`: whether your cloud heard too; if not, it does when it's back. */
	"phones.remove": { params: Type.Object({ id: Type.String() }), result: Type.Object({ cloud: Type.Boolean() }) },
} satisfies Record<string, { params: TSchema; result: TSchema }>;

export const phoneNotifications = {
	/** The paired phones changed; `added`: the one that just scanned the code. */
	"phones.changed": Type.Object({ phones: Type.Array(PhoneInfo), added: Type.Optional(Type.String()) }),
} satisfies Record<string, TSchema>;

/**
 * The table (PP5): every method of the protocol, and whether a phone may call it. A new method doesn't compile until it
 * has an entry; "no" is the answer unless a phone needs it.
 */
export const PHONE_ACCESS: Record<MethodName, "read" | "act" | "no"> = {
	"sessions.list": "read",
	"sessions.live": "read",
	"sessions.open": "read",
	"sessions.subscribe": "read",
	"sessions.unsubscribe": "read",
	"sessions.changes": "read",
	"sessions.diff": "read",
	"projects.list": "read",
	"agents.get": "read",
	"agents.conversations": "read",
	"agents.status": "read",
	"cloud.status": "read",
	"decisions.list": "read",
	"decisions.get": "read",

	"sessions.submit": "act",
	"sessions.abort": "act",
	"sessions.queue.remove": "act",
	// The iPhone has no Send now yet.
	"sessions.queue.steer": "no",
	"sessions.worktree.adopted": "no",
	"sessions.create": "act",
	"decisions.answer": "act",
	// Editing what waits is the Mac's (59 §5).
	"decisions.revise": "no",

	// The Mac's only: settings, models and keys, apps, projects, approval modes, the terminal, git, deleting.
	"aboutMe.change": "no", "aboutMe.get": "no", "aboutMe.set": "no", "aboutMe.undo": "no", "agents.create": "no", "agents.decide": "no", "agents.definition": "no",
	"agents.deploy": "no", "agents.export": "no", "agents.files": "no", "agents.files.add": "no", "agents.files.delete": "no", "agents.files.note": "no",
	"agents.memory": "no", "agents.move": "no", "agents.moveReview": "no", "agents.pause": "no", "agents.retire": "no", "agents.runNow": "no",
	"agents.runs": "no", "agents.save": "no", "agents.templates": "no", "agents.trace": "no", "agents.triggers": "no", "agents.undo": "no",
	"apps.allow": "no", "apps.close": "no", "apps.conversation": "no", "apps.open": "no", "apps.refresh": "no", "apps.revoke": "no",
	"apps.schedule": "no", "apps.undo": "no", "automations.add": "no", "automations.dismissMigrationReport": "no", "automations.get": "no",
	"automations.list": "no", "automations.migrationReport": "no", "automations.remove": "no", "automations.restore": "no", "automations.run": "no",
	"automations.runs": "no", "automations.update": "no", "browser.liveInput": "no", "browser.liveStart": "no", "browser.liveStop": "no",
	"browser.setSite": "no", "browser.sites": "no", "catalog.search": "no", "cloud.backup": "no", "cloud.cancel": "no", "cloud.cancelSignIn": "no",
	"cloud.connect": "no", "cloud.disconnect": "no", "cloud.dismiss": "no", "cloud.githubCancelSignIn": "no", "cloud.githubSignIn": "no",
	"cloud.githubSignOut": "no", "cloud.githubStatus": "no", "cloud.operation": "no", "cloud.pair": "no", "cloud.private": "no", "cloud.remove": "no",
	"cloud.removeLeft": "no", "cloud.rent": "no", "cloud.rentOptions": "no", "cloud.restore": "no", "cloud.serverCommand": "no", "cloud.setup": "no",
	"cloud.signIn": "no", "cloud.signInOffered": "no", "cloud.sshCheck": "no", "cloud.sshInstall": "no", "cloud.update": "no", "computer.get": "no",
	"channels.answerIn": "no", "channels.approve": "no", "channels.disconnect": "no", "channels.letIn": "no", "channels.prefer": "no", "channels.slackCancel": "no",
	"channels.slackCode": "no", "channels.slackKeys": "no", "channels.slackMake": "no", "channels.slackPage": "no", "channels.slackSignIn": "no",
	"channels.slackSignOut": "no", "channels.status": "no",
	"computer.set": "no", "computer.setApp": "no", "connectors.calendars": "no", "connectors.cancel": "no", "connectors.adopt": "no", "connectors.cloudApps": "no",
	"connectors.cloudRemove": "no", "connectors.configure": "no", "connectors.connect": "no", "connectors.disconnect": "no", "connectors.list": "no",
	"connectors.setCalendar": "no", "endpoints.check": "no", "endpoints.detect": "no", "endpoints.remove": "no", "endpoints.save": "no",
	"engine.hello": "no", "engine.shutdown": "no", "engine.status": "no", "factories.activate": "no", "factories.cancel": "no", "factories.discard": "no", "factories.preview": "no", "factories.checkBase": "no",
	"factories.create": "no", "factories.diff": "no", "factories.file": "no", "factories.gate": "no", "factories.get": "no", "factories.intake": "no",
	"factories.intake.pick": "no", "factories.items.add": "no", "factories.items.move": "no", "factories.items.remove": "no", "factories.job": "no",
	"factories.jobs": "no", "factories.lightsOut": "no", "factories.lightsOut.seen": "no", "factories.line": "no", "factories.line.check": "no", "factories.line.set": "no", "factories.list": "no", "factories.notCovered": "no", "factories.requeue": "no", "factories.reverted": "no", "factories.lookback.dismiss": "no", "factories.lookback.save": "no", "factories.rules.remove": "no", "factories.rules.set": "no", "factories.rules.take": "no", "factories.resume": "no", "factories.startAnyway": "no",
	"factories.adopt": "no", "factories.conversation": "no", "factories.files": "no", "factories.move": "no", "factories.move.cancel": "no", "factories.move.review": "no", "factories.release": "no", "factories.retire": "no", "factories.room": "no", "factories.scenarios.remove": "no", "factories.scenarios.set": "no", "factories.scenarios.try": "no", "factories.scenarios.write": "no", "factories.seen": "no", "factories.start": "no", "factories.startHere": "no", "factories.stop": "no", "factories.boards": "no", "factories.events": "no", "factories.tracker": "no", "factories.trial": "no", "factories.trial.changed": "no", "factories.trial.plan": "no", "factories.update": "no", "git.branches": "no", "git.checkout": "no", "git.commit": "no",
	"git.diff": "no", "git.log": "no", "git.message": "no", "git.status": "no", "git.suggestBranch": "no", "git.sync": "no", "github.cancelSignIn": "no",
	"github.clone": "no", "github.issues": "no", "github.repos": "no", "github.setToken": "no", "github.signIn": "no", "github.signOut": "no",
	"github.status": "no", "home.agenda": "no", "hooks.delete": "no", "hooks.importClaude": "no", "hooks.list": "no", "hooks.save": "no",
	"hooks.toggle": "no", "hooks.try": "no", "inbox.list": "no", "inbox.read": "no", "learn.answer": "no", "learn.save": "no", "library.add": "no",
	"comments.list": "no", "comments.send": "no", "comments.after": "no", "comments.viewing": "no", "comments.resolve": "no", "comments.delete": "no",
	"library.list": "no", "library.pin": "no", "library.relocate": "no", "library.remove": "no", "library.reorder": "no", "library.restore": "no",
	"library.saved": "no", "library.visual": "no", "mcp.add": "no", "mcp.detect": "no", "mcp.list": "no", "mcp.probe": "no", "mcp.remove": "no",
	"mcp.setChat": "no", "mcp.setEnabled": "no", "mcp.setTool": "no", "mcp.status": "no", "memory.add": "no", "memory.banks": "no",
	"memory.export": "no", "memory.forget": "no", "memory.history": "no", "memory.list": "no", "memory.recall": "no", "memory.reindex": "no",
	"memory.setLearning": "no", "memory.status": "no", "memory.tools": "no", "memory.update": "no", "memory.wipe": "no", "models.images": "no",
	"models.list": "no", "models.onDevice": "no", "models.ping": "no", "onboarding.facts": "no", "onboarding.notes": "no", "onboarding.projects": "no", "onboarding.scan": "no", "outside.enable": "no", "outside.grants.activity": "no",
	"outside.grants.revoke": "no", "outside.grants.update": "no", "outside.local": "no", "outside.status": "no", "packages.install": "no",
	"packages.list": "no", "packages.preview": "no", "packages.remove": "no", "packages.setEnabled": "no", "packages.setResource": "no",
	"packages.update": "no", "phones.cancelPair": "no", "phones.list": "no", "phones.pair": "no", "phones.remove": "no", "projects.add": "no",
	"projects.configure": "no", "projects.coordinator.add": "no", "projects.coordinator.configure": "no", "projects.coordinator.get": "no", "projects.coordinator.moveIn": "no", "projects.coordinator.moveOut": "no", "projects.coordinator.remove": "no", "projects.create": "no", "projects.files": "no", "projects.listDir": "no", "projects.readFile": "no",
	"projects.remove": "no", "projects.writeFile": "no", "providers.answer": "no", "providers.cancelLogin": "no", "providers.list": "no",
	"providers.login": "no", "providers.logout": "no", "providers.models": "no", "providers.saveKey": "no", "providers.setHidden": "no",
	"providers.verifyKey": "no", "secrets.changed": "no", "server.private": "no", "server.secrets": "no", "sessions.adopt": "no",
	"sessions.adoptBuild": "no", "sessions.agentDraft": "no", "sessions.commands": "no", "sessions.compact": "no", "sessions.configure": "no",
	"sessions.continue": "no", "sessions.continueIn": "no", "sessions.delete": "no", "sessions.dismissInterruption": "no", "sessions.edit": "no",
	"sessions.export": "no", "sessions.finish": "no", "sessions.fork": "no", "sessions.fromIssue": "no", "sessions.keep": "no",
	"sessions.cancelMove": "no", "sessions.moveReview": "no", "sessions.moveToCloud": "no", "sessions.moveToMac": "no", "sessions.navigate": "no", "sessions.pack": "no", "sessions.pr.address": "no",
	"sessions.pr.create": "no", "sessions.pr.draft": "no", "sessions.pr.get": "no", "sessions.processOutput": "no", "sessions.processStop": "no",
	"sessions.regenerate": "no", "sessions.rename": "no", "sessions.respond": "no", "sessions.restore": "no", "sessions.retire": "no",
	"sessions.review": "no", "sessions.reviewFinding": "no", "sessions.rewind": "no", "sessions.side.resolve": "no", "sessions.side.start": "no", "sessions.startFromRepo": "no",
	"sessions.startOnCloud": "no", "sessions.switchBranch": "no", "sessions.tree": "no", "settings.get": "no", "settings.set": "no",
	"skills.delete": "no", "skills.get": "no", "skills.list": "no", "skills.save": "no", "stats.activity": "no", "stats.budget.release": "no",
	"stats.budget.set": "no", "stats.budgets": "no", "stats.export": "no", "stats.items": "no", "stats.setup": "no", "stats.spend": "no",
	"stats.storage": "no", "stats.storage.clean": "no", "subagents.delete": "no", "subagents.get": "no", "subagents.list": "no", "subagents.save": "no", "trash.restore": "no",
	"usage.extras": "no", "usage.summary": "no", "watchdog.dismiss": "no", "watchdog.list": "no",
};

/** The notifications a phone gets; any other stays on the Mac. */
export const PHONE_NOTIFICATIONS: readonly string[] = ["session.events", "session.live", "catalog.changed", "projects.changed", "decisions.changed"];

/** Why a phone may not make this call, or undefined when it may. The params are already the protocol's own shape, or are checked after. */
export function phoneRefusal(method: string, params: unknown): string | undefined {
	const access = Object.hasOwn(PHONE_ACCESS, method) ? PHONE_ACCESS[method as MethodName] : "no";
	if (access === "no") return `A phone can't do this (${method.slice(0, 60)}). Do it on your Mac.`;
	const p = (params ?? {}) as Record<string, unknown>;
	if (method === "sessions.submit") {
		// Sent twice after a dropped connection, it's one message.
		if (typeof p.clientRequestId !== "string" || !p.clientRequestId) return "A message from a phone needs its clientRequestId.";
		// `path` would copy a file of the Mac's into the conversation.
		const attachments = (p.input as { attachments?: unknown } | undefined)?.attachments;
		if (Array.isArray(attachments) && attachments.some((a) => a && typeof a === "object" && "path" in a)) return "A phone sends a file's contents, not a path on your Mac.";
	}
	// A chat, as the Mac makes it by default: no folder, no approval mode, no model of its choosing.
	if (method === "sessions.create" && (p.kind !== "thread" || Object.keys(p).some((k) => k !== "kind" && k !== "title"))) return "A phone starts chats only.";
	if (method === "decisions.answer" && (p.plan !== undefined || p.args !== undefined)) return "Edit it on your Mac: a phone answers what it was shown.";
	return undefined;
}

// ── What's signed and sealed (57 §5.1, §5.2) ────────────────────────────────
// Lines, not JSON: Swift and JavaScript would write JSON differently. Nothing before the last field may hold a newline.

/** The version of what a phone and a Mac say to each other (PP15), and the oldest each side still takes. */
export const PHONE_PROTOCOL = 1;
export const OLDEST_PHONE_PROTOCOL = 1;

/** How far from now a signed request's time may be. */
export const PHONE_REQUEST_MS = 2 * 60_000;
/** How long a QR code works. */
export const PHONE_PAIRING_MS = 5 * 60_000;

/** One request as the phone sends it: `call` is the JSON of { method, params }, as text, exactly what was signed. */
export type PhoneRequest = {
	call: string;
	/** Unique: the Mac takes each once. */
	nonce: string;
	/** When it was signed, in ms. */
	at: number;
	/** The Mac's engine run it's for (the gateway says it on connecting): one from before a restart can't be replayed. */
	epoch: string;
	/** ECDSA P-256 over SHA-256 of `phoneRequestText`, r‖s, base64url. */
	signature: string;
};

export function phoneRequestText(phone: string, mac: string, r: Omit<PhoneRequest, "signature">): string {
	return ["piopio-phone-v1", phone, mac, r.epoch, r.nonce, String(r.at), r.call].join("\n");
}

/** What the phone seals with the QR code's secret, which your cloud never sees: a key swapped on the way shows. */
export function phoneSealText(code: string, publicKey: string, name: string): string {
	return ["piopio-pair-v1", code, publicKey, name].join("\n");
}

/** What the Mac seals back, so the phone knows it was its Mac that said yes. */
export function phoneAcceptedText(code: string, phone: string, mac: string): string {
	return ["piopio-paired-v1", code, phone, mac].join("\n");
}
