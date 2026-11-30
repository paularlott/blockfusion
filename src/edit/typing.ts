/**
 * Typing, input methods and spaces (CORE-PLAN 2.10 and N7).
 *
 * - **The native fast path** (`nativeTextOk`, `nativeDeleteOk`): the browser
 *   types or deletes by itself only inside one text node, away from white
 *   space (browsers rebalance the spaces next to an edit, turning an author's
 *   no-break space into an ordinary one, or making one of their own), with no
 *   stored marks. Everything else is the editor's:
 *   `insertText` and `deleteRange` in a transaction, the same in every browser.
 * - **Provisional spaces** (N7): a space the editor writes as U+00A0 so that it
 *   shows (at a line's start or end, beside another space) is provisional. It
 *   becomes an ordinary space once it is between words, and it is saved as one
 *   when it ends its block after a word (the live DOM keeps the U+00A0 so the
 *   caret shows after it). No other U+00A0 is ever changed: an author's, from the
 *   special-character picker or loaded with the content, is kept as it is,
 *   after undo too (nothing has to remember it).
 * - **Composition** (`compositionStart` / `compositionEnd`): an input method
 *   owns the text while it composes. Nothing normalises, writes the selection
 *   or records history until it ends; then the column is normalised and
 *   recorded as one step (merged with the typing around it). Stored marks are
 *   applied to the composed text when the composition ends (no placeholder
 *   characters while it runs, so nothing invisible can be saved).
 * - **Non-cancelable structural input** (Android keyboards): the blocks the
 *   edit touches are copied at `beforeinput`; at `input` they are put back and
 *   the editor makes the edit itself.
 */
import type { Editor } from '../editor';
import { PENDING_COL } from '../ui/canvas';
import { marksChanged } from '../commands/marks';
import { textToHtml, textToTable } from '../paste/clean';
import { markNewTables, styleNewTables } from '../commands/table';
import { atHolderEdge, charAfter, charBefore, deleteRange, holderOf, iconBeside, insertFragment, insertionPoint, insertLineBreak, insertText, joinBackward, joinForward, spaceHooks, splitBlock, wholeInline, atLinkTail } from './dom';
import { applyStoredMarks, effectiveMarks, storedFor, type Mark, type StoredMarks } from './marks';
import { domFromPos, elementAt, isCollapsed, posFromDom, readSel, resolveSel, selRange, writeSel, type DomPoint, type Pos, type Sel } from './position';
import { isAtom, isBlockRole, keepsWhitespace, leafBlockOf } from './schema';
import { savedSel, type Tr } from './transaction';
import type { NormaliseCtx } from './normalise';

const NBSP = ' ';
const isText = (n: Node | null | undefined): n is Text => !!n && n.nodeType === 3;
/** White space a browser rebalances: spaces, no-break spaces, tabs, newlines (zero-width characters with them). */
const WS = /[\s ​-‍﻿]/;
const isWs = (c: string) => c !== '' && WS.test(c);
/** Text with no-break spaces read as spaces (a browser writes either for a typed space). */
const sp = (t: string | null) => (t ?? '').replace(/\u00a0/g, ' ');

/* ------------------------------------------------------------------ */
/* Per-editor state                                                    */
/* ------------------------------------------------------------------ */

interface Composing {
	col: string;
	/** The selection before the composition (as saved), for its undo step. */
	before: Sel | null;
	/** With stored marks: where the composed text starts, the marks it takes, and the stored marks (put back on a cancel). */
	from: Pos | null;
	marks: Mark[] | null;
	stored: StoredMarks | null;
	/**
	 * Where the browser would compose somewhere typing wouldn't (beside an
	 * icon, before a space that doesn't show): the holder as it was and the
	 * selection, to put back at compositionend and type the text as the editor.
	 */
	replay: { sel: Sel; holder: Element; copy: Node; k: number; force: boolean } | null;
}

interface Snapshot {
	type: string;
	col: string;
	sel: Sel;
	/** The target range, as positions (getTargetRanges at beforeinput). */
	target: { from: Pos; to: Pos } | null;
	data: string;
	/** Child nodes [from, to) of the column root, copied, and how many children it had. */
	from: number;
	to: number;
	count: number;
	nodes: Node[];
}

