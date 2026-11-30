/**
 * Readable HTML: each block element on its own line, nested blocks indented,
 * and the reverse for loading it again. A table row is one line, its cells
 * side by side.
 *
 * Only whitespace between block elements is touched, and only in a container
 * that holds nothing but blocks (and comments). Whitespace there never
 * renders, so the page looks the same. Anything with text or inline elements
 * beside it is left exactly as it is, and so are pre, textarea, script, style
 * and other code. Raw code (`<!--bf:raw-->`) is never reformatted.
 *
 * Stable by construction: `formatBlocks` first removes the whitespace
 * `normaliseBlocks` removes, then adds its own, so formatting already
 * formatted markup gives the same result, and loading it again (which
 * normalises) gives the same model.
 */
import { fragment, RAW_OPEN } from './html';

/** Elements laid out as blocks, where whitespace between them doesn't render. */
const BLOCK = new Set(
	(
		// Not li, dd or dt: sites often make them inline-block (menus, tags), where spaces show
		'address article aside blockquote details dialog div dl fieldset figcaption figure footer form ' +
		'h1 h2 h3 h4 h5 h6 header hgroup hr main nav ol p section summary table thead tbody tfoot tr td th ' +
		'caption colgroup col ul menu search pre'
	).split(' '),
);

/** Kept exactly as written, inside and out (pre is a block, but never reformatted). */
const VERBATIM = new Set(['pre', 'textarea', 'listing', 'xmp', 'plaintext', 'script', 'style', 'template', 'svg', 'math', 'noscript', 'iframe', 'object']);

/** Whitespace that collapses away (not a no-break space). */
const SPACE = /^[ \t\n\r\f]*$/;

/** An inline style that makes whitespace show: the element and everything in it stay as written. */
const PRE_STYLE = /white-space\s*:\s*(pre|break-spaces)/i;

/** True when a style attribute keeps whitespace (white-space: pre, pre-wrap, pre-line, break-spaces). */
export function keepsWhitespace(style: string | null | undefined): boolean {
	return !!style && PRE_STYLE.test(style);
}

/** A class or style that may make an element inline, where spaces would show. */
const INLINE_HINT = /display\s*:\s*(inline|contents)/i;
const INLINE_CLASS = /(^|[-_:])(inline|d-inline|inline-block|inline-flex)([-_]|$)/;

function isBlock(el: Element): boolean {
	if (!BLOCK.has(el.localName)) return false;
	if (INLINE_HINT.test(el.getAttribute('style') ?? '')) return false;
	const cls = el.getAttribute('class');
	if (cls && cls.split(/\s+/).some((t) => INLINE_CLASS.test(t))) return false;
	return true;
}

/** A container whose children are only blocks, comments and collapsible whitespace. */
function blockContainer(el: Element): boolean {
	if (VERBATIM.has(el.localName) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
	if (keepsWhitespace(el.getAttribute('style'))) return false;
	let elements = 0;
	for (const n of Array.from(el.childNodes)) {
		if (n.nodeType === 1) {
			if (!isBlock(n as Element)) return false;
			elements++;
		} else if (n.nodeType === 3) {
			if (!SPACE.test(n.textContent ?? '')) return false;
		} else if (n.nodeType !== 8) return false;
	}
	return elements > 0;
}

/** Remove the whitespace between blocks, all the way down. Returns true if anything went. */
function strip(el: Element): boolean {
	if (!blockContainer(el)) return false;
	let changed = false;
	for (const n of Array.from(el.childNodes)) {
		if (n.nodeType === 3) {
			n.remove();
			changed = true;
		} else if (n.nodeType === 1 && strip(n as Element)) changed = true;
	}
	return changed;
}

function outer(n: Node): string {
	if (n.nodeType === 8) return `<!--${(n as Comment).data}-->`;
	return (n as Element).outerHTML;
}

/** Written on one line however its children are laid out: a table row, its cells side by side. */
const ONE_LINE = new Set(['tr']);

function lines(el: Element, depth: number, indent: string): string {
	const pad = indent.repeat(depth);
	return Array.from(el.childNodes)
		.map((n) => {
			if (n.nodeType === 1 && !ONE_LINE.has((n as Element).localName) && blockContainer(n as Element)) {
				const child = n as Element;
				const shell = child.cloneNode(false) as Element;
				const html = shell.outerHTML;
				const open = html.slice(0, html.lastIndexOf('</'));
				return `${pad}${open}\n${lines(child, depth + 1, indent)}\n${pad}</${child.localName}>`;
			}
			return pad + outer(n);
		})
		.join('\n');
}

/**
 * Remove whitespace between block elements, so content loaded from formatted
 * markup is the same as before it was formatted. Returns the input unchanged
 * when there is nothing to remove.
 */
export function normaliseBlocks(html: string): string {
	if (!html || !/>\s/.test(html) || html.includes(RAW_OPEN)) return html;
	const root = fragment(html);
	return strip(root) ? root.innerHTML : html;
}

/**
 * Put each block element on its own line, indented `depth` levels with
 * `indent`. Markup that isn't all blocks at the top is returned as it is.
 */
export function formatBlocks(html: string, depth = 0, indent = '\t'): string {
	// Text or inline markup first: nothing to format, and no parsing needed
	if (!html || html[0] !== '<' || html.includes(RAW_OPEN)) return html;
	const key = `${depth}\u0000${indent}\u0000${html}`;
	const hit = cache.get(key);
	if (hit !== undefined) return hit;
	const out = format(html, depth, indent);
	// getHTML runs on every change: most columns are unchanged since last time
	if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
	cache.set(key, out);
	return out;
}

const CACHE_SIZE = 500;
const cache = new Map<string, string>();

function format(html: string, depth: number, indent: string): string {
	const root = fragment(html);
	if (!blockContainer(root)) return html;
	strip(root);
	const flat = root.innerHTML;
	const out = lines(root, depth, indent);
	// Belt and braces: loading the result must give the same content, or the input stands
	const check = fragment(out);
	strip(check);
	return check.innerHTML === flat ? out : html;
}
