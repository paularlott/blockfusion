/**
 * Structural input (CORE-PLAN 2.10): Enter, line
 * breaks, deletes at block edges and over ranges, cut, paste and drop are
 * made by the editor (src/edit/dom.ts) instead of the browser. Typing inside
 * a text node, composition and caret movement stay native.
 *
 * `installStructuralInput` registers the InputRouter handlers; the clipboard
 * and drag events call `cutSelection`, `pasteTransfer` and `dropFromCanvas`.
 */
import { markDivider } from '../commands/divider';
import { providerOf } from '../commands/embed';
import { embedProviders } from '../plugins/embeds';
import type { Editor } from '../editor';
import { CELLS_END_MARK, CELLS_START_MARK, OWN_COPY_MARK, cleanPasteResult, ownCopyFragment, textToHtml, textToTable } from '../paste/clean';
import { markNewTables, styleNewTables } from '../commands/table';
import { PENDING_COL, dropTypingLines, stripUiAttrs } from '../ui/canvas';
import { deleteInline, deleteRange, holderOf, iconBeside, isIcon, itemBefore, insertFragment, insertLineBreak, insertText, joinBackward, joinForward, splitBlock, atHolderEdge } from './dom';
import { comparePos, domFromPos, isCollapsed, isNodeSel, posFromDom, resolveSel, readSel, selRange, type Pos, type Sel } from './position';
import { isAtom, isBlockRole, isRoot, keepsWhitespace, LIST_TAGS, roleOf, TABLE_PART_TAGS } from './schema';
import type { EditOptions, Tr } from './transaction';
import { isComposing, keepSpaceVisible, nativeDeleteOk } from './typing';

const isText = (n: Node | null | undefined): n is Text => !!n && n.nodeType === 3;

/** The column and selection a structural input event applies to, or null to leave it alone. */
function target(editor: Editor, e: Event): { col: string; root: HTMLElement; sel: Sel } | null {
	if (editor.locked || e.defaultPrevented || (e as InputEvent).isComposing || isComposing(editor) || !(e as InputEvent).cancelable) return null;
	const col = editor.canvas.colOf(e.target as Node);
	if (!col || col === PENDING_COL) return null;
	const root = editor.canvas.content(col);
	const live = readSel(editor.canvas.doc);
	if (!root || !live || live.col !== col) return null;
	return { col, root, sel: resolveSel(root, live) };
}

/** Both ends of a live selection in one text node. */
function inOneText(doc: Document): boolean {
	const s = doc.getSelection();
	return !!s?.rangeCount && isText(s.anchorNode) && s.anchorNode === s.focusNode;
}

/** Run a transaction for an input event the editor handles itself. */
function run(editor: Editor, e: Event, label: string, fn: (tr: Tr) => void | false, opts: EditOptions = {}): true {
	e.preventDefault();
	editor.edit(label, fn, opts);
	after(editor);
	return true;
}

/** After a structural edit: a divider left selected as a node shows as selected. */
function after(editor: Editor): void {
	markDivider(editor);
}

/** Register the structural input handlers. */
export function installStructuralInput(editor: Editor): void {
	const input = editor.input;

	input.onBeforeInput(
		['insertParagraph'],
		(e) => {
			const t = target(editor, e);
			if (!t) return false;
			// A caret between blocks: the typing line made there is the new line
			if (isCollapsed(t.sel) && t.sel.focus.gap) return run(editor, e, 'New line', () => {}, { inserting: true });
			// A caret in an item that holds only a nested list, before it: a new item before that one
			const item = itemBeforeList(editor.canvas.doc);
			if (item) return run(editor, e, 'New line', (tr) => void itemBefore(tr, item));
			return run(editor, e, 'New line', (tr) => void splitBlock(tr));
		},
	);

	input.onBeforeInput(
		['insertLineBreak'],
		(e) => {
			const t = target(editor, e);
			if (!t) return false;
			return run(editor, e, 'Line break', (tr) => void insertLineBreak(tr));
		},
	);

	input.onBeforeInput(
		[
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
		],
		(e) => onDelete(editor, e),
	);

	// Cut and drop are handled on their own events (cut, drop); what the browser would still do is cancelled
	input.onBeforeInput(
		['deleteByCut', 'deleteByDrag', 'insertFromDrop', 'insertTranspose'],
		(e) => {
			if (!editor.canvas.colOf(e.target as Node) || editor.canvas.colOf(e.target as Node) === PENDING_COL) return false;
			if (e.cancelable) e.preventDefault();
			return true;
		},
	);

	// Paste comes as a paste event (onCanvasPaste); a paste that still gets here is plain text
	input.onBeforeInput(
		['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromYank'],
		(e) => {
			const t = target(editor, e);
			if (!t) return false;
			const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
			e.preventDefault();
			if (text) editor.edit('Paste', (tr) => pasteTextIn(tr, editor, text));
			return true;
		},
	);

	// Typing over a selected divider or embed, a range across inline elements or blocks, or at a caret between blocks
	input.onBeforeInput(
		['insertText', 'insertReplacementText'],
		(e) => {
			const t = target(editor, e);
			if (!t) return false;
			const node = isNodeSel(t.root, t.sel);
			const gap = isCollapsed(t.sel) && t.sel.focus.gap;
			const cross = !isCollapsed(t.sel) && !inOneText(editor.canvas.doc);
			if (!node && !gap && !cross) return false;
			const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
			return run(editor, e, 'Typing', (tr) => void insertText(tr, text), { merge: 'typing' });
		},
	);
}