interface State {
	/**
	 * The provisional space: a live range over the one U+00A0 character (it
	 * follows native typing), and its position when last seen (for when an
	 * inline re-render replaced its text node).
	 */
	provisional: { col: string; range: Range; pos: Pos | null } | null;
	composing: Composing | null;
	snapshot: Snapshot | null;
}

const states = new WeakMap<Editor, State>();

function state(editor: Editor): State {
	let s = states.get(editor);
	if (!s) states.set(editor, (s = { provisional: null, composing: null, snapshot: null }));
	return s;
}

/** Whether an input method is composing in the canvas (nothing may change the DOM or the selection). */
export function isComposing(editor: Editor): boolean {
	return !!states.get(editor)?.composing;
}

/* ------------------------------------------------------------------ */
/* Provisional spaces (N7)                                             */
/* ------------------------------------------------------------------ */

/** A provisional space insertText wrote in the transaction being run (spaceHooks.typed). */
let typedNow: { tr: Tr; at: Pos } | null = null;

/** The text point of the character at a position (the start of the unit `pos.offset`), when it is in a text node. */
function charPoint(root: Element, pos: Pos): { node: Text; offset: number } | null {
	const d = domFromPos(root, { ...pos, side: 1 });
	if (d && isText(d.node) && d.offset < d.node.length) return { node: d.node, offset: d.offset };
	if (d && isText(d.node) && d.offset === d.node.length) {
		// (the end of one text node: the character starts the next one)
		const w = root.ownerDocument.createTreeWalker(root, 4);
		w.currentNode = d.node;
		for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (n.length) return { node: n, offset: 0 };
	}
	return null;
}

/** The provisional space of a column as a DOM point, when it is still there. */
export function provisionalPoint(editor: Editor, col: string): DomPoint | null {
	const p = states.get(editor)?.provisional;
	if (!p || p.col !== col) return null;
	const root = editor.canvas.content(col);
	if (!root) return null;
	const r = p.range;
	const node = r.startContainer;
	if (!r.collapsed && node === r.endContainer && isText(node) && r.endOffset === r.startOffset + 1 && node.data[r.startOffset] === NBSP && root.contains(node)) return { node, offset: r.startOffset };
	// Its text node was replaced (marks re-rendered the line): where it was, if it is still a no-break space there
	const at = p.pos && charPoint(root, p.pos);
	return at && at.node.data[at.offset] === NBSP ? at : null;
}

function setProvisional(editor: Editor, col: string, node: Text, index: number): void {
	const r = node.ownerDocument.createRange();
	r.setStart(node, index);
	r.setEnd(node, index + 1);
	const root = editor.canvas.content(col);
	state(editor).provisional = { col, range: r, pos: root ? posFromDom(root, node, index) : null };
}

/** The leaf (or bare-text holder) a text node is in, or the column root. */
function holderFor(root: Element, node: Node): Element {
	return leafBlockOf(node, root) ?? root;
}

/** Whether a provisional space ends its block after a word: then it is saved, and sealed, as an ordinary space. */
function endsBlock(root: Element, pt: DomPoint): boolean {
	const text = pt.node as Text;
	if (keepsWhitespace(text, root)) return false;
	const holder = holderFor(root, text);
	const before = pt.offset > 0 ? text.data[pt.offset - 1] : charBefore(holder, pt);
	return !isWs(before) && before !== '' && before !== '\n' && charAfter(holder, { node: text, offset: pt.offset + 1 }) === '';
}

/** A provisional space given up (another one replaces it): an ordinary space if that is how it is saved. */
function seal(editor: Editor, col: string): void {
	const pt = provisionalPoint(editor, col);
	const root = editor.canvas.content(col);
	if (pt && root && endsBlock(root, pt)) (pt.node as Text).replaceData(pt.offset, 1, ' ');
	state(editor).provisional = null;
}

/**
 * The normaliser's space context for a transaction or a native edit in a
 * column. `done` runs after normalising: it keeps the provisional space up to
 * date and takes on the one this transaction typed (sealing the one before).
 */
