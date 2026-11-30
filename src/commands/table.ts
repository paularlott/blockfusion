/**
 * Tables as plain DOM operations: build one, add and remove rows and
 * columns, header row and column, caption. Each works on a table element in
 * any document (the canvas, or a detached one in tests) and returns where the
 * caret should go, so the editor can run it as one undo step with
 * `runText` and put the caret back sensibly.
 *
 * Semantics: a header row is a `<thead>` of `<th scope="col">`; a header
 * column is the first cell of each body row as `<th scope="row">`. Merged
 * cells (colspan, rowspan) are kept, but rows and columns are only added or
 * removed in a table without them: the operations return an error message
 * rather than guess.
 */
import { NEUTRAL_TABLE } from '../converters/classmap';

export interface TableSpec {
	/** Columns, 1 or more. */
	cols: number;
	/** Body rows, 1 or more (not counting the header row). */
	rows: number;
	/** A header row (thead, th scope=col). */
	header?: boolean;
	/** A header column (th scope=row). */
	headerColumn?: boolean;
	caption?: string;
	/** Classes for the table element (the framework's, from the converter). */
	classes?: string[];
}

/** An operation's outcome: where the caret goes, or why it couldn't be done. */
export type TableResult = { ok: true; caret: Element | null } | { ok: false; error: string };

export const MAX_TABLE_COLS = 20;
export const MAX_TABLE_ROWS = 100;

export const MERGED_MESSAGE = 'This table has merged cells, so rows and columns cannot be added or removed here. Edit it in the HTML source instead.';

type Cell = HTMLTableCellElement;

const CELL = 'td, th';

/** A cell holding nothing: a line break keeps the caret able to go in. */
function emptyCell(doc: Document, tag: 'td' | 'th', scope?: 'col' | 'row'): Cell {
	const c = doc.createElement(tag) as Cell;
	if (scope) c.setAttribute('scope', scope);
	c.append(doc.createElement('br'));
	return c;
}

/** Build a table. Cells hold a line break, so each can take the caret. */
export function buildTable(doc: Document, spec: TableSpec): HTMLTableElement {
	const cols = Math.max(1, Math.min(MAX_TABLE_COLS, Math.floor(spec.cols)));
	const rows = Math.max(1, Math.min(MAX_TABLE_ROWS, Math.floor(spec.rows)));
	const table = doc.createElement('table');
	for (const c of spec.classes ?? []) table.classList.add(c);
	if (spec.caption?.trim()) {
		const cap = doc.createElement('caption');
		cap.textContent = spec.caption.trim();
		table.append(cap);
	}
	if (spec.header) {
		const thead = doc.createElement('thead');
		const tr = doc.createElement('tr');
		for (let i = 0; i < cols; i++) tr.append(emptyCell(doc, 'th', 'col'));
		thead.append(tr);
		table.append(thead);
	}
	const tbody = doc.createElement('tbody');
	for (let r = 0; r < rows; r++) {
		const tr = doc.createElement('tr');
		for (let i = 0; i < cols; i++) tr.append(spec.headerColumn && i === 0 ? emptyCell(doc, 'th', 'row') : emptyCell(doc, 'td'));
		tbody.append(tr);
	}
	table.append(tbody);
	return table;
}

/* ------------------------------------------------------------- reading */

/** The table's own rows, in order (thead, tbodies, tfoot), not those of a nested table. */
export function tableRows(table: HTMLTableElement): HTMLTableRowElement[] {
	return Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')).sort((a, b) => sectionOrder(a) - sectionOrder(b));
}

function sectionOrder(tr: HTMLTableRowElement): number {
	const tag = tr.parentElement?.localName;
	return tag === 'thead' ? 0 : tag === 'tfoot' ? 2 : 1;
}

function cellsOf(tr: HTMLTableRowElement): Cell[] {
	return Array.from(tr.children).filter((c): c is Cell => c.localName === 'td' || c.localName === 'th');
}

