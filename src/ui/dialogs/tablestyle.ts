/**
 * Table properties and Cell properties: the dialogs that style a table.
 * They only ask; the table bar applies the answer as one undo step.
 *
 * Every group is a fieldset with a legend, choices are native radio groups
 * (one tab stop, arrows to choose), colours the palette as a radio group
 * (ui/colorchoice.ts). The text contrast of the cells is shown as the
 * colours change, with whether it passes AA.
 */
import { backgroundsBehind, composite, formatRatio, isLargeText, requiredRatio, toRGBA, worstContrast, type RGBA } from '../../a11y/contrast';
import {
	DEFAULT_BORDER_COLOR,
	MAX_BORDER_WIDTH,
	OTHER,
	readCell,
	readTable,
	tableBackgroundCells,
	tableStyleOn,
	type CellChanges,
	type CellLook,
	type TableLook,
} from '../../commands/tablestyle';
import type { Editor } from '../../editor';
import type { NamedValue } from '../../types';
import { colorChoice } from '../colorchoice';
import { checkbox, field, input, openDialog } from '../dialog';
import { h, nextId } from '../dom';
import { validateAll, validator, type FieldValidator } from './validation';

type Cell = HTMLTableCellElement;

/* --------------------------------------------------------- controls */

export interface Choices {
	el: HTMLElement;
	/** The checked value, or null when none is (a value the dialog doesn't offer, or mixed). */
	readonly value: string | null;
	radios: HTMLInputElement[];
}

/** A labelled group of radio buttons in a row. `value` null checks none. */
export function choices(legend: string, options: Array<[string, string]>, value: string | null, onChange?: () => void): Choices {
	const name = nextId('bf-choice');
	const radios: HTMLInputElement[] = [];
	const row = h('div', { className: 'bf-choices' });
	for (const [v, label] of options) {
		const r = h('input', { type: 'radio', name, value: v, id: nextId('bf-choice-opt'), className: 'bf-radio', checked: v === value });
		if (onChange) r.addEventListener('change', onChange);
		radios.push(r);
		row.append(h('label', { className: 'bf-choice', for: r.id }, r, h('span', {}, label)));
	}
	const el = h('fieldset', { className: 'bf-fieldset bf-choice-group' }, h('legend', { className: 'bf-label' }, legend), row);
	return {
		el,
		get value() {
			return radios.find((r) => r.checked)?.value ?? null;
		},
		radios,
	};
}

/** The border width as a select, 1 to 4px. */
function widthSelect(value: number): HTMLSelectElement {
	const sel = h('select', { className: 'bf-input' }) as HTMLSelectElement;
	for (let n = 1; n <= MAX_BORDER_WIDTH; n++) sel.append(h('option', { value: String(n), selected: n === value }, n === 1 ? '1px (thin)' : n === MAX_BORDER_WIDTH ? `${n}px (thick)` : `${n}px`));
	return sel;
}

/* ---------------------------------------------------------- contrast */

/** What a cell's background or text colour will be: undefined unchanged, '' none, else the colour. */
type Pick = (cell: Cell) => string | undefined;

/**
 * The lowest text contrast over the cells, with their colours as they would
 * be, and whether it passes AA; for the dialogs' live status.
 */
export function cellsContrast(cells: Cell[], bgOf: Pick, fgOf: Pick): { ratio: number; need: number; large: boolean } | 'image' | null {
	let worst: { ratio: number; need: number; large: boolean } | null = null;
	for (const cell of cells.slice(0, 200)) {
		const win = cell.ownerDocument.defaultView;
		if (!win) continue;
		const bg = bgOf(cell);
		const behind = bg === undefined ? backgroundsBehind(cell) : backgroundsBehind(cell.parentElement ?? cell);
		if (!behind) return 'image';
		let bgs: RGBA[] = behind;
		if (bg) {
			const c = toRGBA(bg);
			if (!c) continue;
			bgs = behind.map((b) => composite(c, b));
		}
		const fg = fgOf(cell);
		const ink = toRGBA(fg ? fg : win.getComputedStyle(fg === '' ? (cell.parentElement ?? cell) : cell).color);
		if (!ink) continue;
		const cs = win.getComputedStyle(cell);
		const large = isLargeText(parseFloat(cs.fontSize) || 16, parseInt(cs.fontWeight, 10) || 400);
		const need = requiredRatio(large);
		const { ratio } = worstContrast(ink, bgs);
		// The worst is the one furthest below (or least above) what it needs
		if (!worst || ratio / need < worst.ratio / worst.need) worst = { ratio, need, large };
	}
	return worst;
}