export function spaceCtx(editor: Editor, col: string, tr?: Tr): { ctx: Partial<NormaliseCtx>; done(): void } {
	const s = state(editor);
	const typed = typedNow && typedNow.tr === tr ? typedNow : null;
	if (tr && typedNow?.tr === tr) typedNow = null;
	const old = provisionalPoint(editor, col);
	if (s.provisional && s.provisional.col === col && !old) s.provisional = null;
	let point: DomPoint | null = old;
	const root = editor.canvas.content(col)!;
	const at = typed && charPoint(root, typed.at);
	if (typed) {
		if (old && at && old.node === at.node && old.offset + 1 === at.offset) {
			// A second space typed straight after it: "word&nbsp;&nbsp;" reads as "word &nbsp;"
			const before = old.offset > 0 ? (old.node as Text).data[old.offset - 1] : charBefore(holderFor(root, old.node), old);
			if (before && !isWs(before) && before !== '\n') (old.node as Text).replaceData(old.offset, 1, ' ');
			s.provisional = null;
		} else if (s.provisional) seal(editor, s.provisional.col);
		point = at && at.node.data[at.offset] === NBSP ? at : null;
	}
	return {
		ctx: { provisionalSpace: point },
		done() {
			if (point && isText(point.node) && point.node.isConnected && point.node.data[point.offset] === NBSP) setProvisional(editor, col, point.node, point.offset);
			else if (point || typed) s.provisional = null;
		},
	};
}

/**
 * Serialise a column with its provisional space in the form it is saved in:
 * an ordinary space when it ends its block after a word (the live DOM keeps the
 * U+00A0 there until another space replaces it, so the caret shows after it).
 */
export function savedForm<T>(editor: Editor, col: string, fn: () => T): T {
	if (isComposing(editor)) return fn();
	const pt = provisionalPoint(editor, col);
	const root = editor.canvas.content(col);
	if (!pt || !root || !endsBlock(root, pt)) return fn();
	const text = pt.node as Text;
	swapChar(text, pt.offset, ' ');
	try {
		return fn();
	} finally {
		swapChar(text, pt.offset, NBSP);
	}
}

/**
 * Replace one character keeping every live range and the selection where
 * they were relative to it (replaceData would pull a point just after it to
 * before it): insert the new one before it, then remove the old one.
 */
function swapChar(text: Text, i: number, ch: string): void {
	text.insertData(i, ch);
	text.deleteData(i + 1, 1);
}

/**
 * After an editor delete: a space left where it would collapse (the end of
 * its line, beside another space, the start of the line) is written as a
 * provisional U+00A0 so the author still sees it.
 */
export function keepSpaceVisible(tr: Tr): void {
	if (!isCollapsed(tr.sel)) return;
	const p = tr.sel.focus;
	const holder = holderOf(tr.root, p);
	const pt = holder && domFromPos(tr.root, p);
	if (!holder || !pt || !isText(pt.node) || keepsWhitespace(pt.node, tr.root)) return;
	const t = pt.node;
	const collapses = (c: string) => c === '' || c === '\n' || isWs(c);
	// The space before the caret
	if (pt.offset > 0 && t.data[pt.offset - 1] === ' ') {
		const i = pt.offset - 1;
		const before = i > 0 ? t.data[i - 1] : charBefore(holder, { node: t, offset: i });
		const after = pt.offset < t.length ? t.data[pt.offset] : charAfter(holder, pt);
		if (collapses(before) || collapses(after)) {
			t.replaceData(i, 1, NBSP);
			typedNow = { tr, at: { block: p.block, offset: p.offset - 1 } };
			tr.touch(holder);
		}
		return;
	}
	// The space after it, at the start of a line
	if (pt.offset < t.length && t.data[pt.offset] === ' ') {
		const before = pt.offset > 0 ? t.data[pt.offset - 1] : charBefore(holder, pt);
		if (before === '' || before === '\n' || isWs(before)) {
			t.replaceData(pt.offset, 1, NBSP);
			typedNow = { tr, at: p };
			tr.touch(holder);
		}
	}
}

/* ------------------------------------------------------------------ */
/* The fast-path predicate                                             */
/* ------------------------------------------------------------------ */

