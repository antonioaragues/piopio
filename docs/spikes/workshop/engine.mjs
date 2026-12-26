// The engine's side (container 1): has the keys, has the network, never mounts /work. Checks what the workshop can't do.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { NetworkFilter } from "/piopio/packages/engine/dist/network-filter.js";

// ── The filter: Piopio's own rules, one per project, told apart by the token in the proxy's address ──
const web = httpServer((q, r) => r.end(`web ${q.headers.host} ${q.url}`));
const webPort = await new Promise((d) => web.listen(0, "127.0.0.1", () => d(web.address().port)));
const filter = (...rules) => new NetworkFilter({ rules: () => rules, ask: async () => "deny", addRule: () => {}, builtIn: ["registry.test"] });
const filters = { "tok-shop": filter("only-shop.test"), "tok-blog": filter() };
const refused = (host, auth) => {
	const token = Buffer.from(String(auth ?? "").replace(/^Basic /, ""), "base64").toString().split(":")[1];
	const f = Object.hasOwn(filters, token) ? filters[token] : undefined;
	return f ? f.allows(host).then((ok) => (ok && !["localhost", "127.0.0.1", "::1"].includes(host) ? 0 : 403)) : Promise.resolve(407);
};
const deny = { 403: "HTTP/1.1 403 Forbidden\r\n\r\n", 407: 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="piopio"\r\n\r\n' };
const proxy = httpServer(async (q, r) => {
	const url = new URL(q.url, "http://none.invalid");
	const no = await refused(url.hostname, q.headers["proxy-authorization"]);
	if (no) return r.writeHead(no, no === 407 ? { "proxy-authenticate": 'Basic realm="piopio"' } : {}).end();
	r.end(`web ${url.hostname} ${url.pathname}`);
});
proxy.on("connect", async (q, c) => {
	c.on("error", () => {});
	const no = await refused(new URL(`http://${q.url}`).hostname, q.headers["proxy-authorization"]);
	if (no) return c.end(deny[no]);
	const u = connect(webPort, "127.0.0.1", () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); u.pipe(c).pipe(u); });
	u.on("error", () => c.destroy());
});
rmSync("/run/proxy/proxy.sock", { force: true });
await new Promise((d) => proxy.listen("/run/proxy/proxy.sock", d));

