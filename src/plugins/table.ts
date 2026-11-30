/**
 * Tables: Insert › Table… (a dialog), the table bar while the caret is in a
 * table, and Tab / Shift+Tab between cells (Tab in the last cell adds a row).
 * The table's classes come from the converter (neutral `table`).
 */
import { flags } from '../edit/flags';
import { insertBlockAtom } from '../edit/dom';
import { firstCaretIn } from '../edit/position';
import { buildTable, captionAt, cellOf, cellsInOrder, insertCaptionText, newTableClasses, tableOf, type TableSpec } from '../commands/table';
import type { Editor } from '../editor';
import { TABLE_COPY_MARK } from '../paste/clean';
import type { Plugin } from '../types';
import { stripUiAttrs } from '../ui/canvas';
import { tableDialog } from '../ui/dialogs/table';
import { TableBar, addRowAtEnd, caretIn } from '../ui/tablebar';

/** Insert a table at the caret (one undo step) and put the caret in its first cell. */
export function insertTable(editor: Editor, spec: TableSpec, bar?: TableBar): boolean {
	let table: HTMLTableElement | null = null;
	// At the caret like a divider (the block split around it), the caret in its first cell
	const ok = editor.edit(
		'Insert table',
		(tr) => {
			const t = buildTable(tr.doc, spec);
			table = t;
			for (const c of newTableClasses(editor.converter, t)) t.classList.add(c);
			insertBlockAtom(tr, t);
			const first = t.querySelector('th, td');
			const at = first && firstCaretIn(tr.root, first);
			if (at) tr.setSel({ col: tr.col, anchor: at, focus: at });
		},
		{ inserting: true },
	);
	if (!ok || !table) return false;
	(table as HTMLTableElement).querySelector('th, td')?.scrollIntoView?.({ block: 'nearest' });
	bar?.quiet(table);
	const rows = Math.floor(spec.rows);
	editor.announce(`Table added: ${Math.floor(spec.cols)} columns, ${rows} ${rows === 1 ? 'row' : 'rows'}${spec.header ? ' and a header row' : ''}. Press Alt+F10 for table tools.`);
	return true;
}

/**
 * Tab and Shift+Tab move between cells, selecting what the cell holds; Tab
 * in the last cell adds a row. From the caption, Tab goes to the first cell.
 * Returns true when it handled the key.
 */
export function tableTab(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return false;
	const target = e.target as HTMLElement;
	if (!target.hasAttribute?.('data-bf-content')) return false;
	const sel = editor.canvas.doc.getSelection();
	if (!sel?.rangeCount) return false;
	const node = sel.getRangeAt(0).startContainer;
	const table = tableOf(node);
	if (!table || !target.contains(table)) return false;
	const cell = cellOf(node);
	const cells = cellsInOrder(table);
	const inCaption = !!table.caption?.contains(node);
	if (!inCaption && (!cell || cell.closest('table') !== table)) return false;
	e.preventDefault();
	editor.canvas.saveSelection();
	if (inCaption) {
		if (!e.shiftKey && cells[0]) caretIn(editor, cells[0], true);
		return true;
	}
	const i = cells.indexOf(cell!);
	if (e.shiftKey) {
		if (i > 0) caretIn(editor, cells[i - 1], true);
		else if (table.caption) caretIn(editor, table.caption, true);
		return true;
	}
	if (i < cells.length - 1) caretIn(editor, cells[i + 1], true);
	else addRowAtEnd(editor);
	return true;
}

/**
 * Enter or Shift+Enter in a caption starts a new line in it (a line break):
 * the browser would make a second caption. Returns true when it handled it.
 */
export function captionBreak(editor: Editor, e: Event): boolean {
	// With structural input on, Enter in a caption is a line break by the editor's own Enter (src/edit/dom.ts)
	if (e.defaultPrevented || flags.input) return false;
	if (e.type === 'keydown') {
		const k = e as KeyboardEvent;
		if (k.key !== 'Enter' || k.ctrlKey || k.metaKey || k.altKey || k.isComposing) return false;
	} else if (!/^insert(Paragraph|LineBreak)$/.test((e as InputEvent).inputType)) return false;
	const sel = editor.canvas.doc.getSelection();
	const cap = sel?.rangeCount ? captionAt(sel.getRangeAt(0)) : null;
	if (!cap || !(e.target as Element).closest?.('[data-bf-content]')?.contains(cap)) return false;
	e.preventDefault();
	editor.canvas.saveSelection();
	editor.runText('Line break', (d) => {
		const s = d.getSelection();
		if (!s?.rangeCount) return;
		const r = insertCaptionText(s.getRangeAt(0), '\n');
		s.removeAllRanges();
		s.addRange(r);
	});
	return true;
}

