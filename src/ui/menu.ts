/**
 * Popup menus (role=menu) for toolbar dropdowns and the row/column handles.
 * Arrow keys, Home/End and first-letter typeahead move between items, Enter
 * or Space runs one, Escape closes and focus returns to the opener.
 */
import { h } from './dom';
import { icon } from './icons';

export interface MenuItem {
	label: string;
	run?: () => void;
	/** Shown as a radio state (aria-checked) when defined. */
	checked?: boolean;
	/** With `checked`: an on/off item (menuitemcheckbox), not one of a set. */
	checkbox?: boolean;
	disabled?: boolean;
	shortcut?: string;
	/** Inline style for the label (font previews). */
	style?: string;
	/** CSS colour shown as a swatch. */
	swatch?: string;
	/** An icon before the label (alignment). */
	icon?: string;
	separator?: boolean;
	danger?: boolean;
}

export interface MenuOptions {
	label: string;
	items: MenuItem[];
	anchor: DOMRect;
	returnFocus?: HTMLElement | null;
	onClose?: () => void;
	className?: string;
}

let current: { close: (refocus: boolean) => void; place?: () => void } | null = null;

function iconEl(name: string): HTMLElement {
	const s = h('span', { className: 'bf-menu-icon', 'aria-hidden': 'true' });
	s.innerHTML = icon(name);
	return s;
}

export function closeMenus(): void {
	current?.close(false);
}

/**
 * Put the open menu or popup by its opener again, after the chrome around it
 * has changed size (a new skin).
 */
export function placeMenus(): void {
	current?.place?.();
}

/**
 * Where a popup goes: its opener as it is now when the popup was opened
 * against it (a toolbar button), else the anchor it was given.
 */
export function popupPlacer(el: HTMLElement, anchor: DOMRect, opener?: HTMLElement | null): () => void {
	const r = opener?.getBoundingClientRect();
	const near = (a: number, b: number) => Math.abs(a - b) < 1;
	const follow = !!r && near(r.left, anchor.left) && near(r.top, anchor.top) && near(r.bottom, anchor.bottom);
	return () => {
		const now = follow && opener!.isConnected ? opener!.getBoundingClientRect() : null;
		// An opener no longer shown (folded into the toolbar's overflow) keeps the old place
		placePopup(el, now && now.width ? now : anchor);
	};
}

/**
 * Another popup (the colour palette) takes the place of any open menu: it
 * closes that one, and closeMenus() closes this. Call the returned function
 * when the popup closes by itself. `place` puts it by its opener again
 * (see placeMenus).
 */
export function takeMenuSlot(close: (refocus: boolean) => void, place?: () => void): () => void {
	current?.close(false);
	const me = { close, place };
	current = me;
	return () => {
		if (current === me) current = null;
	};
}

/**
 * Place a fixed popup by its anchor: below, or above when it fits there and
 * not below; when it fits neither way, the side with more room, cut to fit
 * (it scrolls), so all of it can be reached.
 */
export function placePopup(el: HTMLElement, anchor: DOMRect): void {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	el.style.maxHeight = '';
	const rect = el.getBoundingClientRect();
	const left = Math.max(8, Math.min(anchor.left, vw - rect.width - 8));
	const below = vh - 8 - (anchor.bottom + 4);
	const above = anchor.top - 4 - 8;
	let top: number;
	if (rect.height <= below) top = anchor.bottom + 4;
	else if (rect.height <= above) top = anchor.top - 4 - rect.height;
	else if (below >= above) {
		top = anchor.bottom + 4;
		el.style.maxHeight = `${Math.max(120, below)}px`;
	} else {
		const h = Math.max(120, above);
		el.style.maxHeight = `${h}px`;
		top = anchor.top - 4 - h;
	}
	el.style.left = `${left}px`;
	el.style.top = `${Math.max(8, top)}px`;
}