/** The characters either side of [start, end) in a text node, across inline boundaries within its holder. */
function around(root: Element, t: Text, start: number, end: number): { before: string; after: string; holder: Element } {
	const holder = holderFor(root, t);
	const before = start > 0 ? t.data[start - 1] : charBefore(holder, { node: t, offset: start });
	const after = end < t.length ? t.data[end] : charAfter(holder, { node: t, offset: end });
	return { before, after, holder };
}

/** Up to `n` characters before a text point within its holder ('\n' for a line break or an atom, which ends the search). */
function charsBefore(holder: Element, node: Text, offset: number, n: number): string {
	let out = node.data.slice(Math.max(0, offset - n), offset);
	if (out.length >= n) return out;
	const w = holder.ownerDocument.createTreeWalker(holder, 5 /* elements and text */);
	w.currentNode = node;
	for (let c = w.previousNode(); c && out.length < n; c = w.previousNode()) {
		if (isText(c)) out = c.data.slice(Math.max(0, c.length - (n - out.length))) + out;
		else if (isAtom(c) || isBlockRole(c as Element)) return ('\n' + out).slice(-n);
	}
	return out;
}

/**
 * Whether the browser may type `data` at the live selection itself
 * (CORE-PLAN 2.10 `nativeOk`, for insertText): the selection is in one text
 * node of `root` (or a caret in an empty block), the text has no white space,
 * no stored marks wait, and no white space
 * the browser would rebalance is next to it (a no-break space either side, or
 * an ordinary space before the caret that does not show).
 */
export function nativeTextOk(root: Element, doc: Document, data: string, opts: { storedMarks?: boolean } = {}): boolean {
	if (!data || WS.test(data) || opts.storedMarks) return false;
	const s = doc.getSelection();
	if (!s?.rangeCount) return false;
	const a = s.anchorNode;
	const f = s.focusNode;
	if (!a || !f || !root.contains(a)) return false;
	if (a !== f) return false;
	if (isText(a)) {
		const start = Math.min(s.anchorOffset, s.focusOffset);
		const end = Math.max(s.anchorOffset, s.focusOffset);
		const { before, after, holder } = around(root, a, start, end);
		if (holder === root) return false;
		if (before === NBSP || after === NBSP) return false;
		if (WS.test(a.data.slice(start, end))) return false;
		if (isWs(before)) {
			// An ordinary space before the caret shows only between two words
			const two = charsBefore(holder, a, start, 2);
			const prev = two.length === 2 ? two[0] : '';
			if (prev === '' || prev === '\n' || isWs(prev) || after === '' || after === '\n' || isWs(after)) return false;
		}
		// A space after the caret at the start of a line does not show: the browser would drop it as it types
		if (isWs(after) && (before === '' || before === '\n')) return false;
		return true;
	}
	// A caret in an empty block (its placeholder <br> the browser replaces)
	if (!s.isCollapsed || a.nodeType !== 1) return false;
	const holder = leafBlockOf(a, root) ?? (a as Element);
	if (holder === root || !root.contains(holder)) return false;
	// An author's empty block with no placeholder (<p></p>): some browsers type into a new line instead
	if (!holder.firstChild) return false;
	return !(holder.textContent ?? '') && !holder.querySelector('img, svg, iframe, video, audio, object, embed, input, button, select, textarea, hr, table, [contenteditable="false"]');
}

/**
 * Whether the browser may delete [start, end) of a text node itself: what goes
 * and the characters either side of it hold no white space (the browser would
 * rebalance it), and it is not the whole of the text of its block.
 */
export function nativeDeleteOk(root: Element, t: Text, start: number, end: number): boolean {
	if (end <= start || WS.test(t.data.slice(start, end))) return false;
	const { before, after, holder } = around(root, t, start, end);
	if (holder === root || isWs(before) || isWs(after)) return false;
	// Emptying a block: the editor's (its placeholder, and the browser's own <br> or <div>)
	return !(before === '' && after === '');
}

/* ------------------------------------------------------------------ */
/* Input handlers                                                      */
/* ------------------------------------------------------------------ */

/** The column an input event is in, unless the editor must leave it alone. */
function colFor(editor: Editor, e: Event): { col: string; root: HTMLElement } | null {
	if (editor.locked || e.defaultPrevented) return null;
	const col = editor.canvas.colOf(e.target as Node);
	if (!col || col === PENDING_COL) return null;
	const root = editor.canvas.content(col);
	return root ? { col, root } : null;
}

