/**
 * GitHub (docs/spec/05-build §8, G4–G8): who you are on GitHub, cloning, pull requests and what happens on them.
 *
 * - **G4 Auth:** `gh auth token` when the GitHub CLI is installed and signed in; else a token from signing in with
 *   GitHub by device code (Piopio's own OAuth App), or one you paste, kept in the app's Keychain (`github.token`).
 * - **G5 Clone** a repository of yours, or any URL.
 * - **G6 Create PR** from a branch: pushed with your token, then opened through the API.
 * - **G7** A PR's state, checks, reviews and comments. **G8** The failing checks' logs (GitHub Actions jobs).
 * - **Issues** (roadmap PAR7): a repository's open issues, and one with its comments, to work on.
 *
 * Who wrote a comment counts (`trusted`): only the repository's owner, members and collaborators are people Piopio
 * may act for. On a public repository anyone can comment, and a comment is text a stranger wrote.
 *
 * The API and the token can be pointed elsewhere for tests (`api`, `token`).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderAuthEvent } from "@piopio/protocol";
import { EngineError } from "./models.js";
import { git, validBranch, workshopOf } from "./git.js";
import { enginePaths } from "./paths.js";

export const SECRET_GITHUB = "github.token";

/**
 * Piopio's own GitHub OAuth App (registered by the owner 2026-12-09, device flow on; docs/setup.md §13). A client ID is
 * public, as the GitHub CLI's is: the device flow has no secret.
 */
/** A Projects (v2) board and its single-select fields. */
export type ProjectBoard = { id: string; name: string; fields: { id: string; name: string; options: { id: string; name: string }[] }[] };

export const GITHUB_CLIENT_ID = "Ov23liHGX8ViuudkZC8j";
/** What Piopio asks for: private repositories and pull requests, the orgs you're in, and changing workflow files. */
/** `project`: moving issues on a Projects board (56 SF34). */
export const GITHUB_SCOPES = "repo read:org workflow project";

/**
 * `home`: where git's short-lived sign-in file goes (Piopio's data folder by default, which the sandbox can't read).
 * `web`, `clientId` and `pollMs` (the length of one of GitHub's polling seconds) point the device flow elsewhere for
 * tests; `emit` gets its steps.
 */
export type GitHubOptions = { api?: string; token?: string; gh?: boolean; home?: string; web?: string; clientId?: string; pollMs?: number; emit?: (loginId: string, event: ProviderAuthEvent) => void };

/** What a device flow's error means, in words for the sign-in sheet. */
function deviceError(error: string): string {
	switch (error) {
		case "expired_token": return "The code expired before it was entered. Try again for a new one.";
		case "access_denied": return "Sign-in was cancelled on GitHub.";
		case "device_flow_disabled": return "Piopio's GitHub app doesn't allow signing in by code. Add a token instead.";
		case "incorrect_client_credentials": return "GitHub doesn't know Piopio's app. Add a token instead.";
		default: return `GitHub didn't sign you in${error ? ` (${error})` : ""}. Try again, or add a token instead.`;
	}
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(new Error("Cancelled."));
		const timer = setTimeout(() => (signal.removeEventListener("abort", stop), resolve()), ms);
		const stop = () => (clearTimeout(timer), reject(new Error("Cancelled.")));
		signal.addEventListener("abort", stop, { once: true });
	});
}

export type Repo = { owner: string; name: string };
export type RepoInfo = { fullName: string; description?: string; private: boolean; cloneUrl: string; updatedAt: string; defaultBranch: string };

export type PullRequest = { repo: string; number: number; url: string; title: string; state: "open" | "closed" | "merged"; draft: boolean; head: string; base: string; headSha: string; mergedBy?: string };
export type Check = { name: string; status: "queued" | "in_progress" | "completed"; conclusion?: string; url?: string; jobId?: number };
export type PrComment = { id: string; author: string; bot: boolean; trusted: boolean; body: string; at: string; url?: string; path?: string; line?: number; kind: "review" | "comment" | "verdict" };
export type IssueInfo = { number: number; title: string; author: string; url: string; labels: string[]; comments: number; updatedAt: string };
export type Issue = IssueInfo & { body: string; trusted: boolean; thread: { author: string; trusted: boolean; body: string; at: string }[] };

/** The repository's own people: what GitHub's `author_association` calls them. */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
/** An open issue as a factory reads it: who wrote it, whether they're one of the repository's people, and its text. */
export type LabeledIssue = IssueInfo & { body: string; trusted: boolean };
export type MergeMethod = "squash" | "merge" | "rebase";
export type PrStatus = PullRequest & { checks: Check[]; summary: "pending" | "passing" | "failing" | "none"; comments: PrComment[] };

type Secrets = { get(name: string, purpose: string): Promise<string | null>; set(name: string, value: string): Promise<void>; delete(name: string): Promise<void> };

/** owner/name from a GitHub remote URL (https or ssh), or undefined. */
export function parseRepo(url: string): Repo | undefined {
	const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.trim());
	return m ? { owner: m[1]!, name: m[2]! } : undefined;
}

