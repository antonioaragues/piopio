/**
 * A server backup as the Mac keeps it (docs/spec/33 §18): encrypted on the Mac with a password the owner chose, which
 * never leaves the Mac. Streamed both ways, so a backup of any size takes little memory.
 *
 *   "PIOPIO-SERVER-BACKUP\n"
 *   u32 length + header JSON: format, scrypt's parameters and salt, when, from where
 *   frames: u32 length, u8 flags (1: the last), 12-byte nonce, AES-256-GCM ciphertext, 16-byte tag
 *
 * Each frame's tag covers the header, its index and its flags, so frames can't be reordered, dropped or cut off (a
 * backup without its last frame is refused).
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";

const MAGIC = Buffer.from("PIOPIO-SERVER-BACKUP\n");
const CHUNK = 1024 * 1024;
const KDF = { N: 2 ** 15, r: 8, p: 1 };
/** As the Mac's own backups (BackupArchive.minimumPassword). */
export const MIN_PASSWORD = 8;

export type SealedHeader = { format: 1; kdf: "scrypt"; N: number; r: number; p: number; salt: string; createdAt: string; server?: string };

export class SealedError extends Error {}

const deriveKey = (password: string, h: SealedHeader) =>
	new Promise<Buffer>((resolve, reject) =>
		scrypt(password.normalize("NFC"), Buffer.from(h.salt, "base64"), 32, { N: h.N, r: h.r, p: h.p, maxmem: 256 * h.N * h.r }, (error, key) => (error ? reject(error) : resolve(key))),
	);

const aad = (header: Buffer, index: number, flags: number) => {
	const tail = Buffer.alloc(9);
	tail.writeBigUInt64BE(BigInt(index));
	tail.writeUInt8(flags, 8);
	return Buffer.concat([header, tail]);
};

/** Encrypts what goes through it; `server` notes where it came from. */
export async function sealStream(password: string, server?: string): Promise<Transform> {
	if (password.length < MIN_PASSWORD) throw new SealedError(`Choose a password of at least ${MIN_PASSWORD} characters.`);
	const header: SealedHeader = { format: 1, kdf: "scrypt", ...KDF, salt: randomBytes(16).toString("base64"), createdAt: new Date().toISOString(), ...(server ? { server } : {}) };
	const key = await deriveKey(password, header);
	const headerBytes = Buffer.from(JSON.stringify(header));
	const length = Buffer.alloc(4);
	length.writeUInt32BE(headerBytes.length);
	let index = 0;
	let pending = Buffer.alloc(0);
	let started = false;
	const frame = (plain: Buffer, last: boolean) => {
		const flags = last ? 1 : 0;
		const nonce = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", key, nonce);
		cipher.setAAD(aad(headerBytes, index++, flags));
		const body = Buffer.concat([cipher.update(plain), cipher.final()]);
		const head = Buffer.alloc(5);
		head.writeUInt32BE(body.length);
		head.writeUInt8(flags, 4);
		return Buffer.concat([head, nonce, body, cipher.getAuthTag()]);
	};
	const start = (t: Transform) => {
		if (started) return;
		started = true;
		t.push(Buffer.concat([MAGIC, length, headerBytes]));
	};
	return new Transform({
		transform(chunk: Buffer, _enc, done: TransformCallback) {
			start(this);
			pending = Buffer.concat([pending, chunk]);
			while (pending.length > CHUNK) {
				this.push(frame(pending.subarray(0, CHUNK), false));
				pending = pending.subarray(CHUNK);
			}
			done();
		},
		flush(done: TransformCallback) {
			start(this);
			this.push(frame(pending, true));
			done();
		},
	});
}

/** Decrypts a sealed backup going through it; a wrong password, a damaged or cut-off file fails. */
export function openStream(password: string): Transform {
	let buffer = Buffer.alloc(0);
	let headerBytes: Buffer | undefined;
	let key: Buffer | undefined;
	let index = 0;
	let ended = false;
	const bad = (why: string) => new SealedError(why);
	const take = async (t: Transform): Promise<void> => {
		if (!headerBytes) {
			if (buffer.length < MAGIC.length + 4) return;
			if (!buffer.subarray(0, MAGIC.length).equals(MAGIC)) throw bad("That isn't a backup of a Piopio server.");
			const length = buffer.readUInt32BE(MAGIC.length);
			if (length > 64 * 1024) throw bad("That backup's header is damaged.");
			if (buffer.length < MAGIC.length + 4 + length) return;
			headerBytes = buffer.subarray(MAGIC.length + 4, MAGIC.length + 4 + length);
			buffer = buffer.subarray(MAGIC.length + 4 + length);
			let header: SealedHeader;
			try {
				header = JSON.parse(headerBytes.toString("utf8")) as SealedHeader;
			} catch {
				throw bad("That backup's header is damaged.");
			}
			if (header.format !== 1 || header.kdf !== "scrypt" || header.N > 2 ** 20 || header.r > 32 || header.p > 16) throw bad("That backup was made by a newer Piopio, or is damaged.");
			key = await deriveKey(password, header);
		}
		for (;;) {
			if (buffer.length < 5 + 12) return;
			const length = buffer.readUInt32BE(0);
			const flags = buffer.readUInt8(4);
			if (length > CHUNK + 16) throw bad("That backup is damaged.");
			if (buffer.length < 5 + 12 + length + 16) return;
			if (ended) throw bad("That backup has data after its end.");
			const nonce = buffer.subarray(5, 17);
			const body = buffer.subarray(17, 17 + length);
			const tag = buffer.subarray(17 + length, 17 + length + 16);
			buffer = buffer.subarray(17 + length + 16);
			const decipher = createDecipheriv("aes-256-gcm", key!, nonce);
			decipher.setAAD(aad(headerBytes, index, flags));
			decipher.setAuthTag(tag);
			let plain: Buffer;
			try {
				plain = Buffer.concat([decipher.update(body), decipher.final()]);
			} catch {
				throw bad(index === 0 ? "The password is wrong, or that backup is damaged." : "That backup is damaged.");
			}
			index++;
			if (flags & 1) ended = true;
			t.push(plain);
		}
	};
	return new Transform({
		transform(chunk: Buffer, _enc, done: TransformCallback) {
			buffer = Buffer.concat([buffer, chunk]);
			take(this).then(() => done(), done);
		},
		flush(done: TransformCallback) {
			take(this).then(() => done(ended && buffer.length === 0 ? undefined : bad("That backup is cut off or damaged.")), done);
		},
	});
}
