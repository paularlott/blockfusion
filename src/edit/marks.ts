/**
 * Marks and stored marks (CORE-PLAN 2.6).
 *
 * The marks at a selection are read from the DOM through the inline model
 * (runs.ts: `marksAt`, `marksIn`), never from the browser's computed style or
 * `queryCommandState`, so a heading's weight is not "bold".
 *
 * Stored marks are formatting toggled at a caret, for the next text typed
 * there: marks to add and to remove relative to those at `at`. They are the
 * editor's (Editor.storedMarks); a transaction carries them (Tr.marks). The
 * editor clears them when the caret moves away from `at`, on undo and redo,
 * and at the end of any transaction that does not set them.
 *
 * Hooks for the other phases:
 * - `insertMarkedText(tr, text)`: typing or plain-text paste at a caret with
 *   the effective marks (the editor's insertText route with stored marks).
 * - `applyStoredMarks(tr, from, to, marks)`: text already inserted in one leaf
 *   made to carry exactly `marks` (P5's insertFragment for plain text).
 * - `carryMarks(tr, marks)`: after splitBlock, keep the effective marks from
 *   before the split for the new block's start (P5's insertParagraph).
 * - `materialiseMarks(tr)`: empty mark wrappers at the caret for an input
 *   method to compose into (P6's compositionstart).
 */
import type { Pos, Sel } from './position';
import type { Tr } from './transaction';
import { comparePos, elementAt, isCollapsed, pathOf, selRange } from './position';
import { charsAround, insertText, marksAt, marksIn, renderInto, runsLength, setMarks, toRuns, type Run } from './runs';
import { keepsWhitespace } from './schema';
import { leavesOf } from './blocks';

/** The formatting marks the toolbar toggles. */
export type MarkType = 'bold' | 'italic' | 'underline' | 'strike' | 'sub' | 'sup';

/**
 * A mark to apply. `style` marks are the `span[style]` properties the editor sets:
 * `font-family`, `font-size`, `color`, `background-color`, `text-transform`.
 */
export type Mark = { type: MarkType } | { type: 'style'; prop: string; value: string };

/** A mark to remove: a mark type, or every value of one style property. */
export type MarkSpec = MarkType | { style: string };

/** The style properties that are marks (carried by an attribute-only `span[style]`). */
export const STYLE_PROPS = ['font-family', 'font-size', 'color', 'background-color', 'text-transform'] as const;

export function sameMark(a: Mark, b: Mark): boolean {
	if (a.type !== b.type) return false;
	if (a.type === 'style' && b.type === 'style') return a.prop === b.prop && a.value === b.value;
	return true;
}

/**
 * Formatting to apply to the next text typed at a caret (toggled with a collapsed
 * selection): marks to add and to remove relative to those at `at`.
 */
export interface StoredMarks {
	col: string;
	at: Pos;
	add: Mark[];
	remove: MarkSpec[];
}

/* ------------------------------------------------------------ reading */

const specOf = (m: Mark): MarkSpec => (m.type === 'style' ? { style: m.prop } : m.type);
const sameSpec = (a: MarkSpec, b: MarkSpec) => (typeof a === 'string' || typeof b === 'string' ? a === b : a.style === b.style);
const covers = (spec: MarkSpec, m: Mark) => sameSpec(spec, specOf(m));

/** The text holder a position is in (a leaf, or a flow container's bare inline content), or null for a gap. */
export function holderAt(root: Element, pos: Pos): Element | null {
	return pos.gap ? null : elementAt(root, pos.block);
}

/** Marks at a caret, from the DOM (the run on the caret's `side`). */
export function marksAtPos(root: Element, pos: Pos): Mark[] {
	const el = holderAt(root, pos);
	return el ? marksAt(toRuns(el), pos.offset, pos.side ?? -1) : [];
}

/**
 * Keep a selection across inline edits: offsets in a holder don't change, but a path can
 * (marks wrapping a mixed holder's bare text, `<li>text<ul>…</ul></li>`, become element
 * children before its nested list). Returns the selection with paths read again.
 */
export function trackSel(root: Element, sel: Sel): () => Sel {
	const a = holderAt(root, sel.anchor);
	const f = holderAt(root, sel.focus);
	const again = (p: Pos, el: Element | null): Pos => (el && el.isConnected && (el === root || root.contains(el)) ? { ...p, block: pathOf(root, el) } : p);
	return () => ({ col: sel.col, anchor: again(sel.anchor, a), focus: again(sel.focus, f) });
}

/** Each text holder the selection touches with the offsets it covers there. */
export function spansOf(root: Element, sel: Sel): Array<{ el: Element; from: number; to: number; runs: Run[] }> {
	const { from, to } = selRange(sel);
	const a = holderAt(root, from);
	const b = holderAt(root, to);
	const out: Array<{ el: Element; from: number; to: number; runs: Run[] }> = [];
	for (const el of leavesOf(root, sel)) {
		const runs = toRuns(el);
		const f = el === a ? from.offset : 0;
		const t = el === b ? to.offset : runsLength(runs);
		if (f < t) out.push({ el, from: f, to: t, runs });
	}
	return out;
}

