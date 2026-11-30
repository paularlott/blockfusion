/**
 * Structural editing primitives (CORE-PLAN 2.9): the edits the browser used
 * to make with execCommand or native input (Enter, line breaks, deletes over
 * block boundaries and ranges, paste and drop, block inserts), made by the
 * editor so every browser gets the same result.
 *
 * Each primitive works inside a transaction (`Tr`, see transaction.ts): it
 * changes the column's DOM, marks what it changed (`tr.touch`, `tr.created`)
 * and sets where the selection ends (`tr.setSel`). Normalising the touched
 * blocks (placeholders, empty marks, adjacent text) is the transaction's
 * job, so the primitives leave that to it.
 *
 * Live DOM `Range`s carry points through the changes (a range's boundary
 * points follow the nodes around them as they are removed or split); points
 * become positions again with `posFromDom` at the end.
 */
import { domFromPos, elementAt, firstCaretIn, isNodeSel, lastCaretIn, pathOf, posFromDom, resolveCaret, selRange, isCollapsed, type DomPoint, type Pos, type Sel } from './position';
import { hasContent, INLINE_ATOM_TAGS, isAtom, isBareInline, isBlockRole, keepsWhitespace, roleOf, TYPING_ATTR, UI_ATTR, UNSPLITTABLE_TAGS } from './schema';
import { ensureCaretBlock, typingLine } from './nav';
import { effectiveMarks, storedAt } from './marks';
import { outdentList } from './blocks';
import { keepingSel } from './sel-points';
import type { Tr } from './transaction';

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

/**
 * Hooks src/commands/marks.ts fills in. `plainText` runs after plain text was
 * inserted at a caret (typing over a range or a node, a one-line plain-text
 * paste) with the inserted range, so it can give the text the effective
 * stored marks (`tr.marks`). Without it, plain text takes the marks of the
 * text it goes into.
 */
export const markHooks: {
	plainText?: (tr: Tr, from: Pos, to: Pos) => void;
} = {};

/**
 * Space hook (src/edit/typing.ts): insertText wrote a space as a no-break one
 * so it shows (at a line's start or end, beside another space): the
 * provisional space of CORE-PLAN N7, which becomes an ordinary space again
 * once it is between words.
 */
export const spaceHooks: { typed?: (tr: Tr, at: Pos) => void } = {};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const isEl = (n: Node | null | undefined): n is Element => !!n && n.nodeType === 1;
const isText = (n: Node | null | undefined): n is Text => !!n && n.nodeType === 3;
const tag = (el: Element) => el.localName;
const indexOf = (n: Node) => Array.prototype.indexOf.call(n.parentNode!.childNodes, n) as number;

const CELL = new Set(['td', 'th']);
/** Containers nothing is ever joined across: a table cell, a caption. */
const BOUNDARY = new Set(['td', 'th', 'caption']);
const HEADING = /^h[1-6]$/;

/** A collapsed live range at a DOM point. */
function rangeAt(doc: Document, pt: DomPoint): Range {
	const r = doc.createRange();
	r.setStart(pt.node, pt.offset);
	r.collapse(true);
	return r;
}

/** The position of a range's start. */
function posOfRange(root: Element, r: Range): Pos {
	return posFromDom(root, r.startContainer, r.startOffset) ?? resolveCaret(root, { block: [], offset: 0, gap: true });
}

/** Mark a container changed (a child removed from it); the column itself needs nothing: normalising it would reach every block. */
const touchBlock = (tr: Tr, el: Element) => {
	if (el !== tr.root) tr.touch(el);
};

const setCaret = (tr: Tr, p: Pos) => tr.setSel({ col: tr.col, anchor: p, focus: p });

/** The text holder (leaf or mixed holder) a non-gap position is in. */
export function holderOf(root: Element, p: Pos): Element | null {
	return p.gap ? null : elementAt(root, p.block);
}

/** The cell or caption holding a node (inside root), or null. */
function boundaryOf(n: Node, root: Element): Element | null {
	for (let e: Element | null = isEl(n) ? n : n.parentElement; e && e !== root; e = e.parentElement) if (BOUNDARY.has(tag(e))) return e;
	return null;
}

/** The nearest table holding a node (inside root), or null. */
function tableOf(n: Node, root: Element): Element | null {
	for (let e: Element | null = isEl(n) ? n : n.parentElement; e && e !== root; e = e.parentElement) if (tag(e) === 'table') return e;
	return null;
}

/** The number of offset units in a holder. */
function holderLength(root: Element, holder: Element): number {
	return (lastCaretInHolder(root, holder) ?? { offset: 0 }).offset;
}

function lastCaretInHolder(root: Element, holder: Element): Pos | null {
	return resolveCaret(root, { block: pathOf(root, holder), offset: Number.MAX_SAFE_INTEGER });
}

/** Whether a position is at the start or the end of its holder. */
export function atHolderEdge(root: Element, p: Pos, end: boolean): boolean {
	if (p.gap) return false;
	const h = holderOf(root, p);
	if (!h) return false;
	return end ? p.offset >= holderLength(root, h) : p.offset === 0;
}

/** Whether an element holds nothing a reader sees (no text, no atom, no element other than <br>). */
function isEmptyBlock(el: Element): boolean {
	return !hasContent(el, { anchors: true }) && !Array.from(el.querySelectorAll('*')).some((c) => isBlockRole(c) && tag(c) !== 'br');
}

/** The element's own attributes copied to another (id and the editor's typing-line marks left out). */
function copyAttrs(from: Element, to: Element, opts: { id?: boolean } = {}): void {
	for (const a of Array.from(from.attributes)) {
		if (a.name === TYPING_ATTR || a.name === UI_ATTR || (a.name === 'id' && !opts.id)) continue;
		to.setAttribute(a.name, a.value);
	}
}

/** A typing line touched by an edit is a real paragraph from now on. */
function realise(el: Element): void {
	if (el.hasAttribute(TYPING_ATTR)) {
		el.removeAttribute(TYPING_ATTR);
		el.removeAttribute(UI_ATTR);
	}
}

/** A shallow copy of a block for the second half of a split: tag and attributes, no id. */
function cloneShell(el: Element): Element {
	const c = el.ownerDocument.createElement(tag(el));
	copyAttrs(el, c);
	return c;
}

/** Ids on the leftmost chain of a split-off half that duplicate an element still in root. */
function dropDuplicateIds(root: Element, half: Element): void {
	for (let n: ChildNode | null = half.firstChild; isEl(n); n = n.firstChild) {
		const id = n.getAttribute('id');
		if (id && Array.from(root.querySelectorAll('[id]')).some((o) => o !== n && o.getAttribute('id') === id)) n.removeAttribute('id');
	}
}

/**
 * Remove an element emptied by a move, and ancestors left with nothing in
 * them, up to (not including) `stop`, root, a cell or a caption.
 */
function removeEmpty(el: Element | null, root: Element, tr: Tr, stop?: Element | null): void {
	while (el && el !== root && el !== stop && !BOUNDARY.has(tag(el)) && el.isConnected) {
		if (Array.from(el.childNodes).some((n) => isEl(n) || (isText(n) && n.data.trim()))) {
			// Only white space and <br>s left in a leaf that gave its content away
			if (!(roleOf(el) === 'leaf' && !hasContent(el) && !el.querySelector(':scope > :not(br)'))) return;
		}
		const parent = el.parentElement;
		el.remove();
		if (parent) touchBlock(tr, parent);
		el = parent;
	}
}

/* ------------------------------------------------------------------ */
/* Where an insert goes                                                */
/* ------------------------------------------------------------------ */

/**
 * The caret an insert (typing, paste, a line break) goes in: a selected
 * atom-block is replaced by a typing line (typing over a divider or an
 * embed), a range is deleted first, and a caret left between blocks gets a
 * typing line (ensureCaretBlock).
 */
export function insertionPoint(tr: Tr): Pos {
	const root = tr.root;
	if (isNodeSel(root, tr.sel)) return replaceAtomWithText(tr);
	let p = isCollapsed(tr.sel) ? tr.sel.focus : deleteRange(tr, undefined, undefined, { keepSpaces: true });
	p = resolveCaret(root, p);
	if (p.gap) {
		p = ensureCaretBlock(root, p);
		const line = holderOf(root, p);
		if (line) tr.touch(line);
	}
	setCaret(tr, p);
	return p;
}

/**
 * A node-selected atom-block (a divider, an embed) replaced by a typing line
 * with the caret in it: typing over it replaces it.
 */
export function replaceAtomWithText(tr: Tr): Pos {
	const root = tr.root;
	const { from } = selRange(tr.sel);
	const container = elementAt(root, from.block)!;
	const atom = container.children[from.offset];
	const line = typingLine(tr.doc);
	atom.replaceWith(line);
	tr.touch(line);
	const p = { block: pathOf(root, line), offset: 0 };
	setCaret(tr, p);
	return p;
}

/* ------------------------------------------------------------------ */
/* Text and line breaks                                                */
/* ------------------------------------------------------------------ */

/** The character before a DOM point inside a holder ('' at its start, '\n' after a <br>). */
export function charBefore(holder: Element, pt: DomPoint): string {
	const r = holder.ownerDocument.createRange();
	r.setStart(holder, 0);
	r.setEnd(pt.node, pt.offset);
	const frag = r.cloneContents();
	const last = lastLeafNode(frag);
	if (!last) return '';
	if (isText(last)) return last.data.slice(-1) || '';
	return '\n';
}

/** The character after a DOM point inside a holder ('' at its end, '\n' before a <br>). */
export function charAfter(holder: Element, pt: DomPoint): string {
	const r = holder.ownerDocument.createRange();
	r.setStart(pt.node, pt.offset);
	r.setEnd(holder, holder.childNodes.length);
	const frag = r.cloneContents();
	let n: Node | null = frag;
	for (;;) {
		let c: Node | null = n.firstChild;
		while (c && isText(c) && !c.data) c = c.nextSibling;
		if (!c) return '';
		if (isText(c)) return c.data[0];
		if (isAtom(c) || isBlockRole(c as Element)) return tag(c as Element) === 'br' ? '\n' : 'x';
		n = c;
	}
}

