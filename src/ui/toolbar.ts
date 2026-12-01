/**
 * The editor toolbar: role=toolbar with a roving tabindex. Tab enters and
 * leaves the toolbar as one stop; arrow keys, Home and End move inside it.
 * Toggle buttons expose their state with aria-pressed.
 */
import type { Editor } from '../editor';
import type { ToolbarItem } from '../types';
import { h, isMac } from './dom';
import { icon } from './icons';
import { openMenu, type MenuItem } from './menu';

/** Turn "Mod+Shift+7" into a display string and an aria-keyshortcuts value. */
export function describeShortcut(shortcut: string): { text: string; aria: string } {
	const parts = shortcut.split('+');
	const keys: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Mod: isMac ? '⌘' : 'Ctrl', Alt: isMac ? '⌥' : 'Alt', Shift: isMac ? '⇧' : 'Shift' };
	const text = parts
		.map((p) => keys[p] ?? (p.length === 1 ? p.toUpperCase() : p))
		.join(isMac ? '' : '+');
	const aria = parts.map((p) => (p === 'Mod' ? (isMac ? 'Meta' : 'Control') : p)).join('+');
	return { text, aria };
}

/** How a command is reached from the keyboard, for tooltips and help: "⌘B" or "⌘; then B". */
export function commandKeys(editor: Editor, cmd: { shortcut?: string; chord?: string }): string | null {
	if (cmd.shortcut) return describeShortcut(cmd.shortcut).text;
	const lead = editor.options.chordKey ?? 'Mod+;';
	if (cmd.chord && lead) return `${describeShortcut(lead).text} then ${cmd.chord.toUpperCase()}`;
	return null;
}

interface Entry {
	item: ToolbarItem;
	el: HTMLElement;
	/** Index of its group (between separators), for the More menu's separators. */
	group?: number;
	/** Moves into the More menu on a narrow toolbar. */
	more?: boolean;
	/** The More button itself. */
	isMore?: boolean;
}

/** Below this width the toolbar keeps its main tools and puts the rest in "More". */
const NARROW = 600;
/** What stays on a narrow toolbar unless an item says otherwise. */
const KEEP_NARROW = new Set(['undo', 'redo', 'block', 'bold', 'italic', 'ul', 'ol', 'link', 'image', 'insert', 'assistant']);

export class Toolbar {
	readonly el: HTMLElement;
	private items: ToolbarItem[] = [];
	private entries: Entry[] = [];
	private active = 0;

	constructor(
		private editor: Editor,
		host: HTMLElement,
		label: string,
	) {
		this.el = h('div', { role: 'toolbar', 'aria-label': label, className: 'bf-toolbar', 'aria-orientation': 'horizontal' });
		this.el.addEventListener('keydown', (e) => this.onKey(e));
		this.el.addEventListener('focusin', (e) => {
			const i = this.entries.findIndex((x) => x.el === e.target);
			if (i >= 0) this.setActive(i);
		});
		this.areas.push(this.el);
		this.watchTips(this.el);

		// One tooltip for the toolbar (WCAG 1.4.13): shown on hover and keyboard
		// focus, it stays while the pointer moves onto it, and Escape or a click
		// anywhere hides it. It is not part of its button, so it never runs it.
		this.tip = h('div', { className: 'bf-tip', 'aria-hidden': 'true', hidden: true });
		this.tip.addEventListener('pointerenter', () => clearTimeout(this.tipTimer));
		this.tip.addEventListener('pointerleave', () => this.hideSoon());
		this.tip.addEventListener('pointerdown', (e) => {
			// Pass the press on to the toolbar button under the tip, if any
			e.preventDefault();
			this.hideTips();
			const under = host.ownerDocument.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
			const btn = under?.closest?.<HTMLElement>('.bf-tbtn, [data-tip]');
			if (btn && this.areas.some((a) => a.contains(btn))) {
				btn.focus();
				btn.click();
			}
		});
		const doc = host.ownerDocument;
		const onKey = (e: KeyboardEvent) => {
			// Escape hides a showing tip and does nothing else
			if (e.key === 'Escape' && !this.tip.hidden) {
				this.hideTips();
				e.preventDefault();
				e.stopPropagation();
			}
		};
		const onDown = (e: Event) => {
			if (!this.tip.contains(e.target as Node)) this.hideTips();
		};
		doc.addEventListener('keydown', onKey, true);
		doc.addEventListener('pointerdown', onDown, true);
		this.offs.push(() => {
			doc.removeEventListener('keydown', onKey, true);
			doc.removeEventListener('pointerdown', onDown, true);
		});
		host.appendChild(this.el);
		host.appendChild(this.tip);
		if (typeof ResizeObserver !== 'undefined') {
			let was: boolean | null = null;
			const ro = new ResizeObserver(() => {
				const now = this.el.clientWidth > 0 && this.el.clientWidth < NARROW;
				if (now !== was) {
					was = now;
					this.applyNarrow();
				}
			});
			ro.observe(this.el);
			this.offs.push(() => ro.disconnect());
		}
	}

