/**
 * Tools for the table the caret is in: a small floating toolbar above it,
 * modelled on the image bar. Four menus in one line (Row, Column, Headers
 * for the header row and column and the caption, Properties for the styling
 * dialogs in ui/dialogs/tablestyle.ts), then Delete table on its own, which
 * asks first.
 *
 * Alt+F10 moves into the bar from the text (pressed again, on to the main
 * toolbar); Escape, Tab and Shift+Tab go back to the text, the caret where it
 * was. While an image or embed in the table is selected, its own bar shows
 * and this one steps aside (they would sit in the same place). The bar is
 * a role=toolbar with a roving tabindex. It lives in the editor chrome, never
 * in the canvas, so it can't reach the content. Each action is one undo step
 * and is announced; focus stays on the bar button used.
 */
import {
	appendRow,
	cellOf,
	deleteColumn,
	deleteRow,
	hasHeaderColumn,
	hasHeaderRow,
	insertColumn,
	insertRow,
	removeTable,
	setCaption,
	setHeaderColumn,
	setHeaderRow,
	tableOf,
	type TableResult,
} from '../commands/table';
import { cellsInRanges, setTableStyle, widenCells, writeCells, writeTable } from '../commands/tablestyle';
import type { Editor } from '../editor';
import { confirmDialog } from './dialogs/confirm';
import { cellPropertiesDialog, tablePropertiesDialog } from './dialogs/tablestyle';
import { h } from './dom';
import { icon } from './icons';
import { openMenu, type MenuItem } from './menu';

const GAP = 8;

type Cell = HTMLTableCellElement;

/** Where the caret is: the table, the cell (null in the caption) and the column's content element. */
export interface TableTarget {
	table: HTMLTableElement;
	cell: Cell | null;
	content: HTMLElement;
}

/** The table the canvas selection is in, if it is in a text column. */
export function tableTarget(editor: Editor): TableTarget | null {
	const r = editor.canvas.range;
	if (!r || !r.commonAncestorContainer.isConnected) return null;
	const table = tableOf(r.commonAncestorContainer);
	const content = table?.closest<HTMLElement>('[data-bf-content]');
	if (!table || !content || !editor.canvas.colOf(table)) return null;
	const cell = cellOf(r.startContainer);
	return { table, cell: cell && cell.closest('table') === table ? cell : null, content };
}

/** Put the caret in an element: at its start, or selecting all it holds. */
export function caretIn(editor: Editor, el: Element, select = false): void {
	const doc = editor.canvas.doc;
	const r = doc.createRange();
	r.selectNodeContents(el);
	if (!select) r.collapse(true);
	const sel = doc.getSelection()!;
	sel.removeAllRanges();
	sel.addRange(r);
	editor.canvas.saveSelection();
	(el as HTMLElement).scrollIntoView?.({ block: 'nearest' });
}

/**
 * Run a change to the table the caret is in as one undo step. `fn` returns
 * where the caret goes, or an error, which is shown (and nothing changes).
 */
export function changeTable(editor: Editor, label: string, fn: (t: TableTarget) => TableResult, message: string): boolean {
	const t = tableTarget(editor);
	if (!t) {
		editor.announce('Place the cursor in a table first');
		return false;
	}
	let result: TableResult | null = null;
	editor.runText(label, () => {
		result = fn(t);
		if (result.ok && result.caret) caretIn(editor, result.caret);
	});
	const res = result as TableResult | null;
	if (!res) return false;
	if (!res.ok) {
		editor.notify(res.error);
		return false;
	}
	editor.announce(message);
	return true;
}

/** Add a row after the last one (Tab in the last cell). */
export function addRowAtEnd(editor: Editor): boolean {
	return changeTable(editor, 'Add row', (t) => appendRow(t.table), 'Row added');
}

export class TableBar {
	readonly el: HTMLElement;
	private buttons: HTMLElement[] = [];
	private active = 0;
	private table: HTMLTableElement | null = null;
	/** The last table announced, so moving between its cells says nothing. */
	private announced: HTMLTableElement | null = null;
	private frame = 0;
	private later = 0;
	private offs: Array<() => void> = [];
	private destroyed = false;

