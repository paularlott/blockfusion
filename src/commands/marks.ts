/**
 * Inline formatting on the editor's own inline model (CORE-PLAN 2.6, 2.7;
 * phase P3, flag `marks`): bold, italic, underline, strikethrough,
 * subscript, superscript, fonts, sizes, colours, clearing them, and the
 * stored marks a caret toggle leaves for the next text typed. No
 * execCommand: ranges go through src/edit/runs.ts in a transaction, a caret
 * toggle only changes the stored marks.
 *
 * The toolbar's state comes from `currentMarks` (the DOM's marks at the
 * selection with the stored marks applied), never from queryCommandState.
 */
import type { Editor } from '../editor';
import { authorSpaces } from './normalise-legacy';
import {
	effectiveMarks,
	hasMark,
	insertMarkedText,
	markOff,
	markOn,
	materialiseMarks,
	selMarks,
	spansOf,
	trackSel,
	storedAt,
	storedFor,
	styleOf,
	type Mark,
	type MarkType,
} from '../edit/marks';
import { addMark, clearMarks, removeMark, renderInto, setStyle, type Run } from '../edit/runs';
import { isBackward, isCollapsed, resolveSel, selRange, type Sel } from '../edit/position';
import type { Tr } from '../edit/transaction';

/** The mark each inline command toggles (the legacy command names). */
export const MARK_OF: Record<string, MarkType> = {
	bold: 'bold',
	italic: 'italic',
	underline: 'underline',
	strikeThrough: 'strike',
	subscript: 'sub',
	superscript: 'sup',
};

/** The current selection resolved in its column, or null (announced when `say`). */
function current(editor: Editor, say = false): { root: HTMLElement; sel: Sel } | null {
	const raw = editor.canvas.currentSel();
	const root = raw && editor.canvas.content(raw.col);
	if (!raw || !root) {
		if (say) editor.announce('Place the cursor in a text column first');
		return null;
	}
	return { root, sel: resolveSel(root, raw) };
}

const cache = new WeakMap<Editor, { key: string; stored: unknown; marks: Mark[] }>();

/** Forget the cached marks (the DOM changed). */
export function marksChanged(editor: Editor): void {
	cache.delete(editor);
}

/**
 * The marks at the selection: the DOM's (a caret's side, or what the whole
 * range has) with the stored marks that apply. Cached until the end of the
 * current task, so the toolbar's buttons read it once.
 */
export function currentMarks(editor: Editor): Mark[] {
	const c = current(editor);
	if (!c) return [];
	const key = JSON.stringify(c.sel);
	const hit = cache.get(editor);
	if (hit && hit.key === key && hit.stored === editor.storedMarks) return hit.marks;
	const marks = effectiveMarks(c.root, c.sel, editor.storedMarks);
	cache.set(editor, { key, stored: editor.storedMarks, marks });
	queueMicrotask(() => cache.delete(editor));
	return marks;
}

/** A range selection with its ends hugging the text: the start binds to what follows, the end to what precedes. */
function hug(sel: Sel): Sel {
	if (isCollapsed(sel)) return sel;
	const { from, to } = selRange(sel);
	const f = { ...from, side: 1 as const };
	// (an end at a leaf's start stays as it is: it binds to that leaf, not the one before)
	const t = to.offset > 0 ? { ...to, side: -1 as const } : to;
	return isBackward(sel) ? { col: sel.col, anchor: t, focus: f } : { col: sel.col, anchor: f, focus: t };
}

/** Apply `op` to every text holder the selection covers, as one transaction. */
function overRange(editor: Editor, label: string, op: (runs: Run[], from: number, to: number) => Run[]): boolean {
	return editor.edit(label, (tr) => {
		const spans = spansOf(tr.root, tr.sel);
		if (!spans.length) return false;
		const sel = trackSel(tr.root, tr.sel);
		for (const s of spans) {
			renderInto(s.el, op(s.runs, s.from, s.to));
			tr.touch(s.el);
		}
		tr.setSel(hug(sel()));
	});
}

/** At a caret: make `want` the marks for what is typed next (stored marks), and give focus back to the canvas. */
function storeAtCaret(editor: Editor, root: HTMLElement, sel: Sel, want: Mark[], message: string): boolean {
	editor.storedMarks = storedAt(root, sel.col, sel.focus, want);
	marksChanged(editor);
	editor.canvas.restoreSelection();
	editor.toolbar.update();
	editor.announce(message);
	return true;
}

