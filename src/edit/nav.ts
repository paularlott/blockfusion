/**
 * Caret movement and the caret's place after navigation (CORE-PLAN 2.10,
 * `nav.ts`). Everything here runs outside transactions, on keys and pointer
 * presses, never on `selectionchange`: a selectionchange only records where
 * the selection is (Canvas.sel).
 *
 * - After a navigation key (arrows, Page, Home, End) is released and after a
 *   pointer press ends, a caret left between blocks goes into one
 *   (`caretIntoBlock`). The only DOM change it may make is a typing line after
 *   an atom or table that ends the column.
 * - ArrowDown from the last line before a table, rule or embed: the
 *   measure-after-move check (`downPastBlocks`), unchanged from the canvas.
 *
 * `ensureCaretBlock` is the position-based counterpart used by transactions
 * and by undo: the one place a typing line is made for a `Pos`.
 *
 * The DOM-range helpers (edgeCaret, typingLine, ...) moved here from
 * ui/canvas.ts, which re-exports them.
 */
import { pathOf, posFromDom, resolveCaret, type Pos } from './position';
import { iconBeside } from './dom';
import { pointAt } from './structural';

/** The empty page's typing area (ui/canvas.ts PENDING_COL): never given typing lines. */
const PENDING_COL = 'bf-pending';

/** Marks a typing line: a paragraph the editor made for the caret, not saved while it is empty. */
export const TYPING_LINE = 'data-bf-typing';

/** Blocks with no place for the caret beside them in the same line: a caret at the column's edge next to one gets a paragraph. */
export const NO_TEXT = 'table,hr,[data-bf-embed],iframe,video,audio,object,embed,picture,img';

/** A typing line: an empty paragraph marked as the editor's (see TYPING_LINE), its mark listed in data-bf-ui so saving takes it off. */
export function typingLine(doc: Document): HTMLElement {
	const p = doc.createElement('p');
	p.setAttribute(TYPING_LINE, '');
	p.setAttribute('data-bf-ui', TYPING_LINE);
	p.append(doc.createElement('br'));
	return p;
}

/** An element or a text node with something other than white space. */
export function significant(n: Node): boolean {
	return n.nodeType === 1 || (n.nodeType === 3 && !!n.textContent?.trim());
}