function lastLeafNode(n: Node): Node | null {
	let c: Node | null = n.lastChild;
	while (c && isText(c) && !c.data) c = c.previousSibling;
	if (!c) return null;
	if (isText(c) || isAtom(c) || (isEl(c) && isBlockRole(c))) return c;
	return lastLeafNode(c) ?? c.previousSibling ?? null;
}

const COLLAPSES = (c: string) => c === '' || c === ' ' || c === ' ' || c === '\n';

/**
 * Text written so the browser shows it as typed: a space that would collapse
 * (at the start or end of a line, beside another space) is a no-break space.
 * Kept as it is where white space is kept (pre).
 */
function visibleText(text: string, before: string, after: string, pre: boolean): string {
	if (pre) return text;
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c !== ' ') {
			out += c;
			continue;
		}
		const prev = i ? out[i - 1] : before;
		const next = i < text.length - 1 ? text[i + 1] : after;
		out += prev === ' ' || prev === '' || prev === ' ' || prev === '\n' || (i === text.length - 1 && COLLAPSES(next)) || next === ' ' ? ' ' : ' ';
	}
	return out;
}

/**
 * Insert text at the caret (a range or a selected atom is replaced first).
 * The text goes in the text node at the caret (inside the inline elements
 * the caret binds to); a placeholder <br> is replaced. Returns the caret
 * after it.
 */
export function insertText(tr: Tr, text: string): Pos {
	const root = tr.root;
	// Over the whole text of a link (or a mark): the new text goes in it, as it replaces that text. The
	// last character stays until the text is in, so the caret is inside the element, not past its end
	const whole = !!text && !isCollapsed(tr.sel) && wholeInline(root, tr.sel);
	if (whole) {
		const { from, to } = selRange(tr.sel);
		tr.setSel({ col: tr.col, anchor: from, focus: { block: to.block, offset: to.offset - 1 } });
	}
	const p = insertionPoint(tr);
	const holder = holderOf(root, p);
	if (!holder || !text) return p;
	realise(holder);
	const at = domFromPos(root, p)!;
	// (typing on after text that replaced a whole link stays in the link)
	const pt = whole || (linkTail && at.node === linkTail && at.offset === linkTail.length) ? at : pastLinkEnd(holder, at);
	linkTail = null;
	const pre = keepsWhitespace(pt.node, root);
	const raw = text.replace(/\r\n?/g, '\n').replace(/\n/g, pre ? '\n' : ' ');
	const prev = charBefore(holder, pt);
	const s = visibleText(raw, prev, charAfter(holder, pt), pre);
	if (isText(pt.node)) {
		pt.node.insertData(pt.offset, s);
		// Preformatted text: the newline Enter added so an empty last line shows (a pre's last newline makes no line) goes once the line has text
		if (pre && prev === '\n' && !s.endsWith('\n') && pt.node.data.slice(pt.offset + s.length) === '\n' && !pt.node.nextSibling && pt.node.parentNode === holder) pt.node.deleteData(pt.node.length - 1, 1);
	} else {
		const node = pt.node.childNodes[pt.offset] ?? null;
		pt.node.insertBefore(tr.doc.createTextNode(s), node);
		// The placeholder of an empty leaf goes (N3 would leave a lone <br> after text alone too)
		if (isEl(node) && tag(node) === 'br' && isPlaceholder(holder, node)) node.remove();
	}
	// The last space written as a no-break one to show is provisional (N7)
	if (spaceHooks.typed && !pre) {
		for (let i = s.length - 1; i >= 0; i--) {
			if (s[i] === '\u00a0' && raw[i] === ' ') {
				spaceHooks.typed(tr, { block: p.block, offset: p.offset + i });
				break;
			}
		}
	}
	tr.touch(holder);
	const end = { block: p.block, offset: p.offset + s.length };
	if (whole) deleteRange(tr, end, { block: end.block, offset: end.offset + 1 }, { keepSpaces: true });
	if (isText(pt.node) && pt.node.isConnected && (whole || pt === at) && pt.node.length === pt.offset + s.length && pt.node.parentElement?.closest('a') && holder.contains(pt.node.parentElement.closest('a'))) linkTail = pt.node;
	setCaret(tr, end);
	markHooks.plainText?.(tr, p, end);
	return end;
}

/** The text node in a link that typing replaced the link's text in, typed on at its end: typing there stays in the link. */
let linkTail: Text | null = null;

/** Whether a live caret is where typing that replaced a link's text goes on (the editor types there, not the browser). */
export function atLinkTail(doc: Document): boolean {
	const s = doc.getSelection();
	return !!linkTail && !!s?.isCollapsed && s.focusNode === linkTail && s.focusOffset === linkTail.length;
}

/**
 * Whether a selection is the whole text of an inline element (a link, a
 * bold word) in one block, and no more: typing or composing over it keeps
 * the element, as it does over part of its text.
 */
export function wholeInline(root: Element, sel: Pick<Sel, 'anchor' | 'focus'>): boolean {
	const { from, to } = selRange(sel);
	if (from.gap || to.gap || from.block.join() !== to.block.join()) return false;
	const a = domFromPos(root, from);
	const b = domFromPos(root, to);
	const holder = holderOf(root, from);
	if (!a || !b || !holder) return false;
	const r = root.ownerDocument.createRange();
	r.setStart(a.node, a.offset);
	r.setEnd(b.node, b.offset);
	const t = r.toString();
	if (!t || r.cloneContents().querySelector('*:not(strong, em, b, i, u, s, span, a, code, sub, sup, mark, small)')) return false;
	// (an element with exactly the selected text that the selection reaches into: the same text, so all of it)
	return Array.from(holder.querySelectorAll('*')).some((el) => !isAtom(el) && !isBlockRole(el) && el.textContent === t && r.intersectsNode(el));
}

/**
 * A point at the end of a link's text moved to just after the link: text
 * typed or pasted there goes after it, as the browsers' own typing does.
 */
function pastLinkEnd(holder: Element, pt: DomPoint): DomPoint {
	let node = pt.node;
	let offset = pt.offset;
	for (;;) {
		const atEnd = isText(node) ? offset >= node.length : offset >= node.childNodes.length;
		if (!atEnd || node === holder) break;
		const parent = node.parentNode;
		if (!parent) break;
		// Only text and inline elements on the way out; stop at the first point that is not the end of a link
		if (isEl(node) && tag(node) === 'a') {
			offset = indexOf(node) + 1;
			node = parent;
			continue;
		}
		if (!isText(node) && !(isEl(node) && !isBlockRole(node))) break;
		// Inside a link further out?
		let up: Node | null = parent;
		while (up && up !== holder && !(isEl(up) && tag(up) === 'a')) up = up.parentNode;
		if (!up || up === holder) break;
		offset = indexOf(node) + 1;
		node = parent;
	}
	return node === pt.node && offset === pt.offset ? pt : { node, offset };
}

/** Whether a <br> is the last thing in its holder with nothing but text before it on its line (the placeholder or a trailing break). */
function isPlaceholder(holder: Element, br: Element): boolean {
	for (let n: Node | null = br.nextSibling; n; n = n.nextSibling) if (!(isText(n) && !n.data)) return false;
	for (let e: Element | null = br.parentElement; e && e !== holder; e = e.parentElement) if (e.nextSibling) return false;
	return true;
}

/** Whether nothing follows a DOM point in its holder (empty text aside). */
function nothingAfter(holder: Element, pt: DomPoint): boolean {
	return charAfter(holder, pt) === '';
}

/** Whether the first thing after a point in a mixed holder is one of its blocks (a nested list). */
function blockNext(holder: Element, pt: DomPoint): boolean {
	const r = holder.ownerDocument.createRange();
	r.setStart(pt.node, pt.offset);
	r.setEnd(holder, holder.childNodes.length);
	const w = holder.ownerDocument.createTreeWalker(r.cloneContents(), 5);
	for (let n = w.nextNode(); n; n = w.nextNode()) {
		if (isText(n)) {
			if (n.data.trim()) return false;
		} else if (isAtom(n)) return false;
		else if (isBlockRole(n as Element)) return true;
	}
	return false;
}

/**
 * A line break at the caret: a <br> (two at the end of a leaf, so the new
 * line shows), or a newline in preformatted text.
 */
export function insertLineBreak(tr: Tr): Pos {
	const root = tr.root;
	const p = insertionPoint(tr);
	const holder = holderOf(root, p);
	if (!holder) return p;
	realise(holder);
	const pt = domFromPos(root, p)!;
	if (keepsWhitespace(pt.node, root)) return insertNewline(tr, holder, p);
	const br = tr.doc.createElement('br');
	const r = rangeAt(tr.doc, pt);
	// (in a list item, a nested list after the text ends the line too)
	const atEnd = nothingAfter(holder, pt) || (roleOf(holder) !== 'leaf' && blockNext(holder, pt));
	r.insertNode(br);
	// A break with nothing after it shows no new line: it needs another (N3 takes it off once text follows)
	if (atEnd) br.after(tr.doc.createElement('br'));
	tr.touch(holder);
	const out = posFromDom(root, br.parentNode!, indexOf(br) + 1) ?? { block: p.block, offset: p.offset + 1 };
	setCaret(tr, out);
	return out;
}

/** A newline in preformatted text: two at its end when it has no trailing newline, so the new line shows. */
function insertNewline(tr: Tr, holder: Element, p: Pos): Pos {
	// At the very start: an empty paragraph before it (a leading newline in a pre does not survive saving)
	if (p.offset === 0 && tag(holder) === 'pre' && hasContent(holder)) {
		const para = tr.doc.createElement('p');
		para.append(tr.doc.createElement('br'));
		holder.before(para);
		touchBlock(tr, para);
		const at = { block: pathOf(tr.root, holder), offset: 0 };
		setCaret(tr, at);
		return at;
	}
	const pt = domFromPos(tr.root, p)!;
	const atEnd = nothingAfter(holder, pt);
	const s = atEnd && !(holder.textContent ?? '').endsWith('\n') ? '\n\n' : '\n';
	if (isText(pt.node)) pt.node.insertData(pt.offset, s);
	else pt.node.insertBefore(tr.doc.createTextNode(s), pt.node.childNodes[pt.offset] ?? null);
	tr.touch(holder);
	const out = { block: p.block, offset: p.offset + 1 };
	setCaret(tr, out);
	return out;
}