function span(cell: Element, attr: 'colspan' | 'rowspan'): number {
	const n = parseInt(cell.getAttribute(attr) ?? '1', 10);
	return Number.isFinite(n) && n > 1 ? n : 1;
}

/** True when any cell spans more than one row or column. */
export function hasMergedCells(table: HTMLTableElement): boolean {
	return tableRows(table).some((tr) => cellsOf(tr).some((c) => span(c, 'colspan') > 1 || span(c, 'rowspan') > 1));
}

/**
 * The table as a grid: `grid[r][c]` is the cell covering row r, column c
 * (a merged cell appears in every slot it covers; a slot no cell covers is null).
 */
export function tableGrid(table: HTMLTableElement): { rows: HTMLTableRowElement[]; grid: Array<Array<Cell | null>>; width: number } {
	const rows = tableRows(table);
	const grid: Array<Array<Cell | null>> = rows.map(() => []);
	rows.forEach((tr, r) => {
		let c = 0;
		for (const cell of cellsOf(tr)) {
			while (grid[r][c]) c++;
			const cs = span(cell, 'colspan');
			const rs = span(cell, 'rowspan');
			for (let dr = 0; dr < rs && r + dr < rows.length; dr++) for (let dc = 0; dc < cs; dc++) grid[r + dr][c + dc] = cell;
			c += cs;
		}
	});
	const width = Math.max(0, ...grid.map((g) => g.length));
	for (const g of grid) for (let c = 0; c < width; c++) g[c] ??= null;
	return { rows, grid, width };
}

/** The cell holding a node, in the nearest table. */
export function cellOf(node: Node | null): Cell | null {
	const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
	return (el?.closest(CELL) as Cell | null) ?? null;
}

/** The table holding a node (the innermost one). */
export function tableOf(node: Node | null): HTMLTableElement | null {
	const el = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
	return el?.closest('table') ?? null;
}

/** A cell's row and column in its table's grid. */
export function cellPosition(cell: Cell): { row: number; col: number } | null {
	const table = cell.closest('table');
	if (!table) return null;
	const { rows, grid } = tableGrid(table);
	const row = rows.indexOf(cell.parentElement as HTMLTableRowElement);
	if (row < 0) return null;
	const col = grid[row].indexOf(cell);
	return col < 0 ? null : { row, col };
}

/** The cells in reading order (each once), for Tab and Shift+Tab. */
export function cellsInOrder(table: HTMLTableElement): Cell[] {
	return tableRows(table).flatMap(cellsOf);
}

export function hasHeaderRow(table: HTMLTableElement): boolean {
	return !!table.tHead?.rows.length;
}

/** The body rows (not thead's). */
function bodyRows(table: HTMLTableElement): HTMLTableRowElement[] {
	return tableRows(table).filter((tr) => tr.parentElement?.localName !== 'thead');
}

/** The cell that starts each body row's first column (null where a cell from above covers it). */
function firstColumnCells(table: HTMLTableElement): Array<Cell | null> {
	const { rows, grid } = tableGrid(table);
	return rows
		.map((tr, r) => ({ tr, cell: grid[r][0] }))
		.filter(({ tr }) => tr.parentElement?.localName !== 'thead')
		.map(({ tr, cell }) => (cell && cell.parentElement === tr ? cell : null));
}

export function hasHeaderColumn(table: HTMLTableElement): boolean {
	const cells = firstColumnCells(table).filter((c): c is Cell => !!c);
	return cells.length > 0 && cells.every((c) => c.localName === 'th');
}

/* ----------------------------------------------------------- changing */