	constructor(private editor: Editor) {
		const btn = (label: string, run: (b: HTMLElement) => void, extra: Record<string, string> = {}, className = '') => {
			const b = h('button', { type: 'button', className: 'bf-tbtn bf-tablebar-btn ' + className, tabindex: '-1', ...extra }, label);
			// Keep the caret in the table when clicked with a mouse
			b.addEventListener('mousedown', (e) => e.preventDefault());
			b.addEventListener('click', () => run(b));
			this.buttons.push(b);
			return b;
		};
		const menuBtn = (label: string, run: (b: HTMLElement) => void) => {
			const b = btn(label, run, { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, 'bf-tbtn-menu');
			b.insertAdjacentHTML('beforeend', icon('chevron').replace('class="bf-icon"', 'class="bf-icon bf-chevron"'));
			b.addEventListener('keydown', (e) => {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					b.click();
				}
			});
			return b;
		};
		const row = menuBtn('Row', (b) => this.rowMenu(b));
		const col = menuBtn('Column', (b) => this.columnMenu(b));
		const headers = menuBtn('Headers', (b) => this.headersMenu(b));
		const props = menuBtn('Properties', (b) => this.propertiesMenu(b));
		// Delete table: an icon on its own at the end, apart from the rest, and it asks first
		const remove = btn('', () => void this.remove(), { 'aria-label': 'Delete table', 'aria-haspopup': 'dialog', 'data-tip': 'Delete table…' }, 'bf-tablebar-danger bf-tablebar-icon');
		remove.innerHTML = icon('trash');
		this.el = h(
			'div',
			{ className: 'bf-tablebar', role: 'toolbar', 'aria-label': 'Table', 'aria-orientation': 'horizontal', hidden: true },
			row,
			col,
			headers,
			props,
			h('div', { className: 'bf-tablebar-sep', role: 'separator', 'aria-orientation': 'vertical' }),
			remove,
		);
		this.setActive(0);
		this.el.addEventListener('keydown', (e) => this.onKey(e));
		this.el.addEventListener('focusin', (e) => {
			const i = this.buttons.indexOf(e.target as HTMLElement);
			if (i >= 0) this.setActive(i);
		});
		editor.root.append(this.el);
		// The toolbar's tooltip for the icon button
		editor.toolbar.addTipArea(this.el);

		const place = () => this.schedule();
		window.addEventListener('scroll', place, { capture: true, passive: true });
		window.addEventListener('resize', place, { passive: true });
		this.offs.push(
			editor.on('selectionchange', () => {
				this.sync();
				// The image and embed bars take their selection after this event: look again then
				cancelAnimationFrame(this.later);
				this.later = requestAnimationFrame(() => this.sync());
			}),
			editor.on('change', () => this.sync()),
			// A new skin changes the bar's size
			editor.on('skinchange', () => this.place()),
			() => {
				window.removeEventListener('scroll', place, { capture: true });
				window.removeEventListener('resize', place);
			},
		);
		void editor.canvas.ready.then(() => {
			if (this.destroyed) return;
			const win = editor.canvas.win;
			const doc = editor.canvas.doc;
			if (!win || !doc) return;
			// Focus moving to a handle or another column hides the bar
			const focusin = () => this.sync();
			doc.addEventListener('focusin', focusin);
			win.addEventListener('scroll', place, { passive: true });
			win.addEventListener('resize', place, { passive: true });
			this.offs.push(() => {
				doc.removeEventListener('focusin', focusin);
				win.removeEventListener('scroll', place);
				win.removeEventListener('resize', place);
			});
		});
	}

	destroy(): void {
		this.destroyed = true;
		cancelAnimationFrame(this.frame);
		cancelAnimationFrame(this.later);
		for (const off of this.offs) off();
		this.offs = [];
		this.el.remove();
	}

	/** Don't announce this table when the caret arrives in it (it was just inserted and announced). */
	quiet(table: HTMLTableElement): void {
		this.announced = table;
	}

	/* ----------------------------------------------------------- state */

	/**
	 * Show the bar while the caret is in a table, and focus is there, in the
	 * bar or elsewhere in the chrome (the toolbar, a menu); hide it when the
	 * canvas focus moves on (a handle, another column).
	 */
	private sync(): void {
		const t = tableTarget(this.editor);
		const doc = this.editor.canvas.doc;
		const elsewhere = !!t && !!doc && doc.hasFocus() && doc.activeElement !== t.content;
		if (!t || elsewhere || this.covered(t.table)) {
			this.table = null;
			if (!t) this.announced = null;
			return this.hide();
		}
		this.table = t.table;
		this.refresh(t);
		this.show();
		if (t.table !== this.announced && doc.hasFocus()) {
			this.announced = t.table;
			this.editor.announce('Table. Press Alt+F10 for table tools.');
		}
	}

