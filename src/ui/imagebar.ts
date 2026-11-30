/**
 * Tools for the selected image: a small floating toolbar beside it (Edit,
 * Align, Size, Replace, Remove) and corner handles to resize it with a mouse
 * or finger.
 *
 * An image is selected by clicking it, or from the keyboard by selecting it
 * with Shift+Arrow keys. Alt+F10 then moves into the bar (pressed again, on to
 * the main toolbar); Escape, Tab and Shift+Tab go back to the image. The bar is a
 * role=toolbar with a roving tabindex, like the main toolbar. Both live in
 * the editor chrome, never in the canvas, so they can't reach the content.
 */
import {
	ALIGN_LABEL,
	IMAGE_ALIGNS,
	clampPercent,
	containerWidth,
	imageAlignOf,
	imageSizeOf,
	naturalSize,
	removeImage,
	setImageAlign,
	setImageSize,
	sizeLabel,
	MIN_PERCENT,
	type ImageAlign,
	type ImageSize,
} from '../commands/image';
import type { Editor } from '../editor';
import { imageDialog } from './dialogs/image';
import { h } from './dom';
import { icon } from './icons';
import { openMenu, type MenuItem } from './menu';

const PRESETS = [25, 50, 75, 100];
const GAP = 8;

type Corner = 'nw' | 'ne' | 'sw' | 'se';

export class ImageBar {
	readonly el: HTMLElement;
	private handles: Record<Corner, HTMLElement>;
	private handleBox: HTMLElement;
	private buttons: HTMLElement[] = [];
	private active = 0;
	private alignBtn: HTMLElement;
	private sizeBtn: HTMLElement;
	private img: HTMLImageElement | null = null;
	private frame = 0;
	private pointerDown = false;
	private dragging = false;
	private offs: Array<() => void> = [];
	private destroyed = false;

