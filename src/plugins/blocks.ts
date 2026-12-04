/**
 * The block library: an insert popover next to where it was opened (the
 * toolbar's Blocks button, or Add block at the end of the page), with search,
 * categories and a grid of blocks. Click or Enter inserts; dragging places a
 * block anywhere. Blocks come from the built-in set, the `blocks` option,
 * `blocksUrl`, or plugins calling `editor.addBlocks()`. Inserting converts to
 * the active framework.
 */
import { DEFAULT_BLOCKS } from '../blocks/defaults';
import { BLOCK_DRAG_TYPE, type Editor } from '../editor';
import type { Block, Row } from '../model/types';
import type { Plugin } from '../types';
import { h, nextId } from '../ui/dom';
import type { InsertAt } from '../commands/structure';
import { findRow } from '../model/doc';
import { layoutPreview } from '../ui/dialogs/layout';
import { CentredPopover } from '../ui/popover';

/**
 * The page widths a block preview is laid out at, before it is scaled to its
 * card: the first at which its columns sit side by side as they will on a
 * desktop (frameworks start columns at different widths, from 768px to over
 * 1024px, and a block may use wider breakpoints).
 */
const PREVIEW_WIDTHS = [1100, 1300, 1500];
/** Space kept around the block in a preview, in page pixels. */
const PREVIEW_PAD = 16;

function rowsOf(editor: Editor, block: Block): Row[] {
	try {
		return editor.blockRows(block);
	} catch {
		/* unparseable HTML block: no preview */
		return [];
	}
}

/** A schematic preview of a block: one bar per row, split by span. */
function schemaPreview(rows: Row[]): HTMLElement {
	const box = h('span', { className: 'bf-block-thumb bf-block-schema', 'aria-hidden': 'true' });
	for (const r of rows.slice(0, 3)) {
		box.append(r.kind === 'raw' ? layoutPreview([1]) : layoutPreview(r.cols.map((c) => c.span.md ?? c.span.sm ?? c.span.base)));
	}
	return box;
}

/**
 * A block's preview: its thumbnail when it has one; else, with live previews,
 * a box that shows the block as it will be inserted (loaded by the popover when
 * the card scrolls into view), with the schematic until it loads; else the
 * schematic.
 */
function blockPreview(block: Block, rows: Row[], live: boolean): HTMLElement {
	if (block.thumbnail) return h('img', { src: block.thumbnail, alt: '', className: 'bf-block-thumb' });
	if (!live || !rows.length) return schemaPreview(rows);
	const schema = schemaPreview(rows);
	schema.classList.remove('bf-block-thumb');
	return h('span', { className: 'bf-block-thumb bf-block-live', 'aria-hidden': 'true' }, schema);
}

/**
 * Scale a loaded preview to its box: the block's own extent (not the page's
 * margins) fills the width, centred when shorter than the box and cut off at
 * the bottom when taller.
 */
function fitPreview(box: HTMLElement, frame: HTMLIFrameElement): void {
	const d = frame.contentDocument;
	if (!d?.body) return;
	const { width, height: boxHeight } = box.getBoundingClientRect();
	if (!width) return;
	let left = Infinity;
	let right = -Infinity;
	let top = Infinity;
	let bottom = -Infinity;
	for (const el of Array.from(d.body.children)) {
		const r = el.getBoundingClientRect();
		if (!r.width && !r.height) continue;
		left = Math.min(left, r.left);
		right = Math.max(right, r.right);
		top = Math.min(top, r.top);
		bottom = Math.max(bottom, r.bottom);
	}
	if (!(right > left)) return;
	left -= PREVIEW_PAD;
	top -= PREVIEW_PAD;
	const w = right - left + PREVIEW_PAD;
	const h = bottom - top + PREVIEW_PAD;
	const scale = width / w;
	frame.style.height = `${Math.ceil(bottom + PREVIEW_PAD)}px`;
	const y = Math.max(0, (boxHeight - h * scale) / 2);
	frame.style.transform = `translate(${-left * scale}px, ${y - top * scale}px) scale(${scale})`;
	// The box around a short block in the page's own background (a dark theme's, say)
	const view = d.defaultView;
	const clear = (c: string) => !c || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c);
	const bg = view ? [d.body, d.documentElement].map((el) => view.getComputedStyle(el).backgroundColor).find((c) => !clear(c)) : undefined;
	box.style.background = bg ?? '';
	box.classList.add('bf-live-ready');
}

