/**
 * The clean-up passes run around browser edits and when a column is read:
 * span styles a browser copied, non-breaking spaces it typed, <b>/<i>/<u>,
 * trailing breaks, lists Chrome puts in a paragraph. Moved from text.ts
 * unchanged; the editing core replaces them.
 */

/** The inline styles near the selection before the browser edits a column (see tidySpans). */
export interface SpanSnapshot {
	/** The properties each styled span had. */
	had: Map<Element, Set<string>>;
	/** Every "property: value" an element near the selection declared, as the author's own styles. */
	authored: Set<string>;
}

/**
 * The blocks of a column an edit at the selection can touch: the top-level
 * blocks the selection is in and one either side (a join takes in the block
 * after, a split makes one). Null when the selection isn't in a block (then
 * the whole column).
 */
function blocksNear(content: HTMLElement): Element[] | null {
	const sel = content.ownerDocument.getSelection();
	if (!sel?.rangeCount) return null;
	const r = sel.getRangeAt(0);
	const kids = Array.from(content.children);
	const index = (node: Node, offset: number): number => {
		if (node === content) return Math.min(offset, kids.length - 1);
		let n: Node | null = node;
		while (n && n.parentNode !== content) n = n.parentNode;
		return n ? kids.indexOf(n as Element) : -1;
	};
	const a = index(r.startContainer, r.startOffset);
	const b = index(r.endContainer, r.endOffset);
	if (a < 0 || b < 0) return null;
	return kids.slice(Math.max(0, a - 1), b + 2);
}

/** The elements matching `selector` in some blocks (and the blocks themselves). */
function within(blocks: Element[], selector: string): HTMLElement[] {
	const out: HTMLElement[] = [];
	for (const b of blocks) {
		if (b.matches(selector)) out.push(b as HTMLElement);
		out.push(...Array.from(b.querySelectorAll<HTMLElement>(selector)));
	}
	return out;
}

export interface TidyOptions {
	/** Look at the whole column, not just the blocks around the selection (a paste may span many). */
	whole?: boolean;
	/**
	 * Remove a new property only when it computes to what the parent has: for
	 * pasted content, whose own styles (a colour from another page) aren't in
	 * the column yet but must stay.
	 */
	inherited?: boolean;
}

/** Inline elements a browser edit may give copied styles: spans, and (Safari, on paste) the formatting elements. */
const STYLED_INLINE = ['span', 'strong', 'em', 'b', 'i', 'u', 's', 'a', 'code', 'sub', 'sup', 'mark', 'small'].map((t) => `${t}[style]:not([class])`).join(',');

/**
 * How often the legacy clean-ups ran (tests: with structural input on, the
 * editor makes the edits they tidied, so they are not called). Removed in P8.
 */
export const legacyCalls = { snapshotSpans: 0, tidySpans: 0, looseBreaks: 0, normaliseContent: 0 };

/** Take note of the inline styles near the selection, before a browser edit. */
export function snapshotSpans(content: HTMLElement, whole = false): SpanSnapshot {
	legacyCalls.snapshotSpans++;
	const had = new Map<Element, Set<string>>();
	const authored = new Set<string>();
	const near = whole ? null : blocksNear(content);
	const styled = near ? within(near, '[style]') : Array.from(content.querySelectorAll<HTMLElement>('[style]'));
	for (const el of styled) {
		const props = Array.from(el.style);
		had.set(el, new Set(props));
		for (const p of props) authored.add(`${p}:${el.style.getPropertyValue(p)}`);
	}
	return { had, authored };
}

/**
 * Take off the span styles a browser edit added. Browsers keep the look of
 * text they move between blocks by wrapping it in a span copying the old
 * block's computed style: Chrome on joining a paragraph to a heading or a
 * caption ("font-size: 16px", "color: rgb(33, 37, 41)"), Safari on most
 * block changes ("font-family: var(--bs-body-font-family); ..."). They would
 * be saved as inline styles nobody asked for, and the joined text should look
 * like the block it joined. A property is removed when it is new (a new span,
 * or one added to a span already there) and isn't a style the author set
 * near the selection: a colour or size they picked is kept, wherever the
 * browser moves or splits it, even when it matches what the text inherits.
 * Only the blocks around the selection are looked at, so a long column costs
 * no more than a short one. A span left with no style is unwrapped, keeping
 * the selection.
 */