/* ------------------------------------------------------------------ */
/* Deleting                                                            */
/* ------------------------------------------------------------------ */

/**
 * Delete between two positions (the selection by default) and return the
 * caret. Within one holder the units go (inline elements split as needed).
 * Across holders everything between goes and the last holder's rest joins
 * the first. Tables: across cells of one table, the cells' contents are
 * cleared and nothing structural goes; a table only partly covered from
 * outside has its covered cells cleared and nothing is joined across its
 * edge; a table wholly covered goes. A cell or a caption is never joined
 * with anything.
 */
export function deleteRange(tr: Tr, from0?: Pos, to0?: Pos, opts: { keepSpaces?: boolean } = {}): Pos {
	const root = tr.root;
	const doc = tr.doc;
	const { from, to } = from0 && to0 ? { from: from0, to: to0 } : selRange(tr.sel);
	const a = domFromPos(root, from);
	const b = domFromPos(root, to);
	if (!a || !b) return from;
	const range = doc.createRange();
	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);
	if (range.collapsed) return done(tr, from);
	let leafA = holderOf(root, from);
	let leafB = holderOf(root, to);
	const caret = rangeAt(doc, a);
	let join = !!leafA && !!leafB && leafA !== leafB && !leafB.contains(leafA);
	// Whole blocks (from the start of one to the start of another, a triple click): the last is not part of it
	if (join && from.offset === 0 && to.offset === 0) join = false;
	if (leafA) tr.touch(leafA);
	if (leafB) tr.touch(leafB);

	// Tables an end is inside: cells cleared, and the main range kept out of them
	const tables = new Set<Element>();
	for (const pt of [a, b]) {
		for (let t = tableOf(pt.node, root); t; t = tableOf(t.parentNode!, root)) tables.add(t);
	}
	const outer = Array.from(tables).filter((t) => !Array.from(tables).some((o) => o !== t && o.contains(t)));
	for (const t of outer) {
		const inA = t.contains(a.node);
		const inB = t.contains(b.node);
		const cellA = boundaryOf(a.node, root);
		const cellB = boundaryOf(b.node, root);
		if (inA && inB && cellA === cellB) continue;
		clearCells(tr, t, range, inA ? a : null, inB ? b : null);
		join = false;
		if (inA && inB) return done(tr, posOfRange(root, caret));
		if (inA) range.setStartAfter(t);
		else range.setEndBefore(t);
		if (range.collapsed) return done(tr, posOfRange(root, caret));
	}
	if (join && boundaryOf(leafA!, root) !== boundaryOf(leafB!, root)) join = false;
	if (join && (UNSPLITTABLE_TAGS.has(tag(leafA!)) || UNSPLITTABLE_TAGS.has(tag(leafB!))) && tag(leafA!) === 'caption') join = false;
	if (join && tag(leafB!) === 'caption') join = false;
	// A table, divider or embed in the way: removed with the rest (wholly covered)
	range.deleteContents();
	// (not when something goes in its place: "one [two] three" typed over reads "one x three")
	if (!opts.keepSpaces) collapseSpaces(caret);
	if (leafA && !leafA.isConnected) leafA = null;
	if (leafB && !leafB.isConnected) leafB = null;
	if (join && leafA && leafB) {
		joinInto(tr, caret, leafB, leafA);
		collapseSpaces(caret);
	}
	else if (leafB && leafB.isConnected && leafB !== leafA && !hasContent(leafB, { anchors: true }) && !leafB.querySelector('*:not(br)')) {
		// The last holder left empty by a delete that did not join: it goes (its text went with the range)
		if (!BOUNDARY.has(tag(leafB)) && leafA) removeEmpty(leafB, root, tr);
	}
	// Containers emptied by the delete (a quote or list whose blocks all went)
	for (const n of [range.startContainer, range.endContainer]) if (isEl(n) && n.isConnected && n !== root) cleanEmpty(n, root, tr);
	if (!root.firstElementChild && !Array.from(root.childNodes).some((n) => isText(n) && n.data.trim())) {
		const p = doc.createElement('p');
		p.append(doc.createElement('br'));
		root.replaceChildren(p);
		tr.touch(p);
	}
	return done(tr, posOfRange(root, caret));
}

/**
 * An empty inline element kept for its class (an icon, `<i class="fa
 * fa-star"></i>`) right before (`back`) or after a caret in its holder, past
 * empty text and into or out of inline elements; null when a character, a
 * line break, another atom or the holder's edge comes first. Backspace and
 * Delete take such an element as one unit: it has no text of its own for the
 * browser to delete, which is why the browsers each delete something else.
 */
export function iconBeside(root: Element, p: Pos, back: boolean): Element | null {
	const holder = holderOf(root, p);
	const pt = holder && domFromPos(root, p);
	if (!holder || !pt) return null;
	let node: Node = pt.node;
	let off = pt.offset;
	for (;;) {
		if (isText(node)) {
			if (back ? off > 0 : off < node.length) return null;
			off = indexOf(node) + (back ? 0 : 1);
			node = node.parentNode!;
			continue;
		}
		const c: ChildNode | undefined = node.childNodes[back ? off - 1 : off];
		if (!c) {
			if (node === holder || !isEl(node) || isBlockRole(node) || !node.parentNode) return null;
			off = indexOf(node) + (back ? 0 : 1);
			node = node.parentNode;
			continue;
		}
		if (isText(c)) {
			if (c.length) return null;
			off += back ? -1 : 1;
			continue;
		}
		if (!isEl(c)) return null;
		if (isIcon(c)) return c;
		if (isAtom(c) || isBlockRole(c)) return null;
		node = c;
		off = back ? c.childNodes.length : 0;
	}
}

/** An icon: an empty inline atom that is one by its class, not by its tag (an <img> or <br> is not). */
export function isIcon(el: Element): boolean {
	return roleOf(el) === 'inline-atom' && !INLINE_ATOM_TAGS.has(tag(el)) && !el.firstChild && !el.hasAttribute('data-bf-ui') && !el.classList.contains('bf-dictation');
}

/** Delete an inline element as one unit (with deleteRange's space handling); the caret goes where it was. */
export function deleteInline(tr: Tr, el: Element): Pos {
	const parent = el.parentNode!;
	const i = indexOf(el);
	const from = posFromDom(tr.root, parent, i, 1);
	const to = posFromDom(tr.root, parent, i + 1, -1);
	if (!from || !to) return tr.sel.focus;
	return deleteRange(tr, from, to);
}

/**
 * Two spaces meeting where text was deleted (a word cut from between two)
 * show as one: the second goes, as the browsers' own delete does.
 */
function collapseSpaces(at: Range): void {
	const n: Node = at.startContainer;
	const o = at.startOffset;
	// The text before the point and the text after it (the next text node in the same element after a join)
	let before: Text | null = null;
	let bo = 0;
	if (isText(n) && o > 0) [before, bo] = [n, o];
	else if (!isText(n) && o > 0 && isText(n.childNodes[o - 1])) [before, bo] = [n.childNodes[o - 1] as Text, (n.childNodes[o - 1] as Text).length];
	if (!before || keepsWhitespace(before) || before.data[bo - 1] !== ' ') return;
	let after: Text | null = null;
	let ao = 0;
	if (isText(n) && o < n.length) [after, ao] = [n, o];
	else {
		let next: Node | null = isText(n) ? n.nextSibling : (n.childNodes[o] ?? null);
		while (isText(next) && !next.length) next = next.nextSibling;
		if (isText(next)) [after, ao] = [next, 0];
	}
	if (after && after.data[ao] === ' ') after.deleteData(ao, 1);
}

/** A list, quote or other container left with no element and no text: removed (and its emptied ancestors). */
function cleanEmpty(el: Element, root: Element, tr: Tr): void {
	const r = roleOf(el);
	if (r === 'leaf' || r === 'table-part' || BOUNDARY.has(tag(el))) return;
	if (el.firstElementChild || Array.from(el.childNodes).some((n) => isText(n) && n.data.trim())) return;
	removeEmpty(el, root, tr);
}

function done(tr: Tr, p: Pos): Pos {
	const r = resolveCaret(tr.root, p);
	setCaret(tr, r);
	return r;
}

/**
 * Clear the cells of a table that a range covers: the cell an end is in
 * from that end, cells wholly inside entirely. Rows, cells and the table stay.
 */
function clearCells(tr: Tr, table: Element, range: Range, a: DomPoint | null, b: DomPoint | null): void {
	const doc = tr.doc;
	const own = (c: Element) => tableOf(c.parentNode!, tr.root) === table;
	const cells = Array.from(table.querySelectorAll('td, th, caption')).filter(own);
	for (const cell of cells) {
		const hasA = !!a && cell.contains(a.node);
		const hasB = !!b && cell.contains(b.node);
		if (!hasA && !hasB && !range.intersectsNode(cell)) continue;
		const r = doc.createRange();
		r.selectNodeContents(cell);
		if (hasA) r.setStart(a!.node, a!.offset);
		if (hasB) r.setEnd(b!.node, b!.offset);
		// Only cells the range really covers (a range ending at the start of a cell takes nothing from it)
		if (!hasA && !hasB) {
			const s = range.compareBoundaryPoints(Range.START_TO_START, r) <= 0;
			const e = range.compareBoundaryPoints(Range.END_TO_END, r) >= 0;
			if (!s || !e) {
				if (range.compareBoundaryPoints(Range.START_TO_END, r) >= 0 || range.compareBoundaryPoints(Range.END_TO_START, r) <= 0) continue;
			}
		}
		if (r.collapsed) continue;
		r.deleteContents();
		tr.touch(cell);
	}
}

/**
 * Move a holder's inline content to a point (the end of the block before,
 * for a join): the holder's element and attributes go, the content keeps its
 * own marks only. The emptied holder and ancestors left empty go. A mixed
 * holder (`<li>text<ul>…</ul></li>`) gives its leading inline run; its
 * blocks follow the run into the list item the point is in, when there is one.
 */
