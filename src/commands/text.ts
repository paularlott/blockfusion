/**
 * Rich text operations on the canvas selection. They run inside
 * `editor.runText()` so each is one undo step. Browser editing commands do
 * the heavy lifting; font, size and colour use a marker so the result is a
 * clean <span style> rather than legacy <font> tags.
 */
import { NEUTRAL_FLUID_IMAGE } from '../converters/classmap';
import { naturalSize, setImageSize, type ImageSize, type Natural } from './image';
import type { Converter } from '../converters/types';
import { escapeHtml } from '../converters/html';
import type { Editor } from '../editor';
import type { NamedValue } from '../types';
import { setLinkStyle } from './linkstyle';

const MARKER = 'bf-marker-7f3a';
const LINK_MARKER = 'https://bf-link-marker.invalid/';

/** Selection node inside a rich column, or null. */
function selectionNode(editor: Editor): Node | null {
	const r = editor.canvas.range;
	if (!r || !editor.canvas.selectionCol) return null;
	// A selection set around elements (e.g. after styling) starts at a child.
	if (!r.collapsed && r.startContainer.nodeType === 1) {
		const child = r.startContainer.childNodes[r.startOffset];
		if (child) return child;
	}
	return r.startContainer;
}

function elementOf(node: Node | null): Element | null {
	return node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
}

/** queryCommandState in the canvas, only when the caret is in a column. */
/** The elements each inline command writes (or reads as its own). */
const INLINE_TAGS: Record<string, string> = {
	bold: 'strong, b',
	italic: 'em, i',
	underline: 'u, span[style*="underline"]',
	strikeThrough: 's, strike',
	subscript: 'sub',
	superscript: 'sup',
};

interface PendingOff {
	node: Node;
	offset: number;
	off: Set<string>;
}

/**
 * Styles turned off at a caret, for the next letter typed. Browsers keep a
 * "typing style" of their own for this, but it is lost when anything touches
 * the selection, and Chrome and Safari can't turn subscript and superscript
 * off at all (they nest another). So turning a style off at a caret inside
 * it is the editor's: the next letter goes in outside the element.
 */
const pendingOff = new WeakMap<Editor, PendingOff>();

function caretOf(editor: Editor): Range | null {
	const sel = editor.canvas.doc?.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	return r && r.collapsed && editor.canvas.colOf(r.startContainer) ? r : null;
}

/** The styles turned off at the caret, if it is still where they were turned off. */
function pendingAt(editor: Editor): PendingOff | null {
	const p = pendingOff.get(editor);
	const r = caretOf(editor);
	if (!p || !r || r.startContainer !== p.node || r.startOffset !== p.offset) return null;
	return p;
}

/** The outermost element of a command's style around a node, within its block. */
function styleAround(node: Node, cmd: string): Element | null {
	const sel = INLINE_TAGS[cmd];
	if (!sel) return null;
	let found: Element | null = null;
	for (let el = elementOf(node); el && !el.matches(ALIGNABLE + ',[data-bf-content]'); el = el.parentElement) if (el.matches(sel)) found = el;
	return found;
}

/**
 * Bold, italic, underline, strikethrough, subscript and superscript. With a
 * caret inside text of that style, the style is turned off for what is typed
 * next (see pendingOff); pressed again, on again. Otherwise the browser's own
 * command.
 */
export function toggleInline(editor: Editor, label: string, cmd: string): boolean {
	const p = pendingAt(editor);
	if (p?.off.has(cmd)) {
		p.off.delete(cmd);
		editor.canvas.restoreSelection();
		editor.toolbar.update();
		return true;
	}
	const r = editor.canvas.restoreSelection() ? caretOf(editor) : null;
	if (r && styleAround(r.startContainer, cmd)) {
		const now = p ?? { node: r.startContainer, offset: r.startOffset, off: new Set<string>() };
		now.off.add(cmd);
		pendingOff.set(editor, now);
		editor.toolbar.update();
		editor.announce(`${label} off`);
		return true;
	}
	return exec(editor, label, cmd);
}