/**
 * Bold, italic, underline, strikethrough, subscript and superscript. Over a
 * range: on, or off when the whole range has it. At a caret: on or off for
 * the text typed next (no change to the document, no undo step).
 */
export function toggleMark(editor: Editor, label: string, type: MarkType): boolean {
	const c = current(editor, true);
	if (!c) return false;
	if (isCollapsed(c.sel)) {
		const eff = effectiveMarks(c.root, c.sel, editor.storedMarks);
		const on = !hasMark(eff, type);
		return storeAtCaret(editor, c.root, c.sel, on ? markOn(eff, { type }) : markOff(eff, type), `${label} ${on ? 'on' : 'off'}`);
	}
	const on = !hasMark(selMarks(c.root, c.sel), type);
	return overRange(editor, label, (runs, f, t) => (on ? addMark(runs, f, t, { type }) : removeMark(runs, f, t, type)));
}

/** Font, size, colour, highlight or letter case: set (or with null, take off) a style property. */
export function applyStyle(editor: Editor, label: string, prop: string, value: string | null): boolean {
	const c = current(editor, true);
	if (!c) return false;
	if (isCollapsed(c.sel)) {
		const eff = effectiveMarks(c.root, c.sel, editor.storedMarks);
		return storeAtCaret(editor, c.root, c.sel, value === null ? markOff(eff, { style: prop }) : markOn(eff, { type: 'style', prop, value }), label);
	}
	return overRange(editor, label, (runs, f, t) => setStyle(runs, f, t, prop, value));
}

/** Clear formatting: every mark off (links, code and classed spans stay). At a caret: for the text typed next. */
export function clearMarksCmd(editor: Editor): boolean {
	const c = current(editor, true);
	if (!c) return false;
	if (isCollapsed(c.sel)) return storeAtCaret(editor, c.root, c.sel, [], 'Clear formatting');
	return overRange(editor, 'Clear formatting', (runs, f, t) => clearMarks(runs, f, t));
}

/** A style property's value in the current marks, or null. */
export function currentStyleMark(editor: Editor, prop: string): string | null {
	return styleOf(currentMarks(editor), prop);
}

/* ---------------------------------------------------------- typing */

/** The stored marks' text route: the marks to type with when stored marks apply at the live caret, else null (and stale ones cleared). */
function storedTyping(editor: Editor): { marks: Mark[] } | null {
	if (!editor.storedMarks) return null;
	const c = current(editor);
	const stored = c && storedFor(c.sel, editor.storedMarks);
	if (!c || !stored) {
		editor.storedMarks = null;
		return null;
	}
	return { marks: effectiveMarks(c.root, c.sel, stored) };
}

/** Insert text at the caret with these marks, as typing (the typing run's undo step). */
function typeText(editor: Editor, label: string, text: string, marks: Mark[], merge: boolean): boolean {
	return editor.edit(label, (tr: Tr) => (insertMarkedText(tr, text, { marks, separate: authorSpaces }) ? undefined : false), {
		merge: merge ? 'typing' : undefined,
		inserting: true,
	});
}

/**
 * beforeinput insertText with stored marks at the caret: the editor inserts
 * the text with the effective marks. Otherwise (no stored marks, or the caret
 * moved) the browser types as usual.
 */
export function typeWithStoredMarks(editor: Editor, e: InputEvent): boolean {
	if (editor.locked || e.isComposing || e.defaultPrevented || !e.data) return false;
	const t = storedTyping(editor);
	if (!t) return false;
	e.preventDefault();
	typeText(editor, 'Typing', e.data, t.marks, true);
	return true;
}

/** Plain text of one line pasted at a caret with stored marks: it takes the effective marks (CORE-PLAN 2.6). */
export function pasteWithStoredMarks(editor: Editor, text: string): boolean {
	const t = storedTyping(editor);
	if (!t || !text) return false;
	return typeText(editor, 'Paste', text.replace(/[\t\r]+/g, ' '), t.marks, false);
}

/** The zero-width space holding the caret in materialised marks while an input method composes. */
const holders = new WeakMap<Editor, Text>();

