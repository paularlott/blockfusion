/**
 * Paste cleaning. Content from Word, Google Docs and web pages arrives with
 * inline styles, classes, wrapper spans and office markup. Keep the meaning
 * (headings, lists, links, emphasis, tables, images) and drop the rest.
 */
import { normaliseTables } from '../commands/table';
import { pastedTableStyle } from '../commands/tablestyle';
import { escapeHtml, inertDocument } from '../converters/html';

/** Elements kept as they are (their attributes are still filtered). */
const KEEP = new Set([
	'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code',
	'ul', 'ol', 'li', 'dl', 'dt', 'dd',
	'a', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'mark', 'small', 'abbr', 'cite', 'q',
	'br', 'hr', 'img', 'figure', 'figcaption',
	'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
]);

/** Elements removed with everything inside them. */
const DROP = new Set([
	'script', 'style', 'meta', 'link', 'title', 'head', 'noscript', 'template', 'object', 'embed',
	'iframe', 'form', 'input', 'button', 'select', 'textarea', 'svg', 'math', 'xml',
	// A Word list marker outside a list paragraph
	'bf-list-marker',
]);

/** Attributes allowed per element ('*' applies to all). */
const ATTRS: Record<string, string[]> = {
	'*': ['title', 'lang', 'dir'],
	a: ['href', 'target', 'rel'],
	img: ['src', 'alt', 'width', 'height'],
	td: ['colspan', 'rowspan', 'scope'],
	th: ['colspan', 'rowspan', 'scope'],
	ol: ['start', 'type', 'reversed'],
	li: ['value'],
	abbr: ['title'],
	q: ['cite'],
	blockquote: ['cite'],
};

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'dl', 'table', 'figure', 'hr', 'div']);

function isSafeUrl(url: string): boolean {
	const u = url.trim().toLowerCase().replace(/[\s\u0000-\u001f]/g, '');
	return !(u.startsWith('javascript:') || u.startsWith('vbscript:') || (u.startsWith('data:') && !u.startsWith('data:image/')));
}

/**
 * The editor's own copy (OWN_COPY_MARK) as a fragment, made safe: it is
 * pasted as it was copied (classes, styles, spans, data attributes, images,
 * media and the embeds `keepFrame` accepts kept), but clipboard HTML can
 * come from anywhere, so nothing that runs code stays (scripts, other
 * frames, forms, event handlers, unsafe addresses and styles). An id goes
 * only when the page already has it (a copy; a cut pasted back keeps it).
 */
