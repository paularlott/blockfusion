/**
 * A colour choice inside a dialog: the palette as a radio group (the
 * swatches in rows of five, as in the toolbar's palette, then no colour),
 * and under it the colour as text with the browser's picker, for any other
 * colour. Picking a swatch fills in the text; typing a palette colour checks
 * its swatch.
 *
 * Keyboard: one tab stop for the group (the checked choice). The arrow keys
 * move and choose, as in any radio group: Left and Right in order, Up and
 * Down a column; Home and End go to the first and last. Every swatch has a
 * name ("Light blue"); the checked one shows a tick and a ring.
 *
 * It is not a popup (unlike the toolbar's palette): a modal dialog makes
 * everything outside it inert, and a skin's backdrop-filter would clip a
 * popup inside it.
 */
import type { NamedValue } from '../types';
import { GRID_COLUMNS, swatchLuminance } from './colorgrid';
import { input } from './dialog';
import { colorField, toHexColor } from './dialogs/settings';
import { validator, type FieldValidator } from './dialogs/validation';
import { h, nextId } from './dom';
import { icon } from './icons';

export interface ColorChoiceOptions {
	/** The group's name: "Background colour". */
	label: string;
	colors: NamedValue[];
	/** The colour now (any CSS colour), '' for none. */
	value: string;
	/** What no colour is called: "No background". Without it there is no such choice (borders always have a colour). */
	noneLabel?: string;
	/** Several cells with different colours: nothing is checked until one is chosen. */
	mixed?: boolean;
}

export interface ColorChoice {
	el: HTMLElement;
	/** The colour chosen (as typed or picked), '' for none. */
	readonly value: string;
	/** True once the author has chosen or typed something. */
	readonly changed: boolean;
	/** Checks the typed colour; null when it is fine. */
	check: FieldValidator;
	/** Called after every change. */
	onChange(fn: () => void): void;
}

/** A colour as the browser writes it, for comparing. */
function norm(c: string): string {
	const s = document.createElement('span');
	s.style.color = c.trim();
	return s.style.color;
}

export function colorChoice(opts: ColorChoiceOptions): ColorChoice {
	const legendId = nextId('bf-cc');
	const listeners: Array<() => void> = [];
	let changed = false;
	const text = input({ value: opts.mixed ? '' : opts.value, autocomplete: 'off', spellcheck: 'false', placeholder: opts.mixed ? 'Mixed' : '' });
	const picker = h('input', { type: 'color', className: 'bf-color', 'aria-label': `Pick ${opts.label.toLowerCase()}`, value: toHexColor(opts.value) ?? '#ffffff' }) as HTMLInputElement;

	const items: HTMLElement[] = [];
	// Rows for Up and Down: the palette's, then no colour
	const rows: HTMLElement[][] = [];
	const swatch = (name: string, value: string) => {
		const b = h('button', {
			type: 'button',
			role: 'radio',
			'aria-checked': 'false',
			'aria-label': name,
			title: name,
			tabindex: '-1',
			'data-value': value,
			className: 'bf-colorgrid-swatch' + (swatchLuminance(value) > 0.4 ? ' bf-colorgrid-light' : ''),
			style: `--bf-dot:${value}`,
		});
		b.addEventListener('click', () => choose(b, true));
		return b;
	};
	const none = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', tabindex: '-1', 'data-value': '', className: 'bf-colorchoice-none' });
	none.addEventListener('click', () => choose(none, true));
	const swatches = h('div', { className: 'bf-colorchoice-swatches' });
	for (let i = 0; i < opts.colors.length; i += GRID_COLUMNS) {
		const row = opts.colors.slice(i, i + GRID_COLUMNS).map((c) => swatch(c.name, c.value));
		rows.push(row);
		swatches.append(...row);
	}
	if (opts.noneLabel) rows.push([none]);
	for (const r of rows) items.push(...r);
	const label = h('span', {}, opts.noneLabel ?? '');
	const grid = h('div', { role: 'radiogroup', 'aria-labelledby': legendId, className: 'bf-colorchoice-grid' }, swatches, opts.noneLabel ? none : null);

	/** Check the swatch matching the text (none when it matches none), and make it the tab stop. */
	const sync = () => {
		const v = text.value.trim();
		const n = v ? norm(v) : '';
		const on = opts.mixed && !changed ? null : (items.find((b) => (b.dataset.value ? norm(b.dataset.value) === n && n !== '' : v === '')) ?? null);
		for (const b of items) {
			const checked = b === on;
			b.setAttribute('aria-checked', String(checked));
			if (b === none) {
				none.innerHTML = icon(checked ? 'check' : 'noColor');
				none.append(label);
			} else b.innerHTML = checked ? icon('check') : '';
		}
		const stop = on ?? items[0];
		for (const b of items) b.tabIndex = b === stop ? 0 : -1;
		const hex = toHexColor(v);
		if (hex) picker.value = hex;
	};
	const fire = () => {
		changed = true;
		sync();
		for (const fn of listeners) fn();
	};
	const choose = (b: HTMLElement, focus: boolean) => {
		text.value = b.dataset.value ?? '';
		check.refresh();
		fire();
		if (focus) b.focus();
	};

	grid.addEventListener('keydown', (e) => {
		const at = items.indexOf(document.activeElement as HTMLElement);
		if (at < 0) return;
		const r = rows.findIndex((row) => row.includes(items[at]));
		const c = rows[r].indexOf(items[at]);
		const inRow = (row: HTMLElement[]) => items.indexOf(row[Math.min(c, row.length - 1)]);
		let to = -1;
		switch (e.key) {
			case 'ArrowRight':
				to = (at + 1) % items.length;
				break;
			case 'ArrowLeft':
				to = (at - 1 + items.length) % items.length;
				break;
			case 'ArrowDown':
				to = inRow(rows[(r + 1) % rows.length]);
				break;
			case 'ArrowUp':
				to = inRow(rows[(r - 1 + rows.length) % rows.length]);
				break;
			case 'Home':
				to = 0;
				break;
			case 'End':
				to = items.length - 1;
				break;
			case ' ':
			case 'Enter':
				// Space and Enter check the focused swatch (and Enter doesn't submit the dialog)
				e.preventDefault();
				choose(items[at], true);
				return;
			default:
				return;
		}
		e.preventDefault();
		choose(items[to], true);
	});

	picker.addEventListener('input', () => {
		text.value = picker.value;
		check.refresh();
		fire();
	});
	text.addEventListener('input', fire);

	const custom = colorField(text, picker, 'Colour value', opts.noneLabel ? 'Any CSS colour, e.g. #1a5f7a. Leave it empty for none.' : 'Any CSS colour, e.g. #1a5f7a.');
	const el = h('fieldset', { className: 'bf-fieldset bf-colorchoice' }, h('legend', { id: legendId, className: 'bf-label' }, opts.label), grid, custom);
	const check = validator(text, () => {
		const v = text.value.trim();
		return !v || toHexColor(v) ? null : 'Enter a colour the browser understands, e.g. #1a5f7a, or leave it empty.';
	});
	sync();

	return {
		el,
		get value() {
			return text.value.trim();
		},
		get changed() {
			return changed;
		},
		check,
		onChange(fn) {
			listeners.push(fn);
		},
	};
}
