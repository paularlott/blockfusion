/**
 * Embeds in the canvas: each is one unit that can't be typed into, whose
 * player takes no clicks or keys while editing (inert), and that can be
 * selected (click, Shift+Arrow, or Backspace/arrow keys beside it) and
 * deleted (Backspace or Delete; Enter or an arrow key leaves it for the text
 * beside it). A selected embed gets a small bar like the image bar: Edit…,
 * Ratio and Remove (Alt+F10 moves into it, Escape, Tab or Shift+Tab back).
 *
 * The editor-only attributes are listed in data-bf-ui, so readCol takes them
 * off; the bar lives in the editor chrome.
 */
import { flags } from '../edit/flags';
import { buildEmbed, kindOf, providerOf, type EmbedSpec } from '../commands/embed';
import { EMBED_RATIOS, neutralRatioClass, neutralRatioOf, wrappedIframe, type EmbedRatio } from '../converters/embed';
import { fragment } from '../converters/html';
import type { Editor } from '../editor';
import type { EmbedProvider } from '../types';
import { isEmptyContent, stripUiAttrs, typingLine } from './canvas';
import { h } from './dom';
import { icon } from './icons';
import { openMenu } from './menu';

export const RATIO_LABEL: Record<EmbedRatio, string> = {
	'16x9': '16:9 widescreen',
	'4x3': '4:3 standard',
	'1x1': '1:1 square',
	'9x16': '9:16 portrait',
};

const UNIT = '[data-bf-embed]';
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The iframe of an embed unit (the wrapper, or a bare iframe). */
export const frameOf = (unit: Element) => (unit.tagName === 'IFRAME' ? unit : unit.querySelector('iframe')) as HTMLIFrameElement;

export class EmbedTools {
	readonly el: HTMLElement;
	private buttons: HTMLElement[] = [];
	private active = 0;
	private ratioBtn: HTMLElement;
	private sel: HTMLElement | null = null;
	private frame = 0;
	private pointerDown = false;
	private offs: Array<() => void> = [];

	constructor(
		private editor: Editor,
		private providers: EmbedProvider[],
		/** Edit… (none when nothing can be embedded). */
		private edit: ((unit: HTMLElement) => void) | null,
	) {
		const btn = (label: string, run: (b: HTMLElement) => void, extra: Record<string, string> = {}, className = '') => {
			const b = h('button', { type: 'button', className: 'bf-tbtn bf-imagebar-btn ' + className, tabindex: '-1', ...extra }, label);
			b.addEventListener('mousedown', (e) => e.preventDefault());
			b.addEventListener('click', () => run(b));
			this.buttons.push(b);
			return b;
		};
		const editBtn = edit && btn('Edit…', () => this.sel && edit(this.sel), { 'aria-haspopup': 'dialog' });
		this.ratioBtn = btn('', (b) => this.ratioMenu(b), { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, 'bf-tbtn-menu');
		this.ratioBtn.append(h('span', { className: 'bf-imagebar-value' }));
		this.ratioBtn.insertAdjacentHTML('beforeend', icon('chevron').replace('class="bf-icon"', 'class="bf-icon bf-chevron"'));
		this.ratioBtn.addEventListener('keydown', (e) => {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				this.ratioBtn.click();
			}
		});
		// Remove: the bin, on its own at the end, as on the table and image bars
		const remove = btn('', () => this.remove(), { 'aria-label': 'Remove video', 'data-tip': 'Remove video' }, 'bf-imagebar-danger bf-bar-icon');
		remove.innerHTML = icon('trash');
		this.el = h(
			'div',
			{ className: 'bf-embedbar', role: 'toolbar', 'aria-label': 'Embed', 'aria-orientation': 'horizontal', hidden: true },
			editBtn,
			this.ratioBtn,
			h('div', { className: 'bf-bar-sep', role: 'separator', 'aria-orientation': 'vertical' }),
			remove,
		);
		editor.toolbar.addTipArea(this.el);
		this.setActive(0);
		this.el.addEventListener('keydown', (e) => this.onBarKey(e));
		this.el.addEventListener('focusin', (e) => {
			const i = this.buttons.indexOf(e.target as HTMLElement);
			if (i >= 0) this.setActive(i);
		});
		editor.root.append(this.el);
		const place = () => this.schedule();
		window.addEventListener('scroll', place, { capture: true, passive: true });
		window.addEventListener('resize', place, { passive: true });
		this.offs.push(editor.on('change', () => this.sync()), editor.on('skinchange', () => this.place()), () => {
			window.removeEventListener('scroll', place, { capture: true });
			window.removeEventListener('resize', place);
		});
		void editor.canvas.ready.then(() => this.attach(place));
	}