/** Whether an inline style is on at the selection (see toggleInline). */
export function inlineState(editor: Editor, cmd: string): boolean {
	const p = pendingAt(editor);
	if (p) {
		if (p.off.has(cmd)) return false;
	}
	const r = caretOf(editor);
	if (r && styleAround(r.startContainer, cmd)) return true;
	return commandState(editor, cmd);
}

/**
 * The first letter typed after a style was turned off at the caret: put it
 * in outside the style's elements (split around the caret), as one undo
 * step. True when it did (the caller cancels the browser's insertion).
 */
export function typeOutsideStyles(editor: Editor, typed: string): boolean {
	const p = pendingAt(editor);
	pendingOff.delete(editor);
	if (!p || !p.off.size || !typed) return false;
	return editor.runText('Typing', (d) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const r = sel.getRangeAt(0);
		// The outermost element of the styles turned off: the new text goes beside it
		const offSel = Array.from(p.off).map((c) => INLINE_TAGS[c]).filter(Boolean).join(',');
		let outer: Element | null = null;
		for (const cmd of p.off) {
			const el = styleAround(r.startContainer, cmd);
			if (el && (!outer || el.contains(outer))) outer = el;
		}
		// A space at the end would collapse (and the caret with it): a non-breaking one, as browsers type it
		const text = d.createTextNode(typed.replace(/ $/, '\u00a0'));
		if (!outer) {
			r.insertNode(text);
		} else {
			// Styles inside it that stay on (italic in bold) go round the new text
			let node: Node = text;
			for (let x = elementOf(r.startContainer); x && x !== outer; x = x.parentElement) {
				if (x.matches(offSel)) continue;
				const shell = x.cloneNode(false);
				shell.appendChild(node);
				node = shell;
			}
			const tail = d.createRange();
			tail.setStart(r.startContainer, r.startOffset);
			tail.setEnd(outer, outer.childNodes.length);
			const rest = tail.extractContents();
			if ((rest.textContent ?? '').length) {
				const more = outer.cloneNode(false) as Element;
				more.append(rest);
				outer.after(more);
			}
			outer.after(node);
			if (!(outer.textContent ?? '').length && !outer.querySelector('img')) outer.remove();
		}
		const caret = d.createRange();
		caret.setStart(text, text.length);
		sel.removeAllRanges();
		sel.addRange(caret);
	});
}

export function commandState(editor: Editor, cmd: string): boolean {
	if (!editor.canvas.selectionCol || !editor.canvas.doc) return false;
	try {
		return editor.canvas.doc.queryCommandState(cmd);
	} catch {
		return false;
	}
}

/** Commands that change blocks, not text: any style they put on a span is the browser's. */
const BLOCK_COMMANDS = /^(insertUnorderedList|insertOrderedList|indent|outdent|formatBlock)$/;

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