export function tidySpans(content: HTMLElement, snap: SpanSnapshot, opts: TidyOptions = {}): void {
	legacyCalls.tidySpans++;
	const near = opts.whole ? null : blocksNear(content);
	const view = content.ownerDocument.defaultView;
	const spans = near ? within(near, STYLED_INLINE) : Array.from(content.querySelectorAll<HTMLElement>(STYLED_INLINE));
	if (!spans.length) return;
	const sel = content.ownerDocument.getSelection();
	const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const inText = range && range.startContainer.nodeType === 3 && range.endContainer.nodeType === 3 && content.contains(range.commonAncestorContainer);
	const saved = range && inText ? ([range.startContainer, range.startOffset, range.endContainer, range.endOffset] as const) : null;
	let unwrapped = false;
	for (const span of spans) {
		if (!span.parentElement) continue;
		const kept = snap.had.get(span);
		const added = Array.from(span.style).filter((p) => !kept?.has(p) && !snap.authored.has(`${p}:${span.style.getPropertyValue(p)}`));
		if (added.length && opts.inherited && view) {
			// Only what changes nothing: a style that came with pasted text stays
			const own = view.getComputedStyle(span);
			const parent = view.getComputedStyle(span.parentElement);
			for (const p of added) if (own.getPropertyValue(p) === parent.getPropertyValue(p)) span.style.removeProperty(p);
		} else for (const p of added) span.style.removeProperty(p);
		if (span.style.length) continue;
		// A span left with no style goes; other elements (Safari styles a pasted <strong>) keep their meaning
		if (span.localName === 'span') {
			span.replaceWith(...Array.from(span.childNodes));
			unwrapped = true;
		} else span.removeAttribute('style');
	}
	// Text nodes move out of an unwrapped span unchanged: put a selection held in them back
	if (unwrapped && saved && sel && saved[0].isConnected && saved[2].isConnected && content.contains(saved[0]) && content.contains(saved[2])) {
		try {
			const r = content.ownerDocument.createRange();
			r.setStart(saved[0], saved[1]);
			r.setEnd(saved[2], saved[3]);
			sel.removeAllRanges();
			sel.addRange(r);
		} catch {
			/* the boundary was in a span that went: leave the browser's */
		}
	}
}

const NBSP = '\u00a0';
const isSpace = (c: string) => /\s/.test(c);

/** Non-breaking spaces the author put in on purpose (Insert › Special character): never tidied. */
export const authorSpaces = new WeakSet<Node>();

/** The first (or last) character of the text before or after a text node in the same block. */
function charBeside(block: Element, text: Text, forward: boolean): string | null {
	const w = block.ownerDocument.createTreeWalker(block, 4 /* text */);
	w.currentNode = text;
	for (let n = forward ? w.nextNode() : w.previousNode(); n; n = forward ? w.nextNode() : w.previousNode()) {
		const d = (n as Text).data;
		if (d) return forward ? d[0] : d[d.length - 1];
	}
	return null;
}

const SPACE_BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,td,th,caption,dt,dd,figcaption,blockquote,div,summary,address';

/**
 * Browsers type a space at the end of a text node as a non-breaking one
 * (it would collapse otherwise) and leave it there once an inline element
 * (a link, bold text) follows: "a&nbsp;<a>link</a>&nbsp;and". Such a space,
 * between a word in its own text and a word across the element's edge, is
 * an ordinary space again. Only the blocks given are looked at (those around
 * the caret), never preformatted text, and never a space the author inserted
 * as a non-breaking one. The selection is kept.
 */