function joinInto(tr: Tr, at: Range, source: Element, target: Element | null): void {
	const root = tr.root;
	const moved: Node[] = [];
	for (let n = source.firstChild; n; n = n.nextSibling) {
		if (isEl(n) && isBlockRole(n) && !isAtom(n)) break;
		if (isEl(n) && tag(n) === 'br' && isPlaceholder(source, n) && !source.textContent) break;
		moved.push(n);
	}
	// A lone placeholder <br> moves nothing
	const frag = tr.doc.createDocumentFragment();
	for (const n of moved) frag.append(n);
	const insert = at.cloneRange();
	// The target's last <br> makes no line of its own (a trailing break, or the second of a blank last
	// line): the joined text takes its place, on that line
	const brs = target && frag.childNodes.length ? target.getElementsByTagName('br') : null;
	const br = brs?.[brs.length - 1];
	if (br && onlyBreaksAfter(target!, br) && onlyBreaksAfter(target!, insert)) {
		if (insert.comparePoint(br, 0) < 0) insert.setStartBefore(br);
		br.remove();
	}
	// The joined content keeps its own marks only: not inside the target's last mark, link or span
	if (target) {
		const out = outOfInline(target, { node: insert.startContainer, offset: insert.startOffset });
		insert.setStart(out.node, out.offset);
		insert.collapse(true);
	}
	if (frag.childNodes.length) {
		// Into the target's last line: a trailing placeholder <br> there goes
		const sc = insert.startContainer;
		const before = isEl(sc) ? sc.childNodes[insert.startOffset] : null;
		if (isEl(before) && tag(before) === 'br' && target && isPlaceholder(target, before) && !hasContent(target)) before.remove();
		insert.insertNode(frag);
	}
	if (target) tr.touch(target);
	// What is left of the source: its blocks go with the joined text when the target is a list item's
	const rest = Array.from(source.childNodes).filter((n) => isEl(n) || (isText(n) && n.data.trim()));
	const li = target?.closest('li');
	if (rest.length && li && root.contains(li) && !source.contains(li) && tag(source) === 'li') {
		for (const n of Array.from(source.childNodes)) li.append(n);
		tr.touch(li);
	}
	removeEmpty(source, root, tr, target?.contains(source) ? target : null);
}

/** Whether nothing but line breaks follows a node or a range's start in a holder. */
function onlyBreaksAfter(holder: Element, from: Node | Range): boolean {
	const r = holder.ownerDocument.createRange();
	if ('startContainer' in from) r.setStart(from.startContainer, from.startOffset);
	else r.setStartAfter(from);
	r.setEnd(holder, holder.childNodes.length);
	return !r.toString() && !r.cloneContents().querySelector(':not(br)');
}

/**
 * A point at the end of inline elements (marks, links, spans) moved out of
 * them to the holder's own level, past nothing but empty text: content put
 * there takes none of their formatting.
 */
function outOfInline(holder: Element, pt: DomPoint): DomPoint {
	let { node, offset } = pt;
	const nothingAfter = (from: Node | null) => {
		for (let n = from; n; n = n.nextSibling) if (!(isText(n) && !n.data)) return false;
		return true;
	};
	while (node !== holder) {
		const atEnd = isText(node) ? offset >= node.length && nothingAfter(node.nextSibling) : nothingAfter(node.childNodes[offset] ?? null);
		if (!atEnd) break;
		const parent = node.parentNode;
		if (!parent || !holder.contains(parent)) break;
		// Out of a text node to its parent; out of an inline element only (never a block)
		if (!isText(node) && (!isEl(node) || isBlockRole(node))) break;
		offset = indexOf(node) + 1;
		node = parent;
	}
	return { node, offset };
}

/* ------------------------------------------------------------------ */
/* Joins at a holder's edge (Backspace at the start, Delete at the end) */
/* ------------------------------------------------------------------ */

export type JoinResult = 'joined' | 'selected' | 'moved' | 'none';

/**
 * Backspace at the start of a holder. The block before in document order:
 * text (a leaf, a list item, the end of a quote or list) gets this holder's
 * inline content joined to its end; an atom-block is selected as a node
 * (an empty holder beside it goes instead); a table: the caret goes into its
 * last cell (an empty holder goes). The first item of a list leaves the list
 * (outdents); the first block of a quote leaves the quote. At the start of a
 * cell, a caption or the column: nothing.
 */
export function joinBackward(tr: Tr): JoinResult {
	const root = tr.root;
	const p = resolveCaret(root, tr.sel.focus);
	const holder = holderOf(root, p);
	if (!holder) return 'none';
	// Climb while the block is the first thing in its container
	let node: Element = holder;
	// A quote of bare text: it leaves the quote, as the first block of a quote does (a paragraph)
	if (tag(holder) === 'blockquote' && roleOf(holder) === 'leaf' && holder !== root) {
		const para = tr.doc.createElement('p');
		const q = holder;
		tr.setSel(keepingSel(root, { ...tr.sel, anchor: p, focus: p }, () => {
			para.append(...Array.from(q.childNodes));
			q.replaceWith(para);
		}));
		tr.touch(para);
		if (para.parentElement && para.parentElement !== root) tr.touch(para.parentElement);
		return 'moved';
	}
	for (;;) {
		if (BOUNDARY.has(tag(node)) || node === root) return 'none';
		const prev = prevSignificant(node);
		if (prev) return backInto(tr, holder, node, prev);
		const parent = node.parentElement!;
		if (parent === root || BOUNDARY.has(tag(parent))) return 'none';
		if (tag(node) === 'li' && (tag(parent) === 'ul' || tag(parent) === 'ol')) {
			// The first item of its list: it leaves the list (one level)
			tr.setSel(keepingSel(root, { ...tr.sel, anchor: p, focus: p }, () => outdentList([node], root)));
			tr.touch(node);
			if (node.isConnected) tr.touch(node.parentElement!);
			return 'moved';
		}
		if (tag(parent) === 'blockquote' && roleOf(parent) === 'flow') {
			// The first block of a quote leaves it
			const q = parent;
			tr.setSel(keepingSel(root, { ...tr.sel, anchor: p, focus: p }, () => {
				q.before(node);
				if (!q.firstElementChild && !(q.textContent ?? '').trim()) q.remove();
			}));
			tr.touch(node);
			return 'moved';
		}
		node = parent;
	}
}

/** The previous element sibling, or bare inline text before (in a mixed holder); null when there is none. */
function prevSignificant(el: Element): Element | Text | null {
	for (let n = el.previousSibling; n; n = n.previousSibling) {
		if (isEl(n)) return n;
		if (isText(n) && n.data.trim()) return n;
	}
	return null;
}

function nextSignificant(el: Element): Element | Text | null {
	for (let n = el.nextSibling; n; n = n.nextSibling) {
		if (isEl(n)) return n;
		if (isText(n) && n.data.trim()) return n;
	}
	return null;
}

function backInto(tr: Tr, holder: Element, node: Element, prev: Element | Text): JoinResult {
	const root = tr.root;
	const doc = tr.doc;
	const empty = isEmptyBlock(holder) && holder === node;
	if (isText(prev) || (isEl(prev) && !isBlockRole(prev))) {
		// Bare inline before a block (a mixed holder's text before its nested list): join to it
		const at = doc.createRange();
		at.setStartAfter(prev);
		at.collapse(true);
		const p = posOfRange(root, at);
		joinInto(tr, at, holder, prev.parentElement);
		return done(tr, p), 'joined';
	}
	if (isAtom(prev)) {
		// It is selected (a second Backspace removes it); an empty line after it stays, to go back to
		selectNode(tr, prev);
		return 'selected';
	}
	if (tag(prev) === 'table') {
		if (empty) {
			holder.remove();
			touchBlock(tr, prev.parentElement!);
		}
		const last = lastCaretIn(root, prev);
		if (last) setCaret(tr, last);
		return 'moved';
	}
	// The last text holder of the block before
	const end = lastCaretIn(root, prev);
	if (!end) return 'none';
	const target = elementAt(root, end.block)!;
	if (boundaryOf(target, root) !== boundaryOf(holder, root) || tableOf(target, root) !== tableOf(holder, root)) {
		setCaret(tr, end);
		return 'moved';
	}
	const at = rangeAt(doc, domFromPos(root, end)!);
	realise(target);
	joinInto(tr, at, holder, target);
	done(tr, posOfRange(root, at));
	return 'joined';
}

/**
 * Delete at the end of a holder: the block after in document order is
 * joined to it (a leaf, the next list item, the first block of a quote, a
 * list or a nested list); an atom-block after is selected as a node (an
 * empty holder before it goes instead); a table after: the caret goes into
 * its first cell (an empty holder goes). At the end of a cell, a caption or
 * the column: nothing.
 */
export function joinForward(tr: Tr): JoinResult {
	const root = tr.root;
	const p = resolveCaret(root, tr.sel.focus);
	const holder = holderOf(root, p);
	if (!holder) return 'none';
	const pt = domFromPos(root, p)!;
	// A mixed holder: a block right after the caret inside it (the nested list after an item's text)
	if (roleOf(holder) !== 'leaf') {
		for (let n: Node | null = pt.node === holder ? (holder.childNodes[pt.offset] ?? null) : nextAfter(pt.node, holder); n; n = n.nextSibling) {
			if (isText(n) && !n.data.trim()) continue;
			if (isEl(n) && isBlockRole(n)) return forwardInto(tr, holder, n, rangeAt(tr.doc, pt));
			break;
		}
	}
	let node: Element = holder;
	for (;;) {
		if (BOUNDARY.has(tag(node)) || node === root) return 'none';
		const next = nextSignificant(node);
		if (next && isEl(next)) return forwardInto(tr, holder, next, rangeAt(tr.doc, pt));
		const parent = node.parentElement!;
		if (parent === root || BOUNDARY.has(tag(parent))) return 'none';
		node = parent;
	}
}

/** The node after `n` in its parent chain up to `holder` (for a point inside inline content). */
function nextAfter(n: Node, holder: Element): Node | null {
	for (let c: Node | null = n; c && c !== holder; c = c.parentNode) {
		if (c.parentNode === holder) return c.nextSibling;
	}
	return null;
}

