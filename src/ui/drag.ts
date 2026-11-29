/**
 * Pointer drags inside the canvas: a row by its handle (reorder rows), a
 * column by its handle (reorder within its row, or move to another row),
 * and the grip between two columns (resize the pair on the grid).
 *
 * These are mouse and touch conveniences. Every one has a keyboard route on
 * the handles (Alt+arrows, Make wider/narrower, the handle menus), so the
 * resize grips are aria-hidden and out of the tab order.
 *
 * A press on a handle only becomes a drag after the pointer moves 4px, so a
 * plain click still opens the handle's menu. Escape cancels a drag. The
 * change is made on release, as one undo step through the structure
 * commands (which announce the result and put focus on the moved handle).
 */
import { moveColToCmd, moveRowToCmd, resizePairCmd } from '../commands/structure';
import type { Editor, FocusTarget } from '../editor';
import { findCol, findRow, rowIndex, snapSpan, spanAt } from '../model/doc';
import { textOffsetOf } from './canvas';
import { closeMenus } from './menu';

/** Movement before a press on a handle becomes a drag (px). */
const THRESHOLD = 4;
/** Distance from the top or bottom of the visible area where dragging scrolls (px). */
const EDGE = 48;
/** Fastest auto-scroll, in px a frame. */
const MAX_SPEED = 18;

type Kind = 'row' | 'col' | 'resize';

interface Session {
	kind: Kind;
	pointerId: number;
	/** The element the press started on (gets pointer capture). */
	el: HTMLElement;
	rowId: string;
	colId?: string;
	started: boolean;
	/** Escape pressed: ignore the rest of this press. */
	cancelled: boolean;
	startX: number;
	startY: number;
	/** Latest pointer position, in the top window's viewport. */
	topX: number;
	topY: number;
	/** Where a release would drop, or null for nowhere. */
	drop: { rowId?: string; index: number } | null;
	/** Resize: the pair's left edge and width in canvas px, their combined span, the spans now and at the start. */
	pairLeft: number;
	pairWidth: number;
	total: number;
	span: number;
	startSpan: number;
	nextId?: string;
	/** The caret before the press, put back after the change (a mouse drag shouldn't take it away). */
	caret: FocusTarget;
}

export class CanvasDrag {
	private s: Session | null = null;
	private frame = 0;
	/** A click straight after a drag (on the handle) is not a click. */
	private swallowUntil = 0;
	private offs: Array<() => void> = [];
	private chipText = '';

	constructor(private editor: Editor) {}

	get active(): boolean {
		return !!this.s?.started;
	}

	/** The canvas document loaded: catch the click that ends a drag. */
	attach(doc: Document): void {
		doc.addEventListener(
			'click',
			(e) => {
				if (performance.now() < this.swallowUntil) {
					e.preventDefault();
					e.stopPropagation();
					this.swallowUntil = 0;
				}
			},
			true,
		);
	}

	/**
	 * A press in the canvas. Returns true when it was taken (a resize grip),
	 * so the editor does nothing else with it. A press on a handle is only
	 * watched: it may still be a click.
	 */
	onPointerDown(e: PointerEvent): boolean {
		if (e.button !== 0 || !e.isPrimary) return false;
		// A new press: whatever click a finished drag was waiting to swallow is not coming
		this.swallowUntil = 0;
		if (this.s) this.end();
		const t = e.target as Element;
		const grip = t.closest?.('.bf-col-grip') as HTMLElement | null;
		const handle = t.closest?.('[data-bf-handle]') as HTMLElement | null;
		if (!grip && !handle) return false;
		const kind: Kind = grip ? 'resize' : handle!.getAttribute('data-bf-handle') === 'row' ? 'row' : 'col';
		const el = (grip ?? handle)!;
		const colEl = grip?.closest('[data-bf-col]');
		const rowId = grip ? (grip.closest('[data-bf-row]')?.getAttribute('data-bf-row') ?? '') : (handle!.getAttribute('data-bf-for-row') ?? '');
		const colId = grip ? (colEl?.getAttribute('data-bf-col') ?? undefined) : (handle!.getAttribute('data-bf-for-col') ?? undefined);
		if (!rowId || (kind !== 'row' && !colId)) return false;
		const top = this.toTop(e.clientX, e.clientY);
		this.s = {
			kind,
			pointerId: e.pointerId,
			el,
			rowId,
			colId,
			started: false,
			cancelled: false,
			startX: top.x,
			startY: top.y,
			topX: top.x,
			topY: top.y,
			drop: null,
			pairLeft: 0,
			pairWidth: 0,
			total: 0,
			span: 0,
			startSpan: 0,
			caret: this.caret(),
		};
		this.listen();
		if (kind === 'resize') {
			// A grip does nothing but resize: start straight away, no text selection
			e.preventDefault();
			if (!this.startResize()) {
				this.end();
				return true;
			}
			this.begin();
		}
		return kind === 'resize';
	}