	/**
	 * An image or embed in the table is selected: its bar shows, over the
	 * same spot, so this one steps aside until the selection leaves it.
	 */
	private covered(table: HTMLTableElement): boolean {
		const img = this.editor.selectedImage;
		if (img?.isConnected && table.contains(img)) return true;
		return !!table.querySelector('[data-bf-embed].bf-selected');
	}

	/** Toggle states follow the table. */
	private refresh(t: TableTarget): void {
	}

	/**
	 * Alt+F10: into the bar when the caret is in a table and focus is not
	 * already there. False to let the main toolbar take it.
	 */
	enter(): boolean {
		// The selection may have moved since the last selectionchange
		if (!this.el.contains(document.activeElement)) this.editor.canvas.saveSelection();
		this.sync();
		if (!this.table || this.el.hidden || this.el.contains(document.activeElement)) return false;
		this.place();
		this.buttons[this.active]?.focus();
		return true;
	}

	/** Back to the text, the caret where it was. */
	private leave(): void {
		if (!this.editor.canvas.restoreSelection()) this.editor.focusCanvas();
	}

	/* ------------------------------------------------------------ bar */

	private setActive(i: number): void {
		this.active = i;
		this.buttons.forEach((b, j) => (b.tabIndex = j === i ? 0 : -1));
	}

	private onKey(e: KeyboardEvent): void {
		const n = this.buttons.length;
		let k = this.active;
		switch (e.key) {
			case 'ArrowRight':
				k = (k + 1) % n;
				break;
			case 'ArrowLeft':
				k = (k - 1 + n) % n;
				break;
			case 'Home':
				k = 0;
				break;
			case 'End':
				k = n - 1;
				break;
			case 'Escape':
			// Tab and Shift+Tab too: back to the text, not out of the editor
			case 'Tab':
				if (e.ctrlKey || e.metaKey || e.altKey) return;
				e.preventDefault();
				e.stopPropagation();
				this.leave();
				return;
			default:
				return;
		}
		e.preventDefault();
		this.setActive(k);
		this.buttons[k].focus();
	}

	/** Run an action, keeping focus on the bar button used (when it had it). */
	private change(label: string, fn: (t: TableTarget) => TableResult, message: string): void {
		const focus = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
		changeTable(this.editor, label, fn, message);
		this.sync();
		if (focus && !this.el.hidden) focus.focus({ preventScroll: true });
	}

