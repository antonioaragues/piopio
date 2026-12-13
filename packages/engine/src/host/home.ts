/** A server's data folder (docs/spec/33): `PIOPIO_HOME`, else /data in the image, else ~/.piopio-server. */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function serverHome(): string {
	const home = process.env.PIOPIO_HOME ?? (existsSync("/data") ? "/data" : join(homedir(), ".piopio-server"));
	mkdirSync(home, { recursive: true, mode: 0o700 });
	return home;
}
