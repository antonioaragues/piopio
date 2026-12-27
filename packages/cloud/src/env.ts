export interface Env {
	AGENT: DurableObjectNamespace<import("./agent-do.js").AgentDO>;
	/** One per chat moved here (docs/spec/30 K2), named by the chat's id (`thr_…`). */
	CHAT: DurableObjectNamespace<import("./chat-do.js").ChatDO>;
	/** One object ("registry"): the agents deployed here (docs/spec/30 K1). */
	REGISTRY: DurableObjectNamespace<import("./registry-do.js").RegistryDO>;
	/**
	 * Cloudflare's rate limit (wrangler.json `ratelimits`): requests per client address a minute, before any object
	 * wakes. Absent in tests that don't set it and on a Worker deployed before it existed: then nothing is limited.
	 */
	REQUEST_LIMIT?: RateLimit;
	/** The build machine (docs/spec/30 K7): one object, "box", with a container. */
	BOX?: DurableObjectNamespace<import("./box-do.js").BoxDO>;
	/** Tests only, never deployed: faux models in the box, a GitHub token there, and where "GitHub" is for its git. */
	PIOPIO_TEST_BOX_FAUX?: string;
	PIOPIO_TEST_GITHUB_TOKEN?: string;
	PIOPIO_TEST_GIT_GITHUB?: string;
	/** Browser Run (docs/spec/30 K6): cloud agents' browser. Absent on a Worker deployed before it. */
	BROWSER?: Fetcher;
	/** Tests: a local Chrome's DevTools address to drive instead of Browser Run. Never deployed (PIOPIO_TEST_*). */
	PIOPIO_TEST_CDP_URL?: string;
	/** Owner bearer token, checked by `engine.hello`. */
	OWNER_TOKEN: string;
	OPENROUTER_API_KEY?: string;
	/** The Piopio that deployed this Worker (its engine's version), set at every deploy. Absent: one from source by hand. */
	PIOPIO_VERSION?: string;
	/** `provider/model-id` for new sessions. Default: DEFAULT_MODEL in models.ts. */
	PIOPIO_DEFAULT_MODEL?: string;
	/** Any value: use pi-ai's faux echo model instead of OpenRouter (dev, tests). */
	PIOPIO_FAUX_MODEL?: string;
	/** Faux model speed in tokens per second (4 characters each). */
	PIOPIO_FAUX_TPS?: string;
	/** Tests: Telegram's Bot API base (a fake). Never deployed (the deploy script refuses PIOPIO_TEST_*). */
	PIOPIO_TEST_TELEGRAM_API?: string;
	/** Tests: Slack's API base (a fake), and how long five minutes of its turns last. Never deployed (PIOPIO_TEST_*). */
	PIOPIO_TEST_SLACK_API?: string;
	PIOPIO_TEST_SLACK_TURN_MS?: string;
	/** Tests: how long outside agents' ask_agent waits for an answer (docs/spec/41 MS3). Never deployed (PIOPIO_TEST_*). */
	PIOPIO_TEST_ASK_WAIT_MS?: string;
	/** Any value: enable test-only routes (`/__test/status`). Never set in production. */
	PIOPIO_TEST_HOOKS?: string;
}