function forwardInto(tr: Tr, holder: Element, next: Element, at: Range): JoinResult {
	const root = tr.root;
	const empty = isEmptyBlock(holder);
	if (isAtom(next)) {
		if (empty && roleOf(holder) === 'leaf' && !BOUNDARY.has(tag(holder))) {
			holder.remove();
			touchBlock(tr, next.parentElement!);
		}
		return selectNode(tr, next), 'selected';
	}
	if (tag(next) === 'table') {
		if (empty && roleOf(holder) === 'leaf' && !BOUNDARY.has(tag(holder)) && holder.parentElement) {
			const parent = holder.parentElement;
			holder.remove();
			touchBlock(tr, parent);
		}
		const f = firstCaretIn(root, next);
		if (f) setCaret(tr, f);
		return 'moved';
	}
	const start = firstCaretIn(root, next);
	if (!start) return 'none';
	const source = elementAt(root, start.block)!;
	if (boundaryOf(source, root) !== boundaryOf(holder, root) || tableOf(source, root) !== tableOf(holder, root)) return 'none';
	// The next block's first holder has nothing: it goes
	realise(holder);
	const p = posOfRange(root, at);
	joinInto(tr, at, source, holder);
	done(tr, p);
	return 'joined';
}

/** Select an atom-block as a node. */
function selectNode(tr: Tr, atom: Element): void {
	const root = tr.root;
	const parent = atom.parentElement!;
	const path = pathOf(root, parent);
	const i = Array.prototype.indexOf.call(parent.children, atom) as number;
	tr.setSel({ col: tr.col, anchor: { block: path, offset: i, gap: true }, focus: { block: path, offset: i + 1, gap: true } });
}

/* ------------------------------------------------------------------ */
/* Splitting (Enter)                                                    */
/* ------------------------------------------------------------------ */

/**
 * Split a holder at a DOM point: what follows goes to a new block after it
 * (a shallow copy, attributes kept, id dropped), with the inline elements
 * open at the point copied around it. Returns the new block.
 */
function splitAt(tr: Tr, holder: Element, pt: DomPoint, shell?: Element): Element {
	const doc = tr.doc;
	const r = doc.createRange();
	r.setStart(pt.node, pt.offset);
	r.setEnd(holder, holder.childNodes.length);
	const rest = r.extractContents();
	const neu = shell ?? cloneShell(holder);
	neu.append(rest);
	holder.after(neu);
	dropDuplicateIds(tr.root, neu);
	// A half left with nothing in it: no empty inline elements (the new line's formatting is stored marks)
	for (const half of [holder, neu]) if (!hasContent(half, { anchors: true, breaks: true }) && !half.querySelector('*:not(br):not(span):not(strong):not(em):not(b):not(i):not(u):not(s):not(sub):not(sup):not(a):not(code)')) half.replaceChildren();
	tr.touch(holder);
	tr.touch(neu);
	return neu;
}

/** Wrap the bare inline run of a flow container that holds a DOM point in a paragraph (legacy bare text in the column). */
function wrapRun(tr: Tr, container: Element, pt: DomPoint): Element {
	let child: Node = pt.node;
	if (child === container) child = container.childNodes[Math.max(0, pt.offset - (pt.offset >= container.childNodes.length ? 1 : 0))];
	else while (child.parentNode !== container) child = child.parentNode!;
	let first: Node = child;
	while (first.previousSibling && isBareInline(first.previousSibling)) first = first.previousSibling;
	let last: Node = child;
	while (last.nextSibling && isBareInline(last.nextSibling)) last = last.nextSibling;
	const p = tr.doc.createElement('p');
	container.insertBefore(p, first);
	for (let n: Node | null = first; n; ) {
		const nx: Node | null = n === last ? null : n.nextSibling;
		p.append(n);
		n = nx;
	}
	tr.created(p);
	return p;
}

/**
 * Enter (insertParagraph), by the context of the holder at the caret
 * (CORE-PLAN 2.10, first match wins). Returns what it did.
 */
export function splitBlock(tr: Tr): 'split' | 'break' | 'left' | 'moved' {
	const root = tr.root;
	const doc = tr.doc;
	// A selected inline atom (an image in a line): the caret goes after it, nothing changes
	const past = afterInlineAtom(root, tr.sel);
	if (past) {
		setCaret(tr, past);
		return 'moved';
	}
	// A selected divider or embed: the caret goes to the block after it
	if (isNodeSel(root, tr.sel)) {
		const { to } = selRange(tr.sel);
		const container = elementAt(root, to.block)!;
		const next = container.children[to.offset];
		let p: Pos | null = next && !isAtom(next) && tag(next) !== 'table' ? firstCaretIn(root, next) : null;
		if (!p) p = ensureCaretBlock(root, { block: to.block, offset: to.offset, gap: true });
		if (p.gap) p = ensureCaretBlock(root, p);
		setCaret(tr, p);
		return 'moved';
	}
	const stored = tr.marks;
	let p = insertionPoint(tr);
	let holder = holderOf(root, p);
	if (!holder) return 'moved';
	const t = tag(holder);
	// Lines in one block: captions, terms, cells of text
	if (UNSPLITTABLE_TAGS.has(t) || (CELL.has(t) && roleOf(holder) === 'leaf')) return insertLineBreak(tr), 'break';
	let pt = domFromPos(root, p)!;
	if (keepsWhitespace(pt.node, root)) return insertNewline(tr, holder, p), 'break';
	const empty = isEmptyBlock(holder) && roleOf(holder) === 'leaf';
	// An empty item leaves its list (a nested one goes up a level)
	if (t === 'li' && empty) {
		const list = holder.parentElement!;
		if (list.parentElement?.closest('li') && root.contains(list.parentElement.closest('li'))) {
			const li = holder;
			tr.setSel(keepingSel(root, { ...tr.sel, anchor: p, focus: p }, () => outdentList([li], root)));
			tr.touch(li);
			return 'left';
		}
		return leaveContainer(tr, holder, list), 'left';
	}
	// An empty line in a quote leaves the quote
	if (empty && holder.parentElement && tag(holder.parentElement) === 'blockquote' && holder.parentElement !== root) {
		return leaveContainer(tr, holder, holder.parentElement), 'left';
	}
	if (empty && t === 'blockquote') {
		const para = doc.createElement('p');
		para.append(doc.createElement('br'));
		holder.replaceWith(para);
		tr.touch(para);
		setCaret(tr, { block: pathOf(root, para), offset: 0 });
		return 'left';
	}
	// Bare text in the column or a quote: a paragraph first; a quote of bare text: its text in a paragraph
	if (roleOf(holder) !== 'leaf' && (holder === root || t === 'blockquote')) {
		const para = wrapRun(tr, holder, pt);
		p = posFromDom(root, pt.node, pt.offset)!;
		holder = para;
	} else if (t === 'blockquote') {
		const para = doc.createElement('p');
		const q = holder;
		tr.setSel(keepingSel(root, { ...tr.sel, anchor: p, focus: p }, () => {
			para.append(...Array.from(q.childNodes));
			q.append(para);
		}));
		p = tr.sel.focus;
		holder = para;
		tr.created(para);
	}
	realise(holder);
	pt = domFromPos(root, p)!;
	// The marks typing at the caret would get (the DOM's, with stored marks that apply there), kept for the new line
	const want = effectiveMarks(root, { col: tr.col, anchor: p, focus: p }, stored);
	const total = holderLength(root, holder);
	let neu: Element;
	if (HEADING.test(tag(holder)) && p.offset >= total && total > 0) {
		// The end of a heading: a paragraph after it (its direction and alignment carried)
		const para = doc.createElement('p');
		const dir = holder.getAttribute('dir');
		if (dir) para.setAttribute('dir', dir);
		const align = (holder as HTMLElement).style?.textAlign;
		if (align) (para as HTMLElement).style.textAlign = align;
		neu = splitAt(tr, holder, pt, para);
	} else if (HEADING.test(tag(holder)) && p.offset === 0 && total > 0) {
		// The start of a heading: an empty paragraph before it, the caret stays
		const para = doc.createElement('p');
		para.append(doc.createElement('br'));
		holder.before(para);
		tr.touch(para);
		setCaret(tr, { block: pathOf(root, holder), offset: 0 });
		return 'split';
	} else neu = splitAt(tr, holder, pt);
	// An item whose nested list went to the new half: a line for the caret before the list (<li>|<ul>…</ul></li>)
	if (tag(neu) === 'li' && startsWithBlock(neu)) neu.prepend(doc.createElement('br'));
	const at: Pos = { block: pathOf(root, neu), offset: 0, side: 1 };
	setCaret(tr, at);
	// The formatting typed at goes on in the new line (stored marks, for the marks phase)
	tr.setMarks(storedAt(root, tr.col, at, want));
	return 'split';
}

/** Whether an element's first significant child is a block (nothing inline before it but empty marks). */
function startsWithBlock(el: Element): boolean {
	for (let n = el.firstChild; n; n = n.nextSibling) {
		if (isText(n) && !n.data.trim()) continue;
		if (isEl(n) && !isBlockRole(n) && !isAtom(n) && !hasContent(n, { anchors: true, breaks: true })) continue;
		return isEl(n) && isBlockRole(n) && !isAtom(n);
	}
	return false;
}

/**
 * When the selection is exactly one inline atom in a line (a selected
 * image), the caret just after it; otherwise null.
 */
export function afterInlineAtom(root: Element, sel: Pick<Sel, 'anchor' | 'focus'>): Pos | null {
	if (isCollapsed(sel)) return null;
	const { from, to } = selRange(sel);
	if (from.gap || to.gap || to.offset - from.offset !== 1 || from.block.length !== to.block.length || from.block.some((x, i) => x !== to.block[i])) return null;
	const a = domFromPos(root, from);
	const b = domFromPos(root, to);
	if (!a || !b) return null;
	const r = root.ownerDocument.createRange();
	r.setStart(a.node, a.offset);
	r.setEnd(b.node, b.offset);
	const frag = r.cloneContents();
	const atoms = Array.from(frag.querySelectorAll('*')).filter((n) => isAtom(n) && tag(n) !== 'br');
	return !frag.textContent && atoms.length === 1 ? { block: to.block, offset: to.offset } : null;
}