export function tidyEdgeSpaces(blocks: Element[]): void {
	const fixes: Array<[Text, number]> = [];
	for (const b of blocks) {
		const w = b.ownerDocument.createTreeWalker(b, 4 /* text */);
		for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
			const d = n.data;
			if (d.length < 2 || !d.includes(NBSP) || authorSpaces.has(n) || n.parentElement?.closest('pre')) continue;
			const block = n.parentElement?.closest(SPACE_BLOCK) ?? b;
			if (d[d.length - 1] === NBSP && !isSpace(d[d.length - 2])) {
				const next = charBeside(block, n, true);
				if (next && !isSpace(next)) fixes.push([n, d.length - 1]);
			}
			if (d[0] === NBSP && !isSpace(d[1])) {
				const prev = charBeside(block, n, false);
				if (prev && !isSpace(prev)) fixes.push([n, 0]);
			}
		}
	}
	if (!fixes.length) return;
	const doc = blocks[0].ownerDocument;
	const sel = doc.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const saved = r && ([r.startContainer, r.startOffset, r.endContainer, r.endOffset] as const);
	for (const [n, i] of fixes) n.replaceData(i, 1, ' ');
	if (saved && sel) {
		const back = doc.createRange();
		back.setStart(saved[0], saved[1]);
		back.setEnd(saved[2], saved[3]);
		sel.removeAllRanges();
		sel.addRange(back);
	}
}

/**
 * For saving: a non-breaking space a block ends with, after a word (what a
 * typed space at the end of a line becomes), is an ordinary space.
 */
export function trailingSpaces(root: Element): void {
	for (const b of Array.from(root.querySelectorAll(SPACE_BLOCK))) {
		if (b.closest('pre')) continue;
		let last: Text | null = null;
		const w = b.ownerDocument.createTreeWalker(b, 4 /* text */);
		for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (n.data) last = n;
		if (!last || !b.contains(last) || last.parentElement?.closest(SPACE_BLOCK) !== b) continue;
		const d = last.data;
		// (the word may end in the text before, across an inline element's edge: "<strong>B</strong>&nbsp;")
		const before = d.length >= 2 ? d[d.length - 2] : charBeside(b, last, false);
		if (d[d.length - 1] === NBSP && before && !isSpace(before)) last.replaceData(d.length - 1, 1, ' ');
	}
}

/** The top-level blocks near the selection (see blocksNear), or none. */
export function blocksAroundSelection(content: HTMLElement): Element[] {
	return blocksNear(content) ?? [];
}

/** Run a block command, then take off the span styles it added (see tidySpans). */
export function blockCommand(d: Document, content: HTMLElement, cmd: string, value?: string): void {
	const snap = snapshotSpans(content);
	const kept = textSelection(content);
	d.execCommand(cmd, false, value);
	// Chrome leaves the caret at the start of a paragraph it makes a list item: the text is the
	// same, so put the selection back at the same characters
	if (kept) kept();
	tidySpans(content, snap);
}

/** Text nodes holding content (not the white space between blocks), in order. */
function contentTexts(root: HTMLElement): Text[] {
	const out: Text[] = [];
	const w = root.ownerDocument.createTreeWalker(root, 4 /* text */);
	for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
		if (!n.data.trim() && /^(UL|OL|DL|TABLE|TBODY|THEAD|TFOOT|TR|BLOCKQUOTE)$/.test(n.parentElement?.tagName ?? '') ) continue;
		if (!n.data.trim() && n.parentElement === root) continue;
		out.push(n);
	}
	return out;
}

/**
 * Note the selection as character counts into the column's text, and return
 * a function that puts it back there when a command has moved it (or null
 * when the selection isn't in text). A point at the start of a text goes back
 * to the start of that text, not the end of the one before.
 */