/** The list item a live caret is in, before its nested list with no text before it (`<li>|<ul>…</ul></li>`). */
function itemBeforeList(doc: Document): Element | null {
	const s = doc.getSelection();
	const li = s?.isCollapsed ? s.anchorNode : null;
	if (!li || li.nodeType !== 1 || (li as Element).localName !== 'li') return null;
	for (let i = 0; i < li.childNodes.length; i++) {
		const n = li.childNodes[i];
		if (isText(n) && !n.data.trim()) continue;
		return n.nodeType === 1 && /^(ul|ol)$/.test((n as Element).localName) && s!.anchorOffset <= i ? (li as Element) : null;
	}
	return null;
}

/** Delete keys: native inside one text node, the editor's at block edges and over ranges. */
function onDelete(editor: Editor, e: InputEvent): boolean {
	const t = target(editor, e);
	if (!t) return false;
	const { root, sel } = t;
	const type = e.inputType;
	const back = /Backward$/.test(type);
	if (type === 'deleteContent' || isNodeSel(root, sel) || !isCollapsed(sel)) {
		// A range inside one text node: the browser's (away from white space it would rebalance)
		if (!isNodeSel(root, sel) && !isCollapsed(sel) && inOneText(editor.canvas.doc) && type !== 'deleteContent') {
			const s = editor.canvas.doc.getSelection()!;
			if (nativeDeleteOk(root, s.anchorNode as Text, Math.min(s.anchorOffset, s.focusOffset), Math.max(s.anchorOffset, s.focusOffset))) return false;
		}
		return run(editor, e, 'Delete text', (tr) => void (deleteRange(tr), keepSpaceVisible(tr)));
	}
	const p = sel.focus;
	if (p.gap) return run(editor, e, 'Delete text', () => false);
	// At the edge of a block: a join
	if (back && atHolderEdge(root, p, false)) return run(editor, e, 'Delete text', (tr) => (joinBackward(tr) === 'none' ? false : undefined));
	if (!back && atHolderEdge(root, p, true)) return run(editor, e, 'Delete text', (tr) => (joinForward(tr) === 'none' ? false : undefined));
	// An icon beside the caret (an empty element with a class) goes as one unit, in every browser
	// (a word delete too: the icon is its own word)
	if (/^delete(Content|Word)(Back|For)ward$/.test(type)) {
		const icon = iconBeside(root, p, back);
		if (icon) return run(editor, e, 'Delete text', (tr) => void (deleteInline(tr, icon), keepSpaceVisible(tr)));
	}
	// A word delete with an icon on that side in the block: the editor's word, up to the icon at most
	// (the engines' own word ranges skip over an icon or stop short of it)
	if (/^deleteWord/.test(type)) {
		const w = wordToIcon(root, p, back);
		if (w) return run(editor, e, 'Delete text', (tr) => void (deleteRange(tr, w[0], w[1]), keepSpaceVisible(tr)));
	}
	// Inside a block: native when what goes is in one text node
	const tr0 = e.getTargetRanges?.()[0];
	if (tr0) {
		if (tr0.startContainer === tr0.endContainer && isText(tr0.startContainer) && nativeDeleteOk(root, tr0.startContainer, tr0.startOffset, tr0.endOffset)) return false;
		let from = posFromDom(root, tr0.startContainer, tr0.startOffset);
		let to = posFromDom(root, tr0.endContainer, tr0.endOffset);
		if (!from || !to) return false;
		// A word delete stops at an icon (the engines differ)
		if (/^deleteWord/.test(type)) {
			const a = from;
			const b = to;
			const at = (n: Element, d: number) => posFromDom(root, n.parentNode!, Array.prototype.indexOf.call(n.parentNode!.childNodes, n) + d);
			const icons = Array.from(holderOf(root, p)?.querySelectorAll('*') ?? []).filter((n) => {
				const q = isIcon(n) && at(n, 0);
				return !!q && comparePos(a, q) <= 0 && comparePos(q, b) < 0;
			});
			const stop = back ? icons[icons.length - 1] : icons[0];
			const q = stop && at(stop, back ? 1 : 0);
			if (q) back ? (from = q) : (to = q);
		}
		// Clamped to the block the caret is in
		if (!sameHolder(from, p)) from = { block: p.block, offset: 0 };
		if (!sameHolder(to, p)) to = { block: p.block, offset: Number.MAX_SAFE_INTEGER };
		const f = from;
		const g = to;
		return run(editor, e, 'Delete text', (tr) => void (deleteRange(tr, f, g), keepSpaceVisible(tr)));
	}
	// No target range (some browsers): a character next to the caret in its own text node is the browser's
	if (/^deleteContent/.test(type)) {
		const s = editor.canvas.doc.getSelection()!;
		const n = s.focusNode;
		if (isText(n) && (back ? s.focusOffset > 0 : s.focusOffset < n.length) && nativeDeleteOk(root, n, back ? s.focusOffset - 1 : s.focusOffset, back ? s.focusOffset : s.focusOffset + 1)) return false;
		const from: Pos = back ? { block: p.block, offset: p.offset - 1 } : p;
		const to: Pos = back ? p : { block: p.block, offset: p.offset + 1 };
		return run(editor, e, 'Delete text', (tr) => void (deleteRange(tr, from, to), keepSpaceVisible(tr)));
	}
	return false;
}