	private tip: HTMLElement;
	/** Where buttons get the toolbar's tooltips: the toolbar, and bars added with addTipArea. */
	private areas: HTMLElement[] = [];
	private tipFor: HTMLElement | null = null;
	private hovered: HTMLElement | null = null;
	private tipTimer = 0;
	private offs: Array<() => void> = [];

	/**
	 * Give the buttons in another bar (the find bar, say) the toolbar's tooltip:
	 * its `data-tip`, on hover and keyboard focus, dismissed with Escape.
	 */
	addTipArea(area: HTMLElement): void {
		if (this.areas.includes(area)) return;
		this.areas.push(area);
		this.watchTips(area);
	}

	private watchTips(area: HTMLElement): void {
		const tipped = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
		area.addEventListener('focusin', (e) => {
			const btn = tipped(e.target);
			if (btn && btn === e.target && btn.matches(':focus-visible') && !this.hovered) this.showTip(btn);
		});
		area.addEventListener('focusout', (e) => {
			if (this.tipFor === e.target && !this.hovered) this.hideTips();
		});
		area.addEventListener('pointerover', (e) => {
			const btn = tipped(e.target);
			if (!btn) return;
			this.hovered = btn;
			this.showTip(btn);
		});
		area.addEventListener('pointerout', (e) => {
			const btn = tipped(e.target);
			if (!btn || btn.contains(e.relatedTarget as Node)) return;
			this.hovered = null;
			this.hideSoon();
		});
		// A click hides the tip (its button's menu or dialog takes over)
		area.addEventListener('click', () => this.hideTips());
	}

	/** Whether a tooltip is showing. */
	get tipShowing(): boolean {
		return !this.tip.hidden;
	}

	private showTip(btn: HTMLElement): void {
		clearTimeout(this.tipTimer);
		const text = btn.getAttribute('data-tip');
		if (!text || btn.getAttribute('aria-expanded') === 'true') return this.hideTips();
		this.tipFor = btn;
		// Unavailable for a reason (a Markdown column): the reason too
		const why = btn.getAttribute('aria-description');
		this.tip.textContent = why ? `${text}: ${why}` : text;
		this.tip.hidden = false;
		const host = this.tip.offsetParent as HTMLElement | null;
		const hr = (host ?? this.el).getBoundingClientRect();
		const br = btn.getBoundingClientRect();
		const w = this.tip.offsetWidth;
		const left = Math.min(Math.max(4, br.left + br.width / 2 - w / 2 - hr.left), hr.width - w - 4);
		this.tip.style.left = `${Math.max(4, left)}px`;
		this.tip.style.top = `${br.bottom - hr.top}px`;
	}

	/** After a moment, so the pointer can cross onto the tip. */
	private hideSoon(): void {
		clearTimeout(this.tipTimer);
		this.tipTimer = window.setTimeout(() => {
			if (this.tip.matches(':hover') || this.hovered) return;
			// Keep the focused button's tip for keyboard users
			const f = document.activeElement as HTMLElement | null;
			if (f && f.hasAttribute('data-tip') && this.areas.some((a) => a.contains(f)) && f.matches(':focus-visible')) this.showTip(f);
			else this.hideTips();
		}, 150);
	}

	destroy(): void {
		for (const off of this.offs) off();
		this.offs = [];
		this.tip.remove();
	}

	add(item: ToolbarItem, where?: { before?: string; after?: string }): void {
		this.items = this.items.filter((i) => i.id !== item.id);
		let at = this.items.length;
		if (where?.before) {
			const i = this.items.findIndex((x) => x.id === where.before);
			if (i >= 0) at = i;
		} else if (where?.after) {
			const i = this.items.findIndex((x) => x.id === where.after);
			if (i >= 0) at = i + 1;
		}
		this.items.splice(at, 0, item);
	}

	/** The first of `ids` on the toolbar, to place an item before or after it. */
	firstOf(ids: string[]): string | undefined {
		return ids.find((id) => this.items.some((x) => x.id === id));
	}

