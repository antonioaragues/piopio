// Turns docs/guide, the documentation people read on GitHub, into the website's /docs pages.
// README.md is the index: its groups and links are the menu, and every article has to be in it.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const folder = join(root, "docs/guide");
// Borrowed from the engine, which already depends on it.
const { Marked } = await import(pathToFileURL(createRequire(join(root, "packages/engine/package.json")).resolve("marked")));

/** The id GitHub gives a heading, so a link to a section works in both places. */
const slug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "").replace(/ /g, "-");
const path = (file) => (file === "README.md" ? "/docs" : `/docs/${file.replace(/\.md$/, "")}`);

export function readGuide({ github, escape, fail }) {
	const files = readdirSync(folder).filter((name) => name.endsWith(".md"));

	/** A link as GitHub reads it, turned into the website's: articles become pages, other files of the repo stay on GitHub. */
	function address(href, file) {
		if (/^(https?:|mailto:|#)/.test(href)) return href;
		const [target, hash] = href.split("#");
		const full = join(folder, target);
		if (!existsSync(full)) fail(`docs/guide/${file} links to ${href}, which doesn't exist`);
		const inside = relative(folder, full);
		return (files.includes(inside) ? path(inside) : `${github}/blob/main/${relative(root, full)}`) + (hash ? `#${hash}` : "");
	}

	const articles = files.map((file) => {
		const sections = [];
		const seen = new Map();
		const marked = new Marked({
			gfm: true,
			renderer: {
				heading({ tokens, depth }) {
					const text = this.parser.parseInline(tokens, this.parser.textRenderer);
					const base = slug(text.replace(/&[#\w]+;/g, ""));
					const count = seen.get(base) ?? 0;
					seen.set(base, count + 1);
					const id = count ? `${base}-${count}` : base;
					if (depth === 2) sections.push({ id, text });
					return depth === 1 ? `<h1>${this.parser.parseInline(tokens)}</h1>\n` : `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
				},
				link({ href, tokens }) {
					return `<a href="${escape(address(href, file))}">${this.parser.parseInline(tokens)}</a>`;
				},
				image: () => fail(`docs/guide/${file} has a picture; describe it instead, since captures of the app go out of date`),
				html: () => fail(`docs/guide/${file} has HTML; use Markdown, so it reads the same on GitHub`),
			},
		});
		const tokens = marked.lexer(readFileSync(join(folder, file), "utf8"));
		const [title, intro] = tokens.filter((token) => token.type !== "space");
		if (title?.type !== "heading" || title.depth !== 1 || intro?.type !== "paragraph") fail(`docs/guide/${file} has to start with a # title and one paragraph that says what it covers`);
		const html = marked.parser(tokens);
		const plain = marked.parseInline(intro.text).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
		return { file, path: path(file), title: escape(title.text), description: plain, sections, html, tokens };
	});

	const index = articles.find(({ file }) => file === "README.md") ?? fail("docs/guide/README.md, the index, is missing");
	const groups = [];
	for (const token of index.tokens) {
		if (token.type === "heading" && token.depth === 2) groups.push({ title: escape(token.text), files: [] });
		if (token.type !== "list" || !groups.length) continue;
		for (const [, file] of token.raw.matchAll(/^- \[[^\]]+\]\(([^)#]+\.md)\)/gm)) groups.at(-1).files.push(file);
	}
	const listed = groups.flatMap((group) => group.files);
	for (const { file } of articles) if (file !== "README.md" && !listed.includes(file)) fail(`docs/guide/${file} isn't in docs/guide/README.md`);

	const menu = (current) =>
		groups
			.map((group) => {
				const items = group.files.map((file) => {
					const article = articles.find((each) => each.file === file) ?? fail(`docs/guide/README.md lists ${file}, which doesn't exist`);
					if (article !== current) return `<li><a href="${article.path}">${article.title}</a></li>`;
					const parts = article.sections.map(({ id, text }) => `<li><a href="#${id}">${text}</a></li>`).join("");
					return `<li><a href="${article.path}" aria-current="page">${article.title}</a>${parts && `<ul>${parts}</ul>`}</li>`;
				});
				return `<h2>${group.title}</h2>\n<ul>${items.join("\n")}</ul>`;
			})
			.join("\n");

	return articles.map((article) => ({
		file: `docs/guide/${article.file}`,
		path: article.path,
		title: article === index ? "Piopio docs" : `${article.title} · Piopio docs`,
		description: article.description,
		body: `<div class="wrap page docs">
<nav aria-label="Docs">
${menu(article)}
</nav>
<article class="prose">
${article.html}<p class="edit"><a href="${github}/edit/main/docs/guide/${article.file}">Edit this page on GitHub</a></p>
</article>
</div>`,
	}));
}