/** Insert a block after the current row (at the end when there is none). */
export function insertBlock(editor: Editor, block: Block): void {
	const rows = editor.blockRows(block);
	if (!rows.length) return editor.announce(`Block ${block.name} is empty`);
	editor.insertRowsAfterActive(rows, `Insert block ${block.name}`);
}

/** Where the popover was opened from, and where its blocks go. */
interface OpenArgs {
	anchor?: Element;
	where?: InsertAt;
}

function insertIndex(editor: Editor, where: InsertAt): number {
	if (where.at === 'end') return editor.doc.rows.length;
	const i = editor.doc.rows.findIndex((r) => r.id === where.rowId);
	if (i < 0) return editor.doc.rows.length;
	return where.at === 'after' ? i + 1 : i;
}

class BlockPopover {
	readonly pop: CentredPopover;
	private search: HTMLInputElement;
	private cat: HTMLSelectElement;
	private count: HTMLElement;
	private whereLine: HTMLElement;
	private grid: HTMLElement;
	private where: InsertAt = { at: 'end' };
	private anchor: Element | null = null;
	private dragging = false;
	/** Opened by typing "/": closing without a block types the slash after all. */
	private bySlash = false;
	private picked = false;
	/** The cards, built once for a set of blocks and a look, then filtered. */
	private cards: Array<{ block: Block; btn: HTMLButtonElement }> = [];
	private none: HTMLElement;
	private builtFor: { blocks: Block[]; key: string } | null = null;
	private observer: IntersectionObserver | null = null;
	private resizer: ResizeObserver | null = null;

	constructor(
		private editor: Editor,
		private live: boolean,
	) {

		this.pop = new CentredPopover(editor, {
			title: 'Add a block',
			className: 'bf-blockpop',
			busy: () => this.dragging,
			onClose: (refocus) => {
				this.anchor?.setAttribute('aria-expanded', 'false');
				// "/" then Escape (or the close button) types a slash, so an empty
				// line can still start with one
				if (refocus && this.bySlash && !this.picked && !this.dragging) {
					editor.canvas.restoreSelection();
					editor.insertText('/', 'Typing');
				}
				this.bySlash = false;
				editor.toolbar.update();
			},
		});
		this.search = h('input', { type: 'search', className: 'bf-input', autocomplete: 'off', placeholder: 'Search blocks', 'aria-label': 'Search blocks' }) as HTMLInputElement;
		this.cat = h('select', { className: 'bf-input bf-blockpop-cat', 'aria-label': 'Category' }) as HTMLSelectElement;
		this.count = h('p', { className: 'bf-hint bf-blockpop-count', role: 'status', 'aria-live': 'polite' });
		this.whereLine = h('p', { className: 'bf-hint bf-blockpop-where' });
		this.grid = h('div', { className: 'bf-blockpop-grid', role: 'group', 'aria-label': 'Blocks' });
		this.none = h('p', { className: 'bf-hint', hidden: true }, 'No blocks match.');
		this.pop.body.append(
			this.whereLine,
			h('div', { className: 'bf-blockpop-filters' }, this.search, this.cat),
			this.count,
			this.grid,
			h('p', { className: 'bf-hint bf-blockpop-foot' }, 'Enter adds a block here. Or drag one anywhere on the page.'),
		);

		this.search.addEventListener('input', () => this.filter());
		this.cat.addEventListener('change', () => this.filter());
		this.search.addEventListener('keydown', (e) => {
			if (e.key === 'ArrowDown' || (e.key === 'Enter' && this.buttons()[0])) {
				e.preventDefault();
				if (e.key === 'Enter') this.buttons()[0].click();
				else this.buttons()[0]?.focus();
			}
		});
		this.grid.addEventListener('keydown', (e) => this.onGridKey(e));
	}

	get isOpen(): boolean {
		return this.pop.isOpen;
	}

	close(refocus: boolean): void {
		this.pop.close(refocus);
	}

	private buttons(): HTMLButtonElement[] {
		return Array.from(this.grid.querySelectorAll<HTMLButtonElement>('.bf-block:not([hidden])'));
	}

