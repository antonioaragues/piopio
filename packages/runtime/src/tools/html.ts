/** Readable markdown from an HTML page: the main content, without navigation, scripts or chrome. */
import { HTMLElement, NodeType, TextNode, parse, type Node } from "node-html-parser";

export { escapeHtml } from "./escape.js";

const DROP = new Set(["script", "style", "noscript", "nav", "header", "footer", "aside", "form", "svg", "iframe", "template", "button", "select", "input", "dialog"]);

/** Levels of nesting read as they are. Real pages stay well below; browsers stop at about 512. */
const MAX_DEPTH = 256;

export function htmlToMarkdown(html: string, baseUrl: string): { title: string; markdown: string } {
	const root = parsePage(html);
	const title = (root.querySelector("title")?.text ?? "").trim().replace(/\s+/g, " ");
	const main = root.querySelector("article") ?? root.querySelector("main") ?? root.querySelector("[role=main]") ?? root.querySelector("body") ?? root;
	const out = render(main, baseUrl).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
	return { title, markdown: out };
}

/**
 * The page's elements, at most `MAX_DEPTH` deep. The parser moves tags left open one by one at the end, which takes
 * minutes when thousands are nested, so the depth is read first without that; only a page of normal depth gets it.
 */
function parsePage(html: string): HTMLElement {
	const options = { comment: false, blockTextElements: { script: false, style: false, pre: true, noscript: false } };
	const asOpened = parse(html, { ...options, parseNoneClosedTags: true });
	return flattenBelow(asOpened, MAX_DEPTH) ? asOpened : parse(html, options);
}

const dropped = (node: HTMLElement) => DROP.has(node.rawTagName?.toLowerCase() ?? "") || node.getAttribute("aria-hidden") === "true" || node.getAttribute("hidden") !== undefined;

/**
 * Leaves only the words of what's nested deeper than `max`. The parser's queries and `render` call themselves once a
 * level, so a page nested thousands deep would overflow the stack, and each level copies the text inside it again.
 * Returns whether anything was that deep.
 */
function flattenBelow(root: HTMLElement, max: number): boolean {
	let deep = false;
	const open: { node: HTMLElement; depth: number }[] = [{ node: root, depth: 0 }];
	for (let at = open.pop(); at; at = open.pop()) {
		const { node, depth } = at;
		if (depth === max) {
			deep ||= node.childNodes.some((child) => child instanceof HTMLElement);
			node.childNodes = [new TextNode(wordsIn(node), node)];
		} else for (const child of node.childNodes) if (child instanceof HTMLElement) open.push({ node: child, depth: depth + 1 });
	}
	return deep;
}

/** The raw text under an element, without what `render` drops, and with a space where a tag was. */
function wordsIn(root: HTMLElement): string {
	const words: string[] = [];
	const left: Node[] = [root];
	for (let node = left.pop(); node; node = left.pop()) {
		if (node.nodeType === NodeType.TEXT_NODE) words.push(node.rawText);
		else if (node instanceof HTMLElement && (node === root || !dropped(node))) for (let i = node.childNodes.length - 1; i >= 0; i--) left.push(node.childNodes[i]!);
	}
	return words.join(" ");
}

function render(node: Node, base: string): string {
	if (node.nodeType === NodeType.TEXT_NODE) return node.text.replace(/\s+/g, " ");
	if (!(node instanceof HTMLElement)) return "";
	const tag = node.rawTagName?.toLowerCase() ?? "";
	if (dropped(node)) return "";
	const inner = () => node.childNodes.map((c) => render(c, base)).join("");
	switch (tag) {
		case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
			return `\n\n${"#".repeat(Number(tag[1]))} ${inner().trim()}\n\n`;
		case "p": case "div": case "section": case "article": case "main": case "figure": case "table":
			return `\n\n${inner().trim()}\n\n`;
		case "br":
			return "\n";
		case "li":
			return `\n- ${inner().trim()}`;
		case "ul": case "ol":
			return `\n${inner()}\n`;
		case "tr":
			return `\n| ${node.childNodes.filter((c) => c instanceof HTMLElement).map((c) => render(c, base).trim().replace(/\|/g, "\\|")).join(" | ")} |`;
		case "pre":
			return `\n\n\`\`\`\n${node.text.trim()}\n\`\`\`\n\n`;
		case "code":
			return `\`${node.text}\``;
		case "strong": case "b":
			return `**${inner().trim()}**`;
		case "em": case "i":
			return `*${inner().trim()}*`;
		case "blockquote":
			return `\n\n> ${inner().trim().replace(/\n/g, "\n> ")}\n\n`;
		case "a": {
			const text = inner().trim();
			const href = node.getAttribute("href");
			if (!href || !text || href.startsWith("#") || href.startsWith("javascript:")) return text;
			try {
				return `[${text}](${new URL(href, base).toString()})`;
			} catch {
				return text;
			}
		}
		case "img": {
			const alt = node.getAttribute("alt")?.trim();
			return alt ? `[image: ${alt}]` : "";
		}
		default:
			return inner();
	}
}