/** Take note of the inline styles near the selection, before a browser edit. */
export function snapshotSpans(content: HTMLElement, whole = false): SpanSnapshot {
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
		if (d.length >= 2 && d[d.length - 1] === NBSP && !isSpace(d[d.length - 2])) last.replaceData(d.length - 1, 1, ' ');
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

export function exec(editor: Editor, label: string, cmd: string, value?: string): boolean {
	return editor.runText(label, (d, content) => (BLOCK_COMMANDS.test(cmd) ? blockCommand(d, content, cmd, value) : void d.execCommand(cmd, false, value)));
}

/** Blocks that hold a line of text and take an alignment of their own. */
const ALIGNABLE = 'p,h1,h2,h3,h4,h5,h6,li,td,th,caption,dt,dd,pre,figcaption,address,summary,blockquote,div';

/** The innermost text blocks a range touches (a caret: the one it is in). */
function textBlocksIn(content: HTMLElement, range: Range): HTMLElement[] {
	const holds = (el: Element) => Array.from(el.childNodes).some((n) => (n.nodeType === 3 && !!n.textContent?.trim()) || (n.nodeType === 1 && !(n as Element).matches(ALIGNABLE + ',ul,ol,dl,table,thead,tbody,tfoot,tr,hr,figure')));
	if (range.collapsed) {
		const at = elementOf(range.startContainer);
		let el = at?.closest<HTMLElement>(ALIGNABLE) ?? null;
		while (el && content.contains(el) && el !== content && !holds(el) && el.parentElement) el = el.parentElement.closest<HTMLElement>(ALIGNABLE);
		return el && el !== content && content.contains(el) ? [el] : [];
	}
	// A selection ending at the very start of a block (a triple click) doesn't take that block in
	const reachesInto = (el: Element) => {
		if (!el.contains(range.endContainer) || el.contains(range.startContainer)) return true;
		const r = content.ownerDocument.createRange();
		r.setStart(el, 0);
		r.setEnd(range.endContainer, range.endOffset);
		return !!r.toString();
	};
	return Array.from(content.querySelectorAll<HTMLElement>(ALIGNABLE)).filter((el) => range.intersectsNode(el) && holds(el) && !el.hasAttribute('data-bf-embed') && reachesInto(el));
}

/**
 * Align the text blocks the selection touches: `text-align` on each
 * paragraph, heading, list item, quote line or cell, the same in every
 * browser. The browsers' own commands differ (Firefox writes align="center",
 * aligns a table with its margins and wraps a quote in a div). Left takes the
 * alignment off, unless the block would still not be left aligned (a centred
 * header cell), when it is set.
 */
export function align(editor: Editor, label: string, value: 'left' | 'center' | 'right' | 'justify'): boolean {
	return editor.runText(label, (d, content) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const view = d.defaultView;
		for (const el of textBlocksIn(content, sel.getRangeAt(0))) {
			el.removeAttribute('align');
			el.style.removeProperty('text-align');
			if (value !== 'left') el.style.textAlign = value;
			else if (view && !/^(left|start)$/.test(view.getComputedStyle(el).textAlign)) el.style.textAlign = 'left';
			if (!el.getAttribute('style')) el.removeAttribute('style');
		}
	});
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
	const map: Record<string, string> = { B: 'strong', I: 'em', U: 'span', STRIKE: 's' };
	const found = Array.from(root.querySelectorAll('b:not([class]), i:not([class]), u:not([class]), strike'));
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
	const brs = Array.from(root.children).filter((c) => c.tagName === 'BR');
	if (!brs.length || brs.length === root.children.length) return;
	for (const br of brs) br.remove();
}

export function normaliseContent(root: HTMLElement): void {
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

const INDENT_STEP = 40;
const INDENTABLE = 'p,h1,h2,h3,h4,h5,h6,pre,blockquote,div';

/** Top-level blocks of a column that the range touches. */
function blocksInRange(content: HTMLElement, range: Range): HTMLElement[] {
	const out: HTMLElement[] = [];
	for (const el of Array.from(content.children) as HTMLElement[]) {
		if (el.matches(INDENTABLE) && range.intersectsNode(el)) out.push(el);
	}
	return out;
}

/**
 * Indent or outdent: list items nest (browser command); other blocks get a
 * left margin in 40px steps rather than Chrome's styled blockquote.
 */
export function indent(editor: Editor, delta: 1 | -1): boolean {
	const label = delta > 0 ? 'Increase indent' : 'Decrease indent';
	return editor.runText(label, (d, content) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const range = sel.getRangeAt(0);
		const start = elementOf(range.startContainer);
		if (start?.closest('li') && content.contains(start.closest('li'))) {
			d.execCommand(delta > 0 ? 'indent' : 'outdent');
			return;
		}
		for (const block of blocksInRange(content, range)) {
			const now = parseFloat(block.style.marginLeft) || 0;
			const next = Math.max(0, now + delta * INDENT_STEP);
			if (next) block.style.marginLeft = `${next}px`;
			else block.style.removeProperty('margin-left');
			if (!block.getAttribute('style')) block.removeAttribute('style');
		}
	});
}

const BLOCK_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'li', 'div'];