	private attach(place: () => void): void {
		const { win, doc, root } = this.editor.canvas;
		if (!win || !doc || !this.offs.length) return;
		const mo = new MutationObserver(() => this.decorate());
		mo.observe(root, { childList: true, subtree: true });
		this.decorate();
		const on = <K extends string>(t: Document | Window, type: K, fn: (e: never) => void, capture = false) => {
			t.addEventListener(type, fn as EventListener, capture);
			this.offs.push(() => t.removeEventListener(type, fn as EventListener, capture));
		};
		on(doc, 'selectionchange', () => this.onSelection());
		on(win, 'keydown', (e: KeyboardEvent) => this.onKey(e), true);
		on(doc, 'pointerdown', (e: PointerEvent) => this.onPointer(e), true);
		on(doc, 'mousedown', (e: MouseEvent) => this.unitAt(e) && e.preventDefault(), true);
		on(doc, 'pointerup', () => (this.pointerDown = false), true);
		on(doc, 'focusin', (e: FocusEvent) => this.sel && !(e.target as Element).contains?.(this.sel) && this.select(null));
		on(win, 'scroll', place);
		on(win, 'resize', place);
		this.offs.push(() => mo.disconnect());
	}

	destroy(): void {
		cancelAnimationFrame(this.frame);
		for (const off of this.offs) off();
		this.offs = [];
		this.el.remove();
	}

	/* ---------------------------------------------------------- the units */

	/** Make each iframe in the content a unit: not editable, its player inert, named for screen readers. */
	decorate(): void {
		for (const frame of Array.from(this.editor.canvas.root.querySelectorAll<HTMLIFrameElement>('[data-bf-content] iframe'))) {
			const parent = frame.parentElement!;
			const unit = !parent.hasAttribute('data-bf-content') && wrappedIframe(parent) ? parent : frame;
			if (unit.hasAttribute('data-bf-embed')) continue;
			const p = providerOf(frame.getAttribute('src') ?? '', this.providers);
			const name = `${p ? p.name + ' ' : ''}${kindOf(p)}: ${frame.getAttribute('title') || 'no title'}`;
			mark(unit, { 'data-bf-embed': '', contenteditable: 'false', role: unit === frame ? null : 'img', 'aria-label': unit === frame ? null : cap(name) });
			mark(frame, { inert: '', tabindex: '-1' });
		}
	}

	/** The selected embed, if it is still in the canvas. */
	get unit(): HTMLElement | null {
		return this.sel?.isConnected ? this.sel : null;
	}

	/** What a unit is called: "YouTube video: Product tour". */
	label(unit: Element): string {
		const f = frameOf(unit);
		const p = providerOf(f.getAttribute('src') ?? '', this.providers);
		return cap(`${p ? p.name + ' ' : ''}${kindOf(p)}`) + (f.title ? `: ${f.title}` : '');
	}

	/** The unit as neutral markup, without the editor's attributes. */
	toNeutral(unit: HTMLElement): HTMLElement {
		const copy = unit.cloneNode(true) as HTMLElement;
		const box = unit.ownerDocument.createElement('div');
		box.append(copy);
		stripUiAttrs(box);
		copy.classList.remove('bf-selected');
		if (!copy.getAttribute('class')) copy.removeAttribute('class');
		return fragment(this.editor.converter.mapHtml(box.innerHTML, 'in')).firstElementChild as HTMLElement;
	}

	/** Neutral markup as the framework's, in the canvas document. */
	toCanvas(neutral: HTMLElement): HTMLElement {
		const t = this.editor.canvas.doc.createElement('template');
		t.innerHTML = this.editor.converter.mapHtml(neutral.outerHTML, 'out');
		return t.content.firstElementChild as HTMLElement;
	}

	/** The shape of a unit, or null for an iframe without a wrapper. */
	ratioOf(unit: HTMLElement): EmbedRatio | null {
		return unit.tagName === 'IFRAME' ? null : neutralRatioOf(this.toNeutral(unit));
	}

	/* ---------------------------------------------------------- changes */

	/**
	 * Insert a new embed at the caret (in place of an empty line, or of
	 * `replace`), as one undo step, and select it.
	 */
	insert(spec: EmbedSpec, label = `Insert ${kindOf(spec.provider)}`, replace?: Element): boolean {
		let el: HTMLElement | null = null;
		const ok = this.editor.runText(label, (d, content) => {
			el = this.toCanvas(buildEmbed(d, spec));
			if (replace && content.contains(replace)) return replace.replaceWith(el);
			const r = d.getSelection()!.getRangeAt(0);
			let block = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement;
			while (block && block.parentElement !== content) block = block.parentElement;
			if (!block) {
				r.collapse(true);
				r.insertNode(el);
			} else if (block.matches('p, div, h1, h2, h3, h4, h5, h6') && isEmptyContent(block)) block.replaceWith(el);
			else if (atEdge(block, r, true)) block.before(el);
			else block.after(el);
		});
		if (ok && el) this.select(el, { selectNode: true });
		return ok;
	}