	remove(id: string): void {
		this.items = this.items.filter((i) => i.id !== id);
	}

	/** Build the DOM, optionally in the order of `layout` (ids, '|' separators). */
	build(layout?: string[]): void {
		// Rebuilding (a plugin adding a button after load) must not lose focus
		const focused = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement).getAttribute('data-id') : null;
		const activeId = this.entries[this.active]?.item.id;
		this.el.textContent = '';
		this.entries = [];
		let list = this.items;
		if (layout?.length) {
			list = layout
				.map((id, i) => (id === '|' ? ({ type: 'separator', id: 'sep' + i } as ToolbarItem) : this.items.find((x) => x.id === id)))
				.filter((x): x is ToolbarItem => !!x);
		}
		// Drop separators at the ends or next to each other.
		list = list.filter((it, i, arr) => it.type !== 'separator' || (i > 0 && i < arr.length - 1 && arr[i - 1].type !== 'separator'));

		let group = h('div', { className: 'bf-tgroup', role: 'group' });
		this.el.append(group);
		let groupNo = 0;
		const moves = (it: ToolbarItem) => ('narrow' in it && it.narrow ? it.narrow === 'more' : !KEEP_NARROW.has(it.id));
		for (const item of list) {
			if (item.type === 'separator') {
				group = h('div', { className: 'bf-tgroup', role: 'group' });
				this.el.append(h('div', { className: 'bf-tsep', role: 'separator', 'aria-orientation': 'vertical' }), group);
				groupNo++;
				continue;
			}
			if (item.type === 'split') {
				// Two toolbar stops in one frame: the command, then its menu
				const main = { type: 'button', id: item.id, command: item.command, label: item.label, icon: item.icon, popup: item.popup, swatch: item.swatch } as const;
				const more = { type: 'menu', id: item.id + '-menu', label: item.menuLabel ?? `More ${item.label.toLowerCase()} options`, items: item.items, open: item.open, isEnabled: item.isEnabled } as const;
				const a = this.buildItem(main);
				const b = this.buildItem(more);
				b.setAttribute('aria-label', more.label);
				b.classList.add('bf-tbtn-split-more');
				group.append(h('span', { className: 'bf-tsplit' }, a, b));
				this.entries.push({ item: main, el: a, group: groupNo, more: moves(item) }, { item: more, el: b, group: groupNo, more: moves(item) });
				continue;
			}
			const el = this.buildItem(item);
			group.append(el);
			this.entries.push({ item, el, group: groupNo, more: moves(item) });
		}
		// "More": on a narrow toolbar, the tools that don't fit
		const moreBtn = h('button', {
			type: 'button',
			className: 'bf-tbtn bf-tbtn-more',
			'aria-label': 'More tools',
			'aria-haspopup': 'menu',
			'aria-expanded': 'false',
			'data-tip': 'More tools',
			'data-id': 'bf-more',
		});
		moreBtn.insertAdjacentHTML('beforeend', icon('more'));
		moreBtn.addEventListener('click', () => this.openMore(moreBtn));
		moreBtn.addEventListener('keydown', (e) => {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				this.openMore(moreBtn);
			}
		});
		const moreGroup = h('div', { className: 'bf-tgroup bf-tgroup-more', role: 'group' }, moreBtn);
		this.el.append(moreGroup);
		this.entries.push({ item: { type: 'button', id: 'bf-more', command: '' }, el: moreBtn, isMore: true });
		this.applyNarrow();
		const keep = this.entries.findIndex((x) => x.item.id === (focused ?? activeId));
		this.setActive(keep >= 0 ? keep : Math.min(this.active, this.entries.length - 1));
		this.update();
		if (focused) this.entries[this.active]?.el.focus();
	}

	private narrow = false;

	/** Narrow or not: hide the tools that move into "More", or show them all. */
	private applyNarrow(): void {
		const narrow = this.el.clientWidth > 0 && this.el.clientWidth < NARROW;
		this.narrow = narrow;
		this.el.classList.toggle('bf-toolbar-narrow', narrow);
		for (const e of this.entries) {
			const hide = e.isMore ? !narrow || !this.entries.some((x) => x.more) : narrow && !!e.more;
			e.el.hidden = hide;
			const split = e.el.parentElement?.classList.contains('bf-tsplit') ? e.el.parentElement : null;
			if (split) split.hidden = hide;
		}
		// A group with nothing left on the bar goes too
		for (const g of Array.from(this.el.querySelectorAll<HTMLElement>(':scope > .bf-tgroup'))) {
			g.hidden = !Array.from(g.querySelectorAll<HTMLElement>('.bf-tbtn')).some((b) => !b.hidden);
		}
		// Focus on a tool that just moved: go to More
		const cur = this.entries[this.active];
		if (cur?.el.hidden) {
			const had = cur.el === document.activeElement;
			const to = this.entries.findIndex((x) => !x.el.hidden && (x.isMore || x === cur));
			this.setActive(to >= 0 ? to : this.entries.findIndex((x) => !x.el.hidden));
			if (had) this.entries[this.active]?.el.focus();
		}
	}

	/** The tools hidden on a narrow toolbar, as a menu, in their toolbar order and groups. */
	private openMore(btn: HTMLElement): void {
		const items: MenuItem[] = [];
		let lastGroup = -1;
		const say = (label: string, keys: string | null) => (keys ? { label, shortcut: keys } : { label });
		for (const e of this.entries) {
			if (!e.more || e.isMore) continue;
			if (lastGroup >= 0 && e.group !== lastGroup) items.push({ label: '', separator: true });
			lastGroup = e.group ?? lastGroup;
			const item = e.item;
			if (item.type === 'menu') {
				// A menu of its own (font, size, colour): opened next to More
				const value = item.value?.(this.editor);
				const enabled = item.isEnabled ? item.isEnabled(this.editor) : true;
				items.push({
					label: `${value ? `${item.label}: ${value}` : item.label}…`,
					disabled: !enabled,
					run: () => {
						if (item.open) return item.open(this.editor, btn);
						btn.setAttribute('aria-expanded', 'true');
						openMenu(this.editor.root, {
							label: item.label,
							items: item.items(this.editor),
							anchor: btn.getBoundingClientRect(),
							returnFocus: btn,
							onClose: () => btn.setAttribute('aria-expanded', 'false'),
						});
					},
				});
				continue;
			}
			if (item.type !== 'button') continue;
			const cmd = this.editor.commands.get(item.command);
			if (!cmd) continue;
			const label = item.label ?? cmd.label ?? item.id;
			const enabled = cmd.isEnabled ? cmd.isEnabled(this.editor) : true;
			const toggle = item.toggle && !item.popup;
			items.push({
				...say(item.popup ? `${label}…` : label, commandKeys(this.editor, cmd)),
				disabled: !enabled,
				...(toggle ? { checked: !!cmd.isActive?.(this.editor), checkbox: true } : {}),
				run: () => this.editor.exec(item.command),
			});
		}
		btn.setAttribute('aria-expanded', 'true');
		openMenu(this.editor.root, {
			label: 'More tools',
			items,
			anchor: btn.getBoundingClientRect(),
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	/** Hide the tooltip (WCAG 1.4.13: dismissable). */
	hideTips(): void {
		clearTimeout(this.tipTimer);
		this.tip.hidden = true;
		this.tipFor = null;
	}

	private buildItem(item: Exclude<ToolbarItem, { type: 'separator' | 'split' }>): HTMLElement {
		if (item.type === 'menu') {
			const btn = h('button', {
				type: 'button',
				className: 'bf-tbtn bf-tbtn-menu',
				'aria-haspopup': 'menu',
				'aria-expanded': 'false',
				'data-tip': item.label,
				'data-id': item.id,
				style: item.minWidth ? `min-width:${item.minWidth}` : null,
			});
			if (item.icon) btn.insertAdjacentHTML('beforeend', icon(item.icon));
			if (item.icon) btn.dataset.icon = item.icon;
			if (item.text) btn.append(h('span', { className: 'bf-tbtn-text' }, item.text));
			if (item.value && !item.valueHidden) btn.append(h('span', { className: 'bf-tbtn-value' }));
			btn.insertAdjacentHTML('beforeend', icon('chevron').replace('class="bf-icon"', 'class="bf-icon bf-chevron"'));
			btn.addEventListener('click', () => this.openItemMenu(item, btn));
			btn.addEventListener('keydown', (e) => {
				if (e.key === 'ArrowDown') {
					e.preventDefault();
					this.openItemMenu(item, btn);
				}
			});
			return btn;
		}
		const cmd = this.editor.commands.get(item.command);
		const label = item.label ?? cmd?.label ?? item.id;
		const shortcut = cmd?.shortcut ? describeShortcut(cmd.shortcut) : null;
		const keys = cmd ? commandKeys(this.editor, cmd) : null;
		const btn = h('button', {
			type: 'button',
			className: 'bf-tbtn',
			'aria-label': label,
			'data-tip': keys ? `${label} (${keys})` : label,
			'aria-keyshortcuts': shortcut?.aria ?? null,
			'aria-pressed': item.toggle && !item.popup ? 'false' : null,
			'aria-haspopup': item.popup ?? null,
			'aria-expanded': item.popup ? 'false' : null,
			'data-id': item.id,
		});
		const ic = item.icon ?? cmd?.icon;
		if (ic) btn.insertAdjacentHTML('beforeend', icon(ic));
		if (item.text || !ic) btn.append(h('span', { className: 'bf-tbtn-text' }, item.text ?? label));
		// Keep the canvas selection when clicking with a mouse.
		btn.addEventListener('mousedown', (e) => e.preventDefault());
		btn.addEventListener('click', () => {
			if (btn.getAttribute('aria-disabled') === 'true') return;
			this.editor.exec(item.command);
		});
		return btn;
	}

	private openItemMenu(item: Extract<ToolbarItem, { type: 'menu' }>, btn: HTMLElement): void {
		if (btn.getAttribute('aria-disabled') === 'true') return;
		if (item.open) {
			this.hideTips();
			item.open(this.editor, btn);
			return;
		}
		btn.setAttribute('aria-expanded', 'true');
		openMenu(this.editor.root, {
			label: item.label,
			items: item.items(this.editor),
			anchor: btn.getBoundingClientRect(),
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	private setActive(i: number): void {
		if (i < 0) return;
		this.active = i;
		this.entries.forEach((e, j) => e.el.setAttribute('tabindex', j === i ? '0' : '-1'));
	}

	private onKey(e: KeyboardEvent): void {
		// Only the tools on the bar (a narrow toolbar hides some in More)
		const shown = this.entries.map((x, j) => (x.el.hidden ? -1 : j)).filter((j) => j >= 0);
		const n = shown.length;
		if (!n) return;
		let k = Math.max(0, shown.indexOf(this.active));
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
				// Back to the canvas (a showing tip took the first Escape)
				this.hideTips();
				this.editor.focusCanvas();
				e.preventDefault();
				return;
			default:
				return;
		}
		e.preventDefault();
		const i = shown[k];
		this.setActive(i);
		this.entries[i].el.focus();
	}

	focus(): void {
		this.entries[this.active]?.el.focus();
	}

	/** Refresh pressed, disabled and value states from the editor. */
	update(): void {
		// A column open in a field of its own (Markdown) decides which text tools work, and says why the rest don't
		const f = this.editor.field;
		const why = (el: HTMLElement, enabled: boolean) => {
			if (f && !enabled) el.setAttribute('aria-description', f.reason);
			else el.removeAttribute('aria-description');
		};
		for (const { item, el } of this.entries) {
			if (item.type === 'menu') {
				const v = item.value?.(this.editor);
				// An icon that follows the state (the current alignment)
				const ic = item.iconOf?.(this.editor);
				if (ic && el.dataset.icon !== ic) {
					el.querySelector('svg:not(.bf-chevron)')?.remove();
					el.insertAdjacentHTML('afterbegin', icon(ic));
					el.dataset.icon = ic;
				}
				const span = el.querySelector('.bf-tbtn-value');
				if (span) span.textContent = v ?? '';
				el.setAttribute('aria-label', v ? `${item.label}: ${v}` : item.label);
				const enabled = item.isEnabled ? (f ? f.can(item.id) : item.isEnabled(this.editor)) : true;
				el.setAttribute('aria-disabled', String(!enabled));
				why(el, enabled);
				continue;
			}
			if (item.type === 'button' && item.swatch) {
				const c = item.swatch(this.editor);
				if (c) el.style.setProperty('--bf-swatch', c);
				else el.style.removeProperty('--bf-swatch');
			}
			if (item.type !== 'button') continue;
			const cmd = this.editor.commands.get(item.command);
			if (!cmd) continue;
			const enabled = f && cmd.text ? f.can(cmd.id) : cmd.isEnabled ? cmd.isEnabled(this.editor) : true;
			el.setAttribute('aria-disabled', String(!enabled));
			why(el, enabled);
			if (item.toggle && !item.popup) el.setAttribute('aria-pressed', String(!(f && cmd.text) && !!cmd.isActive?.(this.editor)));
			// Commands may change their label (undo/redo name the step).
			const label = item.label ?? cmd.label;
			if (el.getAttribute('aria-label') !== label) {
				el.setAttribute('aria-label', label);
				const keys = commandKeys(this.editor, cmd);
				el.setAttribute('data-tip', keys ? `${label} (${keys})` : label);
			}
		}
	}
}