/** Tag of the block holding the caret ('p', 'h2', 'pre', ...). */
export function currentBlock(editor: Editor): string | null {
	let el = elementOf(selectionNode(editor));
	while (el && !el.hasAttribute('data-bf-content')) {
		const tag = el.tagName.toLowerCase();
		if (BLOCK_TAGS.includes(tag) && tag !== 'blockquote') return tag;
		el = el.parentElement;
	}
	return el ? 'p' : null;
}

export function inBlockquote(editor: Editor): boolean {
	const el = elementOf(selectionNode(editor));
	return !!el?.closest('blockquote') && !!el.closest('[data-bf-content]')?.contains(el.closest('blockquote'));
}

export function setBlock(editor: Editor, tag: string, label: string): boolean {
	return editor.runText(label, (d, content) => blockCommand(d, content, 'formatBlock', `<${tag}>`));
}

/**
 * Run a DOM change that moves nodes around, keeping a selection whose ends
 * are in nodes that stay in the page (moving a node takes a caret in it out to
 * its old parent).
 */
function keepingSelection<T>(root: HTMLElement, fn: () => T): T {
	const sel = root.ownerDocument.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const saved = r && ([r.startContainer, r.startOffset, r.endContainer, r.endOffset] as const);
	const out = fn();
	if (saved && sel && root.contains(saved[0]) && root.contains(saved[2])) {
		try {
			const back = root.ownerDocument.createRange();
			back.setStart(saved[0], saved[1]);
			back.setEnd(saved[2], saved[3]);
			sel.removeAllRanges();
			sel.addRange(back);
		} catch {
			/* an offset no longer fits: leave the browser's */
		}
	}
	return out;
}

/** Blocks a quote takes in as they are (its lines). */
const QUOTABLE = /^(P|H[1-6]|PRE|UL|OL|DL)$/;

/**
 * Quote the blocks the selection is in, as they are:
 * `<blockquote><p>…</p></blockquote>`, the same in every browser (the
 * browser's own command writes the text straight into the quote, which then
 * splits into one quote a line on Enter). In a table cell holding just text,
 * the text becomes the quote's paragraph. False when the selection isn't in
 * plain blocks, to leave it to the browser.
 */
function quoteBlocks(content: HTMLElement): boolean {
	const sel = content.ownerDocument.getSelection();
	if (!sel?.rangeCount) return false;
	const r = sel.getRangeAt(0);
	// The blocks are those of the column, or of the cell the selection is in
	const cell = elementOf(r.commonAncestorContainer)?.closest('td, th');
	const box: Element = cell && content.contains(cell) ? cell : content;
	const doc = content.ownerDocument;
	if (box !== content && !Array.from(box.children).some((c) => /^(P|H[1-6]|PRE|UL|OL|DL|DIV|TABLE|BLOCKQUOTE|HR|FIGURE)$/.test(c.tagName))) {
		// A cell of text: its text is the quote's one line
		const bq = doc.createElement('blockquote');
		const p = doc.createElement('p');
		keepingSelection(content, () => {
			while (box.firstChild) p.appendChild(box.firstChild);
			if (!p.childNodes.length) p.append(doc.createElement('br'));
			bq.append(p);
			box.append(bq);
		});
		return true;
	}
	const top = (n: Node, offset: number): Node | null => {
		if (n === box) return box.childNodes[Math.min(offset, box.childNodes.length - 1)] ?? null;
		let x: Node | null = n;
		while (x && x.parentNode !== box) x = x.parentNode;
		return x;
	};
	const a = top(r.startContainer, r.startOffset);
	const b = top(r.endContainer, r.endOffset);
	if (!a || !b) return false;
	const blocks: Node[] = [];
	for (let n: Node | null = a; n; n = n.nextSibling) {
		blocks.push(n);
		if (n === b) break;
	}
	if (blocks[blocks.length - 1] !== b) return false;
	if (!blocks.every((n) => (n.nodeType === 3 ? !n.textContent?.trim() : QUOTABLE.test((n as Element).tagName)))) return false;
	const bq = doc.createElement('blockquote');
	keepingSelection(content, () => {
		(a as ChildNode).before(bq);
		bq.append(...blocks);
	});
	return true;
}

const significantNode = (n: Node) => n.nodeType === 1 || !!n.textContent?.trim();

