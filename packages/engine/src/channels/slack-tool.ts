/**
 * Slack's own command-line tool (Apache-2.0), which makes an agent's app and installs it (docs/spec/63 §5.1). Piopio
 * downloads one version, checks it by its hash and keeps it, with its sign-ins, in its own folder: it isn't the `slack`
 * you may have, nor its account. Everything the tool prints goes through `clean` before anyone reads it: a line for
 * signing in and an app's keys are secrets.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChannelSecrets } from "@piopio/runtime";
import { slackManifest } from "@piopio/runtime";
import { readJsonFile, writeFileAtomic } from "../atomic.js";

const VERSION = "4.17.0";
/** The archives of that version, by platform: what they're called and their SHA-256. */
const ARCHIVES: Record<string, { name: string; sha256: string }> = {
	"darwin-arm64": { name: "macOS_arm64", sha256: "c97fe66080a2e93c9b62a6cee0bd59139e943573bd1e4ba5b2fad685c266b7df" },
	"darwin-x64": { name: "macOS_amd64", sha256: "cba082a23995ff3d87b8b11a6b7b0eccd14df0f4a3c224de5bba48738873c45a" },
	"linux-x64": { name: "linux_amd64", sha256: "989e059911e5862a1c6587066788bea6bf4f745e5899356f49f25158bb43f078" },
	"linux-arm64": { name: "linux_arm64", sha256: "65ebbae420d8fe1ab8dbfb77204a9742453c052f7b110353174b6d0927869505" },
};

/** A workspace someone signed in to: whose sign-in it is, for the sheet and Setup. */
export type SlackSignIn = { team: string; workspace: string; as: string; user: string };
/** An app that was made, with its keys; or one an administrator has to approve first. */
export type SlackMade = { state: "made"; keys: ChannelSecrets } | { state: "waiting" };

type Ran = { code: number | null; out: string };
export type SlackToolHost = {
	/** Its own folder, only the user's to read. */
	dir: string;
	log(line: string): void;
	fetch?: typeof fetch;
	/** Tests: a tool of theirs instead of Slack's. */
	command?: readonly string[];
};

/** What the tool printed, without colours, keys or sign-in lines. */
export const clean = (text: string): string =>
	text
		// biome-ignore lint/suspicious/noControlCharactersInRegex: the tool's colours.
		.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
		.replace(/\bx(?:ox[a-z]|app)[-.][\w.-]+/g, "…")
		.replace(/(\/slackauthticket)\s+\S+/g, "$1 …");

/** How Slack says the sign-in that makes apps has ended. */
const SIGNED_OUT = /\b(invalid_auth|not_authed|token_expired|token_revoked|account_inactive)\b/;

