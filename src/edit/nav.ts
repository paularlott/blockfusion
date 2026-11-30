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
import { pathOf, resolveCaret, type Pos } from './position';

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
		if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.downPastBlocks();
		if (e.key === 'ArrowUp' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.upPastTable();
	}

	/**
	 * ArrowUp from the first line of a table that starts the column: Chrome
	 * puts the caret before the table, Firefox can't leave the cell. When the
	 * caret hasn't left that line, it goes before the table (a point between
	 * blocks: typing or pasting there makes a line, ensureCaretBlock).
	 */
	private upPastTable(): void {
		const host = this.host;
		const sel = host.doc.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return;
		const r = sel.getRangeAt(0);
		const colId = host.colOf(r.startContainer);
		const content = colId ? host.content(colId) : null;
		if (!content || colId === PENDING_COL) return;
		let block: Node | null = r.startContainer;
		while (block && block.parentNode !== content) block = block.parentNode;
		if (!block || block.nodeType !== 1 || !(block as Element).matches('table')) return;
		for (let n = block.previousSibling; n; n = n.previousSibling) if (significant(n)) return;
		const node = r.startContainer;
		const offset = r.startOffset;
		const top = r.getBoundingClientRect().top;
		const table = block as Element;
		host.win.setTimeout(() => {
			const now = host.doc.getSelection();
			if (!now?.rangeCount || !now.isCollapsed) return;
			const nr = now.getRangeAt(0);
			if (!table.contains(nr.startContainer)) return;
			const same = nr.startContainer === node && nr.startOffset === offset;
			const rect = nr.getBoundingClientRect();
			// Still on the line it was on (or a line below: nowhere above to go in the table)
			if (!same && !(rect.top >= top - 2 && (rect.top || rect.bottom))) return;
			const before = host.doc.createRange();
			before.setStart(content, Array.prototype.indexOf.call(content.childNodes, table));
			now.removeAllRanges();
			now.addRange(before);
			host.saveSelection();
		}, 0);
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
	 * blocks, or before one that starts the column, nothing changes until the
	 * author types (`typing`): only then is a typing line made there, so a click
	 * or an arrow key never moves the content.
	 */
	caretIntoBlock(typing = false): false | 'moved' | 'line' {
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
			if (next && !typing) return false;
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

const isNavKey = (key: string) => /^(Arrow|Page|Home$|End$)/.test(key);