/**
 * Backspace at the very start of a column's text (its first list item, a
 * quote that starts it): WebKit sends no beforeinput when the browser itself
 * would have nothing to delete, so the editor's join (leave the list, lift
 * out of the quote) runs from the key. True when it took the key.
 */
export function backspaceAtColumnStart(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key !== 'Backspace' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || editor.locked || e.defaultPrevented || isComposing(editor)) return false;
	const col = editor.canvas.colOf(e.target as Node);
	if (!col || col === PENDING_COL) return false;
	const root = editor.canvas.content(col);
	const live = readSel(editor.canvas.doc);
	if (!root || !live || live.col !== col || !isCollapsed(live)) return false;
	const p = resolveSel(root, live).focus;
	if (p.gap || !atHolderEdge(root, p, false)) return false;
	// Nothing before it in the column
	for (let n: Element | null = holderOf(root, p); n && n !== root; n = n.parentElement) {
		for (let s = n.previousSibling; s; s = s.previousSibling) if (s.nodeType === 1 || (isText(s) && s.data.trim())) return false;
	}
	e.preventDefault();
	editor.edit('Delete text', (tr) => (joinBackward(tr) === 'none' ? false : undefined));
	after(editor);
	return true;
}

/**
 * The word a word delete takes when an icon is on that side of the caret in
 * its block: a word and the spaces after it (before it, forwards), never past
 * the nearest icon. Null when there is no icon that side, or something other
 * than text lies between (the browser's word range then, clamped to the icon).
 */
function wordToIcon(root: Element, p: Pos, back: boolean): [Pos, Pos] | null {
	const holder = holderOf(root, p);
	const pt = holder && domFromPos(root, p);
	if (!holder || !pt) return null;
	const r = root.ownerDocument.createRange();
	r.setStart(pt.node, pt.offset);
	r.collapse(true);
	const icons = Array.from(holder.querySelectorAll('*')).filter((n) => isIcon(n) && r.comparePoint(n, 0) === (back ? -1 : 1));
	const icon = back ? icons[icons.length - 1] : icons[0];
	if (!icon) return null;
	if (back) r.setStartAfter(icon);
	else r.setEndBefore(icon);
	if (r.cloneContents().querySelector('*:not(strong, em, b, i, u, s, span, a, code, sub, sup)')) return null;
	const text = r.toString();
	const n = (back ? /\S*\s*$/.exec(text) : /^\s*\S*/.exec(text))![0].length;
	if (!n) return null;
	return back ? [{ block: p.block, offset: p.offset - n }, p] : [p, { block: p.block, offset: p.offset + n }];
}