/** Plain text typed at the caret by the editor (a range or a selected atom replaced first). */
function editorType(editor: Editor, text: string, label = 'Typing', merge = true): boolean {
	return editor.edit(label, (tr) => void insertText(tr, text), { merge: merge ? 'typing' : undefined, inserting: true });
}

/** insertText: native on the fast path, else the editor's. */
function onInsertText(editor: Editor, e: InputEvent): boolean {
	const t = colFor(editor, e);
	if (!t || e.isComposing || isComposing(editor)) return false;
	const data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
	if (!data) return false;
	const live = readSel(editor.canvas.doc);
	const whole = !!live && live.col === t.col && !isCollapsed(live) && wholeInline(t.root, resolveSel(t.root, live));
	if (!whole && !atLinkTail(editor.canvas.doc) && nativeTextOk(t.root, editor.canvas.doc, data, { storedMarks: !!editor.storedMarks })) return false;
	if (!e.cancelable) return snapshotFor(editor, e, t.col, t.root);
	e.preventDefault();
	editorType(editor, data);
	return true;
}

/** Spellcheck and autocorrect replacements: the editor replaces the target range. */
function onReplacement(editor: Editor, e: InputEvent): boolean {
	const t = colFor(editor, e);
	if (!t || e.isComposing || isComposing(editor)) return false;
	const text = e.dataTransfer?.getData('text/plain') ?? e.data ?? '';
	const range = e.getTargetRanges?.()[0];
	const from = range && posFromDom(t.root, range.startContainer, range.startOffset);
	const to = range && posFromDom(t.root, range.endContainer, range.endOffset);
	const live = readSel(editor.canvas.doc);
	if (!(from && to) && (!live || isCollapsed(live))) return false;
	if (!e.cancelable) return snapshotFor(editor, e, t.col, t.root);
	e.preventDefault();
	editor.edit('Typing', (tr) => {
		if (from && to) tr.setSel({ col: t.col, anchor: from, focus: to });
		insertText(tr, text);
	});
	return true;
}

/** The structural input types the editor makes again after a non-cancelable event (Android). */
const STRUCTURAL = [
	'insertParagraph',
	'insertLineBreak',
	'deleteContentBackward',
	'deleteContentForward',
	'deleteWordBackward',
	'deleteWordForward',
	'deleteSoftLineBackward',
	'deleteSoftLineForward',
	'deleteHardLineBackward',
	'deleteHardLineForward',
	'deleteEntireSoftLine',
	'deleteContent',
];

/** Register the typing handlers. */
export function installTypingInput(editor: Editor): void {
	spaceHooks.typed = (tr, at) => {
		typedNow = { tr, at };
	};
	const input = editor.input;
	input.onBeforeInput(['insertText'], (e) => onInsertText(editor, e));
	input.onBeforeInput(['insertReplacementText'], (e) => onReplacement(editor, e));
	// Android keyboards: the event can't be cancelled, so the browser's edit is undone at input and made again
	input.onBeforeInput(
		STRUCTURAL,
		(e) => {
			if (e.cancelable || e.isComposing || isComposing(editor)) return false;
			const t = colFor(editor, e);
			return !!t && snapshotFor(editor, e, t.col, t.root);
		},
	);
	input.onInput([...STRUCTURAL, 'insertText', 'insertReplacementText'], (e) => replay(editor, e));
}

/* ------------------------------------------------------------------ */
/* Non-cancelable structural input                                     */
/* ------------------------------------------------------------------ */

/** The column root's child index holding a node. */
function topIndex(root: Element, n: Node): number {
	let c: Node | null = n;
	while (c && c.parentNode !== root) c = c.parentNode;
	return c ? Array.prototype.indexOf.call(root.childNodes, c) : -1;
}

/**
 * beforeinput that can't be cancelled: copy the top-level blocks the edit can
 * touch (the selection's and the target range's, one either side for a join),
 * with the selection and target range as positions. Returns true (handled:
 * the input handler makes the edit).
 */