	/** Arrow keys move through the grid by row and column. */
	private onGridKey(e: KeyboardEvent): void {
		const all = this.buttons();
		const i = all.indexOf(document.activeElement as HTMLButtonElement);
		if (i < 0) return;
		const top = all[0].offsetTop;
		const perRow = Math.max(1, all.filter((b) => b.offsetTop === top).length);
		let next = i;
		if (e.key === 'ArrowRight') next = i + 1;
		else if (e.key === 'ArrowLeft') next = i - 1;
		else if (e.key === 'ArrowDown') next = i + perRow;
		else if (e.key === 'ArrowUp') {
			if (i < perRow) {
				e.preventDefault();
				this.search.focus();
				return;
			}
			next = i - perRow;
		} else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = all.length - 1;
		else return;
		e.preventDefault();
		all[Math.max(0, Math.min(all.length - 1, next))].focus();
	}

	/** Build the cards (again only when the blocks or how the page looks have changed), then filter them. */
	render(): void {
		const ed = this.editor;
		const key = `${ed.converter.id}|${this.live ? ed.canvas.previewDoc('').key : ''}`;
		if (this.builtFor?.blocks !== ed.blocks || this.builtFor.key !== key) this.build(key);
		this.filter();
	}

	private build(key: string): void {
		const ed = this.editor;
		this.builtFor = { blocks: ed.blocks, key };
		this.observer?.disconnect();
		this.resizer?.disconnect();
		this.observer = null;
		this.resizer = null;
		if (this.live && typeof IntersectionObserver !== 'undefined') {
			// A preview loads when its card comes near the visible part of the list
			this.observer = new IntersectionObserver(
				(entries) => {
					for (const e of entries) {
						if (!e.isIntersecting) continue;
						this.observer?.unobserve(e.target);
						const card = this.cards.find((c) => c.btn.contains(e.target));
						if (card) this.loadPreview(e.target as HTMLElement, card.block);
					}
				},
				{ root: this.grid, rootMargin: '200px 0px' },
			);
		}
		if (this.live && typeof ResizeObserver !== 'undefined') {
			// The cards change width with the popover: fit the loaded previews again
			let last = -1;
			this.resizer = new ResizeObserver(() => {
				const w = this.grid.clientWidth;
				if (w === last) return;
				last = w;
				for (const f of Array.from(this.grid.querySelectorAll<HTMLIFrameElement>('.bf-live-ready > iframe'))) fitPreview(f.parentElement!, f);
			});
			this.resizer.observe(this.grid);
		}
		this.cards = [];
		this.grid.textContent = '';
		for (const b of ed.blocks) {
			const descId = b.description ? nextId('bf-bdesc') : undefined;
			const btn = h(
				'button',
				{ type: 'button', className: 'bf-block', 'aria-describedby': descId, draggable: 'true' },
				blockPreview(b, rowsOf(ed, b), this.live),
				h('span', { className: 'bf-block-name' }, b.name),
				b.description ? h('span', { className: 'bf-block-desc', id: descId! }, b.description) : null,
			);
			btn.addEventListener('click', () => {
				const rows = ed.blockRows(b);
				this.picked = true;
				this.close(true);
				if (!rows.length) return ed.announce(`Block ${b.name} is empty`);
				const at = insertIndex(ed, this.where);
				if (!ed.insertRowsAt(rows, at, `Insert block ${b.name}`)) return;
				// Carry on in the new block, as Add row does: its first column's
				// text, or the row's handle for an HTML row
				const row = ed.doc.rows[at];
				if (row) ed.focusTarget(row.kind !== 'raw' && row.cols[0] ? { kind: 'col', id: row.cols[0].id, atStart: true } : { kind: 'row-handle', id: row.id });
			});
			let rowsAtStart = 0;
			btn.addEventListener('dragstart', (e) => {
				rowsAtStart = ed.doc.rows.length;
				ed.draggedBlock = b;
				e.dataTransfer?.setData(BLOCK_DRAG_TYPE, b.id);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
				btn.classList.add('bf-dragging');
				// Let the page under the popover take the drop
				this.dragging = true;
				requestAnimationFrame(() => this.pop.el.classList.add('bf-pop-dragging'));
			});
			btn.addEventListener('dragend', (e) => {
				ed.draggedBlock = null;
				ed.canvas.hideDropLine();
				this.dragging = false;
				btn.classList.remove('bf-dragging');
				// Escape, or a drop where blocks can't go: back to the list, on
				// the same block. A drop on the page adds the block, and closes it.
				const dropped = e.dataTransfer?.dropEffect !== 'none' || ed.doc.rows.length !== rowsAtStart;
				if (dropped) return this.close(false);
				this.pop.el.classList.remove('bf-pop-dragging');
				btn.focus();
			});
			this.grid.append(btn);
			this.cards.push({ block: b, btn: btn as HTMLButtonElement });
			const box = btn.querySelector<HTMLElement>('.bf-block-live');
			if (box) {
				if (this.observer) this.observer.observe(box);
				else this.loadPreview(box, b);
			}
		}
		this.grid.append(this.none);
	}