const sameHolder = (a: Pos, b: Pos) => !a.gap && a.block.length === b.block.length && a.block.every((x, i) => x === b.block[i]);

/* ------------------------------------------------------------------ */
/* Clipboard                                                           */
/* ------------------------------------------------------------------ */

/**
 * A range of the canvas as the clipboard gets it: the content as saved
 * (editor-only markup off, links and image sources as the author wrote
 * them), as HTML that stands on its own. A range wholly inside inline
 * elements (a bold word, part of a link) carries them, up to its block, as
 * the browsers' own copy does; list items carry their list (its type and
 * start kept), an item's text with its nested list the item, and table
 * cells their rows and table. The HTML is marked (at its end) as the editor's own copy
 * (OWN_COPY_MARK), and as starting or ending inside a table cell, so a
 * paste back merges those cells into the cells at the caret.
 */
export function serialiseRange(range: Range): string {
	const doc = range.startContainer.ownerDocument!;
	const box = doc.createElement('div');
	let content: Node = range.cloneContents();
	const common = range.commonAncestorContainer;
	const wrap = (el: Element) => {
		const shell = el.cloneNode(false) as Element;
		shell.append(content);
		content = shell;
	};
	const hasBlock = (n: Node) => Array.from(n.childNodes).some((c) => c.nodeType === 1 && isBlockRole(c as Element));
	let el = isText(common) ? common.parentElement : (common as Element);
	for (; el && !isRoot(el); el = el.parentElement) {
		const role = roleOf(el);
		if (role !== 'mark' && role !== 'opaque') break;
		wrap(el);
	}
	if (el && !isRoot(el)) {
		const t = el.localName;
		if (t === 'li' && hasBlock(content)) {
			// An item's text and (part of) its nested list: the item and its list
			wrap(el);
			if (el.parentElement && LIST_TAGS.has(el.parentElement.localName)) wrap(el.parentElement);
		} else if (LIST_TAGS.has(t)) wrap(el);
		else if (TABLE_PART_TAGS.has(t)) {
			// Cells, rows: the rows and the table around them
			for (let n: Element | null = el; n && !isRoot(n); n = n.parentElement) {
				wrap(n);
				if (n.localName === 'table') break;
			}
		}
	}
	box.append(content);
	for (const m of Array.from(box.querySelectorAll('.bf-dictation'))) m.remove();
	dropTypingLines(box);
	stripUiAttrs(box);
	for (const e of Array.from(box.querySelectorAll('.bf-selected'))) {
		e.classList.remove('bf-selected');
		if (!e.getAttribute('class')) e.removeAttribute('class');
	}
	const cellAt = (n: Node) => {
		const c = (isText(n) ? n.parentElement : (n as Element))?.closest('td, th');
		return c && !c.contains(common) && box.querySelector('table') ? c : null;
	};
	const startCell = cellAt(range.startContainer);
	const endCell = cellAt(range.endContainer);
	// Rows cut from the middle of a table made rectangular, as wide as that table: the first row
	// (where the copy started in a cell) padded with empty cells before, every row short of it after
	let lead = 0;
	const tables = Array.from(box.querySelectorAll('table'));
	const width = (r: Element) => Array.from(r.children).reduce((n, c) => n + (/^t[dh]$/.test(c.localName) ? Number(c.getAttribute('colspan')) || 1 : 0), 0);
	const rowsOf = (t: Element) => Array.from(t.querySelectorAll('tr')).filter((r) => r.closest('table') === t);
	for (const table of tables) {
		const rows = rowsOf(table);
		const first = table === tables[0] && startCell;
		const source = first ? startCell.closest('table') : table === tables[tables.length - 1] && endCell ? endCell.closest('table') : null;
		if (rows.length < 2 || !source) continue;
		const most = Math.max(...rowsOf(source).map(width));
		rows.forEach((r, i) => {
			let before = 0;
			if (first && !i) for (let c = startCell.previousElementSibling; c; c = c.previousElementSibling) before += Number(c.getAttribute('colspan')) || 1;
			const after = Math.max(0, most - width(r) - before);
			if (first && !i) lead = before;
			const cell = () => doc.createElement(r.querySelector('td') ? 'td' : 'th');
			for (let k = 0; k < before; k++) r.prepend(cell());
			for (let k = 0; k < after; k++) r.append(cell());
		});
	}
	// (the marks last, so the HTML starts with its content)
	return box.innerHTML + OWN_COPY_MARK + (startCell ? CELLS_START_MARK : '') + (lead ? `<!--bf:lead:${lead}-->` : '') + (endCell ? CELLS_END_MARK : '');
}