function snapshotFor(editor: Editor, e: InputEvent, col: string, root: HTMLElement): boolean {
	const live = readSel(editor.canvas.doc);
	if (!live || live.col !== col) return false;
	const range = e.getTargetRanges?.()[0];
	const from = range && posFromDom(root, range.startContainer, range.startOffset);
	const to = range && posFromDom(root, range.endContainer, range.endOffset);
	const s = editor.canvas.doc.getSelection()!;
	const nodes = [s.anchorNode, s.focusNode, range?.startContainer, range?.endContainer].filter((n): n is Node => !!n && root.contains(n));
	const idx = nodes.map((n) => (n === root ? 0 : topIndex(root, n))).filter((i) => i >= 0);
	const count = root.childNodes.length;
	const a = Math.max(0, Math.min(...idx, count) - 1);
	const b = Math.min(count, Math.max(...idx, 0) + 2);
	state(editor).snapshot = {
		type: e.inputType,
		col,
		sel: resolveSel(root, live),
		target: from && to ? { from, to } : null,
		data: e.data ?? e.dataTransfer?.getData('text/plain') ?? '',
		from: a,
		to: b,
		count,
		nodes: Array.from(root.childNodes).slice(a, b).map((n) => n.cloneNode(true)),
	};
	return true;
}

/** input after a non-cancelable beforeinput: put the copied blocks back and make the edit as the editor. */
function replay(editor: Editor, e: InputEvent): boolean {
	const st = states.get(editor);
	const snap = st?.snapshot;
	if (!snap || snap.type !== e.inputType) return false;
	st!.snapshot = null;
	const root = editor.canvas.content(snap.col);
	if (!root) return false;
	editor.locked++;
	try {
		const kids = Array.from(root.childNodes);
		const end = kids.length - (snap.count - snap.to);
		const ref = kids[end] ?? null;
		for (const n of kids.slice(snap.from, Math.max(snap.from, end))) n.remove();
		for (const n of snap.nodes) root.insertBefore(n, ref);
		writeSel(editor.canvas.doc, snap.sel);
	} finally {
		editor.locked--;
	}
	const type = snap.type;
	const target = snap.target;
	const withTarget = (tr: Tr) => {
		if (target) tr.setSel({ col: snap.col, anchor: target.from, focus: target.to });
	};
	if (type === 'insertParagraph') editor.edit('New line', (tr) => void splitBlock(tr), { inserting: isCollapsed(snap.sel) && !!snap.sel.focus.gap });
	else if (type === 'insertLineBreak') editor.edit('Line break', (tr) => void insertLineBreak(tr));
	else if (type === 'insertText' || type === 'insertReplacementText') {
		editor.edit(
			'Typing',
			(tr) => {
				if (type === 'insertReplacementText') withTarget(tr);
				insertText(tr, snap.data);
			},
			{ merge: type === 'insertText' ? 'typing' : undefined, inserting: true },
		);
	} else {
		const back = /Backward$/.test(type);
		editor.edit('Delete text', (tr) => {
			const { root: r, sel } = tr;
			if (!target || (isCollapsed({ anchor: target.from, focus: target.to }) && isCollapsed(sel))) {
				if (!isCollapsed(sel)) return void (deleteRange(tr), keepSpaceVisible(tr));
				const p = sel.focus;
				if (p.gap) return false;
				if (back && atHolderEdge(r, p, false)) return joinBackward(tr) === 'none' ? false : undefined;
				if (!back && atHolderEdge(r, p, true)) return joinForward(tr) === 'none' ? false : undefined;
				deleteRange(tr, back ? { block: p.block, offset: p.offset - 1 } : p, back ? p : { block: p.block, offset: p.offset + 1 });
				return void keepSpaceVisible(tr);
			}
			// A collapsed caret at a block edge with the target range reaching into the next block: a join
			const p = sel.focus;
			if (isCollapsed(sel) && !p.gap && back && atHolderEdge(r, p, false) && elementAt(r, target.from.block) !== holderOf(r, p)) return joinBackward(tr) === 'none' ? false : undefined;
			if (isCollapsed(sel) && !p.gap && !back && atHolderEdge(r, p, true) && elementAt(r, target.to.block) !== holderOf(r, p)) return joinForward(tr) === 'none' ? false : undefined;
			deleteRange(tr, target.from, target.to);
			keepSpaceVisible(tr);
		});
	}
	return true;
}

