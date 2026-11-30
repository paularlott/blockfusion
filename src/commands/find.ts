/**
 * Find and replace in a column's text: the matching, and replacing text
 * without touching markup. Pure DOM work, shared by the find bar (on the
 * canvas, for highlights) and the replace commands (on the model's HTML,
 * so a Replace all is one undo step).
 *
 * A column's text is read in document order with a break between blocks,
 * so a match never runs from one paragraph into the next, but it can cross
 * inline elements ("bo<strong>ld</strong>" matches "bold").
 */
import { normalise } from '../edit/normalise';
import { ROOT_ATTR } from '../edit/schema';

export interface FindOptions {
	matchCase?: boolean;
	wholeWord?: boolean;
}

/** A text node and where its text starts in the joined text. */
export interface TextPiece {
	node: Text;
	start: number;
}

/** An element's text, joined, and where each piece of it lives. */
export interface TextMap {
	text: string;
	pieces: TextPiece[];
}

/** A match: [start, end) in a TextMap's text. */
export interface Match {
	start: number;
	end: number;
}

/** Separates blocks in the joined text; never part of a match. */
const BREAK = '\u0000';

const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DETAILS|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|IMG|LI|MAIN|NAV|OL|P|PRE|SECTION|SUMMARY|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL|VIDEO|AUDIO|IFRAME)$/;
/** Not prose: never searched or replaced. */
const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IFRAME|SVG|TEXTAREA|SELECT|OBJECT|CANVAS)$/i;

function skipped(el: Element): boolean {
	return SKIP.test(el.tagName) || el.classList.contains('bf-dictation') || el.getAttribute('contenteditable') === 'false';
}

/** The text of `root` in document order, with a break at each block boundary. */
export function textMap(root: Node): TextMap {
	let text = '';
	const pieces: TextPiece[] = [];
	const walk = (node: Node) => {
		for (let n = node.firstChild; n; n = n.nextSibling) {
			if (n.nodeType === 3) {
				const t = n as Text;
				if (!t.data) continue;
				pieces.push({ node: t, start: text.length });
				text += t.data;
			} else if (n.nodeType === 1) {
				const el = n as Element;
				if (skipped(el)) {
					text += BREAK;
					continue;
				}
				const block = BLOCK.test(el.tagName);
				if (block) text += BREAK;
				walk(el);
				if (block) text += BREAK;
			}
		}
	};
	walk(root);
	return { text, pieces };
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A pattern for the query. A space in the query matches any run of
 * whitespace, including the no-break spaces the browser types for
 * repeated spaces, and line breaks in formatted HTML.
 */
export function findPattern(query: string, opts: FindOptions = {}): RegExp | null {
	if (!query) return null;
	const parts = query.split(/[\s ]+/);
	let src = parts.map(escapeRegExp).join('[\\s\\u00a0]+');
	if (opts.wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
	return new RegExp(src, opts.matchCase ? 'gu' : 'giu');
}

/** Every match of `query` in `text`, in order, not overlapping. */
export function findInText(text: string, query: string, opts: FindOptions = {}): Match[] {
	const re = findPattern(query, opts);
	if (!re) return [];
	const out: Match[] = [];
	for (let m = re.exec(text); m; m = re.exec(text)) {
		if (!m[0].length) {
			re.lastIndex++;
			continue;
		}
		// Never across a block boundary (a query of only spaces could)
		if (!m[0].includes(BREAK)) out.push({ start: m.index, end: m.index + m[0].length });
	}
	return out;
}

/** The pieces a match covers, with the part of each one it covers. */
function covered(map: TextMap, m: Match): Array<{ node: Text; from: number; to: number }> {
	const out: Array<{ node: Text; from: number; to: number }> = [];
	for (const p of map.pieces) {
		const len = p.node.data.length;
		if (p.start + len <= m.start) continue;
		if (p.start >= m.end) break;
		out.push({ node: p.node, from: Math.max(0, m.start - p.start), to: Math.min(len, m.end - p.start) });
	}
	return out;
}

/** A DOM range over a match. */
export function matchRange(map: TextMap, m: Match): Range | null {
	const parts = covered(map, m);
	if (!parts.length) return null;
	const first = parts[0];
	const last = parts[parts.length - 1];
	const r = first.node.ownerDocument!.createRange();
	r.setStart(first.node, first.from);
	r.setEnd(last.node, last.to);
	return r;
}

const INLINE_EMPTY = /^(A|ABBR|B|CITE|CODE|DEL|DFN|EM|I|INS|KBD|MARK|Q|S|SAMP|SMALL|SPAN|STRONG|SUB|SUP|U|VAR)$/;

/**
 * Replace one match's text with `replacement`. Only text changes: the
 * replacement goes into the first text node of the match (taking its
 * formatting), the rest of the matched text is removed, and inline
 * elements left empty by that go too. Elements and attributes are never
 * rewritten.
 */
export function replaceMatch(map: TextMap, m: Match, replacement: string, touched?: Node[]): void {
	const parts = covered(map, m);
	if (!parts.length) return;
	const emptied: Text[] = [];
	parts.forEach((p, i) => {
		const d = p.node.data;
		p.node.data = d.slice(0, p.from) + (i === 0 ? replacement : '') + d.slice(p.to);
		if (!p.node.data) emptied.push(p.node);
		else touched?.push(p.node);
	});
	for (const t of emptied) {
		let parent = t.parentNode as Element | null;
		t.remove();
		// Inline formatting that now holds nothing at all
		while (parent && parent.nodeType === 1 && INLINE_EMPTY.test(parent.tagName) && !parent.childNodes.length) {
			const up = parent.parentNode as Element | null;
			parent.remove();
			parent = up;
		}
		if (parent && parent.nodeType === 1) touched?.push(parent);
	}
}

/**
 * Replace matches in `root`: all of them, or only the one at `index`.
 * Returns how many were replaced. Matches are replaced from the last so
 * earlier offsets stay valid.
 */
export function replaceIn(root: Node, query: string, replacement: string, opts: FindOptions = {}, index?: number, touched?: Node[]): number {
	const map = textMap(root);
	const matches = findInText(map.text, query, opts);
	if (index !== undefined) {
		const m = matches[index];
		if (!m) return 0;
		replaceMatch(map, m, replacement, touched);
		return 1;
	}
	for (let i = matches.length - 1; i >= 0; i--) replaceMatch(map, matches[i], replacement, touched);
	return matches.length;
}

/**
 * The same for an HTML string (a column's content in the model). The
 * blocks a replacement changed are normalised as any edit's are (canonical
 * tags, merged marks: src/edit/normalise.ts); the others stay as they were.
 */
export function replaceInHtml(html: string, query: string, replacement: string, opts: FindOptions = {}, index?: number, doc: Document = document): { html: string; count: number } {
	const tpl = doc.createElement('template');
	tpl.innerHTML = html;
	// The column root, in the template's inert document (images in it are not loaded)
	const root = tpl.content.ownerDocument.createElement('div');
	root.setAttribute(ROOT_ATTR, '');
	root.append(tpl.content);
	const touched: Node[] = [];
	const count = replaceIn(root, query, replacement, opts, index, touched);
	if (!count) return { html, count };
	normalise(touched.filter((n) => n !== root && root.contains(n)), { root });
	return { html: root.innerHTML, count };
}

/** How many matches an HTML string has. */
export function countInHtml(html: string, query: string, opts: FindOptions = {}, doc: Document = document): number {
	const tpl = doc.createElement('template');
	tpl.innerHTML = html;
	return findInText(textMap(tpl.content).text, query, opts).length;
}