/**
 * What a copy of a selection holding styled table cells puts on the
 * clipboard: the content as it is (not as the browser would annotate it,
 * with the site's computed styles), kept a table when the selection is
 * inside one, and marked so a paste back into the editor keeps the table's
 * styling (see paste/clean.ts). Null when the selection holds no styled
 * table, so the browser copies as usual.
 */
export function tableCopy(range: Range): { html: string; text: string } | null {
	const frag = range.cloneContents();
	const anc = range.commonAncestorContainer.nodeType === 1 ? (range.commonAncestorContainer as Element) : range.commonAncestorContainer.parentElement;
	const content = anc?.closest('[data-bf-content]');
	if (!anc || !content) return null;
	const table = anc.closest('table');
	const inTable = !!table && content.contains(table);
	if (!frag.querySelector('table, tr, td, th') && !inTable) return null;
	// Selected cells of one table: their rows and the table around them
	let out: Node = frag;
	if (inTable && frag.querySelector('td, th, tr')) {
		for (let n: Element | null = anc; n; n = n.parentElement) {
			const shell = n.cloneNode(false) as Element;
			shell.append(out);
			out = shell;
			if (n === table) break;
		}
	} else if (inTable) return null;
	const box = range.startContainer.ownerDocument!.createElement('div');
	box.append(out);
	const styled = Array.from(box.querySelectorAll('table, td, th')).some((el) => el.hasAttribute('style'));
	if (!styled) return null;
	stripUiAttrs(box);
	for (const m of Array.from(box.querySelectorAll('.bf-dictation'))) m.remove();
	for (const el of Array.from(box.querySelectorAll('.bf-selected'))) {
		el.classList.remove('bf-selected');
		if (!el.getAttribute('class')) el.removeAttribute('class');
	}
	const html = TABLE_COPY_MARK + box.innerHTML;
	// Plain text as a spreadsheet takes it: cells split by tabs, rows by lines
	for (const tr of Array.from(box.querySelectorAll('tr'))) {
		const cells = Array.from(tr.children).filter((c) => c.localName === 'td' || c.localName === 'th');
		tr.textContent = cells.map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()).join('\t') + '\n';
	}
	for (const cap of Array.from(box.querySelectorAll('caption'))) cap.append('\n');
	return { html, text: (box.textContent ?? '').replace(/\n+$/, '') };
}

export const tablePlugin: Plugin = {
	id: 'table',
	install(editor) {
		const bar = new TableBar(editor);
		const offBar = editor.addContextBar(() => bar.enter());
		editor.registerCommand({
			id: 'table',
			label: 'Table',
			icon: 'table',
			text: true,
			isEnabled: (ed) => !!ed.canvas.selectionCol,
			run: async (ed) => {
				const spec = await tableDialog(ed);
				if (spec) insertTable(ed, spec, bar);
			},
		});
		editor.addInsertItem({ id: 'table', label: 'Table…', icon: 'table', command: 'table', order: 10 });

		let off = () => {};
		let gone = false;
		void editor.canvas.ready.then(() => {
			const doc = editor.canvas.doc;
			if (gone || !doc) return;
			const key = (e: KeyboardEvent) => void (tableTab(editor, e) || captionBreak(editor, e));
			// A virtual keyboard's Enter comes as beforeinput only
			const input = (e: Event) => void captionBreak(editor, e);
			// Copying styled cells: the editor writes the clipboard, so a paste here keeps the styling
			const copy = (e: ClipboardEvent) => {
				const sel = doc.getSelection();
				if (!sel?.rangeCount || sel.isCollapsed || !e.clipboardData) return;
				const data = tableCopy(sel.getRangeAt(0));
				if (!data) return;
				e.preventDefault();
				e.clipboardData.setData('text/html', data.html);
				e.clipboardData.setData('text/plain', data.text);
				// With structural input on, the editor's cut deletes the selection (src/edit/structural.ts)
				if (e.type === 'cut' && !flags.input) {
					editor.canvas.saveSelection();
					editor.runText('Cut', (d) => void d.execCommand('delete'));
				}
			};
			doc.addEventListener('keydown', key);
			doc.addEventListener('beforeinput', input);
			doc.addEventListener('copy', copy);
			doc.addEventListener('cut', copy);
			off = () => {
				doc.removeEventListener('keydown', key);
				doc.removeEventListener('beforeinput', input);
				doc.removeEventListener('copy', copy);
				doc.removeEventListener('cut', copy);
			};
		});
		return () => {
			gone = true;
			off();
			offBar();
			bar.destroy();
		};
	},
};