	/** Change an embed as one undo step: `fn` edits its neutral markup. Keeps it selected. */
	change(unit: HTMLElement, label: string, fn: (neutral: HTMLElement) => HTMLElement | void, message: string): void {
		const focus = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
		let next: HTMLElement | null = null;
		this.selectInCanvas(unit);
		const ok = this.editor.runText(label, () => {
			const neutral = this.toNeutral(unit);
			next = this.toCanvas(fn(neutral) ?? neutral);
			unit.replaceWith(next);
		});
		if (!ok || !next) return;
		this.select(next, { selectNode: true });
		this.editor.announce(message);
		focus?.focus({ preventScroll: true });
	}

	/** Give a unit a shape (an unwrapped iframe gets a wrapper). */
	setRatio(unit: HTMLElement, ratio: EmbedRatio): void {
		this.change(
			unit,
			'Change embed ratio',
			(n) => {
				if (n.tagName === 'IFRAME') {
					const wrap = buildEmbed(n.ownerDocument, { src: '', title: '', ratio });
					wrap.replaceChildren(n);
					return wrap;
				}
				for (const r of EMBED_RATIOS) n.classList.remove(neutralRatioClass(r));
				n.classList.add(neutralRatioClass(ratio));
			},
			`Ratio ${RATIO_LABEL[ratio]}`,
		);
	}

	/** Remove the selected embed, as one undo step; the caret goes where it was. */
	remove(): void {
		const unit = this.unit;
		if (!unit) return;
		const what = this.label(unit);
		this.selectInCanvas(unit);
		let caret: (() => void) | null = null;
		const ok = this.editor.runText(`Remove ${kindOf(providerOf(frameOf(unit).src, this.providers))}`, (_d, content) => {
			const next = unit.nextElementSibling;
			const prev = unit.previousElementSibling;
			const parent = unit.parentElement!;
			unit.remove();
			// A column left empty keeps a line to type on
			if (!parent.children.length && parent === content) parent.innerHTML = '<p><br></p>';
			caret = () => (next?.isConnected && !next.matches(UNIT) ? this.caretIn(next, true) : prev?.isConnected && !prev.matches(UNIT) ? this.caretIn(prev, false) : this.caretIn(content.firstElementChild ?? content, true));
		});
		if (!ok) return;
		this.select(null);
		(caret as (() => void) | null)?.();
		this.editor.announce(`Removed ${what}`);
	}

	/* ---------------------------------------------------------- selection */

	select(unit: HTMLElement | null, opts: { selectNode?: boolean; announce?: boolean } = {}): void {
		const prev = this.sel;
		if (prev && prev !== unit) {
			prev.classList.remove('bf-selected');
			if (!prev.getAttribute('class')) prev.removeAttribute('class');
		}
		this.sel = unit;
		if (!unit) {
			const had = this.el.contains(document.activeElement);
			this.el.hidden = true;
			if (had) this.editor.focusCanvas();
			return;
		}
		unit.classList.add('bf-selected');
		if (opts.selectNode) this.selectInCanvas(unit);
		const r = this.ratioOf(unit);
		this.ratioBtn.querySelector('.bf-imagebar-value')!.textContent = r ? `Ratio: ${r.replace('x', ':')}` : 'Ratio';
		this.el.setAttribute('aria-label', cap(kindOf(providerOf(frameOf(unit).src, this.providers))));
		this.el.hidden = false;
		this.place();
		if (opts.announce && prev !== unit) this.editor.announce(`${this.label(unit)}, selected. Press Alt+F10 for its tools.`);
	}

	/** Make the unit the canvas selection (and the saved one text commands use). */
	private selectInCanvas(unit: HTMLElement): void {
		const c = this.editor.canvas;
		const content = unit.closest<HTMLElement>('[data-bf-content]');
		if (content && c.doc.activeElement !== content) content.focus({ preventScroll: true });
		const r = c.doc.createRange();
		r.selectNode(unit);
		const s = c.doc.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
		c.saveSelection();
	}