/** Show the contrast in a status line. */
function showContrast(status: HTMLElement, res: ReturnType<typeof cellsContrast>, several: boolean): void {
	if (!res) {
		status.textContent = '';
		status.dataset.state = '';
		return;
	}
	if (res === 'image') {
		status.textContent = 'There is a background image behind these cells, so the contrast can’t be measured. Check it by eye.';
		status.dataset.state = 'warn';
		return;
	}
	const ok = res.ratio >= res.need;
	status.textContent = `${several ? 'Lowest text contrast' : 'Text contrast'} ${formatRatio(res.ratio)}: ${ok ? 'passes' : 'too low for'} AA (${res.large ? 'large' : 'normal'} text needs ${res.need}:1).`;
	status.dataset.state = ok ? 'ok' : 'bad';
}

/** Two columns side by side (one under the other when narrow). */
function columns(left: HTMLElement[], right: HTMLElement[]): HTMLElement {
	return h('div', { className: 'bf-table-props' }, h('div', { className: 'bf-table-col' }, ...left), h('div', { className: 'bf-table-col' }, ...right));
}

function contrastStatus(): HTMLElement {
	return h('p', { className: 'bf-hint bf-contrast', 'aria-live': 'polite' });
}

/* ---------------------------------------------------------- the table */

export interface TableAnswer {
	before: TableLook;
	after: TableLook;
	/** Framework styles to turn on or off. */
	styles: Array<{ style: NamedValue; on: boolean }>;
}

const BORDER_MODES: Array<[string, string]> = [
	['', 'Site default'],
	['none', 'None'],
	['all', 'All cells'],
	['outside', 'Outside only'],
	['horizontal', 'Horizontal lines only'],
];
const PADDING_CHOICES: Array<[string, string]> = [
	['', 'Site default'],
	['compact', 'Compact'],
	['normal', 'Normal'],
	['roomy', 'Roomy'],
];
const ALIGN = (none: string): Array<[string, string]> => [
	['', none],
	['left', 'Left'],
	['center', 'Centre'],
	['right', 'Right'],
];
const VALIGN = (none: string): Array<[string, string]> => [
	['', none],
	['top', 'Top'],
	['middle', 'Middle'],
	['bottom', 'Bottom'],
];