	constructor(private editor: Editor) {
		const btn = (label: string, run: (b: HTMLElement) => void, extra: Record<string, string> = {}, className = '') => {
			const b = h('button', { type: 'button', className: 'bf-tbtn bf-imagebar-btn ' + className, tabindex: '-1', ...extra }, label);
			// Keep the canvas selection (the image) when clicked with a mouse
			b.addEventListener('mousedown', (e) => e.preventDefault());
			b.addEventListener('click', () => run(b));
			this.buttons.push(b);
			return b;
		};
		const edit = btn('Edit…', () => void imageDialog(this.editor), { 'aria-haspopup': 'dialog' });
		this.alignBtn = btn('Align', (b) => this.alignMenu(b), { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, 'bf-tbtn-menu');
		this.sizeBtn = btn('Size', (b) => this.sizeMenu(b), { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, 'bf-tbtn-menu');
		for (const b of [this.alignBtn, this.sizeBtn]) {
			b.textContent = '';
			b.append(h('span', { className: 'bf-imagebar-value' }));
			b.insertAdjacentHTML('beforeend', icon('chevron').replace('class="bf-icon"', 'class="bf-icon bf-chevron"'));
		}
		// Remove: the bin, on its own at the end, as on the table bar
		const remove = btn('', () => this.remove(), { 'aria-label': 'Remove image', 'data-tip': 'Remove image' }, 'bf-imagebar-danger bf-bar-icon');
		remove.innerHTML = icon('trash');
		for (const b of [this.alignBtn, this.sizeBtn]) {
			b.addEventListener('keydown', (e) => {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					b.click();
				}
			});
		}
		this.el = h(
			'div',
			{ className: 'bf-imagebar', role: 'toolbar', 'aria-label': 'Image', 'aria-orientation': 'horizontal', hidden: true },
			edit,
			this.alignBtn,
			this.sizeBtn,
			h('div', { className: 'bf-bar-sep', role: 'separator', 'aria-orientation': 'vertical' }),
			remove,
		);
		this.setActive(0);
		this.el.addEventListener('keydown', (e) => this.onKey(e));
		this.el.addEventListener('focusin', (e) => {
			const i = this.buttons.indexOf(e.target as HTMLElement);
			if (i >= 0) this.setActive(i);
		});

		// Resize handles: pointer only (the bar's Size menu and the dialog are
		// the keyboard way), so hidden from assistive technology
		this.handleBox = h('div', { className: 'bf-imghandles', 'aria-hidden': 'true', hidden: true });
		this.handles = {} as Record<Corner, HTMLElement>;
		for (const c of ['nw', 'ne', 'sw', 'se'] as Corner[]) {
			const el = h('div', { className: `bf-imghandle bf-imghandle-${c}` });
			el.addEventListener('pointerdown', (e) => this.startResize(e, c));
			this.handles[c] = el;
			this.handleBox.append(el);
		}
		editor.root.append(this.el, this.handleBox);

		const place = () => this.schedule();
		window.addEventListener('scroll', place, { capture: true, passive: true });
		window.addEventListener('resize', place, { passive: true });
		this.offs.push(
			editor.on('change', () => this.sync()),
			() => {
				window.removeEventListener('scroll', place, { capture: true });
				window.removeEventListener('resize', place);
			},
		);
		void editor.canvas.ready.then(() => {
			// The editor may have gone before the canvas loaded
			if (this.destroyed) return;
			const win = editor.canvas.win;
			const doc = editor.canvas.doc;
			if (!win || !doc) return;
			const down = () => (this.pointerDown = true);
			const up = () => (this.pointerDown = false);
			// Focus moving to a handle or another column ends the selection, so
			// the bar never covers what has focus
			const focusin = (e: FocusEvent) => {
				const img = this.image;
				if (img && !(e.target as Element).contains?.(img)) this.select(null);
			};
			doc.addEventListener('focusin', focusin);
			win.addEventListener('scroll', place, { passive: true });
			win.addEventListener('resize', place, { passive: true });
			doc.addEventListener('pointerdown', down, true);
			doc.addEventListener('pointerup', up, true);
			doc.addEventListener('pointercancel', up, true);
			this.offs.push(() => {
				win.removeEventListener('scroll', place);
				win.removeEventListener('resize', place);
				doc.removeEventListener('pointerdown', down, true);
				doc.removeEventListener('pointerup', up, true);
				doc.removeEventListener('pointercancel', up, true);
				doc.removeEventListener('focusin', focusin);
			});
		});
	}

	destroy(): void {
		this.destroyed = true;
		this.endDrag?.(false);
		cancelAnimationFrame(this.frame);
		for (const off of this.offs) off();
		this.offs = [];
		this.el.remove();
		this.handleBox.remove();
	}

	/* ------------------------------------------------------- selection */

	/** The selected image, if it is still in the canvas. */
	get image(): HTMLImageElement | null {
		return this.img?.isConnected ? this.img : null;
	}

	/**
	 * Select an image (null: none). `selectNode` also selects it in the
	 * canvas, so text commands and the image dialog act on it.
	 */
	select(img: HTMLImageElement | null, opts: { selectNode?: boolean; announce?: boolean } = {}): void {
		const prev = this.editor.selectedImage;
		if (prev && prev !== img) {
			prev.classList.remove('bf-selected');
			if (!prev.getAttribute('class')) prev.removeAttribute('class');
		}
		this.editor.selectedImage = img;
		this.img = img;
		if (!img) {
			this.hide();
			return;
		}
		img.classList.add('bf-selected');
		if (opts.selectNode) this.selectInCanvas(img);
		this.refresh();
		this.show();
		if (opts.announce && prev !== img) {
			const alt = img.getAttribute('alt');
			this.editor.announce(`${alt ? `Image: ${alt}` : 'Image'} selected. Press Alt+F10 for image tools.`);
		}
	}

	/** Make the image the canvas selection (and the saved one text commands use). */
	private selectInCanvas(img: HTMLImageElement): void {
		const canvas = this.editor.canvas;
		const r = canvas.doc.createRange();
		r.selectNode(img);
		const sel = canvas.doc.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		canvas.saveSelection();
	}

	/**
	 * The canvas selection changed: an image selected on its own (Shift+Arrow
	 * over it) is the selected image; anything else, from the keyboard, ends
	 * the selection. A click is handled by onClick.
	 */
	onSelection(): void {
		if (this.dragging) return;
		const canvas = this.editor.canvas;
		const sel = canvas.doc?.getSelection();
		if (!sel || !sel.rangeCount) return;
		const img = imageInRange(sel.getRangeAt(0));
		if (img && canvas.colOf(img)) {
			if (img !== this.editor.selectedImage) this.select(img, { announce: true });
		} else if (this.editor.selectedImage && !this.pointerDown && canvas.doc.hasFocus()) {
			this.select(null);
		}
	}

	/** A click in the canvas: select the image clicked, or none. */
	onClick(target: HTMLElement): void {
		if (target.tagName === 'IMG' && this.editor.canvas.colOf(target)) this.select(target as HTMLImageElement, { selectNode: true });
		else if (this.editor.selectedImage) this.select(null);
	}

	/** Content changed: follow the image, or hide when it has gone. */
	private sync(): void {
		if (!this.img) return;
		if (!this.img.isConnected) return this.select(null);
		this.refresh();
		this.schedule();
	}

	/**
	 * Alt+F10: into the bar when an image is selected and focus is not
	 * already there. False to let the main toolbar take it.
	 */
	enter(): boolean {
		if (!this.image || this.el.hidden || this.el.contains(document.activeElement)) return false;
		this.place();
		this.buttons[this.active]?.focus();
		return true;
	}

	/** Back to the image in the canvas, still selected. */
	private leave(): void {
		const img = this.image;
		if (!img) return this.editor.focusCanvas();
		const content = img.closest<HTMLElement>('[data-bf-content]');
		content?.focus({ preventScroll: true });
		this.selectInCanvas(img);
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
			// Tab and Shift+Tab too: back to the image, not out of the editor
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

	/** Labels follow the image: "Align: Left", "Size: 40%". */
	private refresh(): void {
		const img = this.image;
		if (!img) return;
		const align = imageAlignOf(img, this.editor.converter);
		const size = imageSizeOf(img);
		this.alignBtn.querySelector('.bf-imagebar-value')!.textContent = `Align: ${ALIGN_LABEL[align]}`;
		this.sizeBtn.querySelector('.bf-imagebar-value')!.textContent = `Size: ${sizeLabel(size)}`;
	}

	/** Run a change to the image as one undo step, keeping focus where it is. */
	private change(label: string, fn: (img: HTMLImageElement) => void, message: string): void {
		const img = this.image;
		if (!img) return;
		const focus = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
		this.selectInCanvas(img);
		if (!this.editor.runText(label, () => fn(img))) return;
		this.editor.announce(message);
		this.refresh();
		this.place();
		focus?.focus({ preventScroll: true });
	}

	private alignMenu(btn: HTMLElement): void {
		const img = this.image;
		if (!img) return;
		const now = imageAlignOf(img, this.editor.converter);
		const items: MenuItem[] = IMAGE_ALIGNS.map((a) => ({
			label: ALIGN_LABEL[a],
			checked: a === now,
			run: () => this.align(a),
		}));
		this.menu(btn, 'Align', items);
	}

	align(a: ImageAlign): void {
		this.change('Align image', (img) => setImageAlign(img, a, this.editor.converter), a === 'none' ? 'Image not aligned' : `Image aligned ${ALIGN_LABEL[a].toLowerCase()}`);
	}

	private sizeMenu(btn: HTMLElement): void {
		const img = this.image;
		if (!img) return;
		const now = imageSizeOf(img);
		const items: MenuItem[] = [
			...PRESETS.map((p) => ({
				label: `${p}% of the column`,
				checked: !!now && 'percent' in now && now.percent === p,
				run: () => this.resize({ percent: p }),
			})),
			{ label: 'Original size', checked: !now, run: () => this.resize(null) },
			{ label: '', separator: true },
			{ label: 'Custom size…', run: () => void imageDialog(this.editor, { focus: 'size' }) },
		];
		this.menu(btn, 'Size', items);
	}

	resize(size: ImageSize): void {
		this.change('Resize image', (img) => setImageSize(img, size), size && 'percent' in size ? `Image width ${size.percent}% of the column` : 'Image at its original size');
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

	private remove(): void {
		const img = this.image;
		if (!img) return;
		const content = img.closest<HTMLElement>('[data-bf-content]');
		this.selectInCanvas(img);
		let caret: Range | null = null;
		const ok = this.editor.runText('Remove image', () => {
			caret = removeImage(img);
		});
		if (!ok) return;
		this.select(null);
		// The caret where the image was
		content?.focus({ preventScroll: true });
		if (caret) {
			const sel = this.editor.canvas.doc.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(caret);
			this.editor.canvas.saveSelection();
		}
		this.editor.announce('Image removed');
	}

	/* ------------------------------------------------------- placement */

	private show(): void {
		this.editor.toolbar?.addTipArea(this.el);
		this.el.hidden = false;
		this.handleBox.hidden = false;
		this.place();
	}

	private hide(): void {
		const had = this.el.contains(document.activeElement);
		this.el.hidden = true;
		this.handleBox.hidden = true;
		if (had) this.editor.focusCanvas();
	}

	private schedule(): void {
		if (!this.img || this.frame) return;
		this.frame = requestAnimationFrame(() => {
			this.frame = 0;
			this.place();
		});
	}

	/**
	 * Above the image (below it when there is no room), inside the part of
	 * the canvas on screen and clear of the sticky toolbar. When the image
	 * scrolls out of sight the bar goes too, unless it has focus.
	 */
	place(): void {
		const img = this.image;
		if (!img) return;
		const frame = this.editor.canvas.iframe.getBoundingClientRect();
		const ir = img.getBoundingClientRect();
		const ox = frame.left + this.editor.canvas.iframe.clientLeft;
		const oy = frame.top + this.editor.canvas.iframe.clientTop;
		const box = { left: ir.left + ox, top: ir.top + oy, right: ir.right + ox, bottom: ir.bottom + oy };
		// The sticky toolbar covers the top of the canvas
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
		this.handleBox.hidden = !visible || box.right - box.left < 1;
		if (!this.el.hidden) {
			// Its natural width first, not the room left where it last was
			this.el.style.left = '0px';
			const w = this.el.offsetWidth;
			const hgt = this.el.offsetHeight;
			// Above the image; when there is no room, over the top of the image
			// (its visible part), so it never covers the line of text below
			let top = box.top - hgt - GAP;
			if (top < view.top) {
				const shown = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
				top = shown >= hgt + 2 * GAP ? Math.max(box.top, view.top) + GAP : box.bottom + GAP;
			}
			top = Math.max(view.top, Math.min(top, view.bottom - hgt));
			// In line with the image, inside the canvas, and never off the screen
			const lo = Math.max(8, Math.min(view.left + 4, window.innerWidth - w - 8));
			const hi = Math.max(lo, Math.min(view.right - 4, window.innerWidth - 8) - w);
			const left = Math.max(lo, Math.min(box.left, hi));
			this.el.style.top = `${Math.round(top)}px`;
			this.el.style.left = `${Math.round(left)}px`;
		}
		if (!this.handleBox.hidden) {
			const pos: Record<Corner, [number, number]> = {
				nw: [box.left, box.top],
				ne: [box.right, box.top],
				sw: [box.left, box.bottom],
				se: [box.right, box.bottom],
			};
			const sides = this.freeSides(img);
			const controls = this.canvasControls(ox, oy);
			const R = 12;
			for (const [c, [x, y]] of Object.entries(pos) as Array<[Corner, [number, number]]>) {
				const el = this.handles[c];
				el.hidden =
					// Only on the side the image grows from (a right-aligned image grows leftwards)
					!sides.includes(c[1] as 'w' | 'e') ||
					// Corners off screen (under the toolbar, past the frame) are left out
					x < view.left - 1 || x > view.right + 1 || y < view.top - 1 || y > view.bottom + 1 ||
					// and so are corners over a canvas control (a handle, an insert button, a grip)
					controls.some((r) => x + R > r.left && x - R < r.right && y + R > r.top && y - R < r.bottom);
				el.style.left = `${Math.round(x)}px`;
				el.style.top = `${Math.round(y)}px`;
			}
		}
	}

	/** The sides whose corners resize the image: the one it grows towards, both when centred. */
	private freeSides(img: HTMLElement): Array<'w' | 'e'> {
		const align = imageAlignOf(img, this.editor.converter);
		if (align === 'center') return ['w', 'e'];
		const rtl = img.ownerDocument.defaultView?.getComputedStyle(img).direction === 'rtl';
		const floatRight = align === 'right' || img.ownerDocument.defaultView?.getComputedStyle(img).float === 'right';
		return floatRight !== rtl ? ['w'] : ['e'];
	}

	/** The canvas's own controls, in page coordinates: the image handles must not cover them. */
	private canvasControls(ox: number, oy: number): Array<{ left: number; top: number; right: number; bottom: number }> {
		const doc = this.editor.canvas.doc;
		if (!doc) return [];
		const sel = '.bf-ui-control, .bf-handle, [data-bf-gap], [class*="bf-gap"], [class*="bf-grip"], [class*="bf-insert"]';
		return Array.from(doc.querySelectorAll<HTMLElement>(sel))
			.map((el) => el.getBoundingClientRect())
			.filter((r) => r.width > 0 && r.height > 0)
			.map((r) => ({ left: r.left + ox, top: r.top + oy, right: r.right + ox, bottom: r.bottom + oy }));
	}

	/** Ends a drag in progress (false: put the image back). */
	private endDrag: ((commit: boolean) => void) | null = null;

	/* ------------------------------------------------------------ resize */

	/**
	 * Drag a corner: the image grows or shrinks in proportion as it moves,
	 * then the size is written once, as a whole share of the column (one undo
	 * step). Escape during the drag puts it back.
	 */
	private startResize(e: PointerEvent, corner: Corner): void {
		const img = this.image;
		if (!img || e.button !== 0) return;
		e.preventDefault();
		const handle = this.handles[corner];
		handle.setPointerCapture?.(e.pointerId);
		const column = containerWidth(img);
		if (column <= 0) return;
		const startX = e.clientX;
		const startW = img.getBoundingClientRect().width;
		const natural = naturalSize(img);
		const centred = imageAlignOf(img, this.editor.converter) === 'center';
		// Outwards grows it; a centred image grows on both sides
		const dir = (corner === 'nw' || corner === 'sw' ? -1 : 1) * (centred ? 2 : 1);
		// Up to the full column: a small image can be scaled up
		const maxW = column;
		const minW = Math.min(maxW, (column * MIN_PERCENT) / 100);
		const was = { style: img.getAttribute('style'), width: img.getAttribute('width'), height: img.getAttribute('height') };
		const restore = () => {
			for (const [k, v] of Object.entries(was)) {
				if (v === null) img.removeAttribute(k);
				else img.setAttribute(k, v);
			}
		};
		let width = startW;
		this.dragging = true;
		this.el.classList.add('bf-imagebar-dragging');
		// The live size is a share of the column, starting where it is (no jump,
		// whatever width, max-width or attributes the image had)
		const show = () => {
			img.style.removeProperty('max-width');
			img.style.setProperty('width', `${((width / column) * 100).toFixed(2)}%`);
			img.style.setProperty('height', 'auto');
			this.place();
		};
		show();
		const move = (ev: PointerEvent) => {
			width = Math.max(minW, Math.min(maxW, startW + (ev.clientX - startX) * dir));
			show();
		};
		const canvasDoc = this.editor.canvas.doc;
		const end = (commit: boolean) => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			handle.removeEventListener('pointercancel', cancel);
			document.removeEventListener('keydown', key, true);
			canvasDoc?.removeEventListener('keydown', key, true);
			this.endDrag = null;
			this.dragging = false;
			this.el.classList.remove('bf-imagebar-dragging');
			restore();
			if (commit && Math.abs(width - startW) >= 1) {
				const percent = clampPercent((width / column) * 100);
				this.change('Resize image', (i) => setImageSize(i, { percent }, natural), `Image width ${percent}% of the column`);
			} else this.place();
		};
		const up = () => end(true);
		const cancel = () => end(false);
		const key = (ev: KeyboardEvent) => {
			if (ev.key !== 'Escape') return;
			ev.preventDefault();
			ev.stopPropagation();
			end(false);
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
		handle.addEventListener('pointercancel', cancel);
		// Escape cancels, wherever focus is (it is usually in the canvas)
		document.addEventListener('keydown', key, true);
		canvasDoc?.addEventListener('keydown', key, true);
		this.endDrag = end;
	}
}

/** The one image a range selects, with nothing else (no text) in it. */
export function imageInRange(r: Range): HTMLImageElement | null {
	if (r.collapsed) return null;
	const sc = r.startContainer;
	if (sc === r.endContainer && sc.nodeType === 1 && r.endOffset - r.startOffset === 1) {
		const n = sc.childNodes[r.startOffset] as Element | undefined;
		if (n?.tagName === 'IMG') return n as HTMLImageElement;
	}
	const frag = r.cloneContents();
	if ((frag.textContent ?? '').trim() || frag.querySelectorAll('img').length !== 1) return null;
	const root = r.commonAncestorContainer;
	const scope = root.nodeType === 1 ? (root as Element) : root.parentElement;
	const hit = Array.from(scope?.querySelectorAll('img') ?? []).filter((img) => r.intersectsNode(img));
	return hit.length === 1 ? (hit[0] as HTMLImageElement) : null;
}