	/** Put the caret at the start or end of a block, saved for text commands. */
	private caretIn(el: Element, start: boolean): void {
		const c = this.editor.canvas;
		const content = el.closest<HTMLElement>('[data-bf-content]');
		content?.focus({ preventScroll: true });
		const r = c.doc.createRange();
		r.selectNodeContents(el);
		r.collapse(start);
		const s = c.doc.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
		c.saveSelection();
	}

	/** Leave a selected unit for the text before or after it, making a typing line there when there is none. */
	private leave(unit: HTMLElement, after: boolean): void {
		let sib = after ? unit.nextElementSibling : unit.previousElementSibling;
		if (!sib || sib.matches(UNIT)) {
			sib = typingLine(unit.ownerDocument);
			if (after) unit.after(sib);
			else unit.before(sib);
		}
		this.select(null);
		this.caretIn(sib, after);
	}

	private onSelection(): void {
		if (this.pointerDown) return;
		const s = this.editor.canvas.doc.getSelection();
		const r = s?.rangeCount ? s.getRangeAt(0) : null;
		const unit = r && unitInRange(r);
		// A caret between blocks beside an embed is the canvas's (caretIntoBlock): into the text
		// beside it, or a typing line once the author types
		if (unit) {
			if (unit !== this.sel) this.select(unit, { announce: true });
		} else if (this.sel && (!r || this.editor.canvas.doc.hasFocus())) this.select(null);
	}

