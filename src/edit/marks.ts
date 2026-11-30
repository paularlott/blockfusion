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
 * How the phases meet here:
 * - Text is inserted by `insertText` (src/edit/dom.ts) on every path
 *   (typing with stored marks, typing over a range, a one-line plain paste);
 *   its `markHooks.plainText` is `plainTextMarks` below, which gives the
 *   inserted text the stored marks that apply at the insertion point.
 * - `splitBlock` keeps the effective marks for the new line with
 *   `effectiveMarks` before the split and `storedAt` after it.
 * - An input method composes as the browser types; the stored marks are applied
 *   to the composed text when the composition ends (src/edit/typing.ts).
 */
import type { Pos, Sel } from './position';
import type { Tr } from './transaction';
import { comparePos, elementAt, isCollapsed, pathOf, selRange } from './position';
import { marksAt, marksIn, renderInto, runsLength, setMarks, toRuns, type Run } from './runs';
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
 * `markHooks.plainText` (src/edit/dom.ts): plain text just inserted at [from, to) takes the
 * stored marks that applied at `from` (the inserted text already has the marks of where it
 * went). Nothing without stored marks there.
 */
export function plainTextMarks(tr: Tr, from: Pos, to: Pos): void {
	const stored = storedFor({ col: tr.col, anchor: from, focus: from }, tr.marks);
	const el = holderAt(tr.root, from);
	if (!stored || !el) return;
	applyStoredMarks(tr, from, to, withStored(marksIn(toRuns(el), from.offset, to.offset), stored));
}