/** Marks on the whole selection (at the caret when collapsed), from the DOM. */
export function selMarks(root: Element, sel: Sel): Mark[] {
	if (isCollapsed(sel)) return marksAtPos(root, sel.focus);
	let acc: Mark[] | null = null;
	for (const s of spansOf(root, sel)) {
		const m = marksIn(s.runs, s.from, s.to);
		acc = acc ? acc.filter(x => m.some(y => sameMark(x, y))) : m;
	}
	return acc ?? marksAtPos(root, selRange(sel).from);
}

/** Two caret places are the same spot (the side, which differs with how a browser reports a point, aside). */
export function sameSpot(a: Pos, b: Pos): boolean {
	return comparePos({ ...a, side: -1 }, { ...b, side: -1 }) === 0 && !!a.gap === !!b.gap;
}

/** Stored marks that apply to this selection: a caret at their spot in their column. */
export function storedFor(sel: Sel | null, stored: StoredMarks | null): StoredMarks | null {
	if (!sel || !stored || stored.col !== sel.col || !isCollapsed(sel)) return null;
	return sameSpot(stored.at, sel.focus) ? stored : null;
}

/** Marks with stored ones applied: removals first, then additions (a style value replaces the property's). */
export function withStored(active: Mark[], stored: Pick<StoredMarks, 'add' | 'remove'> | null): Mark[] {
	if (!stored) return active;
	const out = active.filter(m => !stored.remove.some(s => covers(s, m)) && !stored.add.some(a => covers(specOf(a), m)));
	for (const a of stored.add) if (!out.some(m => sameMark(m, a))) out.push(a);
	return out;
}

/** The marks text typed at the selection would get: the DOM's, with the stored marks that apply. */
export function effectiveMarks(root: Element, sel: Sel, stored: StoredMarks | null): Mark[] {
	return withStored(selMarks(root, sel), storedFor(sel, stored));
}

/**
 * The stored marks that make `want` the effective marks at a caret (null when the DOM
 * there already gives exactly `want`).
 */
export function storedAt(root: Element, col: string, pos: Pos, want: Mark[]): StoredMarks | null {
	const active = marksAtPos(root, pos);
	const add = want.filter(w => !active.some(m => sameMark(m, w)));
	const remove: MarkSpec[] = [];
	for (const m of active) {
		const spec = specOf(m);
		if (want.some(w => covers(spec, w))) continue;
		if (!remove.some(s => sameSpec(s, spec))) remove.push(spec);
	}
	return add.length || remove.length ? { col, at: pos, add, remove } : null;
}

/** `marks` with `mark` turned on (sub and sup exclude each other; a style value replaces the property's). */
export function markOn(marks: Mark[], mark: Mark): Mark[] {
	const spec = specOf(mark);
	const other = mark.type === 'sub' ? 'sup' : mark.type === 'sup' ? 'sub' : null;
	return [...marks.filter(m => !covers(spec, m) && m.type !== other), mark];
}

/** `marks` without a mark type or style property. */
export function markOff(marks: Mark[], spec: MarkSpec): Mark[] {
	return marks.filter(m => !covers(spec, m));
}

export const hasMark = (marks: Mark[], type: MarkType) => marks.some(m => m.type === type);

/** The value of a style property among marks, or null. */
export function styleOf(marks: Mark[], prop: string): string | null {
	const m = marks.find(x => x.type === 'style' && x.prop === prop);
	return m && m.type === 'style' ? m.value : null;
}

/* ------------------------------------------------------ in a transaction */

export interface TextOptions {
	/** The marks the text gets (default: the effective marks at the caret, stored ones included). */
	marks?: Mark[];
	/**
	 * Text nodes holding an author's non-breaking space (legacy `authorSpaces`, until P6):
	 * never turned into an ordinary space.
	 */
	separate?: { has(node: Node): boolean };
}

const SPACE = /[ \u00a0\t\n]/;

/**
 * Spaces that would collapse are written as U+00A0: at the start or end of the leaf, after
 * another space, beside a line break, or before a space (browsers drop a collapsed space and
 * the caret with it). Anything else is an ordinary space. A U+00A0 at the end after a word
 * is saved as a space (trailingSpaces, until P6's provisional-space rule). Nothing changes
 * in `pre`.
 */
function visibleSpaces(text: string, prev: string | null, next: string | null): string {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		const before = i ? out[i - 1] : prev;
		const after = i < text.length - 1 ? text[i + 1] : next;
		out += c === ' ' && (before === null || SPACE.test(before) || after === null || after === ' ' || after === '\n') ? '\u00a0' : c;
	}
	return out;
}