/** A new empty item before a list item, the caret in it (Enter before an item's nested list with no text before it). */
export function itemBefore(tr: Tr, li: Element): Pos {
	const neu = tr.doc.createElement('li');
	neu.append(tr.doc.createElement('br'));
	li.before(neu);
	tr.created(neu);
	const p = { block: pathOf(tr.root, neu), offset: 0 };
	setCaret(tr, p);
	return p;
}

/**
 * An empty item or quote line leaves its container: the container splits
 * around it, and the line goes between the halves as a paragraph (an item
 * becomes one; a quote's line keeps its tag).
 */
function leaveContainer(tr: Tr, line: Element, container: Element): void {
	const root = tr.root;
	const doc = tr.doc;
	const rest: Node[] = [];
	for (let n = line.nextSibling; n; n = n.nextSibling) rest.push(n);
	if (rest.some((n) => isEl(n) || (isText(n) && n.data.trim()))) {
		const more = cloneShell(container);
		more.append(...rest);
		container.after(more);
		tr.touch(more);
	}
	let out: Element = line;
	if (tag(line) === 'li' || tag(line) === 'dd' || tag(line) === 'dt') {
		out = doc.createElement('p');
		const dir = line.getAttribute('dir');
		if (dir) out.setAttribute('dir', dir);
		out.append(doc.createElement('br'));
		line.remove();
	}
	container.after(out);
	realise(out);
	tr.touch(out);
	if (!container.firstElementChild && !(container.textContent ?? '').trim()) {
		const parent = container.parentElement!;
		container.remove();
		touchBlock(tr, parent);
	} else tr.touch(container);
	setCaret(tr, { block: pathOf(root, out), offset: 0 });
}

/* ------------------------------------------------------------------ */
/* Fragments (paste, drop)                                             */
/* ------------------------------------------------------------------ */

/** Top-level nodes of a fragment as blocks: runs of inline content wrapped in paragraphs, white space between blocks dropped. */
function blocksOf(doc: Document, frag: DocumentFragment, keepEmpty = false): { inline: boolean; blocks: Element[]; nodes: Node[]; empties: number } {
	const nodes = Array.from(frag.childNodes).filter((n) => isEl(n) || (isText(n) && n.data.length));
	const anyBlock = nodes.some((n) => isEl(n) && isBlockRole(n));
	if (!anyBlock) return { inline: true, blocks: [], nodes, empties: 0 };
	const blocks: Element[] = [];
	let run: HTMLElement | null = null;
	for (const n of nodes) {
		if (isEl(n) && isBlockRole(n)) {
			run = null;
			blocks.push(n);
		} else if (isText(n) && !n.data.trim()) {
			if (run) run.append(n);
		} else {
			if (!run) {
				run = doc.createElement('p');
				blocks.push(run);
			}
			run.append(n);
		}
	}
	// Empty blocks (no text, nothing shown): dropped, except from the editor's own copy, where they are paragraph ends;
	// a copy of nothing but those is the paragraph breaks it held
	const empty = (b: Element) => /^(p|h[1-6]|div)$/.test(tag(b)) && !b.textContent?.trim() && !b.querySelector('img,br,svg,iframe,video,audio');
	const empties = blocks.filter(empty).length;
	if (empties === blocks.length) return { inline: false, blocks: [], nodes, empties };
	const kept = blocks.filter((b) => keepEmpty || tag(b) !== 'p' || !empty(b));
	return { inline: false, blocks: kept, nodes, empties };
}

/** Blocks flattened to inline content, a <br> between them (for a caption or a term). */
function flatten(doc: Document, blocks: Element[]): Node[] {
	const out: Node[] = [];
	const lines: Node[][] = [];
	const visit = (el: Element) => {
		const kids = Array.from(el.childNodes);
		if (roleOf(el) === 'leaf' || !kids.some((k) => isEl(k) && isBlockRole(k))) {
			if (isAtom(el)) return;
			const line = kids.filter((k) => !(isEl(k) && tag(k) === 'br' && k === el.lastChild));
			if (line.length) lines.push(line);
			return;
		}
		for (const k of kids) if (isEl(k) && isBlockRole(k)) visit(k);
	};
	for (const b of blocks) visit(b);
	lines.forEach((l, i) => {
		if (i) out.push(doc.createElement('br'));
		out.push(...l);
	});
	return out;
}

/** Insert inline nodes at a position; returns the position after them. */
function insertInline(tr: Tr, p: Pos, nodes: Node[], opts: { ownMarks?: boolean } = {}): Pos {
	const root = tr.root;
	const holder = holderOf(root, p)!;
	realise(holder);
	if (!nodes.length) return p;
	let pt = pastLinkEnd(holder, domFromPos(root, p)!);
	// Content that brings its own formatting goes outside the marks at the caret, so it is not bold because the caret was
	if (opts.ownMarks) pt = outOfMarks(tr.doc, holder, pt);
	const frag = tr.doc.createDocumentFragment();
	frag.append(...nodes);
	// Into a link: links in what is pasted lose theirs (a link can't hold one)
	if ((isText(pt.node) ? pt.node.parentElement : (pt.node as Element))?.closest('a')) for (const a of Array.from(frag.querySelectorAll('a'))) a.replaceWith(...Array.from(a.childNodes));
	const last = frag.lastChild;
	if (!last) return p;
	// The placeholder of an empty leaf goes
	const after = isEl(pt.node) ? pt.node.childNodes[pt.offset] : null;
	const r = rangeAt(tr.doc, pt);
	r.insertNode(frag);
	if (isEl(after) && tag(after) === 'br' && isPlaceholder(holder, after) && (last.nodeType !== 1 || tag(last as Element) !== 'br')) after.remove();
	tr.touch(holder);
	const end = isText(last) ? { node: last, offset: last.length } : { node: last.parentNode!, offset: indexOf(last) + 1 };
	const out = posFromDom(root, end.node, end.offset) ?? p;
	mergeLinks(holder);
	return out;
}

/**
 * A point moved out of the marks (bold, italic, styled spans) around it
 * within its holder, splitting them there. Links and other opaque elements
 * are never split: the point stays in them.
 */
function outOfMarks(doc: Document, holder: Element, pt: DomPoint): DomPoint {
	let { node, offset } = pt;
	for (let el = isText(node) ? node.parentElement : (node as Element); el && el !== holder && roleOf(el) === 'mark'; el = node as Element) {
		const parent = el.parentNode!;
		const r = doc.createRange();
		r.setStart(node, offset);
		r.setEnd(el, el.childNodes.length);
		const tail = el.cloneNode(false) as Element;
		tail.append(r.extractContents());
		let at = indexOf(el) + 1;
		if (hasContent(tail, { anchors: true, breaks: true })) el.after(tail);
		if (!hasContent(el, { anchors: true, breaks: true })) {
			el.remove();
			at--;
		}
		node = parent;
		offset = at;
	}
	return { node, offset };
}

/** Adjacent links with the same address and attributes in a holder become one (an edited block's marks merge; links count). */
function mergeLinks(holder: Element): void {
	for (const a of Array.from(holder.querySelectorAll('a')).reverse()) {
		let b = a.nextSibling;
		while (isText(b) && !b.data) b = b.nextSibling;
		if (!isEl(b) || tag(b) !== 'a' || !a.isConnected || b.attributes.length !== a.attributes.length) continue;
		if (Array.from(a.attributes).some((x) => b.getAttribute(x.name) !== x.value)) continue;
		a.append(...Array.from(b.childNodes));
		b.remove();
	}
}

/**
 * Insert cleaned content (a paste, a drop) at the caret; a range or a
 * selected atom is replaced first. Inline content goes into the holder at
 * the caret. Blocks: in a caption, term or summary they become its text,
 * lines kept as line breaks; in a cell or list item of text the item's text
 * becomes a paragraph and the blocks go beside it; otherwise the holder
 * splits at the caret, the first pasted paragraph joins the first half, the
 * last the second half, and the blocks between go between. An empty holder
 * at the caret is replaced. Only blocks at the caret change. Returns the
 * caret after the content.
 */
