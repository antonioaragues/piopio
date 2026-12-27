/** Stands in for Slack's own tool in the tests: signs in, makes apps and hands their keys to the project's hook, as it does. Nothing leaves this computer. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Joined, so that nothing here is shaped like a real key: GitHub refuses a push that has one.
const key = (...parts) => parts.join("-");
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const config = flag("--config-dir");
const file = join(config, "credentials.json");
const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const mode = existsSync(join(config, "mode")) ? readFileSync(join(config, "mode"), "utf8").trim() : "";
const fail = (line) => (console.log(`\u001b[31m🚫 ${line}\u001b[0m`), process.exit(1));

if (args[0] === "login" && args.includes("--no-prompt")) console.log("Run this in Slack:\n\n   /slackauthticket TICKET123\n");
else if (args[0] === "login") {
	if (flag("--ticket") !== "TICKET123" || flag("--challenge") !== "good1") fail("The ticket /slackauthticket TICKET123 was refused (auth_ticket_invalid)");
	writeFileSync(file, JSON.stringify({ ...all, T1: { token: key("xoxe.xoxp", "1", "secretsecretsecret"), team_domain: "kiosko", team_id: "T1", user_id: "U1" } }));
} else if (args[0] === "logout") {
	delete all[flag("--team")];
	writeFileSync(file, JSON.stringify(all));
} else if (args[0] === "deploy") {
	const hooks = JSON.parse(readFileSync(".slack/hooks.json", "utf8")).hooks;
	const run = (hook, env) => execFileSync(hook.split(" ")[0], [...hook.split(" ").slice(1), "--added=1"], { env: { PATH: process.env.PATH, ...env } }).toString();
	const manifest = JSON.parse(run(hooks["get-manifest"], {}));
	if (mode === "full") fail(`This workspace has too many apps (app_limit) ${key("xoxb", "123", "leakedleakedleaked")}`);
	if (mode === "expired") fail("Your user account authorization isn't valid (invalid_auth)");
	if (mode === "admin") {
		console.log("Your request to install the app is pending");
		process.exit(0);
	}
	writeFileSync(join(config, "made.jsonl"), `${JSON.stringify({ name: manifest.display_information.name, again: existsSync(".slack/apps.json") })}\n`, { flag: "a" });
	writeFileSync(".slack/apps.json", "{}");
	run(hooks.deploy, { SLACK_BOT_TOKEN: key("xoxb", "0000000000", "aaaaaaaaaaaaaaaaaaaaaaaa"), SLACK_APP_TOKEN: key("xapp", "1", "A000", "0000000000", "bbbbbbbbbbbbbbbbbbbbbb") });
} else fail("Unknown command");
