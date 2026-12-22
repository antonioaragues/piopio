import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Each run's temporary files in one folder, deleted at the end.
		globalSetup: ["../../vitest.temp.ts"],
		// Clears ambient PIOPIO_* variables a dev shell may export (see the file for why).
		setupFiles: ["../../vitest.setup.ts"],
	},
});
