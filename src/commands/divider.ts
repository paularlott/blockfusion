/**
 * Dividers: a plain `<hr>` between blocks of a column's text. Inserting one
 * splits the paragraph at the caret like a block would, and leaves the caret
 * in a paragraph after it. A divider is selected by a click (it has no text to
 * put a caret in) and goes with Delete or Backspace, or by Backspace from the
 * start of the paragraph after it.
 */
import { insertBlockAtom } from '../edit/dom';
import type { Editor } from '../editor';
import { typingLine } from '../ui/canvas';

/** The child of `content` that holds a node, or null when the node is content itself. */
function topChild(content: HTMLElement, node: Node): Node | null {
	let n: Node | null = node;
	while (n && n.parentNode !== content) n = n.parentNode;
	return n;
}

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

/** A click: a divider clicked becomes the selection; anything else clears it. */
export function dividerClick(editor: Editor, target: HTMLElement): void {
	if (target.tagName === 'HR' && editor.canvas.colOf(target)) {
		const d = editor.canvas.doc;
		const r = d.createRange();
		r.selectNode(target);
		const sel = d.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		editor.canvas.saveSelection();
		mark(editor, target);
		editor.announce('Divider selected. Press Delete to remove it.');
	}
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
 * Enter on a selected divider goes on to the text after it (a typing line when
 * there is none), as it does from a selected embed. Typing over one replaces
 * it (src/edit/structural.ts).
 */
function dividerEnter(editor: Editor, e: KeyboardEvent): boolean {
	const hr = selectedDivider(editor);
	if (!hr) return false;
	e.preventDefault();
	const d = editor.canvas.doc;
	let next = hr.nextElementSibling;
	if (!next || next.matches('hr, table, [data-bf-embed], iframe')) {
		next = typingLine(d);
		hr.after(next);
	}
	const r = d.createRange();
	r.selectNodeContents(next);
	r.collapse(true);
	const sel = d.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(r);
	editor.canvas.saveSelection();
	mark(editor, null);
	return true;
}

/**
 * Delete or Backspace on a selected divider, Backspace at the start of the
 * paragraph after one and Delete at the end of the paragraph before one.
 * True when the key was used.
 */
export function dividerKey(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) return dividerEnter(editor, e);
	if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
	const canvas = editor.canvas;
	const sel = canvas.doc?.getSelection();
	if (!sel?.rangeCount || !canvas.selectionCol) return false;
	let hr = selectedDivider(editor);
	if (!hr && sel.isCollapsed) {
		const r = sel.getRangeAt(0);
		const content = canvas.content(canvas.selectionCol);
		const top = content && topChild(content, r.startContainer);
		if (top && top.nodeType === 1) {
			const block = top as Element;
			const edge = canvas.doc.createRange();
			if (e.key === 'Backspace') {
				edge.setStart(block, 0);
				edge.setEnd(r.startContainer, r.startOffset);
			} else {
				edge.setStart(r.startContainer, r.startOffset);
				edge.setEnd(block, block.childNodes.length);
			}
			const empty = !edge.toString() && !edge.cloneContents().querySelector('img, video, audio, iframe, svg, table, hr');
			const near = e.key === 'Backspace' ? block.previousElementSibling : block.nextElementSibling;
			if (empty && near?.tagName === 'HR') hr = near as HTMLHRElement;
		}
	}
	if (!hr) return false;
	e.preventDefault();
	const target = hr;
	editor.runText('Delete divider', (d, content) => {
		if (!content.contains(target)) return;
		// The caret goes to the end of the block before, else the start of the one after
		const before = target.previousElementSibling;
		const after = target.nextElementSibling;
		target.remove();
		const r = d.createRange();
		if (before && before.tagName !== 'HR') r.selectNodeContents(before), r.collapse(false);
		else if (after) r.selectNodeContents(after), r.collapse(true);
		else r.setStart(content, 0), r.collapse(true);
		const s = d.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
	});
	editor.announce('Divider deleted');
	return true;
}