function textSelection(root: HTMLElement): (() => void) | null {
	const sel = root.ownerDocument.getSelection();
	if (!sel?.rangeCount) return null;
	const r = sel.getRangeAt(0);
	if (r.startContainer.nodeType !== 3 || r.endContainer.nodeType !== 3 || !root.contains(r.startContainer)) return null;
	const count = (texts: Text[], node: Node, offset: number): number | null => {
		let n = 0;
		for (const t of texts) {
			if (t === node) return n + offset;
			n += t.length;
		}
		return null;
	};
	const before = contentTexts(root);
	const start = count(before, r.startContainer, r.startOffset);
	const end = count(before, r.endContainer, r.endOffset);
	if (start === null || end === null) return null;
	const total = before.reduce((n, t) => n + t.length, 0);
	// At the very start of a text: back to the start of that text, not the end of the one before
	const startsText = r.startOffset === 0;
	const endsAtTextStart = r.endOffset === 0;
	return () => {
		const texts = contentTexts(root);
		if (texts.reduce((n, t) => n + t.length, 0) !== total) return;
		const s = root.ownerDocument.getSelection();
		const now = s?.rangeCount ? s.getRangeAt(0) : null;
		if (!s || (now && count(texts, now.startContainer, now.startOffset) === start && count(texts, now.endContainer, now.endOffset) === end)) return;
		const at = (n: number, later: boolean): [Text, number] | null => {
			for (const t of texts) {
				if (n < t.length || (n === t.length && !later)) return [t, n];
				n -= t.length;
			}
			return texts.length ? [texts[texts.length - 1], texts[texts.length - 1].length] : null;
		};
		const a = at(start, startsText);
		const b = at(end, endsAtTextStart);
		if (!a || !b) return;
		const back = root.ownerDocument.createRange();
		back.setStart(a[0], a[1]);
		back.setEnd(b[0], b[1]);
		s.removeAllRanges();
		s.addRange(back);
	};
}

/**
 * Tidy what browser editing commands leave behind: lists wrapped in <p>
 * (Chrome), obsolete <strike>, and empty style attributes.
 */
/**
 * Browsers' bold, italic and underline commands write <b>, <i> and <u>.
 * Store <strong> and <em>, and underline as a styled span, since <u> means
 * an annotation (such as a misspelling) rather than decoration. Elements
 * with a class are left alone: <i> is often an icon (<i class="fa fa-star">)
 * and a classed <u> is likely a deliberate annotation. The obsolete
 * <strike> becomes <s>. Run on the copy a column is read from, not the live
 * canvas (see normaliseContent).
 */
export function semanticInline(root: HTMLElement): void {
	swapLegacyTags(root, Array.from(root.querySelectorAll(LEGACY_INLINE)));
}

const LEGACY_INLINE = 'b:not([class]), i:not([class]), u:not([class]), strike';

/**
 * semanticInline for the nodes an edit changed only (and what is inside
 * them), with the marks phase on: the normaliser's N5 does this for leaves,
 * this catches what a browser command left outside one (a paste put straight
 * into a <dl>), never touching other blocks (owner decision 1).
 */
export function semanticInlineIn(root: HTMLElement, nodes: readonly Node[]): void {
	const found = new Set<Element>();
	for (const n of nodes) {
		if (n.nodeType !== 1 || !root.contains(n)) continue;
		const el = n as Element;
		if (el.matches(LEGACY_INLINE)) found.add(el);
		for (const x of Array.from(el.querySelectorAll(LEGACY_INLINE))) found.add(x);
	}
	swapLegacyTags(root, Array.from(found));
}