export function ownCopyFragment(doc: Document, html: string, keepFrame: (frame: Element) => boolean = () => false): DocumentFragment {
	const t = doc.createElement('template');
	t.innerHTML = html;
	for (const el of Array.from(t.content.querySelectorAll('*'))) {
		const name = el.localName;
		if ((DROP.has(name) && name !== 'iframe') || /^(frame|frameset|base|applet)$/.test(name) || (name === 'iframe' && !keepFrame(el))) {
			el.remove();
			continue;
		}
		for (const a of Array.from(el.attributes)) {
			const n = a.name.toLowerCase();
			if ((n === 'id' && doc.getElementById(a.value)) || n.startsWith('on') || n === 'srcdoc' || (/^(href|src|cite|action|formaction|xlink:href|poster)$/.test(n) && !isSafeUrl(a.value)) || (n === 'style' && /url\s*\(|expression|javascript:/i.test(a.value))) el.removeAttribute(a.name);
		}
	}
	return t.content;
}

/** Turn styled spans (Google Docs) into the semantic tags they stand for. */
function semanticWrappers(el: HTMLElement): string[] {
	const s = el.style;
	const out: string[] = [];
	const weight = s.fontWeight;
	if (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600) out.push('strong');
	if (s.fontStyle === 'italic') out.push('em');
	const deco = `${s.textDecoration} ${s.textDecorationLine}`;
	if (/underline/.test(deco)) out.push('u');
	if (/line-through/.test(deco)) out.push('s');
	if (s.verticalAlign === 'super') out.push('sup');
	if (s.verticalAlign === 'sub') out.push('sub');
	return out;
}

function unwrap(el: Element): void {
	const parent = el.parentNode;
	if (!parent) return;
	while (el.firstChild) parent.insertBefore(el.firstChild, el);
	parent.removeChild(el);
}

function rename(el: Element, tag: string): Element {
	const doc = el.ownerDocument;
	const out = doc.createElement(tag);
	while (el.firstChild) out.appendChild(el.firstChild);
	el.parentNode?.replaceChild(out, el);
	return out;
}

function hasBlockChild(el: Element): boolean {
	return Array.from(el.children).some((c) => BLOCKS.has(c.tagName.toLowerCase()));
}

function cleanNode(node: Node): void {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === 8) {
			child.parentNode?.removeChild(child);
			continue;
		}
		if (child.nodeType !== 1) continue;
		let el = child as HTMLElement;
		const tag = el.tagName.toLowerCase();

		if (DROP.has(tag) || tag.includes(':')) {
			// Office namespaced tags (o:p, w:sdt) carry no content worth keeping
			// apart from text, which o:p never has.
			if (tag.includes(':') && tag !== 'o:p') unwrap(el);
			else el.remove();
			continue;
		}

		// Google Docs wraps the whole paste in <b style="font-weight:normal" id="docs-internal-guid-...">.
		if (tag === 'b' && /^docs-internal-guid/.test(el.id)) {
			cleanNode(el);
			unwrap(el);
			continue;
		}

		const semantic = tag === 'span' || tag === 'font' || tag === 'b' || tag === 'i' ? semanticWrappers(el) : [];
		if (tag === 'b' && el.style.fontWeight && Number(el.style.fontWeight) < 600) {
			el = rename(el, 'span') as HTMLElement;
		}

		cleanNode(el);
		const name = el.tagName.toLowerCase();

		if (name === 'span' || name === 'font') {
			// Rebuild meaningful styling as tags, then drop the wrapper.
			let target: Element = el;
			for (const t of semantic) {
				const w = el.ownerDocument.createElement(t);
				while (target.firstChild) w.appendChild(target.firstChild);
				target.appendChild(w);
				target = w;
			}
			unwrap(el);
			continue;
		}
		if (name === 'div' || name === 'section' || name === 'article' || name === 'main' || name === 'header' || name === 'footer') {
			if (hasBlockChild(el)) unwrap(el);
			else stripAttrs(rename(el, 'p'));
			continue;
		}
		if (!KEEP.has(name)) {
			unwrap(el);
			continue;
		}
		stripAttrs(el);
	}
}

/** Elements whose table styling (colours, borders, alignment, as the table dialogs make it) is kept. */
const TABLE_STYLED = new Set(['table', 'td', 'th']);

/**
 * Marks HTML the editor itself put on the clipboard (a copied table, see
 * plugins/table.ts): its tables keep their styling and classes. Styles from
 * other pages and programs still go, as a copied web page carries the
 * colours of its own theme.
 */
export const TABLE_COPY_MARK = '<!--bf:table-copy-->';
/** HTML the editor's own copy put on the clipboard (src/edit/structural.ts serialiseRange): pasted as it is, only made safe. */
export const OWN_COPY_MARK = '<!--bf:copy-->';
/** An own copy that starts inside a table cell: its first table is the rest of that table, from that cell. */
export const CELLS_START_MARK = '<!--bf:cells-start-->';
/** An own copy that ends inside a table cell: its last table is the start of that table, to that cell. */
export const CELLS_END_MARK = '<!--bf:cells-end-->';
let keepTableStyles = false;

function stripAttrs(el: Element): void {
	const tag = el.tagName.toLowerCase();
	const allowed = new Set([...(ATTRS['*'] ?? []), ...(ATTRS[tag] ?? [])]);
	const kept = keepTableStyles && TABLE_STYLED.has(tag) ? pastedTableStyle(el as HTMLElement) : '';
	if (keepTableStyles && tag === 'table') allowed.add('class');
	for (const a of Array.from(el.attributes)) {
		if (!allowed.has(a.name)) el.removeAttribute(a.name);
		else if ((a.name === 'href' || a.name === 'src' || a.name === 'cite') && !isSafeUrl(a.value)) el.removeAttribute(a.name);
	}
	if (kept) el.setAttribute('style', kept);
}