/** Give a cell another tag, keeping its content and spans. */
function retag(cell: Cell, tag: 'td' | 'th', scope?: 'col' | 'row'): Cell {
	let out = cell;
	if (cell.localName !== tag) {
		out = cell.ownerDocument.createElement(tag) as Cell;
		for (const a of Array.from(cell.attributes)) out.setAttribute(a.name, a.value);
		while (cell.firstChild) out.append(cell.firstChild);
		cell.replaceWith(out);
	}
	if (scope) out.setAttribute('scope', scope);
	else out.removeAttribute('scope');
	return out;
}

/** The section a new body row goes in: the first tbody, made if there is none. */
function firstBody(table: HTMLTableElement): HTMLTableSectionElement {
	const existing = table.querySelector<HTMLTableSectionElement>(':scope > tbody');
	if (existing) return existing;
	const tbody = table.ownerDocument.createElement('tbody');
	const tfoot = table.querySelector(':scope > tfoot');
	if (tfoot) tfoot.before(tbody);
	else table.append(tbody);
	return tbody;
}

/** Remove sections left without rows. */
function dropEmptySections(table: HTMLTableElement): void {
	for (const s of Array.from(table.querySelectorAll(':scope > thead, :scope > tbody, :scope > tfoot'))) {
		if (!s.querySelector(':scope > tr')) s.remove();
	}
}

/** A new cell takes its neighbour's inline style (background, borders, alignment), as in a word processor. */
function styleLike(cell: Cell, ref: Element | null | undefined): Cell {
	const style = ref?.getAttribute('style');
	if (style) cell.setAttribute('style', style);
	return cell;
}

/** A new row like `ref`: th scope=col in the header, th scope=row where `ref` has its header column; each cell styled like the one above or below. */
function rowLike(ref: HTMLTableRowElement, header: boolean, width: number): HTMLTableRowElement {
	const doc = ref.ownerDocument;
	const tr = doc.createElement('tr');
	const cells = cellsOf(ref);
	const first = cells[0];
	for (let i = 0; i < width; i++) {
		let c: Cell;
		if (header) c = emptyCell(doc, 'th', 'col');
		else if (i === 0 && first?.localName === 'th' && first.getAttribute('scope') === 'row') c = emptyCell(doc, 'th', 'row');
		else c = emptyCell(doc, 'td');
		tr.append(styleLike(c, cells[i]));
	}
	return tr;
}

/** Add a row above or below the cell's row. The caret goes to the new row, in the same column. */
export function insertRow(cell: Cell, where: 'above' | 'below'): TableResult {
	const table = cell.closest('table');
	const tr = cell.parentElement as HTMLTableRowElement | null;
	if (!table || !tr) return { ok: false, error: 'Place the cursor in a table cell first.' };
	if (hasMergedCells(table)) return { ok: false, error: MERGED_MESSAGE };
	const { width } = tableGrid(table);
	const col = cellsOf(tr).indexOf(cell);
	const inHead = tr.parentElement?.localName === 'thead';
	let row: HTMLTableRowElement;
	if (inHead && where === 'below' && tr === tableRows(table).filter((r) => r.parentElement?.localName === 'thead').pop()) {
		// Below the (last) header row: the first body row
		const tbody = firstBody(table);
		const ref = tbody.querySelector<HTMLTableRowElement>(':scope > tr');
		row = rowLike(ref ?? tr, false, width);
		tbody.prepend(row);
	} else {
		row = rowLike(tr, inHead, width);
		if (where === 'above') tr.before(row);
		else tr.after(row);
	}
	return { ok: true, caret: cellsOf(row)[Math.max(0, col)] ?? cellsOf(row)[0] };
}

/** Add a row at the end of the table (Tab in the last cell). The caret goes to its first cell. */
export function appendRow(table: HTMLTableElement): TableResult {
	const rows = bodyRows(table);
	const last = rows[rows.length - 1];
	if (!last) {
		const { width } = tableGrid(table);
		const tr = table.ownerDocument.createElement('tr');
		for (let i = 0; i < Math.max(1, width); i++) tr.append(emptyCell(table.ownerDocument, 'td'));
		firstBody(table).append(tr);
		return { ok: true, caret: cellsOf(tr)[0] };
	}
	if (hasMergedCells(table)) return { ok: false, error: MERGED_MESSAGE };
	return insertRow(cellsOf(last)[0], 'below');
}

