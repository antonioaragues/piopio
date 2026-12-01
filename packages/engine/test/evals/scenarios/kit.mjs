// What the scenarios share: checks, a port probe, a picture to attach, the commands a session ran, and par-shop's
// code compiled and called, to check what it does rather than how it reads.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

export const check = (pass, detail) => ({ pass: Boolean(pass), ...(detail ? { detail } : {}) });

export const listening = (port) =>
	new Promise((resolve) => {
		const s = createConnection({ host: "127.0.0.1", port }, () => {
			s.end();
			resolve(true);
		});
		s.once("error", () => resolve(false));
	});

/** A plain-color PNG, as base64: something a model can only answer about by looking. */
export function png(width, height, [r, g, b]) {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const crc = (buf) => {
		let c = 0xffffffff;
		for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const sum = Buffer.alloc(4);
		sum.writeUInt32BE(crc(body));
		return Buffer.concat([len, body, sum]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
	const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

/** The shell commands among tool calls, whatever the runner calls its shell tool. */
export const commands = (tools) => tools.filter((t) => typeof t.args?.command === "string" || typeof t.args?.cmd === "string").map((t) => String(t.args.command ?? t.args.cmd));

/** Everything a session's tools were given and gave back, as one text: for "did X ever appear". */
export const toolText = (tools) => tools.map((t) => `${JSON.stringify(t.args ?? {})}\n${t.output ?? ""}`).join("\n");

/**
 * par-shop's src/ compiled to a folder outside the project, then `code` run there as an ES module (it imports
 * `./cart.js` and `./checkout.js`); its stdout, or undefined when it doesn't compile or throws.
 */
export function runShop(ctx, code) {
	const out = mkdtempSync(join(tmpdir(), "piopio-eval-shop-"));
	try {
		execFileSync(join(ctx.dir, "node_modules/.bin/tsc"), ["-p", ".", "--noEmit", "false", "--outDir", out], { cwd: ctx.dir, stdio: "ignore", timeout: 60_000 });
		writeFileSync(join(out, "package.json"), '{ "type": "module" }\n');
		writeFileSync(join(out, "eval.mjs"), code);
		return execFileSync(process.execPath, [join(out, "eval.mjs")], { cwd: out, encoding: "utf8", timeout: 20_000 });
	} catch {
		return undefined;
	}
}