/**
 * Take the quote off the lines the selection is in: they leave the quote,
 * which is split around them (the lines before and after stay quoted). A
 * quote of loose text becomes a paragraph; a cell's one-line quote goes back
 * to being the cell's text.
 */
function unquote(content: HTMLElement, bq: Element): void {
	const doc = content.ownerDocument;
	const sel = doc.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const lines = Array.from(bq.childNodes).filter(significantNode);
	const blocky = lines.some((c) => c.nodeType === 1 && /^(P|H\d|UL|OL|DL|PRE|DIV|TABLE|BLOCKQUOTE|FIGURE|HR)$/.test((c as Element).tagName));
	keepingSelection(content, () => {
		if (!blocky) {
			const p = doc.createElement('p');
			while (bq.firstChild) p.appendChild(bq.firstChild);
			bq.replaceWith(p);
			return;
		}
		const chosen = r ? lines.filter((c) => r.intersectsNode(c)) : lines;
		const picked = chosen.length ? chosen : lines;
		const first = picked[0];
		const last = picked[picked.length - 1];
		// The lines after the chosen ones: a quote of their own
		const rest: Node[] = [];
		for (let n = last.nextSibling; n; n = n.nextSibling) rest.push(n);
		const parent = bq.parentNode!;
		const after = bq.nextSibling;
		if (rest.some(significantNode)) {
			const more = bq.cloneNode(false) as Element;
			more.append(...rest);
			parent.insertBefore(more, after);
		}
		const moving: Node[] = [];
		for (let n: Node | null = first; n; n = n.nextSibling) {
			moving.push(n);
			if (n === last) break;
		}
		const anchor = bq.nextSibling;
		for (const n of moving) parent.insertBefore(n, anchor);
		if (!Array.from(bq.childNodes).some(significantNode)) bq.remove();
		// A cell left with one plain paragraph: its text again, as it was before the quote
		const cell = parent.nodeType === 1 ? (parent as Element) : null;
		if (cell?.matches('td, th')) {
			const kids = Array.from(cell.childNodes).filter(significantNode);
			const only = kids.length === 1 && kids[0].nodeType === 1 ? (kids[0] as Element) : null;
			if (only?.tagName === 'P' && !only.attributes.length) {
				while (only.firstChild) cell.insertBefore(only.firstChild, only);
				only.remove();
			}
		}
	});
}

export function toggleBlockquote(editor: Editor): boolean {
	const inside = inBlockquote(editor);
	return editor.runText(inside ? 'Remove quote' : 'Quote', (d, content) => {
		const el = elementOf(d.getSelection()?.anchorNode ?? null);
		const bq = el?.closest('blockquote');
		if (bq && content.contains(bq)) unquote(content, bq);
		else if (!quoteBlocks(content)) blockCommand(d, content, 'formatBlock', '<blockquote>');
	});
}

/**
 * Enter on an empty line of a quote leaves the quote: the line goes after it
 * (lines after it in the quote stay quoted, in a quote of their own), so a
 * second Enter ends a quote as it ends a list. True when it handled the key.
 */
export function quoteEnter(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return false;
	const sel = editor.canvas.doc?.getSelection();
	if (!sel?.rangeCount || !sel.isCollapsed) return false;
	const el = elementOf(sel.anchorNode);
	const content = el?.closest<HTMLElement>('[data-bf-content]');
	const line = el?.closest('p, div, blockquote, h1, h2, h3, h4, h5, h6');
	const bq = line?.closest('blockquote');
	if (!content || !line || !bq || !content.contains(bq) || (line !== bq && line.parentElement !== bq)) return false;
	if ((line.textContent ?? '').trim() || line.querySelector('img, video, audio, iframe, table, hr')) return false;
	e.preventDefault();
	editor.canvas.saveSelection();
	editor.runText('Leave quote', (d) => {
		let out: Element;
		if (line === bq) {
			out = d.createElement('p');
			out.append(d.createElement('br'));
			bq.replaceWith(out);
		} else {
			const rest: Node[] = [];
			for (let n = line.nextSibling; n; n = n.nextSibling) rest.push(n);
			if (rest.some((n) => n.nodeType === 1 || n.textContent?.trim())) {
				const more = bq.cloneNode(false) as Element;
				more.append(...rest);
				bq.after(more);
			}
			bq.after(line);
			if (!Array.from(bq.childNodes).some((n) => n.nodeType === 1 || n.textContent?.trim())) bq.remove();
			out = line;
		}
		const r = d.createRange();
		r.setStart(out, 0);
		const s = d.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
	});
	return true;
}