/** Add a column before or after the cell's. The caret goes to the new column, in the same row. */
export function insertColumn(cell: Cell, side: 'before' | 'after'): TableResult {
	const table = cell.closest('table');
	const tr = cell.parentElement as HTMLTableRowElement | null;
	if (!table || !tr) return { ok: false, error: 'Place the cursor in a table cell first.' };
	if (hasMergedCells(table)) return { ok: false, error: MERGED_MESSAGE };
	if (tableGrid(table).width >= MAX_TABLE_COLS) return { ok: false, error: `A table can have at most ${MAX_TABLE_COLS} columns.` };
	const headerColumn = hasHeaderColumn(table);
	const at = cellsOf(tr).indexOf(cell) + (side === 'after' ? 1 : 0);
	// The header column is the first column: a column added before it takes its place
	const moveHeaders = headerColumn && at === 0;
	if (moveHeaders) setHeaderColumn(table, false);
	let caret: Cell | null = null;
	for (const row of tableRows(table)) {
		const cells = cellsOf(row);
		const head = row.parentElement?.localName === 'thead';
		const c = styleLike(head ? emptyCell(row.ownerDocument, 'th', 'col') : emptyCell(row.ownerDocument, 'td'), cells[side === 'after' ? at - 1 : at] ?? cells[at - 1]);
		if (at < cells.length) cells[at].before(c);
		else row.append(c);
		if (row === tr) caret = c;
	}
	if (moveHeaders) {
		setHeaderColumn(table, true);
		caret = cellsOf(tr)[0];
	}
	return { ok: true, caret };
}

/** Delete the cell's row. The caret goes to the same column of the next row (the previous at the end). */
export function deleteRow(cell: Cell): TableResult {
	const table = cell.closest('table');
	const tr = cell.parentElement as HTMLTableRowElement | null;
	if (!table || !tr) return { ok: false, error: 'Place the cursor in a table cell first.' };
	if (hasMergedCells(table)) return { ok: false, error: MERGED_MESSAGE };
	const rows = tableRows(table);
	if (rows.length <= 1) return { ok: false, error: 'This is the only row. Delete the table instead.' };
	const i = rows.indexOf(tr);
	const col = cellsOf(tr).indexOf(cell);
	const next = rows[i + 1] ?? rows[i - 1];
	tr.remove();
	dropEmptySections(table);
	const cells = cellsOf(next);
	return { ok: true, caret: cells[Math.min(col, cells.length - 1)] ?? null };
}

/** Delete the cell's column. The caret goes to the next column in the same row (the previous at the end). */
export function deleteColumn(cell: Cell): TableResult {
	const table = cell.closest('table');
	const tr = cell.parentElement as HTMLTableRowElement | null;
	if (!table || !tr) return { ok: false, error: 'Place the cursor in a table cell first.' };
	if (hasMergedCells(table)) return { ok: false, error: MERGED_MESSAGE };
	if (tableGrid(table).width <= 1) return { ok: false, error: 'This is the only column. Delete the table instead.' };
	const at = cellsOf(tr).indexOf(cell);
	for (const row of tableRows(table)) cellsOf(row)[at]?.remove();
	const cells = cellsOf(tr);
	return { ok: true, caret: cells[Math.min(at, cells.length - 1)] ?? null };
}

/**
 * Header row on: the first row becomes a `<thead>` of `<th scope="col">`.
 * Off: the header row goes back to the body as ordinary cells (the first
 * one a row header when the table has a header column).
 */