/**
 * Insert text at the collapsed caret of the transaction with the effective marks (the
 * DOM's at the caret, with the transaction's stored marks), through the inline model, and
 * put the caret after it, inside the new text. The leaf is touched. The stored marks are
 * consumed (the transaction clears them unless the caller sets new ones).
 *
 * A browser's non-breaking space just before the caret, after a word, becomes an ordinary
 * space when a word now follows it (as tidyEdgeSpaces does for native typing).
 */
export function insertMarkedText(tr: Tr, text: string, opts: TextOptions = {}): boolean {
	const pos = tr.sel.focus;
	const el = holderAt(tr.root, pos);
	if (!el || !text) return false;
	const marks = opts.marks ?? effectiveMarks(tr.root, tr.sel, tr.marks);
	let runs = toRuns(el);
	const pre = keepsWhitespace(el, tr.root);
	const [prev, next] = charsAround(runs, pos.offset);
	const typed = pre ? text : visibleSpaces(text, prev, next);
	if (!pre && prev === '\u00a0' && !SPACE.test(typed[0])) runs = ordinaryBefore(runs, pos.offset, opts.separate);
	runs = insertText(runs, pos.offset, typed, pos.side ?? -1);
	runs = setMarks(runs, pos.offset, pos.offset + typed.length, marks);
	renderInto(el, runs);
	tr.touch(el);
	const caret: Pos = { block: pos.block.slice(), offset: pos.offset + typed.length, side: -1 };
	tr.setSel({ col: tr.col, anchor: caret, focus: caret });
	return true;
}

/** The U+00A0 just before `offset` as an ordinary space, when a non-space precedes it (and it isn't the author's). */
function ordinaryBefore(runs: Run[], offset: number, separate?: { has(node: Node): boolean }): Run[] {
	let at = 0;
	return runs.map(r => {
		const w = r.pass ? 0 : r.text !== undefined ? r.text.length : r.atom!.nodeType === 1 ? 1 : 0;
		const start = at;
		at += w;
		if (r.text === undefined || !(start < offset && offset <= start + w)) return r;
		const k = offset - start - 1;
		if (r.text[k] !== '\u00a0' || (r.src && separate?.has(r.src))) return r;
		const before = k > 0 ? r.text[k - 1] : null;
		if (before === null || SPACE.test(before)) return r;
		return { ...r, text: r.text.slice(0, k) + ' ' + r.text.slice(k + 1) };
	});
}

/**
 * Make [from, to) in one leaf carry exactly `marks` (text inserted without them, such as a
 * plain-text paste). The selection is left as it is (offsets don't change).
 */
export function applyStoredMarks(tr: Tr, from: Pos, to: Pos, marks: Mark[]): void {
	const el = holderAt(tr.root, from);
	if (!el || el !== holderAt(tr.root, to) || !(from.offset < to.offset)) return;
	renderInto(el, setMarks(toRuns(el), from.offset, to.offset, marks));
	tr.touch(el);
}

/**
 * After a block split: the marks that were effective before it (`marks`) stay effective
 * at the caret in the new block, as stored marks (none when the DOM there gives them).
 */
export function carryMarks(tr: Tr, marks: Mark[]): void {
	const caret = tr.sel.focus;
	tr.setMarks(storedAt(tr.root, tr.col, caret, marks));
}

/**
 * For an input method (compositionstart with stored marks): empty mark elements at the
 * caret, so the composed text lands inside them. Returns the innermost element made
 * (empty), for the caller to put the DOM caret in after the transaction; null when the
 * DOM at the caret already gives the effective marks. The wrappers are registered with
 * the transaction as materialised (normalise keeps them empty; N4 removes them later if
 * nothing was typed).
 */
export function materialiseMarks(tr: Tr): Element | null {
	const pos = tr.sel.focus;
	const el = holderAt(tr.root, pos);
	if (!el || !tr.marks) return null;
	const marks = effectiveMarks(tr.root, tr.sel, tr.marks);
	// A one-character stand-in to give the run a place, emptied once rendered
	const mark = '\ue000';
	let runs = insertText(toRuns(el), pos.offset, mark, pos.side ?? -1);
	runs = setMarks(runs, pos.offset, pos.offset + 1, marks);
	renderInto(el, runs);
	const w = el.ownerDocument.createTreeWalker(el, 4);
	let text: Text | null = null;
	for (let n = w.nextNode() as Text | null; n && !text; n = w.nextNode() as Text | null) if (n.data.includes(mark)) text = n;
	if (!text) return null;
	if (text.data === mark) {
		text.data = '';
		for (let p = text.parentElement; p && p !== el; p = p.parentElement) tr.materialise(p);
	} else {
		// The marks were the neighbour's after all: no wrappers, the caret goes where the stand-in was
		const i = text.data.indexOf(mark);
		text.deleteData(i, 1);
		tr.touch(el);
		return null;
	}
	tr.touch(el);
	return text.parentElement === el ? null : text.parentElement;
}
