/**
 * Dividers: a plain `<hr>` between blocks of a column's text. Inserting one
 * splits the paragraph at the caret like a block would, and leaves the caret
 * in a paragraph after it. A divider is selected by a click, by an arrow key
 * from the text beside it, or by Backspace (Delete) from the start (end) of
 * the block after (before) it; once selected, Delete or Backspace removes it.
 */
import { deleteRange, insertBlockAtom } from '../edit/dom';
import { firstCaretIn } from '../edit/position';
import { NO_TEXT, edgeCaret, edgeSpot } from '../edit/nav';
import type { Editor } from '../editor';
import { unitBeside } from '../ui/embedbar';

/** Insert a divider at the caret: the block split around it, the caret in the line after it (CORE-PLAN insertBlockAtom). */
export function insertDivider(editor: Editor): boolean {
	const ok = editor.edit('Insert divider', (tr) => void insertBlockAtom(tr, tr.doc.createElement('hr')));
	if (ok) editor.announce('Divider inserted');
	return ok;
}

/* ------------------------------------------------------------ selecting and deleting */

/** The divider that is the whole selection, if any. */
function selectedDivider(editor: Editor): HTMLHRElement | null {
	const r = editor.canvas.doc?.getSelection()?.rangeCount ? editor.canvas.doc.getSelection()!.getRangeAt(0) : null;
	if (!r || r.collapsed || r.startContainer !== r.endContainer || r.endOffset - r.startOffset !== 1) return null;
	const n = r.startContainer.childNodes[r.startOffset];
	return n && (n as Element).tagName === 'HR' && editor.canvas.colOf(n) ? (n as HTMLHRElement) : null;
}

function mark(editor: Editor, hr: HTMLElement | null): void {
	for (const el of Array.from(editor.canvas.doc.querySelectorAll('hr.bf-selected'))) {
		if (el === hr) continue;
		el.classList.remove('bf-selected');
		if (!el.getAttribute('class')) el.removeAttribute('class');
	}
	hr?.classList.add('bf-selected');
}

/** Select a divider as a node (a click, or an arrow key from the text beside it). */
function selectDivider(editor: Editor, hr: HTMLElement): void {
	const d = editor.canvas.doc;
	const r = d.createRange();
	r.selectNode(hr);
	const sel = d.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(r);
	editor.canvas.saveSelection();
	mark(editor, hr);
	editor.announce('Divider selected. Press Delete to remove it.');
}

/** A click: a divider clicked becomes the selection; anything else clears it. */
export function dividerClick(editor: Editor, target: HTMLElement): void {
	if (target.tagName === 'HR' && editor.canvas.colOf(target)) selectDivider(editor, target);
}

/** A divider the selection holds as a node (after a structural edit selected it) shows as selected. */
export function markDivider(editor: Editor): void {
	const hr = selectedDivider(editor);
	if (hr || editor.canvas.doc?.querySelector('hr.bf-selected')) mark(editor, hr);
	if (hr) editor.announce('Divider selected. Press Delete to remove it.');
}

/** The selection moved: the mark follows it. */
export function dividerSelectionChanged(editor: Editor): void {
	if (editor.canvas.doc?.querySelector('hr.bf-selected')) mark(editor, selectedDivider(editor));
}

/**
 * Leave a selected divider (Enter, the arrow keys): the caret goes to the
 * start of the text after it (the end of the text before it); past a divider
 * that ends the column, into a typing line; next to another block with no
 * text (a divider, an embed) or the column's start, between the two, where
 * typing makes a line (nothing changes until then).
 */
function leaveDivider(editor: Editor, hr: HTMLElement, after: boolean, arrow = false): void {
	const d = editor.canvas.doc;
	const sib = after ? hr.nextElementSibling : hr.previousElementSibling;
	// An arrow key from one divider to the next selects that one (no stop between them)
	if (arrow && sib?.tagName === 'HR') return selectDivider(editor, sib as HTMLElement);
	const parent = hr.parentElement!;
	let r = sib && (!sib.matches(NO_TEXT) || sib.matches('table')) ? edgeSpot(sib, after) : null;
	if (!r && after && !sib && parent.hasAttribute('data-bf-content')) r = edgeCaret(parent, false);
	if (!r) {
		r = d.createRange();
		r.setStart(parent, Array.prototype.indexOf.call(parent.childNodes, hr) + (after ? 1 : 0));
	}
	r.collapse(true);
	const sel = d.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(r);
	editor.canvas.saveSelection();
	mark(editor, null);
}