export function insertFragment(tr: Tr, frag: DocumentFragment, opts: { plain?: boolean; own?: boolean } & CellsPaste = {}): Pos {
	const root = tr.root;
	const doc = tr.doc;
	// The selection pasted over, before it goes: the table it ends in and the cells it covers (cells copied fill those)
	const cellPaste = opts.cellsStart || opts.cellsEnd;
	const ends = cellPaste && !isCollapsed(tr.sel) ? [selRange(tr.sel).from, selRange(tr.sel).to].map((x) => domFromPos(root, x)) : null;
	const elOf = (pt: DomPoint | null) => (pt ? (isEl(pt.node) ? pt.node : pt.node.parentElement) : null);
	const endTable = ends ? elOf(ends[1])?.closest('table') ?? null : null;
	const covered = new Set<Element>();
	if (ends && ends[0] && ends[1]) {
		const r = doc.createRange();
		r.setStart(ends[0].node, ends[0].offset);
		r.setEnd(ends[1].node, ends[1].offset);
		for (const c of Array.from(root.querySelectorAll('td, th'))) if (r.intersectsNode(c)) covered.add(c);
	}
	let p = insertionPoint(tr);
	let holder = holderOf(root, p);
	if (!holder) return p;
	const { inline, blocks, nodes, empties } = blocksOf(doc, frag, !!opts.own);
	// Only empty blocks (a copy of paragraph ends): a paragraph break for each boundary, as Enter makes it
	if (!inline && !blocks.length) {
		for (let i = 1; i < empties; i++) splitBlock(tr);
		return tr.sel.focus;
	}
	// Cells copied from a table, pasted into a cell or before the rest of their table: they fill the cells
	const cells = !inline && cellPaste ? intoCells(tr, holder, p, blocks, opts, endTable, covered) : null;
	if (cells) return cells;
	const single = !inline && blocks.length === 1 && tag(blocks[0]) === 'p' && !blocks[0].attributes.length;
	// A code block takes text: lines become new lines in it
	const pre = roleOf(holder) === 'leaf' && keepsWhitespace(holder, root);
	// A cell, list item or definition of text: pasted paragraphs become its lines (as Enter makes them there)
	const item = roleOf(holder) === 'leaf' && (CELL.has(tag(holder)) || tag(holder) === 'li' || tag(holder) === 'dd');
	const lines = item && !inline && blocks.every((b) => tag(b) === 'p');
	if (inline || single || pre || lines || UNSPLITTABLE_TAGS.has(tag(holder))) {
		let list = inline ? nodes : single ? Array.from(blocks[0].childNodes) : flatten(doc, blocks);
		if (pre) list = list.map((n) => breaksToNewlines(doc, n));
		const from = p;
		let end = insertInline(tr, p, list, { ownMarks: !opts.plain });
		// At the end of what was pasted: typing goes on in its formatting (as every browser types there)
		if (end.offset > 0) end = { ...end, side: -1 };
		setCaret(tr, end);
		if (opts.plain) markHooks.plainText?.(tr, from, end);
		return end;
	}
	// A list into a list item's text (its own sub-list after it goes with the text after the caret): its items join the list
	const inItem = tag(holder) === 'li' || (tag(holder) === 'p' && holder.parentElement !== root && tag(holder.parentElement!) === 'li');
	// Paragraphs or headings before such a list: items too (their text; the first joins the caret's)
	const firstList = inItem ? blocks.findIndex((b) => LISTS.has(tag(b))) : -1;
	if (firstList >= 0 && blocks.slice(0, firstList).every((b) => /^(p|h[1-6]|pre|address)$/.test(tag(b)))) {
		const lists = blocks.slice();
		if (firstList) {
			const ul = doc.createElement('ul');
			for (const b of lists.splice(0, firstList, ul)) {
				const li = doc.createElement('li');
				li.append(...Array.from(b.childNodes));
				ul.append(li);
			}
		}
		const n = lists.findIndex((b) => !LISTS.has(tag(b)));
		return intoList(tr, holder, p, n < 0 ? lists : lists.slice(0, n), n < 0 ? [] : lists.slice(n));
	}
	// A cell, list item or definition of text: the blocks go into it after its text
	if (item) return intoItem(tr, holder, p, blocks);
	// A quote or column of text: its text in a paragraph first (blocks go beside it)
	if (roleOf(holder) !== 'leaf' || tag(holder) === 'blockquote') {
		const pt = domFromPos(root, p)!;
		let para: Element;
		if (roleOf(holder) === 'leaf') {
			para = doc.createElement('p');
			const q = holder;
			p = keepingSel(root, { col: tr.col, anchor: p, focus: p }, () => {
				para.append(...Array.from(q.childNodes));
				q.append(para);
			}).focus;
			tr.created(para);
		} else {
			para = wrapRun(tr, holder, pt);
			p = posFromDom(root, pt.node, pt.offset) ?? p;
		}
		holder = para;
	}
	realise(holder);
	const pt = domFromPos(root, p)!;
	const emptyHere = isEmptyBlock(holder);
	if (emptyHere) {
		// An empty block at the caret: the content takes its place
		const parent = holder.parentNode!;
		for (const b of blocks) parent.insertBefore(b, holder);
		holder.remove();
		for (const b of blocks) tr.created(b);
		const last = blocks[blocks.length - 1];
		const end = lastCaretIn(root, last) ?? resolveCaret(root, { block: pathOf(root, parent as Element), offset: indexOf(last) + 1, gap: true });
		return done(tr, end);
	}
	const second = splitAt(tr, holder, pt);
	const mergeable = (b: Element) => (tag(b) === 'p' && !b.attributes.length) || tag(b) === tag(holder!);
	let rest = blocks.slice();
	// The first pasted paragraph joins the first half
	if (mergeable(rest[0])) {
		const first = rest.shift()!;
		holder.append(...Array.from(first.childNodes));
	}
	let anchor: Element = holder;
	for (const b of rest) {
		anchor.after(b);
		tr.created(b);
		anchor = b;
	}
	const last = rest.length ? rest[rest.length - 1] : holder;
	// A list pasted last: the second half joins its last line
	const line = rest.length && LISTS.has(tag(last)) ? lastLine(last) : null;
	const end = rangeAt(doc, line ? { node: line, offset: line.childNodes.length } : { node: last, offset: last.childNodes.length });
	// The second half joins the last pasted paragraph
	if (isEmptyBlock(second)) {
		second.remove();
	} else if (line) {
		line.append(...Array.from(second.childNodes));
		second.remove();
		tr.touch(line);
	} else if (rest.length && roleOf(last) === 'leaf') {
		// (whatever its type: a heading pasted last takes the text after it, as the text before joined the first)
		last.append(...Array.from(second.childNodes));
		second.remove();
	} else if (!rest.length) {
		holder.append(...Array.from(second.childNodes));
		second.remove();
	}
	if (holder.isConnected && isEmptyBlock(holder) && rest.length) {
		holder.remove();
	}
	tr.touch(last);
	let caret = (end.startContainer.isConnected && posFromDom(root, end.startContainer, end.startOffset)) || lastCaretIn(root, last) || p;
	if (holder.isConnected) mergeLinks(holder);
	if (roleOf(last) === 'leaf') mergeLinks(last);
	// At the end of what was pasted: typing goes on in its formatting (as every browser types there)
	if (caret.offset > 0 && !caret.gap) caret = { ...caret, side: -1 };
	setCaret(tr, caret);
	return caret;
}

/** A node with its line breaks as new line characters (for a code block). */
function breaksToNewlines(doc: Document, n: Node): Node {
	if (isEl(n) && tag(n) === 'br') return doc.createTextNode('\n');
	if (isEl(n)) for (const br of Array.from(n.querySelectorAll('br'))) br.replaceWith(doc.createTextNode('\n'));
	return n;
}

/** The text after a position to the end of its holder, taken out. */
function takeRest(tr: Tr, holder: Element, p: Pos): DocumentFragment {
	const pt = domFromPos(tr.root, p)!;
	const r = tr.doc.createRange();
	r.setStart(pt.node, pt.offset);
	r.setEnd(holder, holder.childNodes.length);
	return r.extractContents();
}

/**
 * Lists pasted into a list item's text: the first pasted item joins the
 * item at the caret, the others follow it as items of its list (their own
 * sub-lists kept), and what follows the caret in the item (text, and the
 * item's sub-list) goes after the last pasted line, as Enter would take it.
 */
function intoList(tr: Tr, holder: Element, p: Pos, lists: Element[], others: Element[] = []): Pos {
	const doc = tr.doc;
	const root = tr.root;
	const items = lists.flatMap((l) => Array.from(l.children).filter((c) => tag(c) === 'li'));
	if (!items.length) return intoItem(tr, holder, p, lists);
	// The item at the caret: the holder, or the item a paragraph holder is in
	const item = tag(holder) === 'li' ? holder : holder.parentElement!;
	const pt = domFromPos(root, p)!;
	const r = doc.createRange();
	r.setStart(pt.node, pt.offset);
	r.setEnd(item, item.childNodes.length);
	const box = doc.createElement('div');
	box.append(r.extractContents());
	// What followed the caret: its text (lead) and the blocks after it in the item (tail)
	if (holder !== item && isEl(box.firstChild) && tag(box.firstChild) === tag(holder)) box.firstChild.replaceWith(...Array.from(box.firstChild.childNodes));
	const tail: Node[] = [];
	for (let n = box.lastChild; n && !(isText(n) || !isBlockRole(n as Element)); n = box.lastChild) tail.unshift(n), n.remove();
	const lead = Array.from(box.childNodes);
	const leadHas = hasContent(box, { anchors: true });
	if (!hasContent(holder, { anchors: true })) holder.replaceChildren();
	// The first item's content (a paragraph in it unwrapped) joins the line at the caret; its blocks follow in the item
	const first = items[0];
	const head = first.firstElementChild;
	if (head && head === first.firstChild && tag(head) === 'p' && !head.attributes.length) head.replaceWith(...Array.from(head.childNodes));
	for (const n of Array.from(first.childNodes)) {
		if (isEl(n) && isBlockRole(n)) item.append(n);
		else if (n.parentNode === first) holder.append(n);
	}
	let anchor = item;
	for (const li of items.slice(1)) {
		anchor.after(li);
		tr.created(li);
		anchor = li;
	}
	tr.touch(item);
	let line: Element | null;
	if (others.length) {
		// Blocks after the list in what was pasted: they go after the list (the items after the caret's
		// in a list of their own after them), the text after the caret joining the last of them
		const list = item.parentElement!;
		const next = list.cloneNode(false) as Element;
		next.removeAttribute('id');
		while (anchor.nextSibling) next.append(anchor.nextSibling);
		let at: Element = list;
		for (const b of others) {
			at.after(b);
			tr.created(b);
			at = b;
		}
		anchor.append(...tail);
		tail.length = 0;
		line = roleOf(at) === 'leaf' ? at : LISTS.has(tag(at)) ? lastLine(at) : null;
		if (!line) {
			line = doc.createElement('p');
			at.after(line);
			tr.created(line);
		}
		if (next.children.length) {
			(line !== at && line.parentElement === at.parentElement ? line : at).after(next);
			tr.created(next);
		}
		tr.touch(list);
	} else line = lastLine(anchor);
	if (!line) {
		line = doc.createElement('li');
		anchor.after(line);
		tr.created(line);
	}
	const caret = rangeAt(doc, { node: line, offset: line.childNodes.length });
	if (leadHas) line.append(...lead);
	if (tail.length) (tag(line) === 'li' ? line : line.parentElement!).append(...tail);
	tr.touch(line);
	let out = posOfRange(root, caret);
	if (out.offset > 0 && !out.gap) out = { ...out, side: -1 };
	setCaret(tr, out);
	return out;
}

const LISTS = new Set(['ul', 'ol']);