/** The line that says what went wrong. */
function reason(out: string): string {
	const lines = clean(out).split("\n").map((l) => l.replace(/^[^\p{L}\p{N}]+/u, "").trim()).filter(Boolean);
	const line = lines.find((l) => /\([a-z_]+\)\s*$/.test(l)) ?? lines.find((l) => /error|fail|cannot|couldn/i.test(l)) ?? lines.at(-1) ?? "it said nothing";
	return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

export class SlackTool {
	private installing: Promise<string> | undefined;
	/** One run at a time: the tool rewrites its sign-ins when it renews them. */
	private line: Promise<unknown> = Promise.resolve();
	private ticket: string | undefined;

	constructor(private readonly host: SlackToolHost) {}

	/** The workspaces it's signed in to. */
	signIns(): SlackSignIn[] {
		const names = readJsonFile<Record<string, { workspace: string; as: string }>>(this.namesFile, () => ({}));
		return Object.values(this.credentials()).map((c) => ({ team: c.team_id, user: c.user_id, workspace: names[c.team_id]?.workspace ?? c.team_domain, as: names[c.team_id]?.as ?? "" }));
	}

	/** Starts signing in: the line to paste in Slack. A new one replaces the last. */
	async signIn(): Promise<string> {
		const { code, out } = await this.run(["login", "--no-prompt"]);
		const ticket = /\/slackauthticket\s+(\S+)/.exec(out)?.[1];
		if (code !== 0 || !ticket) throw new Error(`Slack's tool couldn't start signing in: ${reason(out)}`);
		this.ticket = ticket;
		return `/slackauthticket ${ticket}`;
	}

	/** Finishes with the code Slack showed. */
	async finish(challenge: string): Promise<SlackSignIn> {
		const code = challenge.trim();
		if (!this.ticket) throw new Error("That line is no longer good. Copy the new one into Slack.");
		if (!/^[A-Za-z0-9][\w-]{0,63}$/.test(code)) throw new Error("That isn't the code. Slack shows it after you confirm.");
		const before = this.credentials();
		const { code: exit, out } = await this.run(["login", "--ticket", this.ticket, "--challenge", code]);
		const after = this.credentials();
		const fresh = Object.values(after).find((c) => c.token !== before[c.team_id]?.token);
		if (exit !== 0 || !fresh) throw new Error(`Slack didn't accept that code: ${reason(out)}`);
		this.ticket = undefined;
		const named = await this.names(fresh.token).catch(() => undefined);
		const names = readJsonFile<Record<string, unknown>>(this.namesFile, () => ({}));
		writeFileAtomic(this.namesFile, JSON.stringify({ ...names, [fresh.team_id]: named ?? { workspace: fresh.team_domain, as: "" } }), { mode: 0o600 });
		return this.signIns().find((s) => s.team === fresh.team_id)!;
	}

	/** Ends a sign-in, at Slack and here. The apps it made go on working. */
	async signOut(team: string): Promise<void> {
		if (!this.credentials()[team]) return;
		const { code, out } = await this.run(["logout", "--team", team]);
		if (code !== 0) this.host.log(`Slack's tool couldn't sign out: ${reason(out)}`);
		this.dropSignIn(team);
	}

	private dropSignIn(team: string): void {
		const { [team]: _gone, ...rest } = this.credentials();
		writeFileAtomic(this.credentialsFile, JSON.stringify(rest), { mode: 0o600 });
	}

	/**
	 * Makes an agent's app in a workspace and installs it, or installs again the one it made before. Its keys come through
	 * a file only this user can read, which is deleted as soon as it's read.
	 */
	async make(team: string, agent: { id: string; name: string; description?: string }): Promise<SlackMade> {
		if (!this.credentials()[team]) throw new Error("Sign in to Slack again: it's no longer signed in there.");
		const project = this.project(agent.id, team);
		const known = existsSync(join(project, ".slack", "apps.json"));
		const first = await this.deploy(project, team, agent);
		if (first.state !== "failed") return first;
		if (SIGNED_OUT.test(first.why)) {
			// Its sign-in ended, which says nothing of the app: it stays as it is, to be made again after the next one.
			this.dropSignIn(team);
			throw new Error("Slack no longer accepts your sign-in there. Sign in again.");
		}
		if (known) {
			// The one it made was removed since: a new one.
			rmSync(project, { recursive: true, force: true });
			const again = await this.deploy(project, team, agent);
			if (again.state !== "failed") return again;
			throw new Error(again.why);
		}
		rmSync(project, { recursive: true, force: true });
		throw new Error(first.why);
	}

	/** What it kept to make an agent's app again. The app itself stays in Slack. */
	forget(agentId: string): void {
		rmSync(join(this.host.dir, "apps", agentId), { recursive: true, force: true });
	}

	private async deploy(project: string, team: string, agent: { name: string; description?: string }): Promise<SlackMade | { state: "failed"; why: string }> {
		const keys = join(project, "keys");
		mkdirSync(join(project, ".slack"), { recursive: true, mode: 0o700 });
		chmodSync(project, 0o700);
		rmSync(keys, { force: true });
		writeFileSync(join(project, "manifest.json"), JSON.stringify(slackManifest(agent)));
		writeFileSync(join(project, "manifest.sh"), "cat manifest.json\n");
		// The keys come in the environment: `printf` is the shell's own, so no other program sees them in its arguments.
		writeFileSync(join(project, "keys.sh"), 'umask 077\nprintf "%s\\n%s\\n" "$SLACK_BOT_TOKEN" "$SLACK_APP_TOKEN" > keys\n');
		writeFileSync(join(project, ".slack", "hooks.json"), JSON.stringify({ hooks: { "get-manifest": "/bin/sh manifest.sh", deploy: "/bin/sh keys.sh" } }));
		try {
			const { code, out } = await this.run(["deploy", "--team", team, "--manifest-source", "local", "--hide-triggers"], project);
			const [bot, app] = existsSync(keys) ? readFileSync(keys, "utf8").split("\n") : [];
			if (code === 0 && bot?.startsWith("xoxb-") && app?.startsWith("xapp-")) return { state: "made", keys: { bot, app, team } };
			if (code === 0 && /request to install|pending|approv/i.test(out)) return { state: "waiting" };
			return { state: "failed", why: `Slack's tool couldn't make the app: ${reason(out)}` };
		} finally {
			rmSync(keys, { force: true });
		}
	}

	private project(agentId: string, team: string): string {
		return join(this.host.dir, "apps", agentId.replace(/[^\w-]/g, "_"), team.replace(/[^\w-]/g, "_"));
	}

	private get credentialsFile(): string {
		return join(this.config, "credentials.json");
	}
	private get namesFile(): string {
		return join(this.config, "piopio-names.json");
	}
	private get config(): string {
		const dir = join(this.host.dir, "config");
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		return dir;
	}

	private credentials(): Record<string, { token: string; team_domain: string; team_id: string; user_id: string }> {
		const all = readJsonFile<Record<string, { token: string; team_domain: string; team_id: string; user_id: string }>>(this.credentialsFile, () => ({}));
		return Object.fromEntries(Object.values(all).filter((c) => c?.token && c.team_id && c.user_id).map((c) => [c.team_id, c]));
	}

	/** What the workspace and the person are called there. */
	private async names(token: string): Promise<{ workspace: string; as: string } | undefined> {
		const response = await (this.host.fetch ?? fetch)("https://slack.com/api/auth.test", { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
		const who = (await response.json()) as { ok?: boolean; team?: string; user?: string };
		return who.ok && who.team ? { workspace: who.team, as: who.user ?? "" } : undefined;
	}

	private run(args: readonly string[], cwd?: string): Promise<Ran> {
		const done = this.line.then(() => this.runNow(args, cwd));
		this.line = done.catch(() => undefined);
		return done;
	}

	private async runNow(args: readonly string[], cwd?: string): Promise<Ran> {
		const [program, ...before] = this.host.command ?? [await this.install()];
		const config = this.config;
		return new Promise((resolve, reject) => {
			const child = spawn(program!, [...before, ...args, "--config-dir", config, "--skip-update", "--no-color"], {
				cwd: cwd ?? config,
				// Nothing of the engine's environment that it doesn't need, and nothing of yours: HOME is its own folder.
				env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: config, LANG: "en_US.UTF-8", SLACK_SKIP_UPDATE: "true", SLACK_DISABLE_TELEMETRY: "true" },
				stdio: ["ignore", "pipe", "pipe"],
			});
			let out = "";
			const take = (chunk: Buffer) => void (out.length < 200_000 && (out += chunk.toString("utf8")));
			child.stdout.on("data", take);
			child.stderr.on("data", take);
			const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
			child.on("error", (error) => (clearTimeout(timer), reject(new Error(`Slack's tool didn't start: ${error.message}`))));
			child.on("close", (code) => (clearTimeout(timer), resolve({ code, out })));
		});
	}

	/** The tool, downloaded the first time it's needed. */
	private install(): Promise<string> {
		return (this.installing ??= this.download().catch((error: unknown) => {
			this.installing = undefined;
			throw error;
		}));
	}

	private async download(): Promise<string> {
		const home = join(this.host.dir, `slack-${VERSION}`);
		const program = join(home, "slack");
		if (existsSync(program)) return program;
		const archive = ARCHIVES[`${process.platform}-${process.arch}`];
		if (!archive) throw new Error("Slack's tool isn't made for this computer. Set it up by hand.");
		let bytes: Buffer;
		try {
			const response = await (this.host.fetch ?? fetch)(`https://github.com/slackapi/slack-cli/releases/download/v${VERSION}/slack_cli_${VERSION}_${archive.name}.tar.gz`, { signal: AbortSignal.timeout(120_000) });
			if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
			bytes = Buffer.from(await response.arrayBuffer());
		} catch (error) {
			throw new Error(`Couldn't download Slack's tool: ${(error as Error).message}. Try again, or set it up by hand.`);
		}
		if (createHash("sha256").update(bytes).digest("hex") !== archive.sha256) throw new Error("Slack's tool didn't download as it should be, so Piopio won't use it. Try again, or set it up by hand.");
		mkdirSync(this.host.dir, { recursive: true, mode: 0o700 });
		const temporary = mkdtempSync(join(this.host.dir, "download-"));
		try {
			writeFileSync(join(temporary, "slack.tar.gz"), bytes);
			await new Promise<void>((resolve, reject) => {
				const tar = spawn("tar", ["-xzf", "slack.tar.gz"], { cwd: temporary, stdio: "ignore" });
				tar.on("error", reject);
				tar.on("close", (code) => (code === 0 ? resolve() : reject(new Error("Slack's tool couldn't be unpacked."))));
			});
			const found = readdirSync(temporary, { recursive: true, withFileTypes: true }).find((f) => f.isFile() && f.name === "slack");
			if (!found) throw new Error("Slack's tool couldn't be unpacked.");
			mkdirSync(home, { recursive: true, mode: 0o700 });
			const from = join(found.parentPath, found.name);
			chmodSync(from, 0o700);
			renameSync(from, program);
			this.host.log(`Slack's tool ${VERSION} is ready.`);
			return program;
		} finally {
			rmSync(temporary, { recursive: true, force: true });
		}
	}
}
