/**
 * A colour palette popup: round swatches in a grid, then Remove colour and
 * Custom…, and the custom colours used lately. Used by the Text colour and
 * Highlight buttons.
 *
 * Keyboard: it is a menu of radio items laid out in a grid. The arrow keys
 * move in two dimensions (Left and Right along a row, Up and Down a column),
 * Home and End go to the first and last, Enter or Space picks, Escape or Tab
 * closes and goes back to the button that opened it. Every swatch has a
 * name ("Dark blue"), and the current colour is checked.
 */
import { h } from './dom';
import { icon } from './icons';
import { popupPlacer, takeMenuSlot } from './menu';

export interface NamedColor {
	name: string;
	value: string;
}

export interface ColorGridOptions {
	/** The popup's name: "Text colour". */
	label: string;
	colors: NamedColor[];
	/** The colour now applied (any CSS colour), or null for none. */
	current: string | null;
	/** Custom colours used lately, newest first. */
	recent?: string[];
	/** What Remove colour says: "Default colour", "No highlight". */
	removeLabel: string;
	anchor: DOMRect;
	returnFocus?: HTMLElement | null;
	onPick(value: string | null): void;
	onCustom(): void;
	onClose?(): void;
}

/** Swatches per row. */
export const GRID_COLUMNS = 5;

/** A colour as the browser writes it back, for comparing. */
function norm(c: string): string {
	const s = document.createElement('span');
	s.style.color = c;
	return s.style.color;
}

/** Relative luminance of a CSS colour, 0 (black) to 1 (white); 0.5 when unknown. */
export function swatchLuminance(c: string): number {
	const m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(norm(c));
	if (!m) return 0.5;
	const [r, g, b] = [m[1], m[2], m[3]].map((v) => {
		const x = Number(v) / 255;
		return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function openColorGrid(host: HTMLElement, opts: ColorGridOptions): () => void {
	const cur = opts.current ? norm(opts.current) : null;
	const pop = h('div', { role: 'menu', 'aria-label': opts.label, className: 'bf-menu bf-colorgrid', tabindex: '-1' });
	const items: HTMLElement[] = [];
	// Row of each item, for Up and Down: the grid's rows, then the actions
	const rows: HTMLElement[][] = [];

	const swatch = (c: NamedColor) => {
		const on = !!cur && norm(c.value) === cur;
		const b = h('button', {
			type: 'button',
			role: 'menuitemradio',
			'aria-checked': String(on),
			'aria-label': c.name,
			title: c.name,
			tabindex: '-1',
			className: 'bf-colorgrid-swatch' + (swatchLuminance(c.value) > 0.4 ? ' bf-colorgrid-light' : ''),
			style: `--bf-dot:${c.value}`,
		});
		if (on) b.insertAdjacentHTML('beforeend', icon('check'));
		b.addEventListener('click', () => {
			close(true);
			opts.onPick(c.value);
		});
		return b;
	};

	const grid = h('div', { className: 'bf-colorgrid-grid', role: 'group', 'aria-label': 'Colours' });
	for (let i = 0; i < opts.colors.length; i += GRID_COLUMNS) {
		const row = opts.colors.slice(i, i + GRID_COLUMNS).map(swatch);
		rows.push(row);
		grid.append(...row);
	}
	pop.append(grid);

	const recent = (opts.recent ?? []).filter((c) => !opts.colors.some((x) => norm(x.value) === norm(c))).slice(0, GRID_COLUMNS);
	if (recent.length) {
		const row = recent.map((c) => swatch({ name: `Recent: ${c}`, value: c }));
		rows.push(row);
		pop.append(h('div', { className: 'bf-colorgrid-grid bf-colorgrid-recent', role: 'group', 'aria-label': 'Recent colours' }, ...row));
	}

	const action = (label: string, ic: string, run: () => void, checked?: boolean) => {
		const b = h('button', {
			type: 'button',
			role: checked === undefined ? 'menuitem' : 'menuitemradio',
			'aria-checked': checked === undefined ? null : String(checked),
			tabindex: '-1',
			className: 'bf-colorgrid-action',
		});
		b.innerHTML = icon(ic);
		b.append(h('span', {}, label));
		b.addEventListener('click', () => {
			close(true);
			run();
		});
		return b;
	};
	const isCustom = !!cur && !opts.colors.some((c) => norm(c.value) === cur) && !recent.some((c) => norm(c) === cur);
	const actions = [action(opts.removeLabel, 'noColor', () => opts.onPick(null), !cur), action('Custom…', 'palette', opts.onCustom, isCustom ? true : undefined)];
	rows.push(actions);
	pop.append(h('div', { className: 'bf-colorgrid-actions' }, ...actions));
	for (const r of rows) items.push(...r);

	// Roving tabindex: the focused item is the one tab stop
	const focusItem = (b: HTMLElement) => {
		for (const x of items) x.tabIndex = x === b ? 0 : -1;
		b.focus();
	};
	const where = (b: HTMLElement) => {
		const r = rows.findIndex((row) => row.includes(b));
		return { r, c: r >= 0 ? rows[r].indexOf(b) : 0 };
	};
	pop.addEventListener('keydown', (e) => {
		const at = items.indexOf(document.activeElement as HTMLElement);
		if (at < 0) return;
		const { r, c } = where(items[at]);
		let to: HTMLElement | undefined;
		switch (e.key) {
			case 'ArrowRight':
				to = items[(at + 1) % items.length];
				break;
			case 'ArrowLeft':
				to = items[(at - 1 + items.length) % items.length];
				break;
			case 'ArrowDown': {
				const next = rows[(r + 1) % rows.length];
				to = next[Math.min(c, next.length - 1)];
				break;
			}
			case 'ArrowUp': {
				const prev = rows[(r - 1 + rows.length) % rows.length];
				to = prev[Math.min(c, prev.length - 1)];
				break;
			}
			case 'Home':
				to = items[0];
				break;
			case 'End':
				to = items[items.length - 1];
				break;
			case 'Escape':
			case 'Tab':
				e.preventDefault();
				e.stopPropagation();
				close(true);
				return;
			default:
				return;
		}
		e.preventDefault();
		e.stopPropagation();
		if (to) focusItem(to);
	});

	const onDocDown = (e: Event) => {
		if (!pop.contains(e.target as Node)) close(false);
	};
	const onResize = () => close(pop.contains(document.activeElement));
	let closed = false;
	const place = popupPlacer(pop, opts.anchor, opts.returnFocus);
	const release = takeMenuSlot((refocus) => close(refocus), place);
	function close(refocus: boolean) {
		if (closed) return;
		closed = true;
		pop.remove();
		document.removeEventListener('pointerdown', onDocDown, true);
		window.removeEventListener('resize', onResize);
		release();
		opts.onClose?.();
		if (refocus && opts.returnFocus?.isConnected) opts.returnFocus.focus({ preventScroll: true });
	}

	host.appendChild(pop);
	place();
	setTimeout(() => {
		if (closed) return;
		document.addEventListener('pointerdown', onDocDown, true);
		window.addEventListener('resize', onResize);
	});
	focusItem(items.find((b) => b.getAttribute('aria-checked') === 'true') ?? items[0]);
	return () => close(false);
}