export function setHeaderRow(table: HTMLTableElement, on: boolean): TableResult {
	const doc = table.ownerDocument;
	if (on) {
		if (hasHeaderRow(table)) return { ok: true, caret: null };
		const first = tableRows(table)[0];
		if (!first) return { ok: false, error: 'The table has no rows.' };
		if (cellsOf(first).some((c) => span(c, 'rowspan') > 1)) return { ok: false, error: MERGED_MESSAGE };
		const thead = doc.createElement('thead');
		// After the caption and column groups
		const anchor = Array.from(table.children).find((c) => c.localName !== 'caption' && c.localName !== 'colgroup');
		if (anchor) anchor.before(thead);
		else table.append(thead);
		thead.append(first);
		for (const c of cellsOf(first)) retag(c, 'th', 'col');
		dropEmptySections(table);
		return { ok: true, caret: cellsOf(first)[0] ?? null };
	}
	const thead = table.tHead;
	if (!thead) return { ok: true, caret: null };
	const headerColumn = hasHeaderColumn(table);
	const rows = Array.from(thead.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
	const tbody = firstBody(table);
	tbody.prepend(...rows);
	for (const tr of rows) cellsOf(tr).forEach((c, i) => retag(c, i === 0 && headerColumn ? 'th' : 'td', i === 0 && headerColumn ? 'row' : undefined));
	thead.remove();
	return { ok: true, caret: rows[0] ? (cellsOf(rows[0])[0] ?? null) : null };
}

/** Header column on: the first cell of each body row becomes `<th scope="row">`; off, `<td>`. */
export function setHeaderColumn(table: HTMLTableElement, on: boolean): TableResult {
	const cells = firstColumnCells(table).filter((c): c is Cell => !!c);
	if (!cells.length) return { ok: false, error: 'The table has no body rows.' };
	let first: Cell | null = null;
	for (const c of cells) {
		const out = on ? retag(c, 'th', 'row') : retag(c, 'td');
		first ??= out;
	}
	return { ok: true, caret: first };
}

/** Caption on (with `text`, or "Caption" to type over) or off. The caret goes into a new caption. */
export function setCaption(table: HTMLTableElement, on: boolean, text = 'Caption'): TableResult {
	const existing = table.caption;
	if (!on) {
		existing?.remove();
		return { ok: true, caret: null };
	}
	if (existing) return { ok: true, caret: existing };
	const cap = table.ownerDocument.createElement('caption');
	cap.textContent = text;
	table.prepend(cap);
	return { ok: true, caret: cap };
}

/** The caption holding the whole of a range, if any. */
export function captionAt(range: Range): HTMLTableCaptionElement | null {
	const at = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement);
	const cap = at(range.startContainer)?.closest('caption');
	return cap && cap.contains(range.endContainer) ? (cap as HTMLTableCaptionElement) : null;
}

/** Whether anything other than empty text follows a node inside a container. */
function followed(node: Node, container: Node): boolean {
	for (let n: Node | null = node; n && n !== container; n = n.parentNode) {
		let s = n.nextSibling;
		while (s && s.nodeType === 3 && !s.textContent) s = s.nextSibling;
		if (s) return true;
	}
	return false;
}

/**
 * Put text into a caption in place of a range, its lines split by line
 * breaks: a caption is a single block, and Enter or a pasted paragraph would
 * otherwise make a second caption (Chrome, Safari). Returns a collapsed
 * range after the text, for the caret.
 */
export function insertCaptionText(range: Range, text: string): Range {
	const cap = captionAt(range);
	const doc = range.startContainer.ownerDocument!;
	range.deleteContents();
	const frag = doc.createDocumentFragment();
	text.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
		if (i) frag.append(doc.createElement('br'));
		if (line) frag.append(line);
	});
	const last = frag.lastChild;
	const r = doc.createRange();
	if (!last) {
		r.setStart(range.startContainer, range.startOffset);
		return r;
	}
	range.insertNode(frag);
	// A break with nothing after it shows no new line: it needs another (dropped on save once text follows)
	if (last.nodeName === 'BR' && cap && !followed(last, cap)) last.after(doc.createElement('br'));
	if (last.nodeType === 3) r.setStart(last, (last as Text).length);
	else r.setStartAfter(last);
	return r;
}