/** Ask how the table should look. Null when cancelled. */
export async function tablePropertiesDialog(editor: Editor, table: HTMLTableElement): Promise<TableAnswer | null> {
	const before = readTable(table);
	const cells = Array.from(table.querySelectorAll<Cell>('td, th')).filter((c) => c.closest('table') === table);
	const left: HTMLElement[] = [];
	const right: HTMLElement[] = [];

	// Framework styles: on/off, as they combine
	const styles = editor.tableStyles();
	const boxes = styles.map((s) => ({ style: s, box: checkbox(s.name, tableStyleOn(table, s)) }));
	if (boxes.length) {
		left.push(
			h(
				'fieldset',
				{ className: 'bf-fieldset bf-settings-group bf-table-styles' },
				h('legend', { className: 'bf-label' }, 'Style'),
				h('p', { className: 'bf-hint' }, 'The site’s own table styles. They can be combined.'),
				...boxes.map((b) => b.box.wrap),
			),
		);
	}

	// Borders: which, then their colour and width
	const borderColor = colorChoice({ label: 'Border colour', colors: editor.options.colors, value: before.borderColor || DEFAULT_BORDER_COLOR });
	const borderWidth = widthSelect(before.borderWidth);
	const lines = h('div', { className: 'bf-table-lines' }, borderColor.el, field('Border width', borderWidth));
	const mode = choices('Borders', BORDER_MODES, before.border === OTHER ? null : before.border, () => showLines());
	const showLines = () => (lines.hidden = !['all', 'outside', 'horizontal'].includes(mode.value ?? (before.border === OTHER ? '' : before.border)));
	showLines();
	left.push(h('div', { className: 'bf-settings-group bf-table-group' }, mode.el, lines));

	// Background, with the text's contrast on it
	const background = colorChoice({ label: 'Background colour', colors: editor.options.colors, value: before.background, noneLabel: 'No background' });
	const status = contrastStatus();
	// Cells with a colour of their own keep it
	const takers = new Set(tableBackgroundCells(table));
	const update = () =>
		showContrast(
			status,
			cellsContrast(
				cells,
				(c) => (background.changed && takers.has(c) ? background.value : undefined),
				() => undefined,
			),
			cells.length > 1,
		);
	background.onChange(update);
	update();
	right.push(h('div', { className: 'bf-settings-group bf-table-group' }, background.el, status));

	// Width: auto, full or a percentage
	const pct = /^(\d+(?:\.\d+)?)%$/.exec(before.width)?.[1] ?? '';
	const widthNow = before.width === '' ? 'auto' : before.width === '100%' ? 'full' : pct ? 'custom' : null;
	const widthPct = input({ inputmode: 'numeric', autocomplete: 'off', value: widthNow === 'custom' ? pct : '' });
	const widthField = field('Width in %', widthPct, 'Of the column the table is in, 1 to 100.');
	const width = choices(
		'Width',
		[
			['auto', 'Fit the content'],
			['full', 'Full width'],
			['custom', 'Custom'],
		],
		widthNow,
		() => showPct(),
	);
	const showPct = () => (widthField.hidden = width.value !== 'custom');
	showPct();
	const pctCheck = validator(widthPct, () => {
		if (width.value !== 'custom') return null;
		const n = Number(widthPct.value.trim());
		return widthPct.value.trim() && n >= 1 && n <= 100 ? null : 'Enter a width from 1 to 100.';
	});

	const padding = choices('Cell padding', PADDING_CHOICES, before.padding === OTHER ? null : before.padding);
	const align = choices('Text alignment', ALIGN('Site default'), before.align === OTHER ? null : before.align);
	const valign = choices('Vertical alignment', VALIGN('Site default'), before.valign === OTHER ? null : before.valign);
	right.push(h('div', { className: 'bf-settings-group bf-table-group' }, width.el, widthField, padding.el, align.el, valign.el));

	const checks: FieldValidator[] = [borderColor.check, background.check, pctCheck];
	let answer: TableAnswer | null = null;
	const ok = await openDialog(editor.root, {
		title: 'Table properties',
		body: columns(left, right),
		wide: true,
		submitLabel: 'Apply',
		onSubmit: () => {
			if (!validateAll(checks)) return false;
			const w = width.value;
			const after: TableLook = {
				border: (mode.value ?? before.border) as TableLook['border'],
				borderColor: borderColor.changed ? borderColor.value : before.borderColor || DEFAULT_BORDER_COLOR,
				borderWidth: Number(borderWidth.value),
				background: background.changed ? background.value : before.background,
				width: w === 'auto' ? '' : w === 'full' ? '100%' : w === 'custom' ? `${Number(widthPct.value.trim())}%` : before.width,
				padding: (padding.value ?? before.padding) as TableLook['padding'],
				align: (align.value ?? before.align) as TableLook['align'],
				valign: (valign.value ?? before.valign) as TableLook['valign'],
			};
			// A colour the author didn't set yet: what the borders now have counts as before
			answer = {
				before: { ...before, borderColor: before.borderColor || DEFAULT_BORDER_COLOR },
				after,
				styles: boxes.filter((b) => b.box.input.checked !== tableStyleOn(table, b.style)).map((b) => ({ style: b.style, on: b.box.input.checked })),
			};
		},
	});
	return ok ? answer : null;
}

/* ----------------------------------------------------------- the cells */

export type CellScope = 'cells' | 'row' | 'col';

export interface CellAnswer {
	scope: CellScope;
	changes: CellChanges;
}

/** The value all the cells share, or null when they differ. */
function common<K extends keyof CellLook>(looks: CellLook[], k: K): CellLook[K] | null {
	const v = looks[0]?.[k];
	return looks.every((l) => l[k] === v) ? (v as CellLook[K]) : null;
}

/**
 * Ask how the cells should look. `cells` are the selected ones; `widen`
 * gives the cells of their whole rows or columns, for the Apply to choice.
 */