/* ------------------------------------------------------------------ */
/* Composition                                                         */
/* ------------------------------------------------------------------ */

/**
 * A caret the browser would compose at differently from where typing goes:
 * not in a text node (beside an icon or an image, where the browsers move
 * it), or before a space that doesn't show (the start of a line, another
 * space before it), which the browser would drop.
 */
function composeUnsafe(root: Element, doc: Document): boolean {
	const s = doc.getSelection();
	const a = s?.anchorNode;
	if (!a || !root.contains(a)) return false;
	if (!isText(a)) {
		const holder = leafBlockOf(a, root);
		// (an empty block: the browser composes into it as typing does)
		return !!holder && !!holder.textContent;
	}
	const { before, after } = around(root, a, s!.anchorOffset, s!.anchorOffset);
	// (beside a no-break space the browsers turn it into a space as they compose)
	return before === NBSP || after === NBSP || (isWs(after) && (before === '' || before === '\n' || isWs(before)));
}

/**
 * compositionstart: the input method owns the text until compositionend.
 * Keep the selection before it (for the undo step) and, with stored marks
 * at the caret, the marks the composed text is to take. A selection across
 * blocks or inline elements is deleted first by the editor.
 */
export function compositionStart(editor: Editor, e: Event): void {
	const col = editor.canvas.colOf(e.target as Node);
	const root = col && editor.canvas.content(col);
	if (!col || !root || editor.locked) return;
	// A second compositionstart with no end between (Chrome starts again after a caret it moved, past a
	// trailing <br>): still the one composition, with the selection and the copy from its start
	if (states.get(editor)?.composing?.col === col) return;
	let live = editor.canvas.selIn(col);
	const s = editor.canvas.doc.getSelection();
	// Over the whole text of a link or a mark: composed in it, as typing does (put back and typed at the end)
	const whole = col !== PENDING_COL && !!live && !isCollapsed(live) && wholeInline(root, resolveSel(root, live));
	// Over a range the browser would join blocks or split inline elements by itself, or a selected divider
	// or embed: the editor deletes it first (an atom becomes a line to compose in), as typing does
	if (col !== PENDING_COL && live && !whole && !isCollapsed(live) && !(s && isText(s.anchorNode) && s.anchorNode === s.focusNode)) {
		editor.edit('Typing', (tr) => void insertionPoint(tr), { merge: 'typing', keepMarks: true });
		live = editor.canvas.selIn(col);
	}
	// A caret between blocks (beside a table): a typing line to compose in, as for typing
	if (col !== PENDING_COL && live && isCollapsed(live) && resolveSel(root, live).focus.gap) {
		editor.edit('Typing', () => {}, { merge: 'typing', inserting: true, keepMarks: true });
		live = editor.canvas.selIn(col);
	}
	const c: Composing = { col, before: live && savedSel(root, live), from: null, marks: null, stored: null, replay: null };
	// (Chrome moves a caret after an icon to before it as composing starts: the caret as last recorded)
	const kept = editor.canvas.sel;
	const icon = kept?.col === col && isCollapsed(kept) && !kept.focus.gap && !!(iconBeside(root, kept.focus, true) || iconBeside(root, kept.focus, false));
	if (icon) live = kept;
	if (live && col !== PENDING_COL && (whole || isCollapsed(live))) {
		const sel = resolveSel(root, live);
		const holder = holderOf(root, sel.focus);
		const pt = holder && holder !== root && domFromPos(root, sel.focus);
		if (holder && pt) {
			const r = root.ownerDocument.createRange();
			r.setStart(holder, 0);
			r.setEnd(pt.node, pt.offset);
			c.replay = { sel, holder, copy: holder.cloneNode(true), k: r.toString().length, force: whole || icon || composeUnsafe(root, editor.canvas.doc) };
		}
	}
	if (live && col !== PENDING_COL && editor.storedMarks) {
		const sel = resolveSel(root, live);
		const stored = storedFor(sel, editor.storedMarks);
		if (stored) {
			c.from = selRange(sel).from;
			c.marks = effectiveMarks(root, sel, stored);
			c.stored = stored;
		}
	}
	state(editor).composing = c;
}

