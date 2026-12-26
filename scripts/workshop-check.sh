#!/usr/bin/env bash
# A Piopio Server's two containers, for real (docs/spec/56 SF37-SF41): starts them with the commands the app installs
# with (`dockerRuns`), waits for the server's own check, then tries to cross from one project to another. Under names of
# its own, and removed at the end: a server already running here isn't touched.
#
#   scripts/workshop-check.sh <image:tag>     needs Docker, the engine built, and the image (scripts/server-image.sh)
set -euo pipefail
image="${1:?which image? piopio-server:dev}"
root="$(cd "$(dirname "$0")/.." && pwd)"; n="piopio-check-$$"
clean() {
	docker rm -f "$n" "$n-workshop" >/dev/null 2>&1 || true
	docker volume rm "$n" "$n-work" "$n-exec" "$n-proxy" >/dev/null 2>&1 || true
}
trap clean EXIT
node --input-type=module -e '
const { dockerRuns } = await import(process.argv[1] + "/packages/engine/dist/host/rent.js");
const [image, version] = process.argv[2].split(":");
for (const run of dockerRuns({ image, version, host: "127.0.0.1", publish: 0 }))
	console.log(run.replace("-p 0:8443", "-p 127.0.0.1::8443").replace(/(--name |-v )piopio/g, `$1${process.argv[3]}`));
' "$root" "$image" "$n" | while read -r run; do
	# shellcheck disable=SC2086
	docker $run >/dev/null </dev/null
done
for _ in $(seq 60); do
	said="$(docker logs "$n" 2>&1 | grep -E 'ready for factories' || true)"
	[[ -n "$said" ]] && break
	sleep 0.5
done
echo "${said:-The server said nothing}"
[[ "$said" == *": ready for factories"* ]] || { docker logs "$n" 2>&1 | tail -20; docker logs "$n-workshop" 2>&1 | tail -20; exit 1; }
docker exec -i "$n" node --input-type=module - <<'JS'
import { connect } from "node:net";
import { createInterface } from "node:readline";
const run = (project, command) => new Promise((done, fail) => {
	const s = connect("/run/exec/exec.sock"), out = [];
	s.on("error", fail);
	createInterface({ input: s }).on("line", (l) => { const m = JSON.parse(l); if (m.out) out.push(Buffer.from(m.out, "base64")); if (m.failed) fail(new Error(m.failed)); if ("exit" in m) done(Buffer.concat(out).toString().trim()); });
	s.write(`${JSON.stringify({ project, ...(command ? { command } : { stop: true }) })}\n${command ? '{"eof":true}\n' : ""}`);
});
let bad = 0;
const check = (what, ok, saw) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` · ${JSON.stringify(saw)}`}`); };
await run("shop", "echo private > secret.txt; chmod 777 secret.txt; (setsid sleep 300 >/dev/null 2>&1 &)");
const uid = await run("shop", "id -u");
let r = await run("blog", `cat /work/projects/shop/repo/secret.txt; ls /work/projects/shop; echo x > /work/projects/shop/repo/x && echo wrote; cat /work/users.json; pkill -9 -u ${uid} sleep; echo end`);
check("one project can't read, write or stop another", r === "end", r);
r = await run("shop", "pgrep -c sleep; git init -q . && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m x && python3 -c 'print(6*7)'; node -p 1+1");
check("its own command went on; git, Python and Node work", r === "1\n42\n2", r);
await run("shop");
r = await run("shop", "pgrep sleep; echo end");
check("stopping a project ends what it detached", r === "end", r);
process.exit(bad ? 1 : 0);
JS
# The list of users lost, and the workshop started again: a new project doesn't get another's user, nor its files.
docker exec -u 0 "$n-workshop" rm /work/users.json
docker restart -t 1 "$n-workshop" >/dev/null
saw="$(docker exec -i "$n" node --input-type=module - <<'JS'
import { connect } from "node:net";
import { createInterface } from "node:readline";
const run = (project, command) => new Promise((done, fail) => {
	const s = connect("/run/exec/exec.sock"), out = [];
	s.on("error", fail);
	createInterface({ input: s }).on("error", () => {}).on("line", (l) => { const m = JSON.parse(l); if (m.out) out.push(Buffer.from(m.out, "base64")); if (m.failed) fail(new Error(m.failed)); if ("exit" in m) done(Buffer.concat(out).toString().trim()); });
	s.write(`${JSON.stringify({ project, command })}\n{"eof":true}\n`);
});
for (let i = 0; ; i++) try { await run("shop", "true"); break; } catch (e) { if (i > 40) throw e; await new Promise((r) => setTimeout(r, 250)); }
console.log(await run("newer", "cat /work/projects/*/repo/secret.txt 2>/dev/null; echo end"), await run("shop", "cat secret.txt"));
JS
)"
[[ "$saw" == "end private" ]] && echo "ok   a lost list of users doesn't mix projects" || { echo "FAIL a lost list of users doesn't mix projects · $saw"; exit 1; }
