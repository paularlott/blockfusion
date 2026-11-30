/**
 * Dividers: a plain `<hr>` between blocks of a column's text. Inserting one
 * splits the paragraph at the caret like a block would, and leaves the caret
 * in a paragraph after it. A divider is selected by a click (it has no text to
 * put a caret in) and goes with Delete or Backspace, or by Backspace from the
 * start of the paragraph after it.
 */
import { flags } from '../edit/flags';
import { insertBlockAtom } from '../edit/dom';
import type { Editor } from '../editor';
import { isEmptyContent, typingLine } from '../ui/canvas';

/** Blocks that are split by a divider (anything else, a list or a table, gets it after). */
const SPLITTABLE = /^(P|H[1-6]|DIV)$/;

/** The child of `content` that holds a node, or null when the node is content itself. */
function topChild(content: HTMLElement, node: Node): Node | null {
	let n: Node | null = node;
	while (n && n.parentNode !== content) n = n.parentNode;
	return n;
}

function paragraphAfter(d: Document, like: Element | null, filled: DocumentFragment | null): HTMLElement {
	// A heading split in the middle goes on as a heading; one split at its end goes on as text
	const tag = filled && like && SPLITTABLE.test(like.tagName) ? like.tagName.toLowerCase() : 'p';
	const el = d.createElement(tag);
	if (filled) el.append(filled);
	// Nothing after the caret: a typing line, not saved until it's typed in
	if (isEmptyContent(el)) return typingLine(d);
	return el;
}

export function insertDivider(editor: Editor): boolean {
	if (flags.input) {
		const ok = editor.edit('Insert divider', (tr) => void insertBlockAtom(tr, tr.doc.createElement('hr')));
		if (ok) editor.announce('Divider inserted');
		return ok;
	}
	const done = editor.runText('Insert divider', (d, content) => {
		const sel = d.getSelection()!;
		if (!sel.isCollapsed) d.execCommand('delete');
		const range = sel.getRangeAt(0);
		const hr = d.createElement('hr');
		const top = topChild(content, range.startContainer);
		let next: HTMLElement;
		if (top && top.nodeType === 1 && SPLITTABLE.test((top as Element).tagName)) {
			const block = top as HTMLElement;
			const tail = d.createRange();
			tail.setStart(range.startContainer, range.startOffset);
			tail.setEnd(block, block.childNodes.length);
			const rest = tail.extractContents();
			next = paragraphAfter(d, block, rest);
			block.after(hr, next);
			// Nothing before the caret: the divider takes the empty block's place
			if (isEmptyContent(block)) block.remove();
		} else if (top) {
			next = paragraphAfter(d, null, null);
			top.parentNode!.insertBefore(hr, top.nextSibling);
			hr.after(next);
		} else {
			// Loose text straight in the column
			next = paragraphAfter(d, null, null);
			range.insertNode(hr);
			hr.after(next);
		}
		const caret = d.createRange();
		caret.setStart(next, 0);
		caret.collapse(true);
		sel.removeAllRanges();
		sel.addRange(caret);
	});
	if (done) editor.announce('Divider inserted');
	return done;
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
 * it with a paragraph (canvas.typingSpot).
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
