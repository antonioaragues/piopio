/**
 * What a Piopio Server keeps about who owns it (docs/spec/33 §4.2, §6): the owner's token, and a pairing code that
 * works once and expires. Both in `server.json` in its data folder, readable by its own user only. The code is read
 * from the file on every pairing, so `piopio-server pair` (another process) can make a new one while it runs.
 */
import { randomBytes, randomInt } from "node:crypto";
import { join } from "node:path";
import { readJsonFile, writeFileAtomic } from "../atomic.js";
import type { PrivateMode } from "./tailnet.js";

/** How long a pairing code works. */
export const PAIRING_MS = 15 * 60_000;
/** Letters and digits that don't read alike (no 0/O, 1/I/L). */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

type State = { ownerToken?: string; pairing?: { code: string; until: number }; private?: PrivateMode };

export class ServerState {
	private readonly file: string;

	constructor(home: string) {
		this.file = join(home, "server.json");
	}

	/** A file that doesn't parse is moved aside: the server is unpaired, and prints a new code. */
	private read(): State {
		return readJsonFile<State>(this.file, () => ({}));
	}

	private write(state: State): void {
		writeFileAtomic(this.file, `${JSON.stringify(state, null, "\t")}\n`, { mode: 0o600 });
	}

	/** Private only (33 §5): on the tailnet, and how; absent: public. */
	privateMode(): PrivateMode | undefined {
		return this.read().private;
	}

	setPrivate(mode: PrivateMode | undefined): void {
		const { private: _old, ...rest } = this.read();
		this.write(mode ? { ...rest, private: mode } : rest);
	}

	ownerToken(): string | undefined {
		return this.read().ownerToken;
	}

	/**
	 * An owner's token given by whoever runs this server (`PIOPIO_OWNER_TOKEN`: the Worker's own, in its build machine,
	 * 30 K7): it replaces any other, and no code is needed.
	 */
	setOwner(token: string): void {
		const { pairing: _p, ...rest } = this.read();
		this.write({ ...rest, ownerToken: token });
	}

	/**
	 * A new pairing code, valid for `PAIRING_MS`: shown at the first start (no owner yet) and by `piopio-server pair`.
	 * Pairing again replaces the owner's token, so the Mac that paired before has to pair again.
	 */
	newCode(now = Date.now()): { code: string; until: number } {
		const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
		const pairing = { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, until: now + PAIRING_MS };
		this.write({ ...this.read(), pairing });
		return pairing;
	}

	/**
	 * A code the Mac made, given at the first boot of a rented server (`PIOPIO_PAIRING_CODE`, 33 §4.1): taken only while
	 * nobody owns the server, and only once, for `PAIRING_MS` from now.
	 */
	useGivenCode(code: string, now = Date.now()): boolean {
		const state = this.read();
		if (state.ownerToken || state.pairing || !normalize(code)) return false;
		this.write({ pairing: { code, until: now + PAIRING_MS } });
		return true;
	}

	/** The pairing code traded for a new owner's token, once; undefined when it's wrong, used or expired. */
	pair(code: string, now = Date.now()): string | undefined {
		const state = this.read();
		const p = state.pairing;
		if (!p || p.until < now || normalize(code) !== normalize(p.code)) return undefined;
		const ownerToken = randomBytes(32).toString("hex");
		this.write({ ownerToken });
		return ownerToken;
	}
}

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The pairing code, and what to check it against: shown at a server's first start and by `piopio-server pair`. */
export function showPairingCode(state: ServerState, fingerprint?: string): void {
	const { code, until } = state.newCode();
	const say = (line: string) => void process.stdout.write(`${line}\n`);
	say("");
	say(`  Pairing code: ${code}   (works once, until ${new Date(until).toLocaleTimeString()})`);
	if (fingerprint) say(`  Certificate:  ${fingerprint}`);
	say("  On your Mac: Settings › This Mac & cloud › Cloud › Your own server, with this server's address and the code.");
	say("");
}
