/**
 * Text made safe to put in HTML, in an element or a quoted attribute. The one escaper for pages Piopio writes. Apart
 * from html.ts so pages that only escape (the outside agents' sign-in page) don't bring its HTML parser.
 */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
