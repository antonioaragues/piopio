/**
 * How a Piopio Server is reached securely (docs/spec/33 §5) before it has a certificate anyone signed: it makes its own
 * at first start, and the Mac pins it when it pairs (the fingerprint is printed beside the pairing code, so it can be
 * checked by eye). Your own certificate (a domain, 33 PS4) replaces it; plain HTTP is only for a server behind a proxy
 * or a private network that does TLS itself (`PIOPIO_SERVER_HTTP=1`).
 */
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Tls = { cert: string; key: string; fingerprint: string };

/** SHA-256 of a certificate's DER bytes, as `AB:CD:…` (what browsers and `openssl x509 -fingerprint` show). */
export function fingerprintOf(certPem: string): string {
	return new X509Certificate(certPem).fingerprint256;
}

/**
 * Whether an iPhone can read it. The openssl that comes with macOS writes an EC curve out in full unless it's asked for
 * its name, and Apple's TLS doesn't read those: a server set up on a Mac before 2026-12-21 has one.
 */
export function iPhoneReads(certPem: string): boolean {
	// "prime-field" (1.2.840.10045.1.1), there only when the curve is written out; node reads both alike.
	return !new X509Certificate(certPem).raw.includes(Buffer.from("06072a8648ce3d0101", "hex"));
}

/** Its SHA-256, from the raw DER bytes a TLS socket reports (`getPeerCertificate().raw`). */
export function fingerprintOfDer(der: Buffer): string {
	return createHash("sha256")
		.update(der)
		.digest("hex")
		.toUpperCase()
		.match(/.{2}/g)!
		.join(":");
}

/**
 * The server's certificate and key: the files given (`PIOPIO_TLS_CERT`, `PIOPIO_TLS_KEY`), else its own in the data
 * folder, made once with openssl (an EC P-256 key, ten years, named after the host when one is given).
 */
export function serverTls(home: string, given?: { cert?: string; key?: string; host?: string }): Tls {
	if (given?.cert && given.key) {
		const cert = readFileSync(given.cert, "utf8");
		return { cert, key: readFileSync(given.key, "utf8"), fingerprint: fingerprintOf(cert) };
	}
	const certFile = join(home, "tls-cert.pem");
	const keyFile = join(home, "tls-key.pem");
	if (!existsSync(certFile) || !existsSync(keyFile)) {
		const host = given?.host?.trim();
		const san = host ? (/^[\d.]+$/.test(host) || host.includes(":") ? `IP:${host}` : `DNS:${host}`) : "DNS:piopio-server";
		execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-pkeyopt", "ec_param_enc:named_curve", "-nodes", "-days", "3650", "-subj", "/CN=piopio-server", "-addext", `subjectAltName=${san}`, "-keyout", keyFile, "-out", certFile], { stdio: "ignore" });
		chmodSync(keyFile, 0o600);
	}
	const cert = readFileSync(certFile, "utf8");
	return { cert, key: readFileSync(keyFile, "utf8"), fingerprint: fingerprintOf(cert) };
}