/** A caret at the first or last place inside a block that can hold one (text, a line break, an image). */
export function edgeSpot(block: Element, atStart: boolean): Range | null {
	const doc = block.ownerDocument;
	const r = doc.createRange();
	const walker = doc.createTreeWalker(block, 1 | 4 /* elements and text */);
	const nodes: Node[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
	if (!atStart) nodes.reverse();
	for (const n of nodes) {
		if (n.nodeType === 3) {
			if (!n.textContent?.trim()) continue;
			r.setStart(n, atStart ? 0 : (n as Text).length);
			return r;
		}
		const e = n as Element;
		if (e.closest('[data-bf-embed]')) continue;
		if (e.matches('br')) {
			r.setStartBefore(e);
			return r;
		}
		if (e.matches('img')) {
			if (atStart) r.setStartBefore(e);
			else r.setStartAfter(e);
			return r;
		}
	}
	// Nothing to stand beside: inside the innermost first or last element (an empty cell or item)
	let inner: Element = block;
	for (let c = atStart ? inner.firstElementChild : inner.lastElementChild; c && !c.matches(NO_TEXT); c = atStart ? inner.firstElementChild : inner.lastElementChild) inner = c;
	if (inner.matches(NO_TEXT) || inner.querySelector(NO_TEXT)) return null;
	r.selectNodeContents(inner);
	r.collapse(atStart);
	return r;
}

/**
 * A collapsed range at the start or end of a column's text, always inside a
 * block: at the edge of the first or last text (past a rule or an embed that
 * starts the column), inside the first or last table cell, or, when the column
 * ends with something that holds no text (a table, a rule, an embed), in a
 * typing line after it. A caret left between blocks would make typing land as
 * bare text in the column.
 */
export function edgeCaret(content: Element, atStart: boolean): Range {
	const doc = content.ownerDocument!;
	const r = doc.createRange();
	const kids = Array.from(content.childNodes).filter(significant);
	if (!kids.length) {
		r.selectNodeContents(content);
		r.collapse(atStart);
		return r;
	}
	if (atStart) {
		// The first text, past rules and embeds (a table's first cell counts)
		for (const k of kids) {
			if (k.nodeType === 3) {
				r.setStart(k, 0);
				return r;
			}
			const el = k as Element;
			if (el.matches(NO_TEXT) && !el.matches('table')) continue;
			const spot = edgeSpot(el, true);
			if (spot) return spot;
		}
	}
	const edge = kids[kids.length - 1];
	if (edge.nodeType === 3) {
		r.setStart(edge, (edge as Text).length);
		return r;
	}
	const el = edge as Element;
	const spot = el.matches(NO_TEXT) ? null : edgeSpot(el, false);
	if (spot) return spot;
	const p = typingLine(doc);
	el.after(p);
	r.setStart(p, 0);
	return r;
}

/**
 * Where a caret can be typed at: `resolveCaret`, and for a collapsed position
 * that stays a gap (beside a table or atom with no text holder on that side),
 * a typing line made at the gap with the caret in it. The only function that
 * makes typing lines for a `Pos`. Returns the position to use.
 */
export function ensureCaretBlock(root: Element, pos: Pos): Pos {
	const p = resolveCaret(root, pos);
	if (!p.gap) return p;
	let container: Element | null = root;
	for (const i of p.block) container = container?.children[i] ?? null;
	if (!container) return p;
	const line = typingLine(root.ownerDocument);
	const before = container.children[p.offset] ?? null;
	container.insertBefore(line, before);
	return { block: pathOf(root, line), offset: 0 };
}

/** What the navigation code needs from the canvas. */
export interface NavHost {
	readonly doc: Document;
	readonly win: Window;
	colOf(node: Node | null): string | null;
	content(colId: string): HTMLElement | null;
	/** Record the live selection as the stored one (Canvas.sel). */
	saveSelection(): void;
}

/**
 * Caret placement after navigation, bound to a canvas: keys and pointer
 * presses only (see the file comment).
 */
export class CaretNav {
	/** The last ArrowDown's check still to run (the next key runs it first). */
	private pendingDown: (() => void) | null = null;
	/** A navigation key is down: its keyup puts a caret left between blocks into one. */
	private navKey = false;

	constructor(private host: NavHost) {}

	/** Capture-phase keydown on the canvas document. */
	keyDown(e: KeyboardEvent): void {
		// The last ArrowDown's check first, so a key typed straight after goes where it left the caret
		this.pendingDown?.();
		this.navKey = isNavKey(e.key);
		const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented;
		if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && plain && this.cellVertical(e.key === 'ArrowDown')) {
			e.preventDefault();
			return;
		}
		if (e.key === 'ArrowDown' && plain) this.downPastBlocks();
		if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented && this.overIcon(e.key === 'ArrowLeft', e.shiftKey)) e.preventDefault();
	}

	/**
	 * ArrowLeft or ArrowRight (with Shift, extending) beside an icon (an empty
	 * element with a class): over it as one unit. Browsers jump an icon with
	 * no width to the block's edge, or step into it.
	 */
	private overIcon(back: boolean, extend: boolean): boolean {
		const host = this.host;
		const sel = host.doc.getSelection();
		const f = sel?.focusNode;
		if (!sel || !f || (!extend && !sel.isCollapsed)) return false;
		const colId = host.colOf(f);
		const root = colId && colId !== PENDING_COL ? host.content(colId) : null;
		const p = root && posFromDom(root, f, sel.focusOffset);
		const icon = p && !p.gap && iconBeside(root!, p, back);
		if (!icon) return false;
		const i = Array.prototype.indexOf.call(icon.parentNode!.childNodes, icon) + (back ? 0 : 1);
		if (extend) sel.extend(icon.parentNode!, i);
		else sel.collapse(icon.parentNode!, i);
		host.saveSelection();
		return true;
	}

	/**
	 * ArrowDown (ArrowUp) on the last (first) line of a table cell: the cell
	 * below (above) in the same column, at the caret's x where it can, or out
	 * of the table from the last (first) row (before a table that starts the
	 * column: a point between blocks, where typing makes a line). Chrome and
	 * Safari go to the next cell of the row instead, and Firefox can't leave
	 * a table that starts the column. Returns true when it moved the caret.
	 */
	private cellVertical(down: boolean): boolean {
		const host = this.host;
		const sel = host.doc.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return false;
		const r = sel.getRangeAt(0);
		const colId = host.colOf(r.startContainer);
		const content = colId ? host.content(colId) : null;
		if (!content || colId === PENDING_COL) return false;
		const start = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement;
		const at = caretRect(r);
		const cell = start?.closest('td, th, caption');
		const table = cell?.closest('table') as HTMLTableElement | null | undefined;
		let to: Range | null = null;
		if (!cell || !table || !content.contains(table)) {
			// ArrowUp from the first line of the block after a table: the last row's cell under the caret
			let block: Node | null = start;
			while (block && block.parentNode !== content) block = block.parentNode;
			let prev = block?.previousSibling;
			while (prev && !significant(prev)) prev = prev.previousSibling;
			if (down || !block || !(prev as Element | null)?.matches?.('table') || !onEdgeLine(r, block as Element, at, false)) return false;
			const rows = (prev as HTMLTableElement).rows;
			const x = at ? at.left : 0;
			to = rows.length ? caretInCell(cellAtX(rows[rows.length - 1], x), x, false) : null;
		} else {
			if (!onEdgeLine(r, cell, at, down)) return false;
			const x = at ? at.left : cell.getBoundingClientRect().left;
			const rows = Array.from(table.rows);
			const caption = table.caption;
			// The row past the caret's cell (past every row it spans, going down); from the caption, the first
			const i = cell === caption ? (down ? 0 : -1) : rows.indexOf(cell.parentElement as HTMLTableRowElement) + (down ? (cell as HTMLTableCellElement).rowSpan || 1 : -1);
			const next = rows[i];
			if (next) to = caretInCell(cellAtX(next, x), x, down);
			else if (!down && caption && cell !== caption) to = caretInCell(caption, x, false);
			else to = outOfTable(content, table, down);
		}
		if (!to) return false;
		sel.removeAllRanges();
		sel.addRange(to);
		host.saveSelection();
		return true;
	}


	/** Keyup on the canvas document: a navigation key's caret goes into a block. */
	keyUp(e: KeyboardEvent): void {
		if (!this.navKey || !isNavKey(e.key)) return;
		this.navKey = false;
		this.caretIntoBlock();
	}

	/** A pointer press ended: a caret the pointer left between blocks goes into one. */
	pointerUp(): void {
		this.caretIntoBlock();
	}

	/**
	 * A caret between blocks (beside a table or a rule, after a click in the
	 * space around one or an arrow key out of one) would make typing land as
	 * bare text in the column: move it into the block before or after. After a
	 * table, rule or embed that ends the column, it goes into a typing line (an
	 * empty paragraph that isn't saved until it's typed in). Between two such
	 * blocks, or before one that starts the column, nothing changes: typing
	 * there makes a typing line (ensureCaretBlock), so a click or an arrow key
	 * never moves the content.
	 */
	caretIntoBlock(): false | 'moved' | 'line' {
		const host = this.host;
		const sel = host.doc?.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return false;
		const r = sel.getRangeAt(0);
		let content = r.startContainer as Element;
		let at = r.startOffset;
		// Inside an embed (Firefox, an arrow key onto one): typing there is lost. After it instead.
		const unit = (content.nodeType === 1 ? content : content.parentElement)?.closest?.('[data-bf-embed]');
		if (unit?.parentElement && host.colOf(unit)) {
			at = Array.prototype.indexOf.call(unit.parentElement.childNodes, unit) + 1;
			content = unit.parentElement;
			if (!content.hasAttribute('data-bf-content')) {
				const after = host.doc.createRange();
				after.setStart(content, at);
				sel.removeAllRanges();
				sel.addRange(after);
				host.saveSelection();
				return 'moved';
			}
		}
		// In the white space between two blocks (Firefox, and Chrome after a table),
		// in a table but outside its cells (Firefox, an arrow key out of the last row),
		// or in a rule (Firefox, a click just above one)
		while ((content.nodeType === 3 ? !significant(content) : content.matches('table,thead,tbody,tfoot,tr,colgroup,hr')) && content.parentElement) {
			const end = content.nodeType === 1 && content.childNodes.length > 0 && at >= content.childNodes.length;
			at = Array.prototype.indexOf.call(content.parentElement.childNodes, content) + (end ? 1 : 0);
			content = content.parentElement;
		}
		if (content.nodeType !== 1 || !content.hasAttribute('data-bf-content') || content.getAttribute('data-bf-content') === PENDING_COL) return false;
		const kids = Array.from(content.childNodes);
		let before: Node | undefined;
		for (let i = at - 1; i >= 0 && !before; i--) if (significant(kids[i])) before = kids[i];
		let after: Node | undefined;
		for (let i = at; i < kids.length && !after; i++) if (significant(kids[i])) after = kids[i];
		// Bare text already there, or an empty column: leave it to the browser
		if (before?.nodeType === 3 || after?.nodeType === 3 || (!before && !after)) return false;
		const prev = before as Element | undefined;
		const next = after as Element | undefined;
		let to = prev && !prev.matches(NO_TEXT) ? edgeSpot(prev, false) : null;
		if (!to && next && !next.matches(NO_TEXT)) to = edgeSpot(next, true);
		let made = false;
		if (!to) {
			if (next) return false;
			const p = typingLine(host.doc);
			if (prev) prev.after(p);
			else next!.before(p);
			to = host.doc.createRange();
			to.setStart(p, 0);
			made = true;
		}
		sel.removeAllRanges();
		sel.addRange(to);
		host.saveSelection();
		return made ? 'line' : 'moved';
	}

	/**
	 * ArrowDown from the last line before a table, rule or embed: browsers
	 * can't always go past one (Chrome stays on the line when it ends the
	 * column, Firefox goes into an embed). When the caret hasn't left the line,
	 * it goes on to the text after them, or a typing line when they end the
	 * column.
	 */
	private downPastBlocks(): void {
		const host = this.host;
		const sel = host.doc.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return;
		const r = sel.getRangeAt(0);
		const colId = host.colOf(r.startContainer);
		const content = colId ? host.content(colId) : null;
		if (!content || colId === PENDING_COL) return;
		let block: Node | null = r.startContainer;
		while (block && block.parentNode !== content) block = block.parentNode;
		if (!block || block.nodeType !== 1 || (block as Element).matches(NO_TEXT)) return;
		let next = block.nextSibling;
		while (next && !significant(next)) next = next.nextSibling;
		if (!next || next.nodeType !== 1 || !(next as Element).matches(NO_TEXT)) return;
		const node = r.startContainer;
		const offset = r.startOffset;
		const top = r.getBoundingClientRect().top;
		const check = () => {
			this.pendingDown = null;
			const now = host.doc.getSelection();
			if (!now?.rangeCount || !now.isCollapsed) return;
			const nr = now.getRangeAt(0);
			const same = nr.startContainer === node && nr.startOffset === offset;
			const inBlock = (block as Element).contains(nr.startContainer);
			const sameLine = inBlock && Math.abs(nr.getBoundingClientRect().top - top) < 2;
			// Where it went: into the blocks with no text, or between blocks, is stuck too
			let at: Node | null = nr.startContainer;
			while (at && at.parentNode !== content) at = at.parentNode;
			const stuck = nr.startContainer === content || !at || (at.nodeType === 1 ? (at as Element).matches(NO_TEXT) && !(at as Element).matches('table') : !significant(at));
			if (!same && !sameLine && !stuck) return;
			// The first text after the blocks with none, else a typing line at the end
			let n: Node | null = next;
			while (n && (!significant(n) || (n.nodeType === 1 && (n as Element).matches(NO_TEXT) && !(n as Element).matches('table')))) n = n.nextSibling;
			const to = n && n.nodeType === 1 ? edgeSpot(n as Element, true) : null;
			const range = to ?? edgeCaret(content, false);
			now.removeAllRanges();
			now.addRange(range);
			host.saveSelection();
		};
		this.pendingDown = check;
		host.win.setTimeout(() => this.pendingDown === check && check(), 0);
	}
}