/**
 * Cut: the clipboard gets the selection as saved (unless a plugin wrote it
 * already, as the table plugin does for styled cells), then the editor
 * deletes it as one step.
 */
export function cutSelection(editor: Editor, e: ClipboardEvent): void {
	const doc = editor.canvas.doc;
	const sel = doc.getSelection();
	if (!sel?.rangeCount || sel.isCollapsed) return;
	const range = sel.getRangeAt(0);
	const col = editor.canvas.colOf(range.commonAncestorContainer);
	if (!col || col === PENDING_COL) return;
	if (!e.defaultPrevented && e.clipboardData) {
		e.clipboardData.setData('text/html', serialiseRange(range));
		e.clipboardData.setData('text/plain', sel.toString());
	}
	e.preventDefault();
	editor.canvas.saveSelection();
	// A selected image (or other inline atom): the spaces either side stay, so pasting it back gives
	// what was there. Cut text closes up a doubled space, as deleting it does.
	const one = range.startContainer === range.endContainer && range.endOffset - range.startOffset === 1 ? range.startContainer.childNodes[range.startOffset] : null;
	const keepSpaces = !!one && one.nodeType === 1 && isAtom(one);
	editor.edit('Cut', (tr) => void deleteRange(tr, undefined, undefined, { keepSpaces }));
	after(editor);
}

/** Whether the selection starts in a block that keeps white space (a code block). Changes nothing. */
function inPre(tr: Tr): boolean {
	const holder = holderOf(tr.root, selRange(tr.sel).from);
	return !!holder && keepsWhitespace(holder, tr.root);
}

/**
 * Plain text at the caret: one line as text (with the stored marks),
 * several as paragraphs (or a table of tab-separated rows). In a code
 * block the text goes in as it is, its lines as new lines.
 */
function pasteTextIn(tr: Tr, editor: Editor, text: string): void {
	if (inPre(tr)) {
		insertText(tr, text);
		return;
	}
	if (!/\n/.test(text.replace(/\n+$/, ''))) {
		insertText(tr, text.replace(/\n+$/, ''));
		return;
	}
	// (plain: the text takes the formatting at the caret, as typing would)
	insertFragment(tr, parse(tr.doc, markNewTables(textToTable(text) ?? textToHtml(text))), { plain: true });
	styleNewTables(tr.root, editor.converter);
}

function parse(doc: Document, html: string): DocumentFragment {
	const t = doc.createElement('template');
	t.innerHTML = html;
	return t.content;
}

/**
 * Pasted or dropped content at the caret, cleaned (paste/clean.ts), as one
 * step. Word and Excel put a picture of the copied text on the clipboard
 * too: the text goes in, the picture only when there is nothing else.
 */
export function pasteTransfer(editor: Editor, data: DataTransfer, label: string): void {
	const files = Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/'));
	const html = data.getData('text/html');
	const text = data.getData('text/plain');
	// The editor's own copy: pasted as it was copied (classes, styles, spans kept), only made safe
	if (html.includes(OWN_COPY_MARK)) {
		// An embed stays when one of the editor's embed providers takes its address (as it was: a cut pasted back is the same)
		const providers = embedProviders(editor.options.embeds);
		const keepFrame = (f: Element) => !!providerOf(f.getAttribute('src') ?? '', providers);
		editor.edit(label, (tr) => {
			if (text && inPre(tr)) pasteTextIn(tr, editor, text);
			else insertFragment(tr, ownCopyFragment(tr.doc, html, keepFrame), { own: true, cellsStart: html.includes(CELLS_START_MARK), cellsEnd: html.includes(CELLS_END_MARK), lead: Number(/<!--bf:lead:(\d+)-->/.exec(html)?.[1] ?? 0) });
		});
		after(editor);
		return;
	}
	const cleaned = html ? cleanPasteResult(html, editor.pasteFilters, { lineBreaks: false }) : null;
	if (files.length && !cleaned?.hasText) {
		void editor.insertImageFiles(files);
		return;
	}
	// Nothing usable (an empty clipboard): leave the text as it is
	if (!cleaned?.html && !text) return;
	editor.edit(label, (tr) => {
		// Into a code block the plain text goes when there is some: a copy from a code editor or a page comes as lines
		if (cleaned && (cleaned.html || !text) && !(text && inPre(tr))) {
			insertFragment(tr, parse(tr.doc, markNewTables(cleaned.html)));
			styleNewTables(tr.root, editor.converter);
		} else pasteTextIn(tr, editor, text);
	});
	after(editor);
	const n = cleaned?.droppedImages ?? 0;
	if (n)
		editor.notify(
			n === 1
				? 'A picture was left out because it is a file on your computer. Insert it as an image instead.'
				: `${n} pictures were left out because they are files on your computer. Insert them as images instead.`,
		);
}