	/** The unit under the pointer: an embed's wrapper, or a bare iframe (which is inert, so not the target). */
	private unitAt(e: MouseEvent): HTMLElement | null {
		const t = e.target as Element;
		if (!t.closest?.('[data-bf-content]')) return null;
		const hit = t.closest<HTMLElement>(UNIT);
		if (hit) return hit;
		for (const f of Array.from(t.querySelectorAll<HTMLElement>(`iframe${UNIT}`))) {
			const b = f.getBoundingClientRect();
			if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom) return f;
		}
		return null;
	}

	private onPointer(e: PointerEvent): void {
		const unit = e.button === 0 ? this.unitAt(e) : null;
		if (!unit) return;
		e.preventDefault();
		this.pointerDown = true;
		this.select(unit, { selectNode: true, announce: true });
	}

	/** Keys in the canvas, before the editor's: on a selected unit, and beside one. */
	private onKey(e: KeyboardEvent): void {
		const doc = this.editor.canvas.doc;
		if (!this.editor.canvas.colOf(e.target as Node) || e.defaultPrevented) return;
		const unit = this.unit;
		const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
		const stop = () => {
			e.preventDefault();
			e.stopPropagation();
		};
		if (unit) {
			if (e.altKey && e.key === 'F10') {
				stop();
				this.place();
				this.buttons[this.active].focus();
			} else if (plain && (e.key === 'Backspace' || e.key === 'Delete')) {
				stop();
				this.remove();
			} else if (plain && /^Arrow(Left|Right|Up|Down)$/.test(e.key) && !e.shiftKey) {
				stop();
				this.leave(unit, e.key === 'ArrowRight' || e.key === 'ArrowDown');
			} else if (plain && e.key === 'Enter') {
				stop();
				this.leave(unit, true);
			} else if (plain && e.key.length === 1 && !flags.input) {
				// Typing goes on after it, never over it (with structural input on, typing replaces it: src/edit/dom.ts)
				this.leave(unit, true);
			}
			return;
		}
		const s = doc.getSelection();
		if (!plain || e.shiftKey || !s?.rangeCount || !s.isCollapsed) return;
		const back = e.key === 'Backspace' || e.key === 'ArrowLeft';
		if (!back && e.key !== 'Delete' && e.key !== 'ArrowRight') return;
		const beside = unitBeside(s.getRangeAt(0), back);
		if (!beside) return;
		stop();
		this.select(beside, { selectNode: true, announce: true });
	}

	/* ---------------------------------------------------------- the bar */

	private setActive(i: number): void {
		this.active = i;
		this.buttons.forEach((b, j) => (b.tabIndex = j === i ? 0 : -1));
	}

	private onBarKey(e: KeyboardEvent): void {
		const n = this.buttons.length;
		const k = { ArrowRight: (this.active + 1) % n, ArrowLeft: (this.active - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
		// Tab and Shift+Tab too: back to the embed, not out of the editor
		if (e.key === 'Escape' || (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
			e.preventDefault();
			e.stopPropagation();
			const unit = this.unit;
			if (unit) this.selectInCanvas(unit);
			else this.editor.focusCanvas();
			return;
		}
		if (k === undefined) return;
		e.preventDefault();
		this.setActive(k);
		this.buttons[k].focus();
	}

	private ratioMenu(btn: HTMLElement): void {
		const unit = this.unit;
		if (!unit) return;
		const now = this.ratioOf(unit);
		btn.setAttribute('aria-expanded', 'true');
		openMenu(this.editor.root, {
			label: 'Ratio',
			items: EMBED_RATIOS.map((r) => ({ label: RATIO_LABEL[r], checked: r === now, run: () => this.setRatio(unit, r) })),
			anchor: btn.getBoundingClientRect(),
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	/** Content changed: follow the unit, or hide when it has gone. */
	private sync(): void {
		if (!this.sel) return;
		if (!this.sel.isConnected) this.select(null);
		else this.schedule();
	}

	private schedule(): void {
		if (!this.sel || this.frame) return;
		this.frame = requestAnimationFrame(() => {
			this.frame = 0;
			this.place();
		});
	}

	/** Above the unit (below it when there is no room), inside the canvas on screen and clear of the sticky toolbar. */
	place(): void {
		const unit = this.unit;
		if (!unit) return;
		const iframe = this.editor.canvas.iframe;
		const f = iframe.getBoundingClientRect();
		const u = unit.getBoundingClientRect();
		const top0 = u.top + f.top + iframe.clientTop;
		const bottom0 = u.bottom + f.top + iframe.clientTop;
		const header = this.editor.root.querySelector<HTMLElement>('.bf-header');
		const viewTop = Math.max(0, f.top, header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0);
		const viewBottom = Math.min(window.innerHeight, f.bottom);
		const focused = this.el.contains(document.activeElement);
		this.el.hidden = !(bottom0 > viewTop && top0 < viewBottom) && !focused;
		if (this.el.hidden) return;
		this.el.style.left = '0px';
		const w = this.el.offsetWidth;
		const hh = this.el.offsetHeight;
		let top = top0 - hh - 8;
		if (top < viewTop) top = Math.min(bottom0, viewBottom) - Math.max(top0, viewTop) >= hh + 16 ? Math.max(top0, viewTop) + 8 : bottom0 + 8;
		top = Math.max(viewTop, Math.min(top, viewBottom - hh));
		const lo = Math.max(8, Math.min(f.left + 4, window.innerWidth - w - 8));
		const hi = Math.max(lo, Math.min(f.right - 4, window.innerWidth - 8) - w);
		this.el.style.top = `${Math.round(top)}px`;
		this.el.style.left = `${Math.round(Math.max(lo, Math.min(u.left + f.left + iframe.clientLeft, hi)))}px`;
	}
}

/** Set editor-only attributes an element doesn't have, listing them in data-bf-ui. */
function mark(el: Element, attrs: Record<string, string | null>): void {
	const added = (el.getAttribute('data-bf-ui') ?? '').split(' ').filter(Boolean);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === null || el.hasAttribute(k)) continue;
		el.setAttribute(k, v);
		added.push(k);
	}
	if (added.length) el.setAttribute('data-bf-ui', added.join(' '));
}

/** The one unit a range selects, with nothing else in it. */
export function unitInRange(r: Range): HTMLElement | null {
	if (r.collapsed) return null;
	const sc = r.startContainer;
	if (sc === r.endContainer && sc.nodeType === 1 && r.endOffset - r.startOffset === 1) {
		const n = sc.childNodes[r.startOffset] as Element | undefined;
		if (n?.matches?.(UNIT)) return n as HTMLElement;
	}
	return null;
}

/** Whether a collapsed range is at the start (or end) of an element's content. */
function atEdge(el: Element, r: Range, start: boolean): boolean {
	const all = el.ownerDocument.createRange();
	all.selectNodeContents(el);
	if (start) all.setEnd(r.startContainer, r.startOffset);
	else all.setStart(r.startContainer, r.startOffset);
	return !all.toString() && !all.cloneContents().querySelector('img, iframe, video, audio, table, hr, svg');
}

/** The unit just before (or after) a caret at the edge of its block, if any. */
function unitBeside(r: Range, back: boolean): HTMLElement | null {
	const sc = r.startContainer;
	if (sc.nodeType === 1 && (sc as Element).hasAttribute('data-bf-content')) {
		const n = sc.childNodes[back ? r.startOffset - 1 : r.startOffset] as Element | undefined;
		return n?.matches?.(UNIT) ? (n as HTMLElement) : null;
	}
	for (let el = sc.nodeType === 1 ? (sc as Element) : sc.parentElement; el && !el.hasAttribute('data-bf-content'); el = el.parentElement) {
		if (!atEdge(el, r, back)) return null;
		const sib = back ? el.previousElementSibling : el.nextElementSibling;
		if (sib) return sib.matches(UNIT) ? (sib as HTMLElement) : null;
	}
	return null;
}