/** The caret's box: the collapsed range's, else the character or element beside it (null in an empty block). */
function caretRect(r: Range): DOMRect | null {
	const b = r.getBoundingClientRect();
	if (b.height) return b;
	const t = r.cloneRange();
	const n = r.startContainer;
	const o = r.startOffset;
	if (n.nodeType === 3) {
		if (o) t.setStart(n, o - 1);
		else if ((n as Text).length) t.setEnd(n, 1);
	} else {
		const c = n.childNodes[o] ?? n.childNodes[o - 1];
		if (c) t.selectNode(c);
	}
	const rc = t.getBoundingClientRect();
	return rc.height ? rc : null;
}

/** Whether no line of the cell's content lies below (above) the caret's line. */
function onEdgeLine(r: Range, cell: Element, at: DOMRect | null, down: boolean): boolean {
	if (!at) return true;
	const rest = r.cloneRange();
	if (down) rest.setEnd(cell, cell.childNodes.length);
	else rest.setStart(cell, 0);
	for (const rc of Array.from(rest.getClientRects())) {
		if (!rc.height) continue;
		if (down ? rc.top >= at.bottom - 1 : rc.bottom <= at.top + 1) return false;
	}
	return true;
}

/** The cell of a row under x (the nearest one when none spans it). */
function cellAtX(row: HTMLTableRowElement, x: number): Element {
	const cells = Array.from(row.cells);
	let best = cells[0];
	let gap = Infinity;
	for (const c of cells) {
		const b = c.getBoundingClientRect();
		const d = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
		if (d < gap) [best, gap] = [c, d];
	}
	return best;
}