/* ------------------------------------------------------------------ */
/* Drag and drop within the canvas                                     */
/* ------------------------------------------------------------------ */

/** The DOM point under the pointer in the canvas. */
export function pointAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
	const d = doc as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
	if (d.caretPositionFromPoint) {
		const p = d.caretPositionFromPoint(x, y);
		if (p) return { node: p.offsetNode, offset: p.offset };
	}
	if (d.caretRangeFromPoint) {
		const r = d.caretRangeFromPoint(x, y);
		if (r) return { node: r.startContainer, offset: r.startOffset };
	}
	return null;
}

/**
 * Text dragged within the canvas and dropped at a point: moved (copied
 * with Ctrl, or Alt on a Mac) as one undo step, within a column or across
 * columns. Returns true when it handled the drop.
 */
export function dropFromCanvas(editor: Editor, e: DragEvent): boolean {
	const doc = editor.canvas.doc;
	const sel = doc.getSelection();
	const at = pointAt(doc, e.clientX, e.clientY);
	if (!sel?.rangeCount || sel.isCollapsed || !at) return false;
	const source = sel.getRangeAt(0).cloneRange();
	const fromCol = editor.canvas.colOf(source.commonAncestorContainer);
	const toCol = editor.canvas.colOf(at.node);
	if (!fromCol || !toCol || fromCol === PENDING_COL || toCol === PENDING_COL) return false;
	e.preventDefault();
	// Dropped onto itself: nothing to do
	if (source.comparePoint(at.node, at.offset) === 0 && !(source.startContainer === at.node && source.startOffset === at.offset) && !(source.endContainer === at.node && source.endOffset === at.offset)) return true;
	const copy = e.ctrlKey || e.altKey || e.dataTransfer?.dropEffect === 'copy';
	const html = serialiseRange(source);
	const fromRoot = editor.canvas.content(fromCol)!;
	const toRoot = editor.canvas.content(toCol)!;
	const srcSel: Sel = readSel(doc)!;
	// The canvas's own content, as saved: no cleaning (that would trim the spaces at its edges)
	const fragFor = (d: Document) => parse(d, html);
	const drop = doc.createRange();
	drop.setStart(at.node, at.offset);
	if (fromCol === toCol) {
		editor.edit(copy ? 'Copy text' : 'Move text', (tr) => {
			if (!copy) deleteRange(tr);
			const p = posFromDom(toRoot, drop.startContainer, drop.startOffset);
			if (!p) return;
			tr.setSel({ col: toCol, anchor: p, focus: p });
			insertFragment(tr, fragFor(tr.doc));
		});
	} else {
		const steps = editor.history.size.undo;
		// Into the target column first, then out of the source: one step
		toRoot.focus({ preventScroll: true });
		doc.getSelection()!.collapse(at.node, at.offset);
		editor.canvas.saveSelection();
		const ok = editor.edit(copy ? 'Copy text' : 'Move text', (tr) => void insertFragment(tr, fragFor(tr.doc)), { col: toCol });
		if (ok && !copy) {
			const toSel = readSel(doc);
			fromRoot.focus({ preventScroll: true });
			editor.canvas.placeSel(srcSel);
			editor.edit('Move text', (tr) => void deleteRange(tr, ...ends(srcSel)), { col: fromCol });
			if (editor.history.size.undo === steps + 2) editor.history.joinLast('Move text');
			if (toSel) editor.canvas.placeSel(toSel);
		}
	}
	after(editor);
	return true;
}

const ends = (s: Sel): [Pos, Pos] => {
	const { anchor, focus } = s;
	const back = (focus.block.join() < anchor.block.join()) || (focus.block.join() === anchor.block.join() && focus.offset < anchor.offset);
	return back ? [focus, anchor] : [anchor, focus];
};