	/** Show the block as it will be inserted, in a sandbox (no scripts run), scaled to its card. */
	private loadPreview(box: HTMLElement, block: Block): void {
		const ed = this.editor;
		const rows = rowsOf(ed, block);
		if (!rows.length || box.querySelector('iframe')) return;
		let html = '';
		try {
			// A box a row, to find each row's columns in the preview
			for (const row of rows) html += `<div data-bf-preview-row>${ed.converter.render({ rows: [row], columns: ed.doc.columns }, { rawMarkers: false })}</div>`;
		} catch {
			return;
		}
		// Rows whose columns should sit side by side (some span less than the row)
		const columns = ed.doc.columns ?? 12;
		const sideBySide = rows.map((r) => r.kind !== 'raw' && r.cols.length > 1 && r.cols.some((c) => Math.min(...Object.values(c.span)) < columns));
		const p = ed.canvas.previewDoc(html);
		const frame = h('iframe', { tabindex: '-1', title: '', sandbox: 'allow-same-origin' }) as HTMLIFrameElement;
		let step = 0;
		frame.style.width = `${PREVIEW_WIDTHS[0]}px`;
		frame.style.colorScheme = p.colorScheme;
		const stacked = (): boolean => {
			const boxes = Array.from(frame.contentDocument?.body.querySelectorAll(':scope > [data-bf-preview-row]') ?? []);
			return boxes.some((b, i) => {
				if (!sideBySide[i]) return false;
				const cells = Array.from(b.firstElementChild?.children ?? []);
				return cells.length > 1 && Math.abs(cells[0].getBoundingClientRect().top - cells[1].getBoundingClientRect().top) > 2;
			});
		};
		const fit = () => {
			if (stacked() && step < PREVIEW_WIDTHS.length - 1) {
				frame.style.width = `${PREVIEW_WIDTHS[++step]}px`;
				requestAnimationFrame(fit);
				return;
			}
			fitPreview(box, frame);
		};
		frame.addEventListener('load', fit, { once: true });
		frame.srcdoc = p.srcdoc;
		box.append(frame);
	}

	/** Show the cards that match the search and category. */
	private filter(): void {
		const ed = this.editor;
		const cats = Array.from(new Set(ed.blocks.map((b) => b.category || 'Other'))).sort();
		const keep = this.cat.value;
		this.cat.textContent = '';
		this.cat.append(h('option', { value: '' }, 'All categories'), ...cats.map((c) => h('option', { value: c }, c)));
		this.cat.value = cats.includes(keep) ? keep : '';
		this.cat.hidden = cats.length < 2;
		const q = this.search.value.trim().toLowerCase();
		let shown = 0;
		for (const { block: b, btn } of this.cards) {
			const match =
				(!this.cat.value || (b.category || 'Other') === this.cat.value) &&
				(!q || `${b.name} ${b.description ?? ''} ${b.category ?? ''}`.toLowerCase().includes(q));
			btn.hidden = !match;
			if (match) shown++;
		}
		this.none.hidden = shown > 0;
		this.count.textContent = shown === 1 ? '1 block' : `${shown} blocks`;
	}

