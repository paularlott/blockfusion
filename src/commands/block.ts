/**
 * Block operations on the canvas selection: block type, lists, indent,
 * quotes and alignment, and the toolbar state they show.
 *
 * Each is one transaction (`editor.edit`) running a transform of
 * src/edit/blocks.ts, the same in every browser, and the state is read from
 * the model's view of the selection (`blockStateOf`), never
 * `queryCommandState`.
 */
import type { Editor } from '../editor';
import { applyBlock, blockStateOf, leavesOf, type Align, type BlockOp, type BlockState, type ListKind } from '../edit/blocks';
import { findCol } from '../model/doc';

/**
 * Run a block transform on the selection as one undo step. Nothing is
 * recorded when it changes nothing (indenting a first list item, a block
 * type the leaves already have). Returns whether it changed the content.
 */
export function blockEdit(editor: Editor, label: string, op: BlockOp): boolean {
	let changed = false;
	editor.edit(label, (tr) => {
		const r = applyBlock(tr.root, tr.sel, op);
		if (!r.changed) return false;
		changed = true;
		for (const el of r.touched) tr.touch(el);
		tr.setSel(r.sel);
	});
	// A caret left where it was, in a block that was empty without its <br>
	// (an author's <p></p>, now given one): WebKit keeps the caret it had
	// before the line had height and types into a new paragraph before it,
	// unless the selection is set again (writeSel leaves an unchanged one)
	const ds = changed ? editor.canvas.doc.getSelection() : null;
	if (ds?.rangeCount && ds.isCollapsed && ds.anchorNode) ds.setBaseAndExtent(ds.anchorNode, ds.anchorOffset, ds.anchorNode, ds.anchorOffset);
	return changed;
}

const stateCache = new WeakMap<Editor, { key: string; html: string | undefined; state: BlockState | null }>();

/**
 * Block state at the selection, for the toolbar (plan oracle 8). One toolbar
 * update asks for it once per block command, so it is kept until the next
 * microtask while the selection and the column's content are the same.
 */
export function blockState(editor: Editor): BlockState | null {
	const sel = editor.canvas.currentSel();
	const root = sel && editor.canvas.content(sel.col);
	if (!sel || !root) return null;
	const key = JSON.stringify(sel);
	const html = findCol(editor.doc, sel.col)?.col.html;
	const hit = stateCache.get(editor);
	if (hit && hit.key === key && hit.html === html) return hit.state;
	const state = blockStateOf(root, sel);
	if (!hit) queueMicrotask(() => stateCache.delete(editor));
	stateCache.set(editor, { key, html, state });
	return state;
}

const LIST_LABEL: Record<ListKind, string> = { ul: 'Bulleted list', ol: 'Numbered list' };

/** Bulleted or numbered list on, off, or from the other kind (see toggleList in src/edit/blocks.ts). */
export function toggleList(editor: Editor, kind: ListKind, label = LIST_LABEL[kind]): boolean {
	const on = blockState(editor)?.list === kind;
	return blockEdit(editor, on ? `${label} off` : label, { type: 'toggleList', kind });
}

/** Whether the selection is in a list of this kind (toolbar state). */
export function listActive(editor: Editor, kind: ListKind): boolean {
	return blockState(editor)?.list === kind;
}

/** The alignment at the selection (toolbar state), or null when there is no text selection. */
export function currentAlign(editor: Editor): Align | null {
	return blockState(editor)?.align ?? null;
}

/**
 * Tab and Shift+Tab in a list item: Tab nests the item under the one before
 * it, Shift+Tab takes it out one level (a top-level item leaves the list, as
 * Google Docs and Word do). Tab in an item that can't nest (the first item)
 * does nothing and keeps focus in the text, so the next key isn't lost
 * elsewhere; Escape still leaves the text for the column's handle. True when
 * it handled the key.
 */
export function listTab(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return false;
	const target = e.target as HTMLElement;
	if (!target.hasAttribute?.('data-bf-content')) return false;
	const sel = editor.canvas.currentSel();
	const root = sel && editor.canvas.content(sel.col);
	if (!sel || !root || root !== target) return false;
	const leaves = leavesOf(root, sel);
	const items = leaves.map((l) => l.closest('li')).filter((li): li is HTMLLIElement => !!li && root.contains(li) && /^(UL|OL)$/.test(li.parentElement?.tagName ?? ''));
	if (!items.length || items.length !== leaves.length) return false;
	const first = items[0];
	e.preventDefault();
	if (!e.shiftKey && first.previousElementSibling?.tagName !== 'LI') {
		editor.announce('The first item can\'t move in');
		return true;
	}
	indent(editor, e.shiftKey ? -1 : 1);
	editor.announce(e.shiftKey ? 'Item moved out a level' : 'Item moved in a level');
	return true;
}

/**
 * Block commands the browser can send as input events (a context menu,
 * a keyboard shortcut of the platform): the editor's own, like the toolbar's.
 */
export function registerBlockInput(editor: Editor): () => void {
	const run = (fn: () => void) => (e: InputEvent) => {
		e.preventDefault();
		fn();
		return true;
	};
	const ALIGN_INPUT: Record<string, Align> = { formatJustifyLeft: 'left', formatJustifyCenter: 'center', formatJustifyRight: 'right', formatJustifyFull: 'justify' };
	const offs = Object.entries(ALIGN_INPUT).map(([type, value]) => editor.input.onBeforeInput([type], run(() => void align(editor, ALIGN_LABEL[value], value))));
	offs.push(
		editor.input.onBeforeInput(['formatIndent'], run(() => void indent(editor, 1))),
		editor.input.onBeforeInput(['formatOutdent'], run(() => void indent(editor, -1))),
		editor.input.onBeforeInput(['insertUnorderedList'], run(() => void toggleList(editor, 'ul'))),
		editor.input.onBeforeInput(['insertOrderedList'], run(() => void toggleList(editor, 'ol'))),
	);
	return () => offs.forEach((off) => off());
}

const ALIGN_LABEL: Record<Align, string> = { left: 'Align left', center: 'Align centre', right: 'Align right', justify: 'Justify' };

/**
 * Align the text blocks the selection touches: `text-align` on each
 * paragraph, heading, list item, quote line or cell, the same in every
 * browser. Left takes the alignment off, unless the block would still not be
 * left aligned (a centred header cell), when it is set.
 */
export function align(editor: Editor, label: string, value: Align): boolean {
	return blockEdit(editor, label, { type: 'align', value });
}

/** Indent or outdent: list items nest or come out a level; other blocks get a left margin in 40px steps. */
export function indent(editor: Editor, delta: 1 | -1): boolean {
	return blockEdit(editor, delta > 0 ? 'Increase indent' : 'Decrease indent', { type: delta > 0 ? 'indent' : 'outdent' });
}

/** Tag of the block holding the caret ('p', 'h2', 'pre', ...). */
export function currentBlock(editor: Editor): string | null {
	return blockState(editor)?.tag ?? null;
}

export function inBlockquote(editor: Editor): boolean {
	return !!blockState(editor)?.quote;
}

/** Make the text blocks of the selection paragraphs, headings or preformatted text. */
export function setBlock(editor: Editor, tag: string, label: string): boolean {
	return /^(p|h[1-6]|pre)$/.test(tag) ? blockEdit(editor, label, { type: 'setBlockType', tag: tag as 'p' }) : false;
}

/** Quote the blocks of the selection as they are, or take the quote off the lines it is in. */
export function toggleBlockquote(editor: Editor): boolean {
	return blockEdit(editor, inBlockquote(editor) ? 'Remove quote' : 'Quote', { type: 'toggleQuote' });
}
