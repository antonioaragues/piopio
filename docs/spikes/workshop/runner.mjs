// The workshop's only service (container 2): runs the engine's commands, each project as a Linux user of its own.
// One connection per command, JSON lines: {project, command} first, then {in}, {eof}, {kill}; back come {out}, {err}, {exit}.
// Root here only to change user and hand each project its folder; its capabilities are the five run.sh gives it.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { createInterface } from "node:readline";

const ENGINE = 10001; // the engine's user in the other container
const FIRST = 20000;
const USERS = "/work/users.json";
const users = existsSync(USERS) ? JSON.parse(readFileSync(USERS, "utf8")) : {};

function userOf(project) {
	if (!/^[a-z0-9-]{1,64}$/.test(project)) throw new Error("bad project");
	if (!Object.hasOwn(users, project)) {
		users[project] = FIRST + Object.keys(users).length;
		writeFileSync(USERS, JSON.stringify(users), { mode: 0o600 });
	}
	const uid = users[project];
	const home = `/work/${project}`;
	if (!existsSync(home)) {
		for (const d of [home, `${home}/repo`, `${home}/tmp`]) {
			mkdirSync(d, { mode: 0o700 });
			chownSync(d, uid, uid);
		}
	}
	return { uid, home };
}

/** Everything the project left running, whatever group or session it moved to. */
const stop = (uid) => spawnSync(process.execPath, ["-e", "try{process.kill(-1,'SIGKILL')}catch{}"], { uid, gid: uid, env: {} });

function serve(socket) {
	const send = (m) => socket.write(`${JSON.stringify(m)}\n`);
	let child;
	socket.on("error", () => {});
	createInterface({ input: socket }).on("line", (line) => {
		try {
			const m = JSON.parse(line);
			if (child) {
				if (m.in) child.stdin.write(Buffer.from(m.in, "base64"));
				if (m.eof) child.stdin.end();
				if (m.kill) process.kill(-child.pid, "SIGKILL");
				return;
			}
			const { uid, home } = userOf(m.project);
			if (m.stop) return stop(uid), send({ exit: 0 });
			const proxy = `http://piopio:${m.token}@127.0.0.1:3128`;
			child = spawn("/bin/sh", ["-c", m.command], {
				cwd: `${home}/repo`, uid, gid: uid, detached: true,
				env: { PATH: process.env.PATH, LANG: "C.UTF-8", HOME: home, TMPDIR: `${home}/tmp`, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, NO_PROXY: "localhost,127.0.0.1", NODE_USE_ENV_PROXY: "1" },
			});
			child.stdin.on("error", () => {});
			child.stdout.on("data", (d) => { if (!send({ out: d.toString("base64") })) { child.stdout.pause(); socket.once("drain", () => child.stdout.resume()); } });
			child.stderr.on("data", (d) => send({ err: d.toString("base64") }));
			child.on("error", (e) => send({ failed: e.message }));
			child.on("close", (code, signal) => socket.end(`${JSON.stringify({ exit: code ?? signal })}\n`));
		} catch (e) {
			send({ failed: e.message });
			socket.end();
		}
	});
	// The engine went away: so does its command.
	socket.on("close", () => { if (child && child.exitCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch {} });
}

const EXEC = "/run/exec/exec.sock";
rmSync(EXEC, { force: true });
createServer(serve).listen(EXEC, () => {
	chmodSync(EXEC, 0o600); // before it's the engine's: root has no FOWNER here
	chownSync(EXEC, ENGINE, ENGINE);
});
// The only way out: this container has no network, and this port leads to the engine's filter.
createServer((c) => {
	const u = connect("/run/proxy/proxy.sock");
	c.pipe(u).pipe(c);
	c.on("error", () => u.destroy());
	u.on("error", () => c.destroy());
}).listen(3128, "127.0.0.1");