function run(command: string, args: string[], timeoutMs = 5000): Promise<string | undefined> {
	return new Promise((resolve) => {
		const child = spawn(command, args, { env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
		let out = "";
		const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
		child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
		child.on("error", () => (clearTimeout(timer), resolve(undefined)));
		child.on("close", (code) => (clearTimeout(timer), resolve(code === 0 ? out.trim() : undefined)));
	});
}

export class GitHub {
	private readonly api: string;

	constructor(
		private readonly secrets: Secrets,
		private readonly options: GitHubOptions = {},
	) {
		this.api = (options.api ?? "https://api.github.com").replace(/\/$/, "");
	}

	/** The token to use, and where it came from. */
	async token(): Promise<{ token: string; via: "gh" | "token" } | undefined> {
		if (this.options.token) return { token: this.options.token, via: "token" };
		if (this.options.gh !== false) {
			const fromGh = await run("gh", ["auth", "token"]);
			if (fromGh) return { token: fromGh, via: "gh" };
		}
		const saved = await this.secrets.get(SECRET_GITHUB, "Pull requests and checks on GitHub").catch(() => null);
		return saved ? { token: saved, via: "token" } : undefined;
	}

	private async request<T>(path: string, init: { method?: string; body?: unknown; text?: boolean; accept?: string } = {}): Promise<T> {
		const auth = await this.token();
		if (!auth) throw new EngineError("AUTH", "Not signed in to GitHub: sign in from Settings › Connectors › GitHub.");
		const res = await fetch(`${this.api}${path}`, {
			method: init.method ?? "GET",
			headers: { Authorization: `Bearer ${auth.token}`, Accept: init.accept ?? (init.text ? "application/vnd.github.v3.raw" : "application/vnd.github+json"), "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Piopio", ...(init.body ? { "Content-Type": "application/json" } : {}) },
			...(init.body ? { body: JSON.stringify(init.body) } : {}),
			redirect: "follow",
		});
		if (!res.ok) {
			const detail = await res.text().catch(() => "");
			const message = (() => {
				try {
					const j = JSON.parse(detail) as { message?: string; errors?: { message?: string }[] };
					return [j.message, ...(j.errors ?? []).map((e) => e.message)].filter(Boolean).join(": ");
				} catch {
					return detail.slice(0, 200);
				}
			})();
			throw new EngineError(res.status === 401 ? "AUTH" : res.status === 404 ? "NOT_FOUND" : "INVALID", `GitHub said ${res.status}${message ? `: ${message}` : ""}`);
		}
		return (init.text ? await res.text() : await res.json()) as T;
	}

	/**
	 * Runs a pull request's failed GitHub Actions jobs again. False, with nothing asked, when a failed check isn't one of
	 * them: it would stay failed. Throws when GitHub refuses (a sign-in that may not, a run that hasn't ended).
	 */
	async rerunFailed(status: PrStatus): Promise<boolean> {
		const failed = status.checks.filter((c) => c.status === "completed" && c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion));
		const runs = failed.map((c) => (c.jobId ? /\/actions\/runs\/(\d+)\//.exec(c.url ?? "")?.[1] : undefined));
		if (!runs.length || runs.some((r) => !r)) return false;
		for (const run of new Set(runs)) await this.request(`/repos/${status.repo}/actions/runs/${run}/rerun-failed-jobs`, { method: "POST" });
		return true;
	}

	// ── G4 ──

	/** Signed in or not, how, and as whom. */
	async status(): Promise<{ connected: boolean; via?: "gh" | "token"; login?: string; error?: string }> {
		const auth = await this.token();
		if (!auth) return { connected: false };
		try {
			const me = await this.request<{ login: string }>("/user");
			return { connected: true, via: auth.via, login: me.login };
		} catch (error) {
			return { connected: false, via: auth.via, error: (error as Error).message };
		}
	}

	/** A token you paste: checked, then kept in the Keychain. */
	async setToken(token: string): Promise<string> {
		const res = await fetch(`${this.api}/user`, { headers: { Authorization: `Bearer ${token.trim()}`, Accept: "application/vnd.github+json", "User-Agent": "Piopio" } });
		if (!res.ok) throw new EngineError("AUTH", "GitHub didn't accept that token.");
		const me = (await res.json()) as { login: string };
		await this.secrets.set(SECRET_GITHUB, token.trim());
		return me.login;
	}

	async signOut(): Promise<void> {
		this.cancelSignIn();
		await this.secrets.delete(SECRET_GITHUB);
	}

	/**
	 * Sign in with GitHub by device code (OAuth device flow, docs/spec/05-build G4): GitHub gives a code, you enter it
	 * on github.com/login/device, and the token it returns is kept in the Keychain like a pasted one. Its steps go to
	 * `emit` with the returned `loginId`. One at a time: starting again cancels the last.
	 */
	signIn(): string {
		this.cancelSignIn();
		const loginId = randomUUID();
		const abort = new AbortController();
		this.login = { id: loginId, abort };
		const emit = (event: ProviderAuthEvent) => {
			if (!abort.signal.aborted) this.options.emit?.(loginId, event);
		};
		void this.deviceFlow(emit, abort.signal)
			.then(() => emit({ type: "done" }))
			.catch((error: Error) => emit({ type: "failed", message: error.message }))
			.finally(() => {
				if (this.login?.id === loginId) this.login = undefined;
			});
		return loginId;
	}

	/** Stops a sign-in by device code (any, or the one with this id). */
	cancelSignIn(loginId?: string): void {
		if (!this.login || (loginId && this.login.id !== loginId)) return;
		this.login.abort.abort();
		this.login = undefined;
	}

	private login?: { id: string; abort: AbortController };

	private async deviceFlow(emit: (event: ProviderAuthEvent) => void, signal: AbortSignal): Promise<void> {
		const web = (this.options.web ?? "https://github.com").replace(/\/$/, "");
		const clientId = this.options.clientId ?? GITHUB_CLIENT_ID;
		const post = async (path: string, form: Record<string, string>) => {
			const res = await fetch(`${web}${path}`, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Piopio" }, body: new URLSearchParams(form).toString(), signal });
			if (!res.ok) throw new EngineError("AUTH", `GitHub said ${res.status} when signing in.`);
			return (await res.json()) as Record<string, unknown>;
		};
		const code = await post("/login/device/code", { client_id: clientId, scope: GITHUB_SCOPES });
		if (typeof code.device_code !== "string" || typeof code.user_code !== "string") throw new EngineError("AUTH", deviceError(String(code.error ?? "")));
		const expiresIn = typeof code.expires_in === "number" ? code.expires_in : 900;
		emit({ type: "device_code", userCode: code.user_code, verificationUri: typeof code.verification_uri === "string" ? code.verification_uri : `${web}/login/device`, expiresInSeconds: expiresIn });
		const pollMs = this.options.pollMs ?? 1000;
		let interval = typeof code.interval === "number" ? code.interval : 5;
		const end = Date.now() + expiresIn * 1000;
		while (Date.now() < end) {
			await sleep(interval * pollMs, signal);
			const answer = await post("/login/oauth/access_token", { client_id: clientId, device_code: code.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
			if (typeof answer.access_token === "string") {
				emit({ type: "progress", message: "Signed in on GitHub. Checking the account…" });
				await this.setToken(answer.access_token);
				return;
			}
			if (answer.error === "authorization_pending") continue;
			// GitHub asks for a longer wait, and says how long; else five more seconds.
			if (answer.error === "slow_down") {
				interval = typeof answer.interval === "number" ? answer.interval : interval + 5;
				continue;
			}
			throw new EngineError("AUTH", deviceError(String(answer.error ?? "")));
		}
		throw new EngineError("AUTH", deviceError("expired_token"));
	}

	/**
	 * git with your token on github.com URLs, so pushing and cloning private repos work without a credential helper.
	 * The token goes in a file only you can read, in Piopio's data folder, which git includes for this one run: on git's
	 * command line, or in its environment, `ps` would show it to every process of yours, sandboxed commands too.
	 */
	async git(cwd: string, args: string[], timeoutMs = 120_000, o: { noHooks?: boolean } = {}): Promise<string> {
		// Your sign-in never goes where a project's commands run: what crosses is a bundle (docs/spec/56 SF39).
		if (workshopOf(cwd)) throw new EngineError("INVALID", "This project is in the workshop: its commits come and go through the server's own copy.");
		const auth = await this.token();
		// Added after any config already passed this way, which stays.
		const config = (add: [string, string][]): Record<string, string> => {
			const n = Number(process.env.GIT_CONFIG_COUNT) || 0;
			return Object.fromEntries([["GIT_CONFIG_COUNT", String(n + add.length)], ...add.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${n + i}`, k], [`GIT_CONFIG_VALUE_${n + i}`, v]])]);
		};
		const own: [string, string][] = o.noHooks ? [["core.hooksPath", "/dev/null"]] : [];
		if (!auth) return git(cwd, args, { timeoutMs, ...(own.length ? { env: config(own) } : {}) });
		const home = this.options.home ?? enginePaths().home;
		mkdirSync(home, { recursive: true, mode: 0o700 });
		const dir = mkdtempSync(join(home, "git-auth-"));
		try {
			const file = join(dir, "config");
			writeFileSync(file, `[http "https://github.com/"]\n\textraheader = AUTHORIZATION: basic ${Buffer.from(`x-access-token:${auth.token}`).toString("base64")}\n`, { mode: 0o600 });
			return await git(cwd, args, { timeoutMs, env: config([...own, ["include.path", file]]) });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}

	// ── G5 ──

	async repos(): Promise<RepoInfo[]> {
		const list = await this.request<{ full_name: string; description: string | null; private: boolean; clone_url: string; updated_at: string; default_branch: string }[]>("/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member");
		return list.map((r) => ({ fullName: r.full_name, ...(r.description ? { description: r.description } : {}), private: r.private, cloneUrl: r.clone_url, updatedAt: r.updated_at, defaultBranch: r.default_branch }));
	}

	/** Clones into `dest` (which must not exist). `source` is owner/name or a URL. */
	async clone(source: string, dest: string): Promise<void> {
		const url = /^[\w.-]+\/[\w.-]+$/.test(source.trim()) ? `https://github.com/${source.trim()}.git` : source.trim();
		// Not an option ("--upload-pack=…" runs a command), nor git's transports that run one (ext::, fd::).
		if (url.startsWith("-") || /^(ext|fd)::/i.test(url)) throw new EngineError("INVALID", `“${source.trim()}” isn't a repository to clone.`);
		const parent = dest.split("/").slice(0, -1).join("/") || "/";
		await this.git(parent, ["clone", "--quiet", "--", url, dest], 600_000);
	}

	// ── G6 ──

	/** The GitHub repository a folder's `origin` points to. */
	async repoOf(cwd: string): Promise<Repo> {
		// In the workshop the project's own commands could change what it says: the engine's own copy is asked.
		const url = (await git(workshopOf(cwd)?.mirrorOf(cwd) ?? cwd, ["config", "--get", "remote.origin.url"]).catch(() => "")).trim();
		const repo = parseRepo(url);
		if (!repo) {
			const host = /^(?:[a-z+]+:\/\/)?(?:[^@/]*@)?([^:/]+\.[^:/]+)[:/]/i.exec(url)?.[1];
			throw new EngineError("INVALID", !url ? "This repository has no origin on GitHub." : host ? `This repository is on ${host}, not on GitHub.` : "Its origin isn't a GitHub repository.");
		}
		return repo;
	}

	/** Pushes `head` to origin, then opens the pull request into `base`. */
	async createPullRequest(cwd: string, input: { head: string; base: string; title: string; body: string; draft?: boolean }): Promise<PullRequest> {
		// Both names are checked before anything is pushed: neither may be read as git's options.
		validBranch(input.head);
		validBranch(input.base);
		await this.pushBranch(cwd, input.head);
		return this.openPullRequest(cwd, input);
	}

	/** Pushes a branch to origin, never with force. `noHooks`: a factory's, which nobody watches (factories/engine-host.ts). */
	async pushBranch(cwd: string, branch: string, o: { noHooks?: boolean } = {}): Promise<void> {
		validBranch(branch);
		await this.repoOf(cwd);
		if (workshopOf(cwd)) {
			await this.push(cwd, `refs/heads/${branch}`, branch);
			await git(cwd, ["branch", "--quiet", `--set-upstream-to=origin/${branch}`, "--", branch]).catch(() => undefined);
		} else await this.git(cwd, ["push", "--quiet", "-u", "--", "origin", `${branch}:${branch}`], undefined, o);
	}

	/** `source` (a commit or a branch) to origin's `branch`, never with force; from the workshop, through the engine's own copy (56 SF39). */
	async push(cwd: string, source: string, branch: string): Promise<void> {
		validBranch(branch);
		const there = workshopOf(cwd);
		if (there) await there.push(cwd, source, branch);
		else await this.git(cwd, ["push", "--quiet", "--", "origin", `${source}:refs/heads/${branch}`]);
	}

	/** What origin's `branch` points to, or nothing when origin has no such branch. */
	async remoteHead(cwd: string, branch: string): Promise<string | undefined> {
		validBranch(branch);
		const out = await this.git(workshopOf(cwd)?.mirrorOf(cwd) ?? cwd, ["ls-remote", "--heads", "--", "origin", `refs/heads/${branch}`]);
		return out.trim().split(/\s+/)[0] || undefined;
	}

	/** Opens a pull request from `head`, which must be on origin already. */
	async openPullRequest(cwd: string, input: { head: string; base: string; title: string; body: string; draft?: boolean }): Promise<PullRequest> {
		validBranch(input.head);
		validBranch(input.base);
		const repo = await this.repoOf(cwd);
		const pr = await this.request<RawPr>(`/repos/${repo.owner}/${repo.name}/pulls`, { method: "POST", body: { title: input.title, body: input.body, head: input.head, base: input.base, draft: input.draft ?? false } });
		return toPr(`${repo.owner}/${repo.name}`, pr);
	}

	/** The newest pull request from `head` (open, closed or merged), or nothing: how a factory tells whether one was opened (56 SF14). */
	async pullRequestFrom(cwd: string, head: string): Promise<PullRequest | undefined> {
		validBranch(head);
		const repo = await this.repoOf(cwd);
		const prs = await this.request<RawPr[]>(`/repos/${repo.owner}/${repo.name}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${repo.owner}:${head}`)}`);
		return prs[0] ? toPr(`${repo.owner}/${repo.name}`, prs[0]) : undefined;
	}

	/** Closes a pull request without merging it. */
	async closePullRequest(cwd: string, number: number): Promise<void> {
		const repo = await this.repoOf(cwd);
		await this.request<RawPr>(`/repos/${repo.owner}/${repo.name}/pulls/${number}`, { method: "PATCH", body: { state: "closed" } });
	}

	/**
	 * Marks a draft pull request ready for review: GitHub's GraphQL `markPullRequestReadyForReview`, since its REST
	 * update can't (56 SF12).
	 */
	async markReady(repo: string, number: number): Promise<void> {
		const pr = await this.request<{ node_id: string; draft?: boolean }>(`/repos/${repo}/pulls/${number}`);
		if (!pr.draft) return;
		const answer = await this.request<{ errors?: { message?: string }[] }>("/graphql", {
			method: "POST",
			body: { query: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }", variables: { id: pr.node_id } },
		});
		if (answer.errors?.length) throw new EngineError("INVALID", `GitHub didn't mark #${number} ready: ${answer.errors.map((e) => e.message).filter(Boolean).join("; ")}`);
	}

	/**
	 * A GraphQL query, its errors said in words. A sign-in without a permission it needs (`project` for Projects boards)
	 * says how to give it: `gh auth refresh` for the GitHub CLI's, signing in again for Piopio's own.
	 */
	private async graphql<T>(query: string, variables: Record<string, unknown>, what: string): Promise<T> {
		const r = await this.request<{ data?: T; errors?: { type?: string; message?: string }[] }>("/graphql", { method: "POST", body: { query, variables } });
		if (r.errors?.length) {
			if (r.errors.some((e) => e.type === "INSUFFICIENT_SCOPES" || /required scopes|read:project/i.test(e.message ?? ""))) {
				const via = (await this.token())?.via;
				throw new EngineError("AUTH", `GitHub needs the project permission for Projects boards. ${via === "gh" ? "Run `gh auth refresh -s project` in Terminal, then try again." : "Sign in to GitHub again in Settings › Connectors, or use a token that has project."}`);
			}
			throw new EngineError("INVALID", `GitHub didn't ${what}: ${r.errors.map((e) => e.message).filter(Boolean).join("; ")}`);
		}
		if (!r.data) throw new EngineError("INVALID", `GitHub didn't ${what}.`);
		return r.data;
	}

	/** The open Projects boards linked to a repository, with their single-select fields and options in their order (56 SF34). */
	async projectBoards(repo: string): Promise<ProjectBoard[]> {
		const [owner, name] = repo.split("/");
		type Field = { id?: string; name?: string; options?: { id: string; name: string }[] };
		const data = await this.graphql<{ repository?: { projectsV2?: { nodes?: ({ id: string; title: string; closed?: boolean; fields?: { nodes?: (Field | null)[] } } | null)[] } } | null }>(
			"query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { projectsV2(first: 50) { nodes { id title closed fields(first: 50) { nodes { ... on ProjectV2SingleSelectField { id name options { id name } } } } } } } }",
			{ owner, name },
			"list the repository's Projects boards",
		);
		return (data.repository?.projectsV2?.nodes ?? [])
			.filter((p): p is NonNullable<typeof p> => !!p && !p.closed)
			.map((p) => ({ id: p.id, name: p.title, fields: (p.fields?.nodes ?? []).filter((f): f is Required<Field> => !!f?.id && !!f.name && Array.isArray(f.options)).map((f) => ({ id: f.id, name: f.name, options: f.options.map((o) => ({ id: o.id, name: o.name })) })) }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	/**
	 * Where an issue is on a board: its item there and the option its field has, with the field's options in their order.
	 * Nothing when the issue isn't on that board.
	 */
	async projectItem(repo: string, number: number, project: string, field: string): Promise<{ item: string; option?: string; options: string[] } | undefined> {
		const [owner, name] = repo.split("/");
		const data = await this.graphql<{ repository?: { issue?: { projectItems?: { nodes?: ({ id: string; project?: { id: string }; fieldValueByName?: { optionId?: string } | null } | null)[] } } | null } | null; node?: { field?: { options?: { id: string }[] } | null } | null }>(
			"query($owner: String!, $name: String!, $number: Int!, $project: ID!, $field: String!) { repository(owner: $owner, name: $name) { issue(number: $number) { projectItems(first: 50) { nodes { id project { id } fieldValueByName(name: $field) { ... on ProjectV2ItemFieldSingleSelectValue { optionId } } } } } } node(id: $project) { ... on ProjectV2 { field(name: $field) { ... on ProjectV2SingleSelectField { options { id } } } } } }",
			{ owner, name, number, project, field },
			`read #${number} on its Projects board`,
		);
		const item = data.repository?.issue?.projectItems?.nodes?.find((n) => n?.project?.id === project);
		if (!item) return undefined;
		return { item: item.id, ...(item.fieldValueByName?.optionId ? { option: item.fieldValueByName.optionId } : {}), options: (data.node?.field?.options ?? []).map((o) => o.id) };
	}

	/** Sets a board item's single-select field to an option. */
	async setProjectOption(project: string, item: string, field: string, option: string): Promise<void> {
		await this.graphql(
			"mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) { updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } } }",
			{ project, item, field, option },
			"move the issue on its Projects board",
		);
	}

	/** Whether anyone can read a repository; nothing when GitHub doesn't say. */
	async visibility(repo: string): Promise<"public" | "private" | undefined> {
		const r = await this.request<{ private?: boolean }>(`/repos/${repo}`).catch(() => undefined);
		return typeof r?.private === "boolean" ? (r.private ? "private" : "public") : undefined;
	}

	/**
	 * The checks a branch requires before a merge (56 SF56), from its protection and from the repository's rules. Both can
	 * be read without being an administrator. A plan without rules answers 403 for them: then there are none.
	 */
	async requiredChecks(repo: string, branch: string): Promise<string[]> {
		validBranch(branch);
		const at = encodeURIComponent(branch);
		type Named = { context: string };
		const [classic, rules] = await Promise.all([
			this.request<{ protection?: { required_status_checks?: { enforcement_level?: string; contexts?: string[]; checks?: Named[] } } }>(`/repos/${repo}/branches/${at}`).then((b) => b.protection?.required_status_checks),
			this.request<{ type: string; parameters?: { required_status_checks?: Named[] } }[]>(`/repos/${repo}/rules/branches/${at}?per_page=100`).catch((error: unknown) => {
				if (/^GitHub said (403|404)\b/.test((error as Error).message) && !/rate limit/i.test((error as Error).message)) return [];
				throw error;
			}),
		]);
		const own = classic && classic.enforcement_level !== "off" ? [...(classic.contexts ?? []), ...(classic.checks ?? []).map((c) => c.context)] : [];
		return [...new Set([...own, ...rules.filter((r) => r.type === "required_status_checks").flatMap((r) => (r.parameters?.required_status_checks ?? []).map((c) => c.context))])];
	}

	/**
	 * Whether GitHub wants a person's review that a pull request doesn't have. Asked because an administrator's merge
	 * goes through without it.
	 */
	async needsReview(repo: string, number: number): Promise<boolean> {
		const [owner, name] = repo.split("/");
		const r = await this.request<{ data?: { repository?: { pullRequest?: { reviewDecision: string | null } | null } | null }; errors?: { message?: string }[] }>("/graphql", {
			method: "POST",
			body: { query: "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewDecision } } }", variables: { owner, name, number } },
		});
		const pr = r.data?.repository?.pullRequest;
		if (!pr) throw new EngineError("INVALID", `GitHub didn't say whether #${number} needs a review${r.errors?.length ? `: ${r.errors.map((e) => e.message).filter(Boolean).join("; ")}` : "."}`);
		return pr.reviewDecision !== null && pr.reviewDecision !== "APPROVED";
	}

	/** The merge methods a repository allows, in the order a factory picks from: squash, then a merge commit, then rebase. */
	async mergeMethods(repo: string): Promise<MergeMethod[]> {
		const r = await this.request<{ allow_squash_merge?: boolean; allow_merge_commit?: boolean; allow_rebase_merge?: boolean }>(`/repos/${repo}`);
		return [r.allow_squash_merge !== false ? "squash" : undefined, r.allow_merge_commit !== false ? "merge" : undefined, r.allow_rebase_merge !== false ? "rebase" : undefined].filter((m): m is MergeMethod => !!m);
	}

	/**
	 * Merges a pull request **at `sha`**: GitHub refuses (409) if its head moved since, so what merges is the commit
	 * that was verified (56 SF12). Returns the merge commit.
	 */
	async mergePullRequest(repo: string, number: number, o: { sha: string; method: MergeMethod; title?: string }): Promise<{ sha: string }> {
		const r = await this.request<{ merged?: boolean; sha?: string; message?: string }>(`/repos/${repo}/pulls/${number}/merge`, { method: "PUT", body: { sha: o.sha, merge_method: o.method, ...(o.title ? { commit_title: o.title } : {}) } });
		if (!r.merged || !r.sha) throw new EngineError("INVALID", `GitHub didn't merge #${number}${r.message ? `: ${r.message}` : "."}`);
		return { sha: r.sha };
	}

	// ── Review (PAR4) ──

	/** A pull request's title, description and diff, for a review by an agent. */
	async pullRequestDiff(repo: string, number: number): Promise<{ title: string; body: string; head: string; base: string; diff: string }> {
		const pr = await this.request<RawPr & { body?: string | null }>(`/repos/${repo}/pulls/${number}`);
		const diff = await this.request<string>(`/repos/${repo}/pulls/${number}`, { text: true, accept: "application/vnd.github.diff" });
		return { title: pr.title, body: pr.body ?? "", head: pr.head.ref, base: pr.base.ref, diff };
	}

	// ── G7 ──

	/** What the checks and statuses on a commit say. One that can't be read counts as having none. */
	private async checksOn(repo: string, sha: string): Promise<Pick<PrStatus, "checks" | "summary">> {
		const [runs, statuses] = await Promise.all([
			this.request<{ check_runs: { name: string; status: Check["status"]; conclusion: string | null; html_url?: string; details_url?: string; id: number }[] }>(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`).catch(() => ({ check_runs: [] })),
			this.request<{ statuses: { context: string; state: string; target_url?: string }[] }>(`/repos/${repo}/commits/${sha}/status`).catch(() => ({ statuses: [] })),
		]);
		const checks: Check[] = [
			...runs.check_runs.map((c) => {
				const job = /\/job\/(\d+)/.exec(c.details_url ?? c.html_url ?? "")?.[1];
				return { name: c.name, status: c.status, ...(c.conclusion ? { conclusion: c.conclusion } : {}), ...(c.html_url ?? c.details_url ? { url: c.html_url ?? c.details_url } : {}), ...(job ? { jobId: Number(job) } : {}) };
			}),
			...statuses.statuses.map((s) => ({ name: s.context, status: s.state === "pending" ? ("in_progress" as const) : ("completed" as const), ...(s.state !== "pending" ? { conclusion: s.state === "success" ? "success" : "failure" } : {}), ...(s.target_url ? { url: s.target_url } : {}) })),
		];
		const failing = checks.some((c) => c.status === "completed" && c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion));
		const summary = !checks.length ? "none" : failing ? "failing" : checks.some((c) => c.status !== "completed") ? "pending" : "passing";
		return { checks, summary };
	}

	/** The head of a branch as GitHub has it, and what its checks say. */
	async branchStatus(repo: string, branch: string): Promise<Pick<PrStatus, "checks" | "summary"> & { commit: string; url: string }> {
		const head = await this.request<{ sha: string; html_url: string }>(`/repos/${repo}/commits/${encodeURIComponent(branch)}`);
		return { commit: head.sha, url: head.html_url, ...(await this.checksOn(repo, head.sha)) };
	}

	async pullRequest(repo: string, number: number): Promise<PrStatus> {
		const pr = toPr(repo, await this.request<RawPr>(`/repos/${repo}/pulls/${number}`));
		const [{ checks, summary }, reviewComments, reviews, issueComments] = await Promise.all([
			this.checksOn(repo, pr.headSha),
			this.request<RawComment[]>(`/repos/${repo}/pulls/${number}/comments?per_page=100`).catch(() => []),
			this.request<{ id: number; user: RawUser; body: string; state: string; submitted_at?: string; html_url?: string; author_association?: string }[]>(`/repos/${repo}/pulls/${number}/reviews?per_page=100`).catch(() => []),
			this.request<RawComment[]>(`/repos/${repo}/issues/${number}/comments?per_page=100`).catch(() => []),
		]);
		const comments: PrComment[] = [
			...reviewComments.map((c) => ({ id: `rc${c.id}`, author: c.user.login, bot: c.user.type === "Bot", trusted: TRUSTED.has(c.author_association ?? ""), body: c.body, at: c.created_at, ...(c.html_url ? { url: c.html_url } : {}), ...(c.path ? { path: c.path } : {}), ...(c.line ?? c.original_line ? { line: (c.line ?? c.original_line)! } : {}), kind: "review" as const })),
			...reviews.filter((r) => r.body?.trim() || r.state === "CHANGES_REQUESTED").map((r) => ({ id: `rv${r.id}`, author: r.user.login, bot: r.user.type === "Bot", trusted: TRUSTED.has(r.author_association ?? ""), body: r.body?.trim() || (r.state === "CHANGES_REQUESTED" ? "Requested changes." : ""), at: r.submitted_at ?? "", ...(r.html_url ? { url: r.html_url } : {}), kind: "verdict" as const })),
			...issueComments.map((c) => ({ id: `ic${c.id}`, author: c.user.login, bot: c.user.type === "Bot", trusted: TRUSTED.has(c.author_association ?? ""), body: c.body, at: c.created_at, ...(c.html_url ? { url: c.html_url } : {}), kind: "comment" as const })),
		].sort((a, b) => a.at.localeCompare(b.at));
		return { ...pr, checks, summary, comments };
	}

	// ── Issues (PAR7) ──

	/** A repository's open issues, most recently updated first; pull requests (which GitHub lists as issues too) left out. */
	async issues(repo: string): Promise<IssueInfo[]> {
		const list = await this.request<RawIssue[]>(`/repos/${repo}/issues?state=open&sort=updated&per_page=50`);
		return list.filter((i) => !i.pull_request).map(toIssue);
	}

	/**
	 * Every open issue with `label`, every page (56 SF4 a), oldest first: what a factory's intake reads. Pull requests,
	 * which GitHub lists as issues too, are left out. Stops at `maxPages` pages of 100.
	 */
	async issuesLabeled(repo: string, label: string, maxPages = 20): Promise<LabeledIssue[]> {
		const out: LabeledIssue[] = [];
		for (let page = 1; page <= maxPages; page++) {
			const list = await this.request<RawIssue[]>(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc&per_page=100&page=${page}`);
			for (const i of list) if (!i.pull_request) out.push({ ...toIssue(i), body: i.body ?? "", trusted: TRUSTED.has(i.author_association ?? "") });
			if (list.length < 100) break;
		}
		return out;
	}

	/** The repository's open pull requests, every page: their number, title, body and branch (a factory's code filter, SF6). */
	async openPullRequests(repo: string, maxPages = 10): Promise<{ number: number; title: string; body: string; head: string }[]> {
		const out: { number: number; title: string; body: string; head: string }[] = [];
		for (let page = 1; page <= maxPages; page++) {
			const list = await this.request<(RawPr & { body?: string | null })[]>(`/repos/${repo}/pulls?state=open&per_page=100&page=${page}`);
			for (const p of list) out.push({ number: p.number, title: p.title, body: p.body ?? "", head: p.head.ref });
			if (list.length < 100) break;
		}
		return out;
	}

	/** Every comment on an issue, oldest first, up to `maxPages` pages of 100. */
	private async issueComments(repo: string, number: number, maxPages = 10): Promise<RawComment[]> {
		const out: RawComment[] = [];
		for (let page = 1; page <= maxPages; page++) {
			const list = await this.request<RawComment[]>(`/repos/${repo}/issues/${number}/comments?per_page=100${page > 1 ? `&page=${page}` : ""}`);
			out.push(...list);
			if (list.length < 100) break;
		}
		return out;
	}

	/** Whether a comment on an issue contains `marker`. Throws when GitHub can't be read, so nobody takes that for a no. */
	async commentThere(repo: string, number: number, marker: string): Promise<boolean> {
		return (await this.issueComments(repo, number)).some((c) => c.body.includes(marker));
	}

	/** One issue, with its comments in order. */
	async issue(repo: string, number: number): Promise<Issue> {
		const [raw, comments] = await Promise.all([this.request<RawIssue>(`/repos/${repo}/issues/${number}`), this.issueComments(repo, number).catch(() => [])]);
		if (raw.pull_request) throw new EngineError("INVALID", `#${number} is a pull request, not an issue.`);
		return {
			...toIssue(raw),
			body: raw.body ?? "",
			trusted: TRUSTED.has(raw.author_association ?? ""),
			thread: comments.filter((c) => c.user.type !== "Bot").map((c) => ({ author: c.user.login, trusted: TRUSTED.has(c.author_association ?? ""), body: c.body, at: c.created_at })),
		};
	}

	/** Posts a comment on an issue, in your name. */
	async comment(repo: string, number: number, body: string): Promise<void> {
		await this.request(`/repos/${repo}/issues/${number}/comments`, { method: "POST", body: { body } });
	}

	// ── G8 ──

	/** The end of each failing GitHub Actions job's log, to hand to the conversation. */
	async failingLogs(status: PrStatus, lines = 150): Promise<{ name: string; log: string }[]> {
		const failed = status.checks.filter((c) => c.status === "completed" && c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion));
		return Promise.all(
			failed.map(async (c) => {
				if (!c.jobId) return { name: c.name, log: `(No log: it isn't a GitHub Actions job.${c.url ? ` See ${c.url}` : ""})` };
				const text = await this.request<string>(`/repos/${status.repo}/actions/jobs/${c.jobId}/logs`, { text: true }).catch((error: unknown) => `(Couldn't read its log: ${(error as Error).message})`);
				return { name: c.name, log: text.split("\n").slice(-lines).join("\n") };
			}),
		);
	}
}

type RawUser = { login: string; type?: string };
type RawComment = { id: number; user: RawUser; body: string; created_at: string; html_url?: string; path?: string; line?: number | null; original_line?: number | null; author_association?: string };
type RawIssue = { number: number; title: string; body?: string | null; user: RawUser; html_url: string; labels?: ({ name?: string } | string)[]; comments?: number; updated_at: string; author_association?: string; pull_request?: unknown };

function toIssue(i: RawIssue): IssueInfo {
	return { number: i.number, title: i.title, author: i.user.login, url: i.html_url, labels: (i.labels ?? []).map((l) => (typeof l === "string" ? l : (l.name ?? ""))).filter(Boolean), comments: i.comments ?? 0, updatedAt: i.updated_at };
}
type RawPr = { number: number; html_url: string; title: string; state: "open" | "closed"; merged?: boolean; merged_at?: string | null; merged_by?: { login: string } | null; draft?: boolean; head: { ref: string; sha: string }; base: { ref: string } };

function toPr(repo: string, pr: RawPr): PullRequest {
	return { repo, number: pr.number, url: pr.html_url, title: pr.title, state: pr.merged || pr.merged_at ? "merged" : pr.state, draft: pr.draft ?? false, head: pr.head.ref, base: pr.base.ref, headSha: pr.head.sha, ...(pr.merged_by?.login ? { mergedBy: pr.merged_by.login } : {}) };
}