/** The value of an inline style at the caret (from our spans), or null. */
export function currentStyle(editor: Editor, prop: string): string | null {
	let el = elementOf(selectionNode(editor)) as HTMLElement | null;
	while (el && !el.hasAttribute('data-bf-content')) {
		const v = el.style?.getPropertyValue(prop);
		if (v) return v;
		el = el.parentElement;
	}
	return null;
}

/**
 * Apply an inline style (font-family, font-size, color) to the selection.
 * `value` null removes it.
 */
export function applyInlineStyle(editor: Editor, label: string, prop: string, value: string | null): boolean {
	const r = editor.canvas.range;
	if (!r || r.collapsed) {
		editor.announce('Select some text first');
		return false;
	}
	return editor.runText(label, (d, content) => {
		d.execCommand('styleWithCSS', false, 'false');
		d.execCommand('fontName', false, MARKER);
		const spans: HTMLElement[] = [];
		for (const font of Array.from(content.querySelectorAll(`font[face="${MARKER}"]`))) {
			for (const inner of Array.from(font.querySelectorAll<HTMLElement>('[style]'))) {
				inner.style.removeProperty(prop);
				if (!inner.getAttribute('style')) inner.removeAttribute('style');
			}
			// Spans left with no attributes are just noise.
			for (const inner of Array.from(font.querySelectorAll('span:not([class]):not([style]):not([id])'))) {
				inner.replaceWith(...Array.from(inner.childNodes));
			}
			// Styling exactly the text of an existing styled span: merge into it.
			const parent = font.parentElement;
			const alone = parent && parent.tagName === 'SPAN' && parent !== content && Array.from(parent.childNodes).every((n) => n === font || (n.nodeType === 3 && !n.textContent));
			if (alone && parent.hasAttribute('style')) {
				if (value) parent.style.setProperty(prop, value);
				else parent.style.removeProperty(prop);
				font.replaceWith(...Array.from(font.childNodes));
				if (!parent.getAttribute('style')) parent.replaceWith(...Array.from(parent.childNodes));
				else spans.push(parent);
				continue;
			}
			const span = d.createElement('span');
			if (value) span.style.setProperty(prop, value);
			while (font.firstChild) span.appendChild(font.firstChild);
			if (span.getAttribute('style')) {
				font.replaceWith(span);
				spans.push(span);
			} else font.replaceWith(...Array.from(span.childNodes));
		}
		if (spans.length) {
			const range = d.createRange();
			range.setStartBefore(spans[0]);
			range.setEndAfter(spans[spans.length - 1]);
			const sel = d.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(range);
		}
	});
}

export function linkAtSelection(editor: Editor): HTMLAnchorElement | null {
	const r = editor.canvas.range;
	if (!r || !editor.canvas.selectionCol) return null;
	const a = elementOf(r.commonAncestorContainer)?.closest('a') ?? elementOf(r.startContainer)?.closest('a');
	return a && a.closest('[data-bf-content]') ? (a as HTMLAnchorElement) : null;
}

export interface LinkSpec {
	href: string;
	text?: string;
	newTab?: boolean;
	title?: string;
	/**
	 * A link style to put on (null: plain). Left out, the link's classes stay as
	 * they are. `styles` is the whole list, so the old style's classes come off.
	 */
	style?: { styles: NamedValue[]; value: NamedValue | null };
}