/**
 * Keys on and beside a divider (CORE-PLAN 2.9, 2.10). A selected divider:
 * Delete or Backspace removes it, Enter and the arrow keys go to the text
 * after (before) it. Beside one, ArrowRight at the end of the block before it
 * and ArrowLeft at the start of the block after it select it, so the arrows
 * pass it in two steps in every browser. (Backspace and Delete beside one
 * select it first too: joinBackward and joinForward in src/edit/dom.ts.)
 * True when the key was used.
 */
export function dividerKey(editor: Editor, e: KeyboardEvent): boolean {
	if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
	const hr = selectedDivider(editor);
	const arrow = /^Arrow(Left|Right|Up|Down)$/.test(e.key);
	if (hr) {
		if (e.key === 'Enter' || (arrow && !e.shiftKey)) {
			e.preventDefault();
			leaveDivider(editor, hr, e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown', arrow);
			return true;
		}
		if ((e.key === 'Backspace' || e.key === 'Delete') && !e.shiftKey) {
			e.preventDefault();
			removeDivider(editor, hr);
			return true;
		}
		return false;
	}
	if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return false;
	const s = editor.canvas.doc?.getSelection();
	if (e.shiftKey) return extendOver(editor, e, e.key === 'ArrowLeft');
	const near = s?.rangeCount && s.isCollapsed && editor.canvas.selectionCol ? unitBeside(s.getRangeAt(0), e.key === 'ArrowLeft', 'hr') : null;
	if (!near) return false;
	e.preventDefault();
	selectDivider(editor, near);
	return true;
}

/**
 * Shift+ArrowRight (Left) beside a divider: the selection takes in the
 * divider as one step, then goes on into the text past it, the same in
 * every browser (Firefox would take a letter more).
 */
function extendOver(editor: Editor, e: KeyboardEvent, back: boolean): boolean {
	const s = editor.canvas.doc.getSelection();
	const f = s?.focusNode;
	if (!s || !f || !editor.canvas.selectionCol) return false;
	const at = editor.canvas.doc.createRange();
	at.setStart(f, s.focusOffset);
	let to: [Node, number] | null = null;
	const near = unitBeside(at, back, 'hr');
	const i = s.focusOffset;
	const gone = f.nodeType === 1 ? (f.childNodes[back ? i : i - 1] as Element | undefined) : undefined;
	if (near) to = [near.parentNode!, Array.prototype.indexOf.call(near.parentNode!.childNodes, near) + (back ? 0 : 1)];
	else if (gone?.tagName === 'HR') {
		// Just past a divider: on into the text beyond it
		const sib = back ? gone.previousElementSibling : gone.nextElementSibling;
		const r = sib && !sib.matches(NO_TEXT) ? edgeSpot(sib, !back) : null;
		if (r) to = [r.startContainer, r.startOffset];
	}
	if (!to) return false;
	e.preventDefault();
	s.extend(to[0], to[1]);
	editor.canvas.saveSelection();
	return true;
}

/**
 * Delete a selected divider: the caret goes to the end of the text before it
 * (deleteRange), or into an empty paragraph right after it (the line
 * Backspace selected it from).
 */
function removeDivider(editor: Editor, hr: HTMLElement): void {
	const next = hr.nextElementSibling;
	const ok = editor.edit('Delete divider', (tr) => {
		deleteRange(tr);
		const p = next && next.isConnected && !next.textContent && next.matches('p') && !next.querySelector('img, svg, iframe') && firstCaretIn(tr.root, next);
		if (p) tr.setSel({ col: tr.col, anchor: p, focus: p });
	});
	if (ok) editor.announce('Divider deleted');
}