/** A caret in a cell on its first (last) line, at x when the browser can say where that is. */
function caretInCell(cell: Element | undefined, x: number, top: boolean): Range | null {
	if (!cell) return null;
	const edge = edgeSpot(cell, top);
	const line = edge && caretRect(edge);
	const at = line && pointAt(cell.ownerDocument, x, line.top + line.height / 2);
	if (at && cell.contains(at.node) && (at.node.nodeType === 3 || at.node !== cell)) {
		const r = cell.ownerDocument.createRange();
		r.setStart(at.node, at.offset);
		return r;
	}
	if (edge) return edge;
	const r = cell.ownerDocument.createRange();
	r.selectNodeContents(cell);
	r.collapse(top);
	return r;
}

/**
 * Out of a table from its last (first) row: the text after (before) it, past
 * rules and embeds; a typing line after a table that ends the column, or the
 * place before one that starts it (typing there makes a line). Null for a
 * table inside another block with nothing beside it (the browser's own).
 */
function outOfTable(content: Element, table: Element, down: boolean): Range | null {
	for (let n = down ? table.nextSibling : table.previousSibling; n; n = down ? n.nextSibling : n.previousSibling) {
		if (!significant(n)) continue;
		// (bare text beside it, legacy content: the browser's own)
		if (n.nodeType === 3) return null;
		const el = n as Element;
		if (el.matches(NO_TEXT) && !el.matches('table')) continue;
		const spot = edgeSpot(el, down);
		if (spot) return spot;
	}
	if (table.parentElement !== content) return null;
	if (down) return edgeCaret(content, false);
	const r = content.ownerDocument!.createRange();
	r.setStart(content, Array.prototype.indexOf.call(content.childNodes, table));
	return r;
}

const isNavKey = (key: string) => /^(Arrow|Page|Home$|End$)/.test(key);