/** Remove empty inline wrappers and paragraphs made of nothing. */
function prune(root: Element): void {
	for (const el of Array.from(root.querySelectorAll('strong,b,em,i,u,s,sub,sup')).reverse()) {
		if (!el.textContent && !el.querySelector('img,br')) el.remove();
	}
	// A line break at the very end of a block shows nothing
	for (const br of Array.from(root.querySelectorAll('br')).reverse()) {
		const block = br.parentElement;
		if (!block || !/^(p|li|h[1-6]|td|th|dd|dt|blockquote|figcaption)$/i.test(block.tagName)) continue;
		let n = br.nextSibling;
		while (n && n.nodeType === 3 && !(n.textContent || '').trim()) n = n.nextSibling;
		if (!n && (block.textContent || '').trim()) br.remove();
	}
	// A link whose href was unsafe (or missing) is just text.
	for (const el of Array.from(root.querySelectorAll('a:not([href])'))) unwrap(el);
	for (const el of Array.from(root.querySelectorAll('p'))) {
		// Line breaks alone make a blank line, which a paste doesn't need
		if (!el.textContent?.replace(/ /g, ' ').trim() && !el.querySelector('img')) el.remove();
	}
}

/** The text of a list marker, from the markup Word wraps it in. */
function markerText(html: string): string {
	const text = html
		.replace(/<[^>]*>/g, '')
		.replace(/&nbsp;|&#160;|\u00a0/gi, ' ')
		.replace(/&amp;/g, '&')
		.trim();
	return escapeHtml(text);
}

/** Remove Word's conditional comments and fragment markers before parsing. */
function preClean(html: string): string {
	return (
		html
			// A Word list item's bullet or number, kept apart so the list can be rebuilt.
			// Word writes it both as a comment pair and as a bare <![if]> pair.
			.replace(/<!(?:--)?\[if !supportLists\](?:--)?>([\s\S]*?)<!(?:--)?\[endif\](?:--)?>/gi, (_m, inner: string) => `<bf-list-marker>${markerText(inner)}</bf-list-marker>`)
			// A second <br> for programs that don't show a line break at the end of a paragraph
			.replace(/<!(?:--)?\[if !supportLineBreakNewLine\](?:--)?>[\s\S]*?<!(?:--)?\[endif\](?:--)?>/gi, '')
			// Other downlevel-revealed blocks hold Word's own fallbacks.
			.replace(/<!--\[if [^\]]*\]-->[\s\S]*?<!--\[endif\]-->/gi, '')
			.replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
			.replace(/<!\[if [^\]]*\]>|<!\[endif\]>/gi, '')
			.replace(/<!--(StartFragment|EndFragment)-->/gi, '')
			.replace(/<\?xml[^>]*>/gi, '')
	);
}

function styleOf(el: Element): string {
	return (el.getAttribute('style') || '').toLowerCase();
}

function hasClass(el: Element, name: string): boolean {
	return (el.getAttribute('class') || '').split(/\s+/).some((c) => c.toLowerCase() === name.toLowerCase());
}

/** What kind of list a Word marker starts: "1." or "a)" are numbered, "·" is a bullet. */
function listKind(marker: string): { tag: 'ol' | 'ul'; type?: string; start?: number } {
	const m = marker.replace(/^\(/, '');
	let r = /^(\d+)(?:\.\d+)*[.)]?$/.exec(m);
	if (r) return { tag: 'ol', start: Number(r[1]) };
	r = /^([ivx]+|[IVX]+)[.)]$/.exec(m);
	if (r) return { tag: 'ol', type: r[1] === r[1].toLowerCase() ? 'i' : 'I' };
	r = /^([a-zA-Z])[.)]$/.exec(m);
	if (r) return { tag: 'ol', type: r[1] === r[1].toLowerCase() ? 'a' : 'A' };
	return { tag: 'ul' };
}