function swapLegacyTags(root: HTMLElement, found: Element[]): void {
	const map: Record<string, string> = { B: 'strong', I: 'em', U: 'span', STRIKE: 's' };
	if (!found.length) return;
	// Keep the selection: children move across unchanged, so a boundary on a
	// replaced element maps to the same offset in its replacement.
	const sel = root.ownerDocument.getSelection();
	const range = sel && sel.rangeCount && root.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
	const saved = range && [range.startContainer, range.startOffset, range.endContainer, range.endOffset] as const;
	const swapped = new Map<Node, Node>();
	for (const el of found) {
		const out = root.ownerDocument.createElement(map[el.tagName]);
		for (const a of Array.from(el.attributes)) out.setAttribute(a.name, a.value);
		if (el.tagName === 'U') {
			const deco = out.style.textDecorationLine;
			if (!/underline/.test(deco)) out.style.textDecorationLine = deco && deco !== 'none' ? deco + ' underline' : 'underline';
		}
		while (el.firstChild) out.appendChild(el.firstChild);
		el.replaceWith(out);
		swapped.set(el, out);
	}
	if (saved && sel) {
		const r = root.ownerDocument.createRange();
		r.setStart(swapped.get(saved[0]) ?? saved[0], saved[1]);
		r.setEnd(swapped.get(saved[2]) ?? saved[2], saved[3]);
		sel.removeAllRanges();
		sel.addRange(r);
	}
}

/**
 * Drop a <br> left at the end of a block that has other content (browsers
 * add one as a placeholder and leave it behind); it renders nothing.
 */
export function trailingBreaks(root: HTMLElement): void {
	for (const br of Array.from(root.querySelectorAll('br'))) {
		const block = br.parentElement;
		if (!block || block === root || !/^(P|H[1-6]|LI|DIV|BLOCKQUOTE|PRE|TD|TH|CAPTION)$/.test(block.tagName)) continue;
		let next = br.nextSibling;
		while (next && next.nodeType === 3 && !next.textContent) next = next.nextSibling;
		if (next) continue;
		let prev = br.previousSibling;
		while (prev && prev.nodeType === 3 && !prev.textContent) prev = prev.previousSibling;
		// An empty table cell needs no break to keep its place: it goes
		if (!prev && /^(TD|TH)$/.test(block.tagName) && !block.querySelector('img')) {
			br.remove();
			continue;
		}
		// Keep it when it's all the block has, or when it ends a run of breaks (a blank line)
		if (!prev || prev.nodeName === 'BR' || !(block.textContent ?? '').trim()) continue;
		br.remove();
	}
}

/**
 * A line break left straight in the column between blocks (Chrome, deleting
 * or cutting a selection of table cells) is not content: it goes.
 */
export function looseBreaks(root: HTMLElement): void {
	legacyCalls.looseBreaks++;
	const brs = Array.from(root.children).filter((c) => c.tagName === 'BR');
	if (!brs.length || brs.length === root.children.length) return;
	for (const br of brs) br.remove();
}

export function normaliseContent(root: HTMLElement): void {
	legacyCalls.normaliseContent++;
	looseBreaks(root);
	// <b>, <i> and <u> become <strong>, <em> and a span when the column is read (readCol), not
	// here: swapping the element around a collapsed caret resets its selection, and with it the
	// browser's pending bold (or not bold) for the next letter typed, so bold couldn't be
	// turned off while typing
	const lists = Array.from(root.querySelectorAll('p > ul, p > ol'));
	if (lists.length) {
		// Moving the list would take a caret in it out to the column: put it back after
		const sel = root.ownerDocument.getSelection();
		const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
		const saved = r && ([r.startContainer, r.startOffset, r.endContainer, r.endOffset] as const);
		for (const list of lists) {
			const p = list.parentElement!;
			const others = Array.from(p.childNodes).filter((n) => n !== list && !(n.nodeType === 3 && !n.textContent!.trim()) && (n as Element).tagName !== 'BR');
			if (!others.length) p.replaceWith(list);
			else p.after(list);
		}
		if (saved && sel && saved[0].isConnected && saved[2].isConnected && root.contains(saved[0])) {
			const back = root.ownerDocument.createRange();
			back.setStart(saved[0], saved[1]);
			back.setEnd(saved[2], saved[3]);
			sel.removeAllRanges();
			sel.addRange(back);
		}
	}
	for (const el of Array.from(root.querySelectorAll('[style=""]'))) el.removeAttribute('style');
	// formatBlock can leave completely empty paragraphs (no <br>) around the
	// block it changed; they are invisible and cannot hold the caret.
	for (const el of Array.from(root.querySelectorAll('p:empty'))) el.remove();
}