	open(args: OpenArgs & { bySlash?: boolean }): void {
		const ed = this.editor;
		this.bySlash = !!args.bySlash;
		this.picked = false;
		this.where =
			args.where ?? (ed.activeRow && findRow(ed.doc, ed.activeRow) ? { at: 'after', rowId: ed.activeRow } : { at: 'end' });
		this.anchor = args.anchor ?? ed.root.querySelector('.bf-toolbar [data-id="blocks"]');
		// Opened by typing "/": go back to the text afterwards
		const typing = (ed.canvas.doc?.activeElement as HTMLElement | null)?.closest?.('[data-bf-content]') as HTMLElement | null;
		const returnTo = (args.where && !args.anchor && typing) || ((this.anchor as HTMLElement | null) ?? null);
		this.search.value = '';
		const i = this.where.at === 'end' ? -1 : ed.doc.rows.findIndex((r) => r.id === (this.where as { rowId: string }).rowId);
		this.whereLine.textContent =
			i < 0 ? 'Adds at the end of the page.' : `Adds ${this.where.at === 'before' ? 'before' : 'after'} row ${i + 1} of ${ed.doc.rows.length}.`;
		this.pop.el.classList.remove('bf-pop-dragging');
		this.render();
		this.pop.open(returnTo);
		this.search.focus();
		ed.toolbar.update();
		this.anchor?.setAttribute('aria-expanded', 'true');
	}

	get el(): HTMLElement {
		return this.pop.el;
	}

	destroy(): void {
		this.observer?.disconnect();
		this.resizer?.disconnect();
	}
}

export const blocksPlugin = (opts: { blocks?: Block[]; blocksUrl?: string; defaultBlocks?: boolean; blockPreviews?: boolean }): Plugin => ({
	id: 'blocks',
	install(editor) {
		if (opts.defaultBlocks !== false) editor.addBlocks(DEFAULT_BLOCKS);
		if (opts.blocks) editor.addBlocks(opts.blocks);
		if (opts.blocksUrl) void editor.loadBlocks(opts.blocksUrl);

		const pop = new BlockPopover(editor, opts.blockPreviews !== false);
		editor.registerCommand({
			id: 'blocks',
			label: 'Blocks',
			icon: 'blocks',
			chord: 'b',
			run: (ed, arg) => (pop.isOpen ? pop.close(true) : pop.open((arg as OpenArgs) ?? {})),
			isActive: () => pop.isOpen,
			isEnabled: (ed) => hasBlocks(ed),
		});
		// Blocks are offered when the page has some set up (built-in, the blocks
		// option, blocksUrl even while it loads) or adds them later
		const hasBlocks = (ed: Editor) => ed.blocks.length > 0 || !!opts.blocksUrl;
		// Offered in the toolbar's Insert menu (and the empty page's add buttons)
		let shown = hasBlocks(editor);
		const syncButton = () => {
			const want = hasBlocks(editor);
			if (want === shown) return;
			shown = want;
			if (!want) pop.close(false);
			editor.canvas.updateAddBar();
		};

		// "/" on an empty line opens the menu (Notion / WordPress style). Plain
		// typing is never a browser shortcut, unlike Cmd+Option+B on a Mac.
		const onSlash = (e: KeyboardEvent) => {
			if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || editor.options.slashMenu === false || !hasBlocks(editor) || pop.isOpen) return;
			const target = e.target as HTMLElement;
			const colId = target.getAttribute?.('data-bf-content');
			if (!colId) return;
			const sel = target.ownerDocument.getSelection();
			const node = sel?.anchorNode;
			if (!sel?.isCollapsed || !node) return;
			const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
			const line = el?.closest('p, h1, h2, h3, h4, h5, h6, li, div');
			if (!line || !target.contains(line) || (line.textContent ?? '').trim() !== '') return;
			const row = editor.doc.rows.find((r) => r.kind !== 'raw' && r.cols.some((c) => c.id === colId));
			e.preventDefault();
			pop.open({ where: row ? { at: 'after', rowId: row.id } : { at: 'end' }, bySlash: true });
		};
		let slashDoc: Document | null = null;
		const attachSlash = () => {
			const d = editor.canvas.doc;
			if (!d || d === slashDoc) return;
			slashDoc?.removeEventListener('keydown', onSlash);
			slashDoc = d;
			d.addEventListener('keydown', onSlash);
		};
		attachSlash();
		const offReady = editor.on('ready', attachSlash);

		const off = editor.on('blockschange', () => {
			if (pop.isOpen) pop.render();
			syncButton();
			editor.canvas.updateAddBar();
		});
		return () => {
			off?.();
			offReady?.();
			slashDoc?.removeEventListener('keydown', onSlash);
			pop.close(false);
			pop.destroy();
			pop.el.remove();
		};
	},
});