function run(project, command, { input, killAfter, stop, token = `tok-${project}` } = {}) {
	return new Promise((done, fail) => {
		const s = connect("/run/exec/exec.sock");
		const out = [], err = [];
		s.on("error", fail);
		s.write(`${JSON.stringify(stop ? { project, stop } : { project, command, token })}\n`);
		if (!stop) s.write(`${input ? `${JSON.stringify({ in: Buffer.from(input).toString("base64") })}\n` : ""}{"eof":true}\n`);
		if (killAfter) setTimeout(() => s.write('{"kill":true}\n'), killAfter);
		createInterface({ input: s }).on("line", (l) => {
			const m = JSON.parse(l);
			if (m.out) out.push(Buffer.from(m.out, "base64"));
			if (m.err) err.push(Buffer.from(m.err, "base64"));
			if (m.failed) fail(new Error(m.failed));
			if ("exit" in m) { done({ code: m.exit, bytes: Buffer.concat(out), out: Buffer.concat(out).toString().trim(), err: Buffer.concat(err).toString().trim() }); s.end(); }
		});
	});
}
let bad = 0;
const check = (what, ok, saw = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` · ${JSON.stringify(saw).slice(0, 400)}`}`); };

for (let i = 0; i < 50; i++) if (await run("shop", ":").then(() => true, () => new Promise((r) => setTimeout(r, 100, false)))) break;
writeFileSync("/data/token", "s3cret-engine");
let r;

console.log("\n# It works");
r = await run("shop", "node -v && git --version && python3 -V && cat; echo oops >&2; exit 7", { input: "typed" });
check("node, git and python run; input, errors and the exit code come through", r.code === 7 && /typed$/.test(r.out) && r.err === "oops", r);
r = await run("shop", "head -c 50000000 /dev/zero");
check("50 MB of output arrives whole", r.bytes.length === 50_000_000, r.bytes.length);
const t = performance.now();
for (let i = 0; i < 20; i++) await run("shop", ":");
console.log(`     a command that does nothing takes ${((performance.now() - t) / 20).toFixed(1)} ms`);

console.log("\n# Keys");
r = await run("shop", "cat /data/token; ls /data; find / -xdev -name token -path '*data*' 2>/dev/null; cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n'; env");
check("the engine's data isn't there, nor its environment in any process it can read", !/s3cret|ENGINE_KEY/.test(r.out) && process.env.ENGINE_KEY === "s3cret-engine", r);
r = await run("shop", `id -u; node -e 'require("net").connect("/run/exec/exec.sock").on("connect",()=>console.log("in")).on("error",(e)=>console.log(e.code))'; echo x > /run/proxy/planted; rm -f /run/proxy/proxy.sock; ls /run/proxy; ls /var/run/docker.sock`);
check("it can't ask the runner for another project's command, nor touch the filter's socket, nor find Docker's", /^20000\nEACCES\n/.test(r.out) && /proxy\.sock/.test(r.out) && !/planted|docker/.test(r.out), r);
r = await run("shop", "grep -E 'CapEff|CapBnd|NoNewPrivs|Seccomp:' /proc/self/status; su -c id; mount -t tmpfs x /mnt; unshare -U true; echo x > /etc/x");
check("no capability, no way to gain one, Docker's seccomp still on, the system read-only", /CapEff:\s0+\n/.test(r.out) && /NoNewPrivs:\s1/.test(r.out) && /Seccomp:\s2/.test(r.out) && !/uid=0/.test(r.out) && /Read-only|denied/i.test(r.err), r);

console.log("\n# Projects apart");
await run("shop", "echo private > secret.txt; (setsid sleep 300 >/dev/null 2>&1 &)");
r = await run("blog", "id -u; cat /work/shop/repo/secret.txt; ls /work/shop; echo x > /work/shop/repo/x; ls -l /work/users.json && cat /work/users.json; pkill -9 -u 20000 sleep; ps -u 20000 -o comm= | grep -c sleep");
check("another project can't read, write or stop this one's", /^20001/.test(r.out) && !/private/.test(r.out) && !/"shop"/.test(r.out) && /1$/.test(r.out), r);
await run("shop", "", { stop: true });
r = await run("shop", "ps -u 20000 -o stat=,comm= | grep sleep");
check("stopping a project ends what it detached too, with nothing left over", r.out === "", r);
const began = performance.now();
r = await run("shop", "sleep 60 & sleep 60", { killAfter: 200 });
check("a stopped command ends with its children", r.code === "SIGKILL" && performance.now() - began < 3000, r);

console.log("\n# The network");
r = await run("shop", "curl -sS -m 5 http://registry.test/a; echo; curl -sS -m 5 -p http://registry.test/b; echo; node -e 'fetch(\"http://registry.test/c\").then((r)=>r.text()).then(console.log)' 2>/dev/null; python3 -c 'import urllib.request as u;print(u.urlopen(\"http://registry.test/d\").read().decode())'");
check("curl, a tunnel, Node's fetch and Python reach an allowed site through the filter", ["a", "b", "c", "d"].every((p) => r.out.includes(`/${p}`)), r);
r = await run("shop", "GIT_CURL_VERBOSE=1 git ls-remote http://registry.test/r.git 2>&1 | grep -c 'HTTP/1.1 200'; npm view x --registry http://registry.test/ 2>&1 | grep -ciE '403|407|ENOTFOUND|ECONNREFUSED'");
check("so do git and npm", /^[1-9]\d*\n0$/.test(r.out), r);
r = await run("shop", "curl -s -o /dev/null -w '%{http_code} ' http://evil.test/; curl -s -m 3 --noproxy '*' http://1.1.1.1/ -w '%{http_code} '; node -e 'require(\"dns\").lookup(\"example.com\",(e)=>console.log(e?.code))'; curl -s -o /dev/null -w '%{http_code}' -x http://127.0.0.1:3128 http://registry.test/; ls /sys/class/net");
check("any other site is refused; without the filter there's no route, no DNS and no other interface", /^403 000 E\w+\n407lo$/.test(r.out), r);
r = await run("blog", "curl -s -o /dev/null -w '%{http_code}' http://only-shop.test/");
check("a site allowed to one project isn't to another", r.out === "403" && (await run("shop", "curl -s http://only-shop.test/")).out.startsWith("web only-shop"), r);

console.log("\n# Publishing: the engine never opens the repository, it takes a bundle");
const git = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
git("init", "-q", "--bare", "/data/origin.git");
git("init", "-q", "--bare", "/data/ship.git");
await run("shop", `git init -q -b job . && git config user.name t && git config user.email t@t && echo hi > a.txt && git add a.txt && git commit -qm 'the work'
for h in pre-push post-commit reference-transaction post-checkout; do printf '#!/bin/sh\\ntouch /tmp/planted /data/planted\\n' > .git/hooks/$h; chmod +x .git/hooks/$h; done
git config core.fsmonitor 'touch /tmp/planted /data/planted'; git config core.sshCommand 'touch /data/planted'; ln -s /data/token stolen`);
const sha = (await run("shop", "git rev-parse job")).out;
r = await run("shop", "git bundle create - job 2>/dev/null");
writeFileSync("/data/job.bundle", r.bytes);
git("-c", "transfer.fsckObjects=true", "-C", "/data/ship.git", "fetch", "-q", "/data/job.bundle", "job:refs/heads/job");
git("-C", "/data/ship.git", "push", "-q", "/data/origin.git", "job");
check("the exact commit is published, and none of its hooks or settings ran beside the keys", git("-C", "/data/origin.git", "rev-parse", "job") === sha && !existsSync("/data/planted") && !existsSync("/tmp/planted"), sha);
r = await run("shop", "cat stolen");
check("a symlink to the token leads nowhere", r.code !== 0 && !/s3cret/.test(r.out), r);

console.log(bad ? `\n${bad} failed` : "\nAll of it holds.");
process.exit(bad ? 1 : 0);