/**
 * compositionend: the zero-width space that held the caret in materialised
 * marks goes (the caret kept). Returns the column it was in, for the editor
 * to commit again, or null when there was none.
 */
export function endComposition(editor: Editor): string | null {
	const t = holders.get(editor);
	holders.delete(editor);
	if (!t?.isConnected) return null;
	const i = t.data.indexOf('\u200b');
	if (i < 0) return null;
	const sel = editor.canvas.doc.getSelection();
	const at = sel?.focusNode === t ? sel.focusOffset : -1;
	t.deleteData(i, 1);
	if (at >= 0) sel!.collapse(t, at > i ? at - 1 : at);
	const parent = t.parentElement;
	// Nothing was composed: the empty marks go too
	if (!t.data && parent) {
		let el: Element = parent;
		while (el.parentElement && !el.textContent && el.parentElement.childNodes.length === 1 && !el.parentElement.hasAttribute('data-bf-content') && /^(strong|em|s|sub|sup|span|b|i|u)$/.test(el.parentElement.localName)) el = el.parentElement;
		if (!el.textContent && /^(strong|em|s|sub|sup|span|b|i|u)$/.test(el.localName)) el.remove();
	}
	return editor.canvas.colOf(parent ?? t);
}

/**
 * compositionstart with stored marks: empty mark elements at the caret, the
 * caret in the innermost, so the input method's text lands inside them.
 */
export function materialiseForComposition(editor: Editor): void {
	if (!editor.storedMarks || !storedTyping(editor)) return;
	let wrap: Element | null = null;
	editor.edit('Typing', (tr) => void (wrap = materialiseMarks(tr)), { merge: 'typing', keepMarks: false });
	const w = wrap as Element | null;
	if (!w?.isConnected) return;
	// A caret can't sit in an empty element (browsers move it out, Chrome even into the text
	// before it): a zero-width space holds it there until the composition ends (endComposition)
	const t = w.ownerDocument.createTextNode('\u200b');
	w.append(t);
	holders.set(editor, t);
	editor.canvas.doc.getSelection()?.collapse(t, 1);
}

/** The browser's formatting input types and the commands that do them. */
const FORMAT_INPUT: Record<string, string> = {
	formatBold: 'bold',
	formatItalic: 'italic',
	formatUnderline: 'underline',
	formatStrikeThrough: 'strike',
	formatSuperscript: 'superscript',
	formatSubscript: 'subscript',
	formatRemove: 'clear',
};

/**
 * The InputRouter's mark routes (flag `marks`): typing with stored marks, the
 * browser's format* input types as the editor's commands, and the ones that
 * come without a usable value cancelled (CORE-PLAN 2.10).
 */
export function installMarkInput(editor: Editor): void {
	editor.input.onBeforeInput(['insertText'], (e) => typeWithStoredMarks(editor, e), 'marks');
	editor.input.onBeforeInput(
		Object.keys(FORMAT_INPUT),
		(e) => {
			e.preventDefault();
			if (!editor.locked) editor.exec(FORMAT_INPUT[e.inputType]);
			return true;
		},
		'marks',
	);
	editor.input.onBeforeInput(['formatFontColor', 'formatBackColor', 'formatFontName', 'insertLink'], (e) => (e.preventDefault(), true), 'marks');
}

/**
 * Stored marks that no longer apply (the caret moved away from where they
 * were set, or into another column) are dropped. Called on selectionchange.
 */
export function dropStaleMarks(editor: Editor): void {
	if (!editor.storedMarks) return;
	const c = current(editor);
	if (c && !storedFor(c.sel, editor.storedMarks)) {
		editor.storedMarks = null;
		marksChanged(editor);
	}
}

/** The marks text typed now would get, for keeping them across a native Enter (null without stored marks). */
export function marksToCarry(editor: Editor): Mark[] | null {
	const t = storedTyping(editor);
	return t ? t.marks : null;
}

/** After a native Enter: the marks typed text had before it stay on for the new line. */
export function carryStoredMarks(editor: Editor, marks: Mark[]): void {
	const c = current(editor);
	if (!c || !isCollapsed(c.sel)) return;
	editor.storedMarks = storedAt(c.root, c.sel.col, c.sel.focus, marks);
	marksChanged(editor);
}