function setLinkAttrs(a: HTMLAnchorElement, spec: LinkSpec): void {
	a.setAttribute('href', spec.href);
	if (spec.newTab) {
		a.target = '_blank';
		a.rel = 'noopener';
	} else {
		a.removeAttribute('target');
		if (a.rel === 'noopener') a.removeAttribute('rel');
	}
	if (spec.title) a.title = spec.title;
	else a.removeAttribute('title');
	if (spec.style) setLinkStyle(a, spec.style.styles, spec.style.value);
}

export function applyLink(editor: Editor, spec: LinkSpec, existing: HTMLAnchorElement | null): boolean {
	return editor.runText(existing ? 'Edit link' : 'Insert link', (d, content) => {
		if (existing && content.contains(existing)) {
			setLinkAttrs(existing, spec);
			if (spec.text && spec.text !== existing.textContent) existing.textContent = spec.text;
			return;
		}
		const sel = d.getSelection()!;
		if (sel.isCollapsed) {
			d.execCommand('insertHTML', false, `<a href="${LINK_MARKER}">${escapeHtml(spec.text || spec.href)}</a>`);
		} else d.execCommand('createLink', false, LINK_MARKER);
		for (const a of Array.from(content.querySelectorAll<HTMLAnchorElement>(`a[href="${LINK_MARKER}"]`))) {
			// Some browsers copy the text's computed style onto a link they insert
			a.removeAttribute('style');
			setLinkAttrs(a, spec);
		}
	});
}

export function removeLink(editor: Editor, existing: HTMLAnchorElement | null): boolean {
	return editor.runText('Remove link', (d, content) => {
		if (existing && content.contains(existing)) existing.replaceWith(...Array.from(existing.childNodes));
		else d.execCommand('unlink');
	});
}

export interface ImageSpec {
	src: string;
	alt: string;
	/** A share of the column (width: N%), pixels, or the image's own size (null or left out). */
	size?: ImageSize;
	/** The image's own size, when known (the dialog's preview, the file picker). */
	natural?: Natural | null;
}

/**
 * Let an image shrink to fit its column: the framework's fluid image class
 * (img-fluid, img-responsive, max-w-full h-auto, bf-img, ...).
 */
export function fluidImage(img: HTMLImageElement, converter: Converter): void {
	for (const c of converter.toFramework([NEUTRAL_FLUID_IMAGE])) img.classList.add(c);
}

/**
 * Insert an image at the caret. Chrome's insertHTML copies the surrounding
 * text's computed style onto it (style="font-size: 1rem"), so the image goes
 * in marked and gets back exactly the style it was given.
 */
export function insertImage(d: Document, content: Element, img: HTMLImageElement): void {
	const style = img.getAttribute('style');
	img.setAttribute('data-bf-new', '');
	d.execCommand('insertHTML', false, img.outerHTML.replace(' class=""', ''));
	for (const el of Array.from(content.querySelectorAll('img[data-bf-new]'))) {
		el.removeAttribute('data-bf-new');
		if (style) el.setAttribute('style', style);
		else el.removeAttribute('style');
	}
}

export function applyImage(editor: Editor, spec: ImageSpec, existing: HTMLImageElement | null): boolean {
	return editor.runText(existing ? 'Edit image' : 'Insert image', (d, content) => {
		const target = (existing && content.contains(existing) ? existing : d.createElement('img')) as HTMLImageElement;
		target.setAttribute('src', spec.src);
		target.setAttribute('alt', spec.alt);
		setImageSize(target, spec.size ?? null, spec.natural ?? (target === existing ? naturalSize(target) : null));
		if (editor.options.fluidImages) fluidImage(target, editor.converter);
		if (target !== existing) {
			target.classList.remove('bf-selected');
			insertImage(d, content, target);
		}
	});
}

export function clearFormatting(editor: Editor): boolean {
	return editor.runText('Clear formatting', (d, content) => {
		d.execCommand('removeFormat');
		// removeFormat leaves our styled spans behind in some browsers.
		const r = d.getSelection()?.rangeCount ? d.getSelection()!.getRangeAt(0) : null;
		for (const span of Array.from(content.querySelectorAll('span[style]'))) {
			if (!r || r.intersectsNode(span)) span.replaceWith(...Array.from(span.childNodes));
		}
	});
}