interface WordItem {
	p: Element;
	level: number;
	marker: string;
	/** A plain paragraph indented to sit inside an item (Word's "continue the item" paragraphs). */
	cont?: boolean;
}

/** Word item marker inside a paragraph: our placeholder, or a span Word marks to ignore. */
function takeMarker(p: Element): string {
	const own = p.querySelector('bf-list-marker');
	if (own) {
		const text = own.textContent || '';
		own.remove();
		return text.trim();
	}
	const ignore = Array.from(p.querySelectorAll('span')).find((s) => /mso-list:\s*ignore/.test(styleOf(s)));
	if (ignore) {
		const text = (ignore.textContent || '').replace(/\u00a0/g, ' ').trim();
		ignore.remove();
		return text;
	}
	return '';
}

/** A paragraph's left indent in points, from Word's inline style. */
function indentPt(el: Element): number {
	const m = /margin-left:\s*(-?[\d.]+)(pt|cm|mm|in|px)/.exec(styleOf(el));
	if (!m) return 0;
	const n = Number(m[1]);
	return m[2] === 'cm' ? n * 28.35 : m[2] === 'mm' ? n * 2.835 : m[2] === 'in' ? n * 72 : m[2] === 'px' ? n * 0.75 : n;
}

function listLevel(el: Element): number {
	const m = /mso-list:\s*l\d+\s+level(\d+)/.exec(styleOf(el));
	return m ? Number(m[1]) : 0;
}

/**
 * Word writes list items as paragraphs styled "mso-list:l0 level1", with the
 * bullet or number as text. Rebuild them as real, nested lists. An indented
 * plain paragraph between items belongs to the item above it, at the level
 * its indent matches (Word indents each level's text by 36pt).
 */
function wordLists(root: Element): void {
	const doc = root.ownerDocument;
	const runs: WordItem[][] = [];
	let last: Element | null = null;
	for (const p of Array.from(root.querySelectorAll('p, h1, h2, h3, h4, h5, h6'))) {
		const level = listLevel(p);
		if (!level) continue;
		// Indented plain paragraphs between the last item and this one
		const between: Element[] = [];
		let joined = false;
		if (last && last.parentNode === p.parentNode) {
			for (let n: Element | null = last.nextElementSibling; n; n = n.nextElementSibling) {
				if (n === p) {
					joined = true;
					break;
				}
				if (n.tagName.toLowerCase() !== 'p' || listLevel(n) || indentPt(n) < 18) break;
				between.push(n);
			}
		}
		const item = { p, level, marker: takeMarker(p) };
		if (joined) {
			const run = runs[runs.length - 1];
			for (const c of between) run.push({ p: c, level: Math.max(1, Math.round(indentPt(c) / 36)), marker: '', cont: true });
			run.push(item);
		} else runs.push([item]);
		last = p;
	}
	for (const run of runs) {
		const stack: { level: number; list: Element }[] = [];
		// Top-level lists go before this mark, in order
		const mark = doc.createComment('');
		run[0].p.parentNode?.insertBefore(mark, run[0].p);
		const make = (kind: ReturnType<typeof listKind>) => {
			const list = doc.createElement(kind.tag);
			if (kind.type) list.setAttribute('type', kind.type);
			if (kind.start && kind.start > 1) list.setAttribute('start', String(kind.start));
			return list;
		};
		for (const { p, level, marker, cont } of run) {
			if (cont) {
				// Into the last item at or above its level; deeper lists end here
				while (stack.length > 1 && stack[stack.length - 1].level > level) stack.pop();
				const li = stack[stack.length - 1]?.list.lastElementChild;
				if (li) li.appendChild(p);
				continue;
			}
			while (stack.length && stack[stack.length - 1].level > level) stack.pop();
			const kind = listKind(marker);
			let top = stack[stack.length - 1];
			if (!top || top.level < level) {
				const list = make(kind);
				if (top) {
					const li = top.list.lastElementChild ?? top.list.appendChild(doc.createElement('li'));
					li.appendChild(list);
				} else mark.parentNode?.insertBefore(list, mark);
				top = { level, list };
				stack.push(top);
			} else if (top.list.tagName.toLowerCase() !== kind.tag) {
				// Bullets after numbers (or the other way) at the same level: a new list
				const list = make(kind);
				top.list.parentNode?.insertBefore(list, top.list.nextSibling);
				top.list = list;
			}
			const li = doc.createElement('li');
			while (p.firstChild) li.appendChild(p.firstChild);
			// The gap Word leaves after the marker
			const first = li.firstChild;
			if (first?.nodeType === 3) first.textContent = (first.textContent || '').replace(/^[\s\u00a0]+/, '');
			top.list.appendChild(li);
			p.remove();
		}
		mark.remove();
	}
}