	private menu(btn: HTMLElement, label: string, items: MenuItem[]): void {
		btn.setAttribute('aria-expanded', 'true');
		openMenu(this.editor.root, {
			label,
			items,
			anchor: btn.getBoundingClientRect(),
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	private rowMenu(btn: HTMLElement): void {
		const t = tableTarget(this.editor);
		if (!t) return;
		const noCell = !t.cell;
		this.menu(btn, 'Row', [
			{ label: 'Insert row above', disabled: noCell, run: () => this.change('Insert row', (x) => insertRow(x.cell!, 'above'), 'Row added above') },
			{ label: 'Insert row below', disabled: noCell, run: () => this.change('Insert row', (x) => insertRow(x.cell!, 'below'), 'Row added below') },
			{ label: '', separator: true },
			{ label: 'Delete row', danger: true, disabled: noCell, run: () => this.change('Delete row', (x) => deleteRow(x.cell!), 'Row deleted') },
		]);
	}

	private columnMenu(btn: HTMLElement): void {
		const t = tableTarget(this.editor);
		if (!t) return;
		const noCell = !t.cell;
		// Left and right as seen: in a right-to-left table, left is after
		const rtl = t.table.ownerDocument.defaultView?.getComputedStyle(t.table).direction === 'rtl';
		const left = rtl ? 'after' : 'before';
		const right = rtl ? 'before' : 'after';
		this.menu(btn, 'Column', [
			{ label: 'Insert column left', disabled: noCell, run: () => this.change('Insert column', (x) => insertColumn(x.cell!, left), 'Column added on the left') },
			{ label: 'Insert column right', disabled: noCell, run: () => this.change('Insert column', (x) => insertColumn(x.cell!, right), 'Column added on the right') },
			{ label: '', separator: true },
			{ label: 'Delete column', danger: true, disabled: noCell, run: () => this.change('Delete column', (x) => deleteColumn(x.cell!), 'Column deleted') },
		]);
	}

	/** Headers: the header row and column, and the caption, each on or off (ticked when on). */
	private headersMenu(btn: HTMLElement): void {
		const t = tableTarget(this.editor);
		if (!t) return;
		this.menu(btn, 'Headers', [
			{ label: 'Header row', checkbox: true, checked: hasHeaderRow(t.table), run: () => this.toggleHeaderRow() },
			{ label: 'Header column', checkbox: true, checked: hasHeaderColumn(t.table), run: () => this.toggleHeaderColumn() },
			{ label: 'Caption', checkbox: true, checked: !!t.table.caption, run: () => this.toggleCaption() },
		]);
	}

	/** Properties: the table's and the selected cells' styling dialogs. */
	private propertiesMenu(btn: HTMLElement): void {
		if (!tableTarget(this.editor)) return;
		this.menu(btn, 'Properties', [
			{ label: 'Table properties…', run: () => void this.tableProperties() },
			{ label: 'Cell properties…', run: () => void this.cellProperties() },
		]);
	}

	toggleHeaderRow(): void {
		const on = !(this.table && hasHeaderRow(this.table));
		this.change(on ? 'Add header row' : 'Remove header row', (t) => setHeaderRow(t.table, on), on ? 'Header row on' : 'Header row off');
	}

	toggleHeaderColumn(): void {
		const on = !(this.table && hasHeaderColumn(this.table));
		this.change(on ? 'Add header column' : 'Remove header column', (t) => setHeaderColumn(t.table, on), on ? 'Header column on' : 'Header column off');
	}

	toggleCaption(): void {
		const on = !this.table?.caption;
		this.change(on ? 'Add caption' : 'Remove caption', (t) => setCaption(t.table, on), on ? 'Caption added. Type over it.' : 'Caption removed');
		// A new caption is to be typed: the caret goes there, its text selected
		const cap = on ? this.table?.caption : null;
		const content = cap?.closest<HTMLElement>('[data-bf-content]');
		if (!cap || !content) return;
		content.focus({ preventScroll: true });
		caretIn(this.editor, cap, true);
	}

	/** The cells the selection covers in the table (the caret's cell when it is collapsed). */
	selectedCells(t: TableTarget): HTMLTableCellElement[] {
		const sel = this.editor.canvas.doc?.getSelection();
		const live = sel && sel.rangeCount > 1 ? Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i)) : [];
		const saved = this.editor.canvas.range;
		return cellsInRanges(t.table, live.length ? live : saved ? [saved] : []);
	}

	/** Table properties…: framework styles, borders, background, width, padding and alignment. */
	async tableProperties(): Promise<void> {
		const t = tableTarget(this.editor);
		if (!t) return;
		const answer = await tablePropertiesDialog(this.editor, t.table);
		if (!answer) return;
		const all = this.editor.tableStyles();
		this.change(
			'Table properties',
			(x) => {
				if (x.table !== t.table) return { ok: false, error: 'The cursor has moved to another table. Try again.' };
				writeTable(x.table, answer.before, answer.after);
				for (const s of answer.styles) setTableStyle(x.table, s.style, s.on, all);
				return { ok: true, caret: null };
			},
			'Table properties saved',
		);
	}

	/** Cell properties…: colours, alignment and borders of the selected cells, or their rows or columns. */
	async cellProperties(): Promise<void> {
		const t = tableTarget(this.editor);
		if (!t) return;
		const cells = this.selectedCells(t);
		if (!cells.length) {
			this.editor.announce('Place the cursor in a table cell first');
			return;
		}
		const answer = await cellPropertiesDialog(this.editor, cells, (scope) => (scope === 'cells' ? cells : widenCells(cells, scope)));
		if (!answer) return;
		const targets = answer.scope === 'cells' ? cells : widenCells(cells, answer.scope);
		const n = targets.length;
		this.change(
			'Cell properties',
			(x) => {
				if (x.table !== t.table) return { ok: false, error: 'The cursor has moved to another table. Try again.' };
				writeCells(
					targets.filter((c) => c.isConnected),
					answer.changes,
				);
				return { ok: true, caret: null };
			},
			n === 1 ? 'Cell properties saved' : `Cell properties saved for ${n} cells`,
		);
	}

	private async remove(): Promise<void> {
		const t = tableTarget(this.editor);
		if (!t) return;
		const ok0 = await confirmDialog(this.editor, {
			title: 'Delete this table?',
			message: 'The table and everything in it will be removed. You can undo this.',
			confirmLabel: 'Delete table',
		});
		if (!ok0 || !t.table.isConnected) return;
		let caret: { el: Element; atStart: boolean } | null = null;
		const ok = this.editor.runText('Delete table', () => {
			caret = removeTable(t.table);
		});
		if (!ok) return;
		// The caret where the table was
		t.content.focus({ preventScroll: true });
		const c = caret as { el: Element; atStart: boolean } | null;
		if (c?.el.isConnected) {
			const r = this.editor.canvas.doc.createRange();
			r.selectNodeContents(c.el);
			r.collapse(c.atStart);
			const sel = this.editor.canvas.doc.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
			this.editor.canvas.saveSelection();
		}
		this.sync();
		this.editor.announce('Table deleted');
	}

	/* ------------------------------------------------------- placement */

	/** The cell the caret is in, in the table the bar is for. */
	private caretCell(): Element | null {
		const r = this.editor.canvas.range;
		const cell = r?.startContainer.isConnected ? cellOf(r.startContainer) : null;
		return cell && cell.closest('table') === this.table ? cell : null;
	}

	private show(): void {
		this.el.hidden = false;
		this.place();
	}

	private hide(): void {
		if (this.el.hidden) return;
		const had = this.el.contains(document.activeElement);
		this.el.hidden = true;
		if (had) this.leave();
	}

	private schedule(): void {
		if (!this.table || this.frame) return;
		this.frame = requestAnimationFrame(() => {
			this.frame = 0;
			this.place();
		});
	}

	/**
	 * Above the table (below it when there is no room), inside the part of
	 * the canvas on screen and clear of the sticky toolbar; over the top of a
	 * tall table's visible part when its top is out of sight. When the table
	 * scrolls out of sight the bar goes too, unless it has focus.
	 */
	place(): void {
		const table = this.table;
		if (!table?.isConnected) return;
		const iframe = this.editor.canvas.iframe;
		const frame = iframe.getBoundingClientRect();
		const tr = table.getBoundingClientRect();
		const ox = frame.left + iframe.clientLeft;
		const oy = frame.top + iframe.clientTop;
		const box = { left: tr.left + ox, top: tr.top + oy, right: tr.right + ox, bottom: tr.bottom + oy };
		const header = this.editor.root.querySelector<HTMLElement>('.bf-header');
		const headerBottom = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
		const view = {
			left: Math.max(0, frame.left),
			right: Math.min(window.innerWidth, frame.right),
			top: Math.max(0, frame.top, headerBottom),
			bottom: Math.min(window.innerHeight, frame.bottom),
		};
		const visible = box.bottom > view.top && box.top < view.bottom && box.right > view.left && box.left < view.right;
		const focused = this.el.contains(document.activeElement);
		this.el.hidden = !visible && !focused;
		if (this.el.hidden) return;
		this.el.style.left = '0px';
		const w = this.el.offsetWidth;
		const hgt = this.el.offsetHeight;
		// Above the table, else below it, else over the top or bottom of its
		// visible part: the first that fits and leaves the caret's cell clear
		const cell = this.caretCell();
		const cr = cell?.getBoundingClientRect();
		const cellBox = cr ? { top: cr.top + oy, bottom: cr.bottom + oy } : null;
		const shownTop = Math.max(box.top, view.top);
		const shownBottom = Math.min(box.bottom, view.bottom);
		const candidates = [box.top - hgt - GAP, box.bottom + GAP, shownTop + GAP, shownBottom - hgt - GAP];
		const fits = (t: number) => t >= view.top && t + hgt <= view.bottom;
		const clear = (t: number) => !cellBox || t + hgt <= cellBox.top || t >= cellBox.bottom;
		let top = candidates.find((t) => fits(t) && clear(t)) ?? candidates.find(fits) ?? candidates[0];
		top = Math.max(view.top, Math.min(top, view.bottom - hgt));
		const lo = Math.max(8, Math.min(view.left + 4, window.innerWidth - w - 8));
		const hi = Math.max(lo, Math.min(view.right - 4, window.innerWidth - 8) - w);
		const left = Math.max(lo, Math.min(box.left, hi));
		this.el.style.top = `${Math.round(top)}px`;
		this.el.style.left = `${Math.round(left)}px`;
	}
}