/* -------------------------------------------------------- insert, remove */

const SPLITTABLE = /^(P|H[1-6])$/;
const VISIBLE = 'img, video, audio, iframe, picture, svg, canvas, embed, object, table, hr, input, select, textarea, button';

function isEmpty(el: Element): boolean {
	return !(el.textContent ?? '').replace(/[​ ]/g, ' ').trim() && !el.querySelector(VISIBLE);
}

/** The child of `content` that holds `node`. */
function topBlock(content: Element, node: Node): Node | null {
	let n: Node | null = node;
	while (n && n.parentNode !== content) n = n.parentNode;
	return n;
}

/**
 * Insert a block element (a table) into `content` at the caret, like a
 * paragraph break: a paragraph or heading the caret is in splits around it
 * (an empty half goes); in a list, quote or table it goes after that block.
 * An empty paragraph follows it when nothing else does, so there is
 * somewhere to type after it.
 */
export function insertBlockAt(content: HTMLElement, range: Range | null, block: Element): void {
	const doc = content.ownerDocument;
	const r = range && content.contains(range.startContainer) ? range.cloneRange() : null;
	r?.collapse(false);
	const top = r ? (r.startContainer === content ? null : topBlock(content, r.startContainer)) : null;
	if (!r) content.append(block);
	else if (r.startContainer === content) content.insertBefore(block, content.childNodes[r.startOffset] ?? null);
	else if (top && top.nodeType === 1 && SPLITTABLE.test((top as Element).tagName)) {
		const el = top as Element;
		const tail = doc.createRange();
		tail.setStart(r.startContainer, r.startOffset);
		tail.setEnd(el, el.childNodes.length);
		const after = el.cloneNode(false) as Element;
		after.append(tail.extractContents());
		el.after(block);
		if (!isEmpty(after)) block.after(after);
		if (isEmpty(el)) el.remove();
	} else if (top && top.nodeType === 3) {
		// Bare text in the column: split the text node
		const text = top as Text;
		const rest = r.startContainer === text ? text.splitText(r.startOffset) : null;
		text.after(block);
		if (rest && !rest.data.trim()) rest.remove();
		if (!text.data.trim()) text.remove();
	} else if (top) (top as Element).after(block);
	else content.append(block);
	// Somewhere to type after it
	let next = block.nextSibling;
	while (next && next.nodeType === 3 && !next.textContent?.trim()) next = next.nextSibling;
	if (!next) {
		const p = doc.createElement('p');
		p.append(doc.createElement('br'));
		block.after(p);
	}
}

/**
 * Remove a table. Returns the element to put the caret in: the block after
 * it, else the one before, else a new empty paragraph in its place.
 */
export function removeTable(table: HTMLTableElement): { el: Element; atStart: boolean } {
	const sibling = (n: Node | null, dir: 'next' | 'prev'): Element | null => {
		while (n && n.nodeType !== 1) n = dir === 'next' ? n.nextSibling : n.previousSibling;
		return n as Element | null;
	};
	const next = sibling(table.nextSibling, 'next');
	const prev = sibling(table.previousSibling, 'prev');
	// Inside a cell of another table, or a list item: stay in its container
	if (next) {
		table.remove();
		return { el: next, atStart: true };
	}
	if (prev) {
		table.remove();
		return { el: prev, atStart: false };
	}
	const p = table.ownerDocument.createElement('p');
	p.append(table.ownerDocument.createElement('br'));
	table.replaceWith(p);
	return { el: p, atStart: true };
}

/* ------------------------------------------------------ normalising */