/** Images the site can't load: files on the copier's computer, or Office's own references. */
function isLocalImage(src: string | null): boolean {
	return !src || /^(file:|webkit-fake-url:|cid:|blob:|ms-)/i.test(src.trim());
}

/**
 * Office leftovers: comments, tracked deletions, internal anchors, the Title
 * and Subtitle styles, and pictures that only exist on the copier's computer.
 * Returns how many pictures were dropped.
 */
function officeExtras(root: Element): number {
	for (const el of Array.from(root.querySelectorAll('*'))) {
		// Already gone with a removed ancestor
		if (!root.contains(el)) continue;
		const style = styleOf(el);
		if (/mso-element:\s*comment/.test(style) || hasClass(el, 'MsoCommentReference') || hasClass(el, 'msoDel')) {
			el.remove();
			continue;
		}
		const tag = el.tagName.toLowerCase();
		const tracked = /^mailto:/i.test(el.getAttribute('cite') || '');
		if (tag === 'del' && tracked) el.remove();
		else if ((tag === 'ins' && tracked) || hasClass(el, 'msoIns')) unwrap(el);
		else if (tag === 'a' && /^#_/.test(el.getAttribute('href') || '')) unwrap(el);
		else if (tag === 'br' && /page-break|mso-break-type|mso-special-character:\s*(page|column)/.test(style)) el.remove();
		else if (tag === 'p' && hasClass(el, 'MsoTitle')) rename(el, 'h1');
		else if (tag === 'p' && hasClass(el, 'MsoSubtitle')) rename(el, 'h2');
	}
	let dropped = 0;
	for (const img of Array.from(root.querySelectorAll('img'))) {
		if (!isLocalImage(img.getAttribute('src'))) continue;
		img.remove();
		dropped++;
	}
	return dropped;
}

/** A table cell holding a single paragraph keeps just the text. */
function plainCells(root: Element): void {
	for (const cell of Array.from(root.querySelectorAll('td, th'))) {
		const kids = Array.from(cell.children);
		if (kids.length === 1 && kids[0].tagName.toLowerCase() === 'p') unwrap(kids[0]);
	}
}

/** Elements that sit on their own lines: whitespace beside them is only source layout. */
const BLOCKISH = new Set([
	...BLOCKS, 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'colgroup', 'col', 'figcaption',
]);

function isBlock(n: Node | null): boolean {
	return n?.nodeType === 1 && BLOCKISH.has((n as Element).tagName.toLowerCase());
}

/**
 * Whitespace as the browser shows it. The line breaks and indents between
 * the source's tags go, so the result has no blank lines; Word's line
 * wrapping inside text becomes spaces; runs of spaces and non-breaking
 * spaces (Word's spacing) become one space.
 */
function tidyWhitespace(root: Element): void {
	const walker = root.ownerDocument.createTreeWalker(root, 4);
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
	for (const t of texts) {
		const parent = t.parentElement;
		if (!parent || parent.closest('pre')) continue;
		let v = t.data.replace(/[\r\n\t]+/g, ' ').replace(/[ \u00a0]{2,}/g, ' ');
		const prev = t.previousSibling;
		const next = t.nextSibling;
		const inBlock = parent === root || BLOCKISH.has(parent.tagName.toLowerCase());
		if (inBlock && (!prev || isBlock(prev))) v = v.replace(/^ +/, '');
		if (inBlock && (!next || isBlock(next))) v = v.replace(/ +$/, '');
		if (!v && (inBlock || isBlock(prev) || isBlock(next))) t.remove();
		else if (v !== t.data) t.data = v;
	}
}

function startsLine(n: Node | null): boolean {
	return n?.nodeType === 3 && /^\n/.test(n.textContent || '');
}

/**
 * A line break after each block closes, and inside a list before its first
 * item, so the HTML is easy to read and edit. Safe to run again: it adds only
 * the breaks that are missing. The editor runs it on a column after a paste,
 * since the browser's insertHTML moves line breaks between top-level blocks
 * into a paragraph of their own.
 */
export function blockLineBreaks(root: Element): void {
	const doc = root.ownerDocument;
	for (const el of Array.from(root.querySelectorAll('p, li, ul, ol, div, h1, h2, h3, h4, h5, h6, blockquote, pre, table, tr, dl, dt, dd, figure, hr'))) {
		if (el.parentElement?.closest('pre')) continue;
		if (!startsLine(el.nextSibling)) el.parentNode?.insertBefore(doc.createTextNode('\n'), el.nextSibling);
		// A list's items start on the line after it opens
		if ((el.tagName === 'UL' || el.tagName === 'OL') && el.firstChild && !startsLine(el.firstChild)) el.insertBefore(doc.createTextNode('\n'), el.firstChild);
		// A paragraph or list inside an item, after the item's text, starts a line too
		const prev = el.previousSibling;
		if (el.parentElement?.tagName === 'LI' && prev && !isBlock(prev) && !/\n$/.test(prev.textContent || '')) {
			el.parentNode?.insertBefore(doc.createTextNode('\n'), el);
		}
	}
}

export type PasteFilter = (html: string) => string;

export interface PasteResult {
	/** The cleaned markup. */
	html: string;
	/** Whether it has any text (rather than only, say, an image). */
	hasText: boolean;
	/** Pictures left out because they point at files on the copier's computer. */
	droppedImages: number;
}

/** Clean pasted HTML down to semantic markup, and say what was left out. */
export function cleanPasteResult(html: string, filters: PasteFilter[] = [], opts: { lineBreaks?: boolean } = {}): PasteResult {
	for (const f of filters) html = f(html);
	keepTableStyles = html.includes(TABLE_COPY_MARK);
	try {
		return cleanHtml(html, opts);
	} finally {
		keepTableStyles = false;
	}
}

function cleanHtml(html: string, opts: { lineBreaks?: boolean }): PasteResult {
	const doc = inertDocument();
	const box = doc.createElement('div');
	// Only the body of a full document matters.
	const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
	box.innerHTML = preClean(body ? body[1] : html);
	const droppedImages = officeExtras(box);
	wordLists(box);
	cleanNode(box);
	plainCells(box);
	// A first row of header cells becomes the thead, header cells get a scope
	normaliseTables(box);
	prune(box);
	tidyWhitespace(box);
	if (opts.lineBreaks !== false) blockLineBreaks(box);
	return {
		html: box.innerHTML.replace(/\u00a0/g, '&nbsp;').trim(),
		hasText: !!(box.textContent || '').replace(/\u00a0/g, ' ').trim(),
		droppedImages,
	};
}

/** Clean pasted HTML down to semantic markup. */
export function cleanPaste(html: string, filters: PasteFilter[] = []): string {
	return cleanPasteResult(html, filters).html;
}

/**
 * Tab-separated rows (copied from a spreadsheet as plain text) as a table;
 * null when the text isn't a grid.
 */
export function textToTable(text: string): string | null {
	const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
	if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return null;
	const rows = lines.map((l) => l.split('\t'));
	const width = rows[0].length;
	if (!rows.every((r) => r.length === width)) return null;
	const body = rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c.trim())}</td>`).join('')}</tr>`).join('');
	return `<table><tbody>${body}</tbody></table>`;
}

/** Turn pasted plain text into paragraphs and line breaks. */
export function textToHtml(text: string): string {
	const paras = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
	return paras
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
		.join('');
}