export async function cellPropertiesDialog(editor: Editor, cells: Cell[], widen: (scope: CellScope) => Cell[]): Promise<CellAnswer | null> {
	const table = cells[0].closest('table')!;
	const tableLook = readTable(table);
	const looks = cells.map((c) => readCell(c, tableLook));
	const several = cells.length > 1;
	const left: HTMLElement[] = [];
	const right: HTMLElement[] = [];

	const scope = choices(
		'Apply to',
		[
			['cells', several ? `The ${cells.length} selected cells` : 'This cell'],
			['row', several ? 'Their whole rows' : 'The whole row'],
			['col', several ? 'Their whole columns' : 'The whole column'],
		],
		'cells',
		() => update(),
	);
	left.push(h('div', { className: 'bf-settings-group bf-table-group' }, scope.el));

	const bgNow = common(looks, 'background');
	const fgNow = common(looks, 'color');
	const background = colorChoice({ label: 'Background colour', colors: editor.options.colors, value: bgNow ?? '', noneLabel: 'No background', mixed: bgNow === null });
	const color = colorChoice({ label: 'Text colour', colors: editor.options.colors, value: fgNow ?? '', noneLabel: 'Default text colour', mixed: fgNow === null });
	const status = contrastStatus();
	const update = () => {
		const targets = widen((scope.value ?? 'cells') as CellScope);
		showContrast(
			status,
			cellsContrast(
				targets,
				() => (background.changed ? background.value : undefined),
				() => (color.changed ? color.value : undefined),
			),
			targets.length > 1,
		);
	};
	background.onChange(update);
	color.onChange(update);
	left.push(h('div', { className: 'bf-settings-group bf-table-group' }, background.el));
	right.push(h('div', { className: 'bf-settings-group bf-table-group' }, color.el, status));

	const alignNow = common(looks, 'align');
	const valignNow = common(looks, 'valign');
	const align = choices('Text alignment', ALIGN('Site default'), alignNow === OTHER ? null : alignNow);
	const valign = choices('Vertical alignment', VALIGN('Site default'), valignNow === OTHER ? null : valignNow);
	left.push(h('div', { className: 'bf-settings-group bf-table-group' }, align.el, valign.el));

	const borderNow = common(looks, 'border');
	const first = looks[0];
	const borderColor = colorChoice({ label: 'Border colour', colors: editor.options.colors, value: first.borderColor || DEFAULT_BORDER_COLOR });
	const borderWidth = widthSelect(first.borderWidth);
	const lines = h('div', { className: 'bf-table-lines' }, borderColor.el, field('Border width', borderWidth));
	const border = choices(
		'Borders',
		[
			['', 'Site default'],
			['none', 'None'],
			['all', 'All sides'],
			['horizontal', 'Top and bottom'],
		],
		borderNow === OTHER ? null : borderNow,
		() => showLines(),
	);
	const showLines = () => (lines.hidden = border.value !== 'all' && border.value !== 'horizontal');
	showLines();
	right.push(h('div', { className: 'bf-settings-group bf-table-group' }, border.el, lines));
	update();

	const initial = { align: align.value, valign: valign.value, border: border.value, width: borderWidth.value };
	let answer: CellAnswer | null = null;
	const ok = await openDialog(editor.root, {
		title: 'Cell properties',
		body: columns(left, right),
		wide: true,
		submitLabel: 'Apply',
		onSubmit: () => {
			if (!validateAll([background.check, color.check, borderColor.check])) return false;
			const changes: CellChanges = {};
			if (background.changed) changes.background = background.value;
			if (color.changed) changes.color = color.value;
			if (align.value !== initial.align && align.value !== null) changes.align = align.value as CellLook['align'];
			if (valign.value !== initial.valign && valign.value !== null) changes.valign = valign.value as CellLook['valign'];
			const b = border.value;
			const lined = b === 'all' || b === 'horizontal';
			if (b !== null && (b !== initial.border || (lined && (borderColor.changed || borderWidth.value !== initial.width)))) {
				changes.border = b as CellLook['border'];
				changes.borderColor = borderColor.value || DEFAULT_BORDER_COLOR;
				changes.borderWidth = Number(borderWidth.value);
			}
			answer = { scope: (scope.value ?? 'cells') as CellScope, changes };
		},
	});
	return ok ? answer : null;
}