export function openMenu(host: HTMLElement, opts: MenuOptions): () => void {
	current?.close(false);
	const menu = h('div', { role: 'menu', 'aria-label': opts.label, className: 'bf-menu ' + (opts.className ?? ''), tabindex: '-1' });
	const buttons: HTMLElement[] = [];
	const hasRadio = opts.items.some((i) => i.checked !== undefined);

	for (const item of opts.items) {
		if (item.separator) {
			menu.append(h('div', { role: 'separator', className: 'bf-menu-sep' }));
			continue;
		}
		const btn = h(
			'button',
			{
				type: 'button',
				role: item.checked !== undefined ? (item.checkbox ? 'menuitemcheckbox' : 'menuitemradio') : 'menuitem',
				'aria-checked': item.checked !== undefined ? String(item.checked) : null,
				'aria-disabled': item.disabled ? 'true' : null,
				tabindex: '-1',
				className: 'bf-menu-item' + (item.danger ? ' bf-menu-danger' : ''),
			},
			hasRadio ? h('span', { className: 'bf-menu-check', 'aria-hidden': 'true' }, item.checked ? '✓' : '') : null,
			item.swatch ? h('span', { className: 'bf-swatch', style: `background:${item.swatch}`, 'aria-hidden': 'true' }) : null,
			item.icon ? iconEl(item.icon) : null,
			h('span', { className: 'bf-menu-label', style: item.style ?? null }, item.label),
			item.shortcut ? h('span', { className: 'bf-menu-key', 'aria-hidden': 'true' }, item.shortcut) : null,
		);
		btn.addEventListener('click', (e) => {
			e.preventDefault();
			if (item.disabled) return;
			close(true);
			item.run?.();
		});
		buttons.push(btn);
		menu.append(btn);
	}

	// Roving tabindex: the focused item is the menu's one tab stop (a long,
	// scrolling menu then has a focusable item; Tab closes the menu anyway)
	const focusItem = (b: HTMLElement) => {
		for (const x of buttons) x.tabIndex = x === b ? 0 : -1;
		b.focus();
	};
	const focusAt = (i: number) => {
		const n = buttons.length;
		if (!n) return;
		focusItem(buttons[((i % n) + n) % n]);
	};
	const index = () => buttons.indexOf(document.activeElement as HTMLElement);
	menu.addEventListener('focusin', (e) => {
		if (buttons.includes(e.target as HTMLElement)) for (const b of buttons) b.tabIndex = b === e.target ? 0 : -1;
	});

	menu.addEventListener('keydown', (e) => {
		switch (e.key) {
			case 'ArrowDown':
				focusAt(index() + 1);
				break;
			case 'ArrowUp':
				focusAt(index() - 1);
				break;
			case 'Home':
				focusAt(0);
				break;
			case 'End':
				focusAt(buttons.length - 1);
				break;
			case 'Escape':
				close(true);
				break;
			case 'Tab':
				close(true);
				break;
			default:
				if (e.key.length === 1 && /\S/.test(e.key)) {
					const k = e.key.toLowerCase();
					const start = index() + 1;
					for (let j = 0; j < buttons.length; j++) {
						const b = buttons[(start + j) % buttons.length];
						// The label, not the tick or shortcut beside it
						const label = b.querySelector('.bf-menu-label')?.textContent ?? b.textContent ?? '';
						if (label.trim().toLowerCase().startsWith(k)) {
							focusItem(b);
							break;
						}
					}
					e.preventDefault();
				}
				return;
		}
		e.preventDefault();
		e.stopPropagation();
	});

	const onDocDown = (e: Event) => {
		if (!menu.contains(e.target as Node)) close(false);
	};
	let closed = false;
	function close(refocus: boolean) {
		if (closed) return;
		closed = true;
		menu.remove();
		document.removeEventListener('pointerdown', onDocDown, true);
		window.removeEventListener('resize', onResize);
		if (current?.close === close) current = null;
		opts.onClose?.();
		if (refocus && opts.returnFocus?.isConnected) opts.returnFocus.focus({ preventScroll: true });
	}
	// A resize (or browser zoom) closes the menu; focus in it goes back to the opener
	const onResize = () => close(menu.contains(document.activeElement));
	const place = popupPlacer(menu, opts.anchor, opts.returnFocus);
	current = { close, place };

	host.appendChild(menu);
	place();

	setTimeout(() => {
		document.addEventListener('pointerdown', onDocDown, true);
		window.addEventListener('resize', onResize);
	});
	// Start on the chosen one of a set (a font), not on a ticked on/off tool
	const checked = opts.items.filter((i) => !i.separator).findIndex((i) => i.checked && !i.checkbox);
	focusAt(checked >= 0 ? checked : 0);
	return () => close(false);
}
