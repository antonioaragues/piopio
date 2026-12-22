// Builds the website into apps/web/dist: each page in pages/ and each article in docs/guide inside the shared layout,
// plus static/.
//   node apps/web/build.mjs            a local build; facts missing from site.json show in [brackets]
//   node apps/web/build.mjs --release  for deploying: a missing fact stops the build
// It also stops on a link to a page, file or #section that doesn't exist.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readGuide } from "./guide.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
const release = process.argv.includes("--release");
const fail = (message) => {
	console.error(`web: ${message}`);
	process.exit(1);
};

const site = JSON.parse(readFileSync(join(here, "site.json"), "utf8"));
const missing = ["legalName", "contactEmail", "privacyDate"].filter((key) => !site[key]);
if (release && missing.length) fail(`fill in ${missing.join(", ")} in apps/web/site.json before deploying`);

// The version people download is the newest one with a date in the changelog; one without a date isn't out yet.
const changelog = readFileSync(join(here, "../../CHANGELOG.md"), "utf8");
const latest = changelog.match(/^## (\d+\.\d+\.\d+) · (\d{4}-\d{2}-\d{2})/m);
if (!latest) fail("no dated version in CHANGELOG.md");
const [, version, released] = latest;
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const facts = {
	github: site.github,
	version,
	released: longDate(released),
	dmg: `${site.github}/releases/download/v${version}/Piopio-${version}.dmg`,
	legalName: escape(site.legalName ?? "[YOUR LEGAL NAME]"),
	contact: site.contactEmail ? `<a href="mailto:${escape(site.contactEmail)}">${escape(site.contactEmail)}</a>` : "[CONTACT EMAIL]",
	privacyDate: site.privacyDate ? longDate(site.privacyDate) : "[PUBLICATION DATE]",
};

const nav = [
	["/docs", "Docs"],
	[site.github, "GitHub"],
	["/download", "Download"],
];

function layout({ path, title, description, index, script }, body) {
	const url = site.url + path;
	const links = nav.map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : path.startsWith(`${href}/`) ? ' aria-current="true"' : ""}>${label}</a>`).join("");
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
${index ? `<link rel="canonical" href="${url}">` : '<meta name="robots" content="noindex">'}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#fcfcfa" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1a1a19" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${site.url}/img/social.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/site.css">
${script ? `<script src="${script}" defer></script>\n` : ""}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="wrap bar">
<a class="brand" href="/"><img src="/img/icon.png" alt="" width="30" height="30">Piopio</a>
<nav aria-label="Main">${links}</nav>
</header>
<main id="main">
${body.trim()}
</main>
<footer class="wrap foot">
<span>Piopio is open source under the MIT license.</span>
<nav aria-label="Footer"><a href="/docs">Docs</a><a href="/privacy">Privacy</a><a href="${site.github}">GitHub</a></nav>
</footer>
</body>
</html>
`;
}

// Emptied, not deleted: wrangler dev stops serving when the folder itself goes away.
mkdirSync(dist, { recursive: true });
for (const name of readdirSync(dist)) rmSync(join(dist, name), { recursive: true });
cpSync(join(here, "static"), dist, { recursive: true });

const pages = new Map();
function add(source, output, meta, body) {
	const html = layout(meta, body);
	pages.set(meta.path, { file: source, html, index: meta.index });
	writeFileSync(join(dist, output), html);
}

for (const file of readdirSync(join(here, "pages")).filter((name) => name.endsWith(".html"))) {
	const source = readFileSync(join(here, "pages", file), "utf8");
	// Each page starts with a comment holding its JSON: title, description, and script if it has one.
	const head = source.match(/^<!--(\{[\s\S]*?\})-->/);
	if (!head) fail(`pages/${file} has no {title, description} at the top`);
	const name = file.replace(/\.html$/, "");
	const meta = { index: name !== "404", ...JSON.parse(head[1]), path: name === "index" ? "/" : `/${name}` };
	const body = source.slice(head[0].length).replace(/\{\{(\w+)\}\}/g, (_, key) => facts[key] ?? fail(`pages/${file} uses {{${key}}}, which isn't a fact`));
	add(`pages/${file}`, file, meta, body);
}
mkdirSync(join(dist, "docs"));
for (const { file, body, ...meta } of readGuide({ github: site.github, escape, fail })) add(file, `${meta.path.slice(1)}.html`, { ...meta, index: true }, body);

for (const { file, html } of pages.values()) {
	for (const [, link] of html.matchAll(/(?:href|src|srcset)="([^"]+)"/g)) {
		if (/^(https?:|mailto:)/.test(link)) continue;
		const [path, hash] = link.split("#");
		const target = path ? pages.get(path) : { html };
		if (!target && !existsSync(join(dist, path))) fail(`${file} links to ${link}, which doesn't exist`);
		if (hash && !target?.html.includes(`id="${hash}"`)) fail(`${file} links to ${link}, and there's no such section`);
	}
}

const listed = [...pages].filter(([, page]) => page.index).map(([path]) => `<url><loc>${site.url}${path}</loc></url>`);
writeFileSync(join(dist, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.join("\n")}\n</urlset>\n`);
writeFileSync(join(dist, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);

console.log(`web: ${pages.size} pages in apps/web/dist, downloading Piopio ${version}`);
if (missing.length) console.log(`web: not ready to deploy, site.json is missing ${missing.join(", ")}`);