	/** Where the caret is in a column's text, if it is in one. */
	private caret(): FocusTarget {
		const d = this.editor.canvas.doc;
		const el = d.activeElement as HTMLElement | null;
		const colId = el?.getAttribute?.('data-bf-content');
		const sel = d.getSelection();
		if (!el || !colId || !sel?.rangeCount || !sel.focusNode || !el.contains(sel.focusNode)) return null;
		return { kind: 'col', id: colId, offset: textOffsetOf(el, sel.focusNode, sel.focusOffset) };
	}

	/** What a drag item is called, for the chip and the announcement. */
	private itemName(s: Session): string {
		const doc = this.editor.doc;
		if (s.kind === 'row') return `row ${rowIndex(doc, s.rowId) + 1}`;
		const ref = findCol(doc, s.colId!);
		if (!ref) return 'column';
		if (s.kind === 'resize') return `columns ${ref.colIndex + 1} and ${ref.colIndex + 2} of row ${ref.rowIndex + 1}`;
		return `column ${ref.colIndex + 1} of row ${ref.rowIndex + 1}`;
	}

	/* ------------------------------------------------------------ events */

	private listen(): void {
		const cd = this.editor.canvas.doc;
		const move = (e: PointerEvent) => this.onMove(e);
		const up = (e: PointerEvent) => this.onUp(e);
		const cancel = (e: PointerEvent) => {
			if (this.s && e.pointerId === this.s.pointerId) this.end();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || !this.s?.started || this.s.cancelled) return;
			e.preventDefault();
			e.stopPropagation();
			this.cancel();
		};
		// Moves outside the canvas reach the top page (no capture yet, or after a re-render)
		const topMove = (e: PointerEvent) => {
			if (this.s && e.pointerId === this.s.pointerId) this.update(e.clientX, e.clientY);
		};
		const topUp = (e: PointerEvent) => {
			if (this.s && e.pointerId === this.s.pointerId) this.finish();
		};
		cd.addEventListener('pointermove', move, true);
		cd.addEventListener('pointerup', up, true);
		cd.addEventListener('pointercancel', cancel, true);
		cd.addEventListener('keydown', key, true);
		document.addEventListener('pointermove', topMove, true);
		document.addEventListener('pointerup', topUp, true);
		document.addEventListener('keydown', key, true);
		this.offs.push(() => {
			cd.removeEventListener('pointermove', move, true);
			cd.removeEventListener('pointerup', up, true);
			cd.removeEventListener('pointercancel', cancel, true);
			cd.removeEventListener('keydown', key, true);
			document.removeEventListener('pointermove', topMove, true);
			document.removeEventListener('pointerup', topUp, true);
			document.removeEventListener('keydown', key, true);
		});
	}

	/** Canvas viewport coordinates to the top window's. */
	private toTop(x: number, y: number): { x: number; y: number } {
		const f = this.editor.canvas.iframe;
		const r = f.getBoundingClientRect();
		return { x: x + r.left + f.clientLeft, y: y + r.top + f.clientTop };
	}

	/** The top window's coordinates to the canvas viewport's. */
	private toCanvas(x: number, y: number): { x: number; y: number } {
		const f = this.editor.canvas.iframe;
		const r = f.getBoundingClientRect();
		return { x: x - r.left - f.clientLeft, y: y - r.top - f.clientTop };
	}

	private onMove(e: PointerEvent): void {
		const s = this.s;
		if (!s || e.pointerId !== s.pointerId) return;
		const top = this.toTop(e.clientX, e.clientY);
		this.update(top.x, top.y);
	}

	private update(topX: number, topY: number): void {
		const s = this.s;
		if (!s || s.cancelled) return;
		s.topX = topX;
		s.topY = topY;
		if (!s.started) {
			if (Math.hypot(topX - s.startX, topY - s.startY) < THRESHOLD) return;
			this.begin();
		}
		this.track();
	}

	private onUp(e: PointerEvent): void {
		if (this.s && e.pointerId === this.s.pointerId) this.finish();
	}

	/* ------------------------------------------------------------ phases */

	/** The press became a drag. */
	private begin(): void {
		const s = this.s!;
		s.started = true;
		closeMenus();
		this.editor.toolbar.hideTips();
		try {
			s.el.setPointerCapture(s.pointerId);
		} catch {
			/* the pointer is already gone */
		}
		const html = this.editor.canvas.doc.documentElement;
		html.classList.add(s.kind === 'resize' ? 'bf-resizing' : 'bf-moving');
		this.markDragged(true);
		const name = this.itemName(s);
		this.editor.announce(
			s.kind === 'resize'
				? `Resizing ${name}. Release to set the widths, or press Escape to cancel.`
				: `Moving ${name}. Drop where the line shows, or press Escape to cancel.`,
		);
		if (s.kind !== 'resize') this.chipText = name.charAt(0).toUpperCase() + name.slice(1);
		this.frame = requestAnimationFrame(() => this.autoScroll());
	}

	/** Release: make the change, if there is one. */
	private finish(): void {
		const s = this.s;
		if (!s) return;
		if (!s.started || s.cancelled) {
			// Escape already undid it; the click that follows is not a click on the handle
			if (s.cancelled) this.swallowUntil = performance.now() + 400;
			this.end();
			return;
		}
		this.swallowUntil = performance.now() + 400;
		const { kind, rowId, colId, drop, span, startSpan, caret } = s;
		this.end();
		const ed = this.editor;
		// The caret stays where it was when there was one; otherwise focus goes to the moved item's handle
		const keep = caret ?? undefined;
		const back = () => {
			if (caret) ed.focusTarget(caret);
		};
		if (kind === 'row') {
			if (drop) moveRowToCmd(ed, rowId, drop.index, keep);
			else if (caret) back();
			else ed.canvas.focusHandle('row', rowId);
		} else if (kind === 'col') {
			if (drop?.rowId) moveColToCmd(ed, colId!, drop.rowId, drop.index, keep);
			else if (caret) back();
			else ed.canvas.focusHandle('col', colId!);
		} else if (span !== startSpan) resizePairCmd(ed, colId!, span, keep);
	}

	/** Escape: put everything back and wait for the release. */
	private cancel(): void {
		const s = this.s!;
		const what = s.kind === 'resize' ? 'Resize' : 'Move';
		s.cancelled = true;
		this.clearMarks();
		// Put the two columns back as they were (no re-render, so focus stays put)
		if (s.kind === 'resize' && s.span !== s.startSpan) {
			this.editor.canvas.previewPair(s.colId!, s.nextId!, s.startSpan, s.total - s.startSpan);
			s.span = s.startSpan;
		}
		this.editor.announce(`${what} cancelled`);
	}

	private end(): void {
		const s = this.s;
		this.s = null;
		cancelAnimationFrame(this.frame);
		for (const off of this.offs.splice(0)) off();
		if (!s) return;
		try {
			if (s.el.isConnected && s.el.hasPointerCapture?.(s.pointerId)) s.el.releasePointerCapture(s.pointerId);
		} catch {
			/* gone */
		}
		this.clearMarks(s);
	}

	private clearMarks(s = this.s): void {
		const c = this.editor.canvas;
		c.hideDropLine();
		c.removeOverlay('col-drop');
		c.removeOverlay('size');
		c.removeOverlay('chip');
		const html = c.doc?.documentElement;
		html?.classList.remove('bf-moving', 'bf-resizing');
		if (s) this.markDragged(false, s);
	}

	/** Fade the row or column being moved (found again each time: the canvas may re-render). */
	private markDragged(on: boolean, s = this.s): void {
		if (!s || s.kind === 'resize') return;
		const c = this.editor.canvas;
		for (const el of Array.from(c.doc.querySelectorAll('.bf-dragged'))) el.classList.remove('bf-dragged');
		if (!on) return;
		const el = s.kind === 'row' ? c.rowEl(s.rowId) : c.colEl(s.colId!);
		el?.classList.add('bf-dragged');
	}

	/* ------------------------------------------------------------ tracking */

	private track(): void {
		const s = this.s!;
		const { x, y } = this.toCanvas(s.topX, s.topY);
		this.markDragged(true);
		if (s.kind !== 'resize') {
			// The chip follows the pointer, just below and right of it
			const chip = this.editor.canvas.placeOverlay('chip', 'bf-drag-chip', { top: y + 16, left: x + 14 });
			if (chip.textContent !== this.chipText) chip.textContent = this.chipText;
		}
		if (s.kind === 'row') this.trackRow(y);
		else if (s.kind === 'col') this.trackCol(x, y);
		else this.trackResize(x);
	}

	private trackRow(y: number): void {
		const s = this.s!;
		const c = this.editor.canvas;
		const i = rowIndex(this.editor.doc, s.rowId);
		const index = c.dropIndexAt(y);
		// Dropping next to itself changes nothing: no line
		if (i < 0 || index === i || index === i + 1) {
			s.drop = null;
			c.hideDropLine();
			return;
		}
		s.drop = { index };
		c.showDropLine(index);
	}

	private trackCol(x: number, y: number): void {
		const s = this.s!;
		const c = this.editor.canvas;
		const ed = this.editor;
		s.drop = null;
		// The grid row under the pointer
		const rowEl = Array.from(c.root.querySelectorAll<HTMLElement>(':scope > [data-bf-row]')).find((r) => {
			const b = r.getBoundingClientRect();
			return y >= b.top && y <= b.bottom;
		});
		const rowId = rowEl?.getAttribute('data-bf-row');
		const row = rowId ? findRow(ed.doc, rowId) : undefined;
		const ref = findCol(ed.doc, s.colId!);
		if (!rowEl || !row || row.kind !== 'grid' || !ref) return c.removeOverlay('col-drop');
		const same = row.id === ref.row.id;
		if (!same && row.cols.length >= ed.columns) return c.removeOverlay('col-drop');
		const cols = Array.from(rowEl.querySelectorAll<HTMLElement>(':scope > [data-bf-col]'));
		const rects = cols.map((el) => el.getBoundingClientRect());
		let index = cols.length;
		for (let i = 0; i < rects.length; i++) {
			const r = rects[i];
			if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) {
				index = i;
				break;
			}
		}
		if (same && (index === ref.colIndex || index === ref.colIndex + 1)) return c.removeOverlay('col-drop');
		s.drop = { rowId: row.id, index };
		// A bar between the columns: halfway across the gap when they sit side by side
		let left: number;
		let top: number;
		let height: number;
		if (index < rects.length) {
			const r = rects[index];
			const prev = rects[index - 1];
			left = prev && Math.abs(prev.top - r.top) < 4 ? (prev.right + r.left) / 2 : r.left;
			top = r.top;
			height = r.height;
		} else {
			const r = rects[rects.length - 1];
			left = r.right;
			top = r.top;
			height = r.height;
		}
		c.placeOverlay('col-drop', 'bf-drop-line bf-drop-line-v', { top, left: left - 3, width: 6, height });
	}

	/** Measure the pair under a grip. */
	private startResize(): boolean {
		const s = this.s!;
		const ed = this.editor;
		const ref = findCol(ed.doc, s.colId!);
		const next = ref?.row.cols[ref.colIndex + 1];
		const a = ref && ed.canvas.colEl(ref.col.id);
		const b = next && ed.canvas.colEl(next.id);
		if (!ref || !next || !a || !b) return false;
		const bp = ed.options.breakpoint;
		const ra = a.getBoundingClientRect();
		const rb = b.getBoundingClientRect();
		s.nextId = next.id;
		s.pairLeft = ra.left;
		s.pairWidth = rb.right - ra.left;
		s.span = s.startSpan = spanAt(ref.col.span, bp, ed.columns);
		s.total = s.span + spanAt(next.span, bp, ed.columns);
		if (s.total < 2 || s.pairWidth <= 0) return false;
		this.showSize();
		return true;
	}

	private trackResize(x: number): void {
		const s = this.s!;
		const span = snapSpan(x - s.pairLeft, s.pairWidth, s.total);
		if (span !== s.span) {
			s.span = span;
			this.editor.canvas.previewPair(s.colId!, s.nextId!, span, s.total - span);
		}
		this.showSize();
	}

	/** The live "4 / 8" label above the boundary being dragged. */
	private showSize(): void {
		const s = this.s!;
		const c = this.editor.canvas;
		const a = c.colEl(s.colId!);
		if (!a) return;
		const r = a.getBoundingClientRect();
		const label = c.placeOverlay('size', 'bf-size-label', { top: Math.max(r.top, 0) + 20, left: r.right - 32 });
		label.textContent = `${s.span} / ${s.total - s.span}`;
	}

	/* ------------------------------------------------------------ auto-scroll */

	/**
	 * Near the top or bottom of what can be seen, scroll: the canvas itself
	 * when it has a fixed height, otherwise the page around the editor. The
	 * top edge is below the editor's sticky toolbar.
	 */
	private autoScroll(): void {
		const s = this.s;
		if (!s?.started) return;
		this.frame = requestAnimationFrame(() => this.autoScroll());
		if (s.cancelled) return;
		const c = this.editor.canvas;
		const frame = c.iframe.getBoundingClientRect();
		const inner = c.doc.scrollingElement as HTMLElement | null;
		const scrollsInside = !!inner && inner.scrollHeight > inner.clientHeight + 1;
		let topEdge: number;
		let bottomEdge: number;
		if (scrollsInside) {
			topEdge = frame.top;
			bottomEdge = frame.bottom;
		} else {
			const header = this.editor.root.querySelector<HTMLElement>('.bf-header');
			const sticky = header && getComputedStyle(header).position === 'sticky';
			topEdge = sticky ? Math.max(0, header!.getBoundingClientRect().bottom) : 0;
			bottomEdge = window.innerHeight;
		}
		const y = s.topY;
		let dy = 0;
		if (y < topEdge + EDGE) dy = -Math.ceil(((topEdge + EDGE - y) / EDGE) * MAX_SPEED);
		else if (y > bottomEdge - EDGE) dy = Math.ceil(((y - (bottomEdge - EDGE)) / EDGE) * MAX_SPEED);
		if (!dy) return;
		dy = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, dy));
		const target = scrollsInside ? null : scrollParent(c.iframe);
		const before = scrollsInside ? inner!.scrollTop : target ? target.scrollTop : window.scrollY;
		if (scrollsInside) inner!.scrollTop += dy;
		else if (target) target.scrollTop += dy;
		else window.scrollBy(0, dy);
		const after = scrollsInside ? inner!.scrollTop : target ? target.scrollTop : window.scrollY;
		if (after !== before) this.track();
	}

	destroy(): void {
		this.end();
	}
}

/** The nearest ancestor of an element that scrolls vertically, or null for the window. */
function scrollParent(el: Element): HTMLElement | null {
	for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
		const oy = getComputedStyle(p).overflowY;
		if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 1) return p;
	}
	return null;
}