/**
 * compositionend: normalise what was composed and record it as one step
 * (`commit`, the editor's native-route commit), then give the composed text
 * the stored marks it was composed with, in the same step. Returns false
 * when there was no composition in a column.
 */
export function compositionEnd(editor: Editor, e: Event, commit: (col: string, was: Sel | null, touch: Node[]) => void): boolean {
	const st = states.get(editor);
	const c = st?.composing;
	if (!st || !c) return false;
	st.composing = null;
	const root = editor.canvas.content(c.col);
	if (!root) return true;
	const r = c.replay;
	const data = (e as CompositionEvent).data ?? '';
	const was = r?.copy.textContent ?? '';
	// Composed where typing wouldn't have put it, or white space composed (a newline, a space to keep visible)
	// as a plain insert at the caret: the holder put back, and the text typed by the editor
	if (r && r.holder.isConnected && (r.force || (WS.test(data) && sp(r.holder.textContent) === sp(was.slice(0, r.k) + data + was.slice(r.k))))) {
		// Composed where typing wouldn't have put it: the holder put back, and the text typed by the editor
		editor.locked++;
		try {
			r.holder.replaceWith(r.copy);
			writeSel(editor.canvas.doc, r.sel);
		} finally {
			editor.locked--;
		}
		if (data) editor.edit('Typing', (tr) => void insertText(tr, data), { merge: 'typing', inserting: true });
		return true;
	}
	const live = editor.canvas.selIn(c.col);
	const at = live ? resolveSel(root, live) : null;
	const touch = [at && holderOf(root, at.focus), c.from && holderOf(root, c.from), c.before && !c.before.focus.gap ? elementAt(root, c.before.focus.block) : null].filter((n): n is Element => !!n);
	commit(c.col, c.before, touch);
	if (!c.marks || !c.from || c.col === PENDING_COL) return true;
	const now = editor.canvas.selIn(c.col);
	const to = now && resolveSel(root, now).focus;
	const from = c.from;
	if (!to || to.gap || to.block.join() !== from.block.join() || to.offset <= from.offset) {
		// Nothing composed (cancelled): the stored marks still wait at the caret
		if (to && to.block.join() === from.block.join() && to.offset === from.offset) {
			editor.storedMarks = c.stored;
			marksChanged(editor);
			editor.toolbar.update();
		}
		return true;
	}
	const marks = c.marks;
	editor.edit(
		'Typing',
		(tr) => {
			applyStoredMarks(tr, from, to, marks);
			// The caret stays at the end of the composed text, inside its marks for what follows
			tr.setSel({ col: c.col, anchor: { ...to, side: -1 }, focus: { ...to, side: -1 } });
		},
		{ merge: 'typing' },
	);
	return true;
}

/* ------------------------------------------------------------------ */
/* Inserts for plugins                                                 */
/* ------------------------------------------------------------------ */

function parse(doc: Document, html: string): DocumentFragment {
	const t = doc.createElement('template');
	t.innerHTML = html;
	return t.content;
}

/**
 * Plain text at the caret as one undo step (replacing a selection): one line
 * as typed text (spaces kept visible, stored marks applied), several as a
 * plain-text paste makes them (paragraphs at blank lines, line breaks
 * within them, or a table of tab-separated rows).
 */
export function insertPlainText(editor: Editor, text: string, label: string): boolean {
	const one = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
	if (!one) return false;
	if (!/\n/.test(one)) return editor.edit(label, (tr) => void insertText(tr, one), { inserting: true });
	return editor.edit(
		label,
		(tr) => {
			insertFragment(tr, parse(tr.doc, markNewTables(textToTable(one) ?? textToHtml(one))), { plain: true });
			styleNewTables(tr.root, editor.converter);
		},
		{ inserting: true },
	);
}

/** Content (HTML or a fragment of the canvas document) in place of the selection, as one undo step. */
export function insertContentAt(editor: Editor, content: string | DocumentFragment, label: string): boolean {
	return editor.edit(label, (tr) => void insertFragment(tr, typeof content === 'string' ? parse(tr.doc, content) : content), { inserting: true });
}