/**
 * Tidy a pasted or loaded table: a first row of header cells (and no
 * thead) becomes the thead, header cells get a scope (col in the header, row
 * at the start of a body row), and attribute-less column groups and empty
 * sections go. Merged cells are kept.
 */
export function normaliseTable(table: HTMLTableElement): void {
	const doc = table.ownerDocument;
	// Rows straight in the table (markup not parsed as HTML) into a tbody
	const loose = Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
	if (loose.length) {
		const tbody = doc.createElement('tbody');
		loose[0].before(tbody);
		tbody.append(...loose);
	}
	for (const cg of Array.from(table.querySelectorAll(':scope > colgroup'))) {
		if (!cg.attributes.length && Array.from(cg.children).every((c) => !c.attributes.length)) cg.remove();
	}
	if (!table.tHead) {
		const rows = tableRows(table);
		const first = rows[0];
		const cells = first ? cellsOf(first) : [];
		if (rows.length > 1 && cells.length && cells.every((c) => c.localName === 'th' && span(c, 'rowspan') === 1) && first.parentElement?.localName !== 'tfoot') {
			setHeaderRow(table, true);
		}
	}
	for (const th of Array.from(table.querySelectorAll<Cell>(':scope > thead > tr > th'))) {
		if (!th.hasAttribute('scope')) th.setAttribute('scope', th.hasAttribute('colspan') ? 'colgroup' : 'col');
	}
	for (const tr of bodyRows(table)) {
		const cells = cellsOf(tr);
		const first = cells[0];
		if (first?.localName === 'th' && !first.hasAttribute('scope') && cells.slice(1).some((c) => c.localName === 'td')) first.setAttribute('scope', 'row');
	}
	dropEmptySections(table);
}

/** Normalise every table in a fragment or element. */
export function normaliseTables(root: ParentNode): void {
	for (const t of Array.from(root.querySelectorAll('table'))) normaliseTable(t);
}

/* ------------------------------------------------------------ pasting */

const NEW_TABLE = 'data-bf-new-table';

const NEW_STYLE = 'data-bf-style';

/**
 * Mark the tables in markup about to be inserted, so styleNewTables can find
 * them once placed. Table and cell styles are kept aside too: the browser's
 * insertHTML drops the parts it finds redundant with the page's CSS
 * (`border-style: solid` under Bootstrap), which would leave half a border.
 */
export function markNewTables(html: string): string {
	return html
		.replace(/<table\b/gi, `<table ${NEW_TABLE}=""`)
		.replace(/<(table|td|th)\b([^>]*?)\sstyle="([^"]*)"/gi, `<$1$2 style="$3" ${NEW_STYLE}="$3"`);
}

type ClassMap = { toFramework(tokens: string[], el?: Element): string[]; toNeutral(tokens: string[], el?: Element): string[] };

/**
 * The framework's classes for a new table in its plain look: the neutral
 * table, with the styles the framework gives a bare table (Foundation 6's
 * stripes) so none is turned off.
 */
export function newTableClasses(converter: ClassMap, table: Element): string[] {
	const probe = table.ownerDocument.createElement('table');
	const neutral = converter.toNeutral([], probe);
	if (!neutral.includes(NEUTRAL_TABLE)) neutral.unshift(NEUTRAL_TABLE);
	return converter.toFramework(neutral, probe);
}

/** Give the tables markNewTables marked the framework's table classes and their styles back (and take the marks off). */
export function styleNewTables(root: ParentNode, converter: ClassMap): void {
	for (const t of Array.from(root.querySelectorAll<HTMLTableElement>(`table[${NEW_TABLE}]`))) {
		t.removeAttribute(NEW_TABLE);
		for (const c of newTableClasses(converter, t)) t.classList.add(c);
	}
	for (const el of Array.from(root.querySelectorAll(`[${NEW_STYLE}]`))) {
		el.setAttribute('style', el.getAttribute(NEW_STYLE)!);
		el.removeAttribute(NEW_STYLE);
	}
}