/** The last line of a list or item: its last item (or the last item of that one's sub-lists), or the last paragraph in it. */
function lastLine(el: Element): Element | null {
	let last = el;
	for (;;) {
		const sub = LISTS.has(tag(last)) ? last : last.lastElementChild;
		const deeper = sub && LISTS.has(tag(sub)) ? sub.lastElementChild : null;
		if (!deeper || tag(deeper) !== 'li') break;
		last = deeper;
	}
	if (tag(last) !== 'li') return null;
	return roleOf(last) === 'leaf' ? last : last.lastElementChild && roleOf(last.lastElementChild) === 'leaf' ? last.lastElementChild : null;
}

/** A table's rows of cells, or null when it has merged cells. */
function cellRows(table: Element): Element[][] | null {
	const rows: Element[][] = [];
	for (const tr of Array.from(table.querySelectorAll('tr'))) {
		if (tr.closest('table') !== table) continue;
		const cells = Array.from(tr.children).filter((c) => tag(c) === 'td' || tag(c) === 'th');
		if (cells.some((c) => c.hasAttribute('colspan') || c.hasAttribute('rowspan'))) return null;
		rows.push(cells);
	}
	return rows;
}

/** Where a paste of cells is going: the selection it replaces (its table, its cells), read before the selection is deleted. */
export interface CellsPaste {
	/** The copy started inside a cell: its first table is the rest of that table from the cell, after `lead` empty cells padding its first row. */
	cellsStart?: boolean;
	/** The copy ended inside a cell: its last table is the start of that table, to the cell. */
	cellsEnd?: boolean;
	/** Empty cells padding the first row of the copy's first table (to make it rectangular). */
	lead?: number;
}

/**
 * Cells copied from a table (the editor's own copy, starting or ending in
 * a cell) pasted where they can fill cells.
 *
 * - The caret in a cell (or a selection from one): the copy's table fills
 *   the cells from there, row by row, its first cell's content at the caret.
 *   Each other cell's content goes into a cell the selection covered, or an
 *   empty one; never into a cell holding text, and never as a table inside
 *   a cell. When the cells don't fit, or would land in cells holding text,
 *   the copy is pasted as a table after the table instead.
 * - A copy ending in a cell, pasted at the end of the block just before
 *   the table it was copied over (the selection ended in that table): the
 *   blocks go in at the caret and the cells fill that table's first cells.
 *
 * Null (nothing changed) when neither applies.
 */
function intoCells(tr: Tr, holder: Element, p: Pos, blocks: Element[], opts: CellsPaste, endTable: Element | null, covered: Set<Element>): Pos | null {
	const root = tr.root;
	const doc = tr.doc;
	const first = blocks[0];
	const last = blocks[blocks.length - 1];
	const frag = (nodes: Node[]) => {
		const f = doc.createDocumentFragment();
		f.append(...nodes);
		return f;
	};
	let pasted: Element;
	let target: Element;
	let r0 = 0;
	let c0 = 0;
	const cell = holder.closest('td, th');
	if (cell && root.contains(cell)) {
		const table = cell.closest('table')!;
		// Anything but cells starting with the caret's: after the table, never inside a cell
		const after = () => {
			setCaret(tr, resolveCaret(root, { block: pathOf(root, table.parentElement!), offset: indexOf(table) + 1, gap: true }));
			return insertFragment(tr, frag(blocks));
		};
		if (!opts.cellsStart || tag(first) !== 'table') return blocks.some((b) => tag(b) === 'table' || b.querySelector('table')) ? after() : null;
		const rows = cellRows(table);
		r0 = rows ? rows.findIndex((r) => r.includes(cell)) : -1;
		if (r0 < 0) return after();
		pasted = first;
		target = table;
		c0 = rows![r0].indexOf(cell) - (opts.lead ?? 0);
		if (!fills(pasted, target, r0, c0, cell, covered)) return after();
	} else if (opts.cellsEnd && blocks.length > 1 && tag(last) === 'table' && roleOf(holder) === 'leaf' && atHolderEdge(root, p, true)) {
		let top: Element = holder;
		while (top.parentElement && top.parentElement !== root && roleOf(top.parentElement) !== 'flow') top = top.parentElement;
		// Only over a selection that ended in that table: any other table is not where the cells came from
		if (!top.nextElementSibling || top.nextElementSibling !== endTable) return null;
		pasted = last;
		target = endTable;
		if (!fills(pasted, target, 0, 0, null, covered)) return null;
	} else return null;
	const to = cellRows(target)!;
	const from = cellRows(pasted)!;
	let end: Pos = p;
	if (pasted === last) end = insertFragment(tr, frag(blocks.slice(0, -1)));
	let atCaret = pasted === first;
	from.forEach((row, i) =>
		row.forEach((c, j) => {
			if (!hasContent(c, { anchors: true })) return;
			const t = to[r0 + i][c0 + j];
			const at = atCaret ? p : firstCaretIn(root, t);
			atCaret = false;
			if (!at) return;
			setCaret(tr, at);
			end = insertFragment(tr, frag(Array.from(c.childNodes)));
		}),
	);
	if (pasted === first && blocks.length > 1) {
		// The blocks after the table: into the block after it (the rest of the copy's last paragraph), or after it
		const next = target.nextElementSibling;
		const at = next && roleOf(next) === 'leaf' ? firstCaretIn(root, next) : resolveCaret(root, { block: pathOf(root, target.parentElement!), offset: indexOf(target) + 1, gap: true });
		if (at) {
			setCaret(tr, at);
			end = insertFragment(tr, frag(blocks.slice(1)));
		}
	}
	setCaret(tr, end);
	return end;
}

/**
 * Whether a copy's cells fill a table's cells from row `r0`, column `c0`:
 * every cell with content lands on a cell, the first of them on `caretCell`
 * (when given), and every other on a cell the selection covered or an
 * empty one.
 */
function fills(pasted: Element, target: Element, r0: number, c0: number, caretCell: Element | null, covered: Set<Element>): boolean {
	const to = cellRows(target);
	const from = cellRows(pasted);
	if (!to || !from) return false;
	let firstCell = true;
	for (let i = 0; i < from.length; i++)
		for (let j = 0; j < from[i].length; j++) {
			if (!hasContent(from[i][j], { anchors: true })) continue;
			const t = to[r0 + i]?.[c0 + j];
			if (!t) return false;
			if (firstCell && caretCell) {
				firstCell = false;
				if (t !== caretCell) return false;
			} else if (!covered.has(t) && hasContent(t, { anchors: true })) return false;
		}
	return true;
}

/**
 * Blocks pasted into a cell or list item of text (paragraphs alone become
 * its lines instead, see insertFragment): they go into it (the cell is
 * never split). The text before the caret stays bare, the first pasted
 * paragraph joins it, the text after the caret joins the last pasted
 * paragraph (or goes in a paragraph of its own after a table or list).
 */
function intoItem(tr: Tr, holder: Element, p: Pos, blocks: Element[]): Pos {
	const doc = tr.doc;
	const root = tr.root;
	const box = doc.createElement('div');
	box.append(takeRest(tr, holder, p));
	const afterHas = hasContent(box, { anchors: true });
	if (!hasContent(holder, { anchors: true })) holder.replaceChildren();
	const mergeable = (b: Element) => tag(b) === 'p' && !b.attributes.length;
	const rest = blocks.slice();
	if (holder.childNodes.length && mergeable(rest[0])) holder.append(...Array.from(rest.shift()!.childNodes));
	for (const b of rest) {
		holder.append(b);
		tr.created(b);
	}
	const last = rest.length ? rest[rest.length - 1] : holder;
	const caret = rangeAt(doc, { node: last, offset: last.childNodes.length });
	if (afterHas) {
		if (!rest.length || mergeable(last)) last.append(...Array.from(box.childNodes));
		else {
			const para = doc.createElement('p');
			para.append(...Array.from(box.childNodes));
			holder.append(para);
			tr.created(para);
		}
	}
	tr.touch(holder);
	let out = posOfRange(root, caret);
	if (out.offset > 0 && !out.gap) out = { ...out, side: -1 };
	setCaret(tr, out);
	return out;
}

/* ------------------------------------------------------------------ */
/* Block atoms (divider, embed, table)                                 */
/* ------------------------------------------------------------------ */

/**
 * Insert a block (a divider, an embed, a table) at the caret: the holder
 * splits around it (an empty first half goes), in a list item, cell or
 * quote of text it goes after that block's paragraph. The caret goes to the
 * start of the second half, or a typing line after the block when there is
 * no text after it.
 */
export function insertBlockAtom(tr: Tr, el: Element): Pos {
	const root = tr.root;
	const doc = tr.doc;
	const p = insertionPoint(tr);
	const holder = holderOf(root, p);
	if (!holder) return p;
	let place: Element = holder;
	// Into the flow the holder is in: the item, cell or quote of text itself if it is a leaf of one
	if (roleOf(holder) !== 'leaf' || (holder !== root && /^(li|td|th|dd|caption|figcaption|summary|dt)$/.test(tag(holder)))) {
		// Text holders that can't be split around a block: the block goes after the block they are in
		let top: Element = holder;
		while (top.parentElement && top.parentElement !== root && !(roleOf(top.parentElement) === 'flow' && !/^(li|td|th)$/.test(tag(top.parentElement)))) top = top.parentElement;
		if (holder === root) {
			const at = domFromPos(root, p)!;
			place = wrapRun(tr, root, at);
		} else {
			top.after(el);
			tr.created(el);
			return afterAtom(tr, el);
		}
	}
	realise(place);
	const pt = place === holder ? domFromPos(root, p)! : { node: place, offset: place.childNodes.length };
	const second = splitAt(tr, place, pt);
	place.after(el);
	tr.created(el);
	if (isEmptyBlock(place)) place.remove();
	if (isEmptyBlock(second)) second.remove();
	return afterAtom(tr, el);
}

function afterAtom(tr: Tr, el: Element): Pos {
	const root = tr.root;
	const next = el.nextElementSibling;
	let p: Pos | null = next && !isAtom(next) && tag(next) !== 'table' ? firstCaretIn(root, next) : null;
	if (!p) {
		const line = typingLine(tr.doc);
		el.after(line);
		tr.touch(line);
		p = { block: pathOf(root, line), offset: 0 };
	}
	setCaret(tr, p);
	return p;
}
