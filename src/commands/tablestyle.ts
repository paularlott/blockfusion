/**
 * Table and cell styling as inline styles: borders, background, width,
 * padding and alignment. Framework table classes (Bootstrap's
 * `table-striped`) are separate: see `tableStyleOn` / `setTableStyle`.
 *
 * Where it goes: what the table's cells share (background, padding,
 * alignment, the cell borders) is written on every cell, since frameworks
 * paint cells over the table (Bootstrap 5 gives each cell its own
 * background) and alignment doesn't reliably inherit; the table itself gets
 * only its width, its outside border and `border-collapse`. The table's
 * setting is read back as the value most cells have, and changing it changes
 * only the cells that had the old one, so a cell given its own colour keeps
 * it. New rows and columns copy their neighbour's style (see `table.ts`).
 *
 * Styles are written as text, tidy and in the author's own colour notation
 * (`border: 1px solid #8a94a3`), and read back through the CSSOM so any
 * spelling of the same value compares equal.
 */
import type { NamedValue } from '../types';
import { tableGrid, tableRows } from './table';

export type BorderMode = '' | 'none' | 'all' | 'outside' | 'horizontal';
export type CellBorder = '' | 'none' | 'all' | 'horizontal';
export type Padding = '' | 'compact' | 'normal' | 'roomy';
export type HAlign = '' | 'left' | 'center' | 'right';
export type VAlign = '' | 'top' | 'middle' | 'bottom';
/** A value the dialogs don't offer (a pasted `text-align: justify`): kept as it is. */
export const OTHER = 'other';

/** The table's look. Each field may also be OTHER when it holds a value the dialog doesn't offer. */
export interface TableLook {
	border: BorderMode | typeof OTHER;
	/** Border colour (any CSS colour); used by all, outside and horizontal. */
	borderColor: string;
	/** Border width in px, 1 to 4. */
	borderWidth: number;
	/** Background colour of the cells, '' for none. */
	background: string;
	/** '' (auto), '100%' or another percentage. */
	width: string;
	padding: Padding | typeof OTHER;
	align: HAlign | typeof OTHER;
	valign: VAlign | typeof OTHER;
}

/** One cell's look, as written on it; '' means none written (the site's). */
export interface CellLook {
	background: string;
	color: string;
	align: HAlign | typeof OTHER;
	valign: VAlign | typeof OTHER;
	/** None written, none, all four sides, or top and bottom; OTHER for a border the dialog doesn't make. */
	border: CellBorder | typeof OTHER;
	borderColor: string;
	borderWidth: number;
}

export const PADDINGS: Record<Exclude<Padding, ''>, string> = {
	compact: '0.25rem 0.5rem',
	normal: '0.5rem 0.75rem',
	roomy: '0.875rem 1.25rem',
};
/** Grey from the default palette: 3:1 on white, so the lines are seen. */
export const DEFAULT_BORDER_COLOR = '#8a94a3';
export const DEFAULT_BORDER_WIDTH = 1;
export const MAX_BORDER_WIDTH = 4;

const H_ALIGNS = ['left', 'center', 'right'];
const V_ALIGNS = ['top', 'middle', 'bottom'];
const BORDER_PROP = /^border(-(top|right|bottom|left))?(-(width|style|color))?$/;
const PADDING_PROP = /^padding(-(top|right|bottom|left))?$/;
const SIDES = ['top', 'right', 'bottom', 'left'] as const;

type Cell = HTMLTableCellElement;

/* ------------------------------------------------------ style text */

/** The declarations of a style attribute, in order (names lower case). Semicolons in url() or quotes don't split. */
export function parseDecls(style: string | null | undefined): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	if (!style) return out;
	let depth = 0;
	let quote = '';
	let start = 0;
	const push = (s: string) => {
		const i = s.indexOf(':');
		if (i < 0) return;
		const name = s.slice(0, i).trim().toLowerCase();
		const value = s.slice(i + 1).trim();
		if (name && value) out.push([name, value]);
	};
	for (let i = 0; i < style.length; i++) {
		const c = style[i];
		if (quote) {
			if (c === quote) quote = '';
		} else if (c === '"' || c === "'") quote = c;
		else if (c === '(') depth++;
		else if (c === ')') depth = Math.max(0, depth - 1);
		else if (c === ';' && depth === 0) {
			push(style.slice(start, i));
			start = i + 1;
		}
	}
	push(style.slice(start));
	return out;
}

/** Declarations back to a style attribute: `a: b; c: d`. */
export function joinDecls(decls: Array<[string, string]>): string {
	return decls.map(([n, v]) => `${n}: ${v}`).join('; ');
}

/**
 * Replace the declarations `drop` matches with `add`, where the first of
 * them was (else at the end), so the order stays put; the style attribute
 * goes when empty.
 */
export function editStyle(el: Element, drop: (name: string) => boolean, add: Array<[string, string]> = []): void {
	const all = parseDecls(el.getAttribute('style'));
	const at = all.findIndex(([n]) => drop(n));
	const decls = all.filter(([n]) => !drop(n));
	decls.splice(at < 0 ? decls.length : at, 0, ...add);
	if (decls.length) el.setAttribute('style', joinDecls(decls));
	else el.removeAttribute('style');
}

/** The last value written for a property (as written, lower case), or ''. */
function declared(el: Element, name: string): string {
	const all = parseDecls(el.getAttribute('style')).filter(([n]) => n === name);
	return all.length ? all[all.length - 1][1].replace(/\s*!important$/i, '').toLowerCase() : '';
}

/** A colour as the CSSOM writes it, for comparing ('' when it isn't one). */
export function normColor(doc: Document, value: string): string {
	if (!value.trim()) return '';
	const s = doc.createElement('span');
	s.style.color = value.trim();
	return s.style.color;
}

/** An opaque rgb() as #rrggbb (as typed in the dialogs); anything else unchanged. */
export function rgbToHex(value: string): string {
	const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*(1|1\.0+|100%))?\s*\)$/i.exec(value.trim());
	if (!m) return value;
	return '#' + [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('');
}

function px(value: string): number {
	const m = /^(\d+(?:\.\d+)?)px$/.exec(value);
	return m ? Number(m[1]) : NaN;
}

function clampWidth(n: number): number {
	return Math.max(1, Math.min(MAX_BORDER_WIDTH, Math.round(n) || DEFAULT_BORDER_WIDTH));
}

/* --------------------------------------------------------- reading */

interface SideBorder {
	on: boolean;
	/** Explicitly off (none, hidden or 0 width). */
	off: boolean;
	width: string;
	color: string;
}

function side(el: HTMLElement, s: (typeof SIDES)[number]): SideBorder {
	const width = el.style.getPropertyValue(`border-${s}-width`);
	const style = el.style.getPropertyValue(`border-${s}-style`);
	const color = el.style.getPropertyValue(`border-${s}-color`);
	const off = style === 'none' || style === 'hidden' || px(width) === 0;
	return { on: !off && !!style, off, width, color };
}

/**
 * An element's border as a comparable key: '' (none written), 'none', 'all
 * 1px solid <colour>', 'horizontal …' (top and bottom), or 'other …'.
 */
export function borderKey(el: HTMLElement): string {
	const sides = SIDES.map((s) => side(el, s));
	const [t, r, b, l] = sides;
	const same = (a: SideBorder, c: SideBorder) => a.width === c.width && a.color === c.color;
	const style = (s: (typeof SIDES)[number]) => el.style.getPropertyValue(`border-${s}-style`);
	if (sides.every((s) => s.off)) return 'none';
	if (sides.every((s) => s.on) && same(t, r) && same(t, b) && same(t, l) && SIDES.every((s) => style(s) === 'solid')) return `all ${t.width} ${t.color}`;
	if (t.on && b.on && same(t, b) && style('top') === 'solid' && style('bottom') === 'solid' && !r.on && !l.on && !r.off && !l.off) return `horizontal ${t.width} ${t.color}`;
	const written = parseDecls(el.getAttribute('style')).filter(([n]) => BORDER_PROP.test(n));
	return written.length ? `other ${joinDecls(written)}` : '';
}

function keyParts(key: string): { kind: string; width: number; color: string } {
	const m = /^(all|horizontal) (\S+) (.+)$/.exec(key);
	if (!m) return { kind: key.split(' ')[0], width: DEFAULT_BORDER_WIDTH, color: '' };
	return { kind: m[1], width: px(m[2]), color: m[3] };
}

/** A cell's padding: one of the presets, '' when none is written, OTHER otherwise. */
function paddingKey(el: HTMLElement): Padding | typeof OTHER {
	const written = parseDecls(el.getAttribute('style')).some(([n]) => PADDING_PROP.test(n));
	if (!written) return '';
	const probe = el.ownerDocument.createElement('td');
	for (const [name, value] of Object.entries(PADDINGS)) {
		probe.setAttribute('style', `padding: ${value}`);
		if (SIDES.every((s) => probe.style.getPropertyValue(`padding-${s}`) === el.style.getPropertyValue(`padding-${s}`))) return name as Padding;
	}
	return OTHER;
}

function alignKey(el: Element, prop: 'text-align' | 'vertical-align', allowed: string[]): string {
	const v = declared(el, prop);
	return !v ? '' : allowed.includes(v) ? v : OTHER;
}

/** The background colour written on an element (normalised), '' for none. */
function backgroundKey(el: HTMLElement): string {
	const c = el.style.backgroundColor;
	return c === 'transparent' || c === 'rgba(0, 0, 0, 0)' ? '' : c;
}

function colorKey(el: HTMLElement): string {
	const v = declared(el, 'color');
	return v ? normColor(el.ownerDocument, v) || OTHER : '';
}

/** Each cell of the table once, in reading order. */
export function tableCells(table: HTMLTableElement): Cell[] {
	const out: Cell[] = [];
	for (const tr of tableRows(table)) for (const c of Array.from(tr.children)) if (c.localName === 'td' || c.localName === 'th') out.push(c as Cell);
	return out;
}

/** The most common value (ties go to '' when it is one of them, else to the first seen). */
export function mostCommon(values: string[]): string {
	const counts = new Map<string, number>();
	for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
	let best = '';
	let n = -1;
	for (const [v, c] of counts) {
		if (c > n || (c === n && v === '')) {
			best = v;
			n = c;
		}
	}
	return best;
}

/** The table's look, as the table dialog shows it. */
export function readTable(table: HTMLTableElement): TableLook {
	const cells = tableCells(table);
	const cellKey = mostCommon(cells.map(borderKey));
	const own = borderKey(table);
	let border: TableLook['border'] = '';
	let width = DEFAULT_BORDER_WIDTH;
	let color = '';
	const k = keyParts(cellKey);
	if (k.kind === 'all' || k.kind === 'horizontal') {
		border = k.kind;
		width = k.width;
		color = k.color;
	} else if (k.kind === 'none') border = 'none';
	else if (k.kind === 'other') border = OTHER;
	else if (own.startsWith('all ')) {
		const t = keyParts(own);
		border = 'outside';
		width = t.width;
		color = t.color;
	}
	const bg = mostCommon(cells.map(backgroundKey)) || backgroundKey(table);
	const w = declared(table, 'width');
	return {
		border,
		borderColor: color ? rgbToHex(color) : '',
		borderWidth: clampWidth(width),
		background: bg ? rgbToHex(bg) : '',
		width: w === '' || w === 'auto' ? '' : w,
		padding: mostCommon(cells.map(paddingKey)) as TableLook['padding'],
		align: mostCommon(cells.map((c) => alignKey(c, 'text-align', H_ALIGNS))) as TableLook['align'],
		valign: mostCommon(cells.map((c) => alignKey(c, 'vertical-align', V_ALIGNS))) as TableLook['valign'],
	};
}

/* --------------------------------------------------------- writing */

/** The border declarations a cell gets for a border kind. */
function cellBorderDecls(kind: string, width: number, color: string): Array<[string, string]> {
	const line = `${clampWidth(width)}px solid ${color.trim() || DEFAULT_BORDER_COLOR}`;
	if (kind === 'none') return [['border', 'none']];
	if (kind === 'all') return [['border', line]];
	if (kind === 'horizontal') return [
		['border-top', line],
		['border-bottom', line],
	];
	return [];
}

/** The border kind a table's mode puts on each cell. */
function cellKindOf(mode: string): string {
	return mode === 'all' || mode === 'horizontal' || mode === 'none' ? mode : '';
}

/** The key `borderKey` gives a cell written with these declarations. */
function keyFor(doc: Document, decls: Array<[string, string]>): string {
	const probe = doc.createElement('td');
	if (decls.length) probe.setAttribute('style', joinDecls(decls));
	return borderKey(probe);
}

/** Write a table look. Only the fields that differ from `before` change; a cell's own value is kept. */
export function writeTable(table: HTMLTableElement, before: TableLook, after: TableLook): void {
	const doc = table.ownerDocument;
	const cells = tableCells(table);
	const changed = <K extends keyof TableLook>(k: K) => before[k] !== after[k];

	const bordersChanged = changed('border') || (after.border !== '' && after.border !== 'none' && (normColor(doc, before.borderColor) !== normColor(doc, after.borderColor) || before.borderWidth !== after.borderWidth));
	if (bordersChanged && after.border !== OTHER) {
		const beforeKind = before.border === OTHER ? null : cellKindOf(before.border);
		const oldKey = beforeKind === null ? null : keyFor(doc, cellBorderDecls(beforeKind, before.borderWidth, before.borderColor));
		const decls = cellBorderDecls(cellKindOf(after.border), after.borderWidth, after.borderColor);
		for (const c of cells) {
			// A table whose borders the dialog didn't make: every cell takes the new ones
			if (oldKey !== null && borderKey(c) !== oldKey) continue;
			editStyle(c, (n) => BORDER_PROP.test(n), decls);
		}
		const own: Array<[string, string]> = [];
		if (after.border === 'outside') own.push(['border', `${clampWidth(after.borderWidth)}px solid ${after.borderColor.trim() || DEFAULT_BORDER_COLOR}`]);
		else if (after.border === 'none') own.push(['border', 'none']);
		// Shared edges drawn once, and no gaps between cells
		if (after.border !== '') own.push(['border-collapse', 'collapse']);
		editStyle(table, (n) => BORDER_PROP.test(n) || n === 'border-collapse', own);
	}

	if (changed('background')) {
		// The cells' shared colour (the table's own may be what was shown)
		const old = mostCommon(cells.map(backgroundKey));
		const value = after.background.trim();
		// The table's own background moves to the cells, where it shows
		editStyle(table, (n) => n === 'background-color' || (n === 'background' && !table.style.backgroundImage.includes('url(')));
		for (const c of cells) {
			if (backgroundKey(c) !== old) continue;
			editStyle(c, (n) => n === 'background-color' || (n === 'background' && !c.style.backgroundImage.includes('url(')), value ? [['background-color', value]] : []);
		}
	}

	if (changed('width')) editStyle(table, (n) => n === 'width', after.width ? [['width', after.width]] : []);

	if (changed('padding') && after.padding !== OTHER) {
		for (const c of cells) {
			if (paddingKey(c) !== before.padding) continue;
			editStyle(c, (n) => PADDING_PROP.test(n), after.padding ? [['padding', PADDINGS[after.padding]]] : []);
		}
	}
	if (changed('align') && after.align !== OTHER) {
		for (const c of cells) if (alignKey(c, 'text-align', H_ALIGNS) === before.align) setDecl(c, 'text-align', after.align);
	}
	if (changed('valign') && after.valign !== OTHER) {
		for (const c of cells) if (alignKey(c, 'vertical-align', V_ALIGNS) === before.valign) setDecl(c, 'vertical-align', after.valign);
	}
}

function setDecl(el: Element, name: string, value: string): void {
	editStyle(el, (n) => n === name, value ? [[name, value]] : []);
}

/** A cell's look, as the cell dialog shows it. Border colour and width default to the table's. */
export function readCell(cell: Cell, table?: TableLook): CellLook {
	const k = keyParts(borderKey(cell));
	const lined = k.kind === 'all' || k.kind === 'horizontal';
	const border: CellLook['border'] = lined || k.kind === 'none' || k.kind === '' ? (k.kind as CellBorder) : OTHER;
	const bg = backgroundKey(cell);
	const color = colorKey(cell);
	return {
		background: bg ? rgbToHex(bg) : '',
		color: color && color !== OTHER ? rgbToHex(color) : '',
		align: alignKey(cell, 'text-align', H_ALIGNS) as CellLook['align'],
		valign: alignKey(cell, 'vertical-align', V_ALIGNS) as CellLook['valign'],
		border,
		borderColor: lined ? rgbToHex(k.color) : (table?.borderColor ?? ''),
		borderWidth: clampWidth(lined ? k.width : (table?.borderWidth ?? DEFAULT_BORDER_WIDTH)),
	};
}

/** The cell look's fields that can be changed. */
export type CellChanges = Partial<CellLook>;

/** Apply the given fields to each cell (the same value on all). */
export function writeCells(cells: Cell[], changes: CellChanges): void {
	for (const cell of cells) {
		if (changes.background !== undefined) {
			const v = changes.background.trim();
			editStyle(cell, (n) => n === 'background-color' || (n === 'background' && !cell.style.backgroundImage.includes('url(')), v ? [['background-color', v]] : []);
		}
		if (changes.color !== undefined) setDecl(cell, 'color', changes.color.trim());
		if (changes.align !== undefined && changes.align !== OTHER) setDecl(cell, 'text-align', changes.align);
		if (changes.valign !== undefined && changes.valign !== OTHER) setDecl(cell, 'vertical-align', changes.valign);
		if (changes.border !== undefined && changes.border !== OTHER) {
			editStyle(cell, (n) => BORDER_PROP.test(n), cellBorderDecls(changes.border, changes.borderWidth ?? DEFAULT_BORDER_WIDTH, changes.borderColor ?? ''));
		}
	}
}

/** The cells whose background is the table's (the most common one): those a new table background goes on. */
export function tableBackgroundCells(table: HTMLTableElement): Cell[] {
	const cells = tableCells(table);
	const common = mostCommon(cells.map(backgroundKey));
	return cells.filter((c) => backgroundKey(c) === common);
}

/* ---------------------------------------------------------- scopes */

/** The cells of the table a range covers: the caret's cell, or each cell the selection reaches into. */
export function cellsInRanges(table: HTMLTableElement, ranges: Range[]): Cell[] {
	const out = new Set<Cell>();
	const cells = tableCells(table);
	for (const r of ranges) {
		if (!table.contains(r.commonAncestorContainer) && !r.intersectsNode(table)) continue;
		const startCell = closestCell(r.startContainer, table);
		if (r.collapsed) {
			if (startCell) out.add(startCell);
			continue;
		}
		for (const c of cells) {
			if (!r.intersectsNode(c)) continue;
			// A selection that only touches a cell's edge (triple-click ends at the start of the next) doesn't count
			const x = c.ownerDocument.createRange();
			x.selectNodeContents(c);
			if (r.compareBoundaryPoints(Range.START_TO_START, x) > 0) x.setStart(r.startContainer, r.startOffset);
			if (r.compareBoundaryPoints(Range.END_TO_END, x) < 0) x.setEnd(r.endContainer, r.endOffset);
			if (x.collapsed || (c.textContent?.trim() && !x.toString().trim())) continue;
			out.add(c);
		}
		if (!out.size && startCell) out.add(startCell);
	}
	return cells.filter((c) => out.has(c));
}

function closestCell(node: Node, table: HTMLTableElement): Cell | null {
	const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
	const c = el?.closest('td, th') as Cell | null;
	return c && c.closest('table') === table ? c : null;
}

/** Every cell in the rows (scope 'row') or columns ('col') of the given cells. */
export function widenCells(cells: Cell[], scope: 'row' | 'col'): Cell[] {
	const table = cells[0]?.closest('table');
	if (!table) return cells;
	const { rows, grid, width } = tableGrid(table);
	const want = new Set<number>();
	rows.forEach((_, r) => {
		for (let c = 0; c < width; c++) {
			const cell = grid[r][c];
			if (cell && cells.includes(cell)) want.add(scope === 'row' ? r : c);
		}
	});
	const out = new Set<Cell>();
	rows.forEach((_, r) => {
		for (let c = 0; c < width; c++) {
			const cell = grid[r][c];
			if (cell && want.has(scope === 'row' ? r : c)) out.add(cell);
		}
	});
	return tableCells(table).filter((c) => out.has(c));
}

/* ----------------------------------------------------- framework classes */

function classesOf(style: NamedValue): string[] {
	return style.value.split(/\s+/).filter(Boolean);
}

/** True when the table has every class of the style. */
export function tableStyleOn(table: Element, style: NamedValue): boolean {
	const cls = classesOf(style);
	return cls.length > 0 && cls.every((c) => table.classList.contains(c));
}

/** Turn a framework table style on or off. Off keeps classes another style that is on still needs. */
export function setTableStyle(table: Element, style: NamedValue, on: boolean, all: NamedValue[] = []): void {
	const cls = classesOf(style);
	if (on) {
		table.classList.add(...cls);
		return;
	}
	const needed = new Set(all.filter((s) => s !== style && tableStyleOn(table, s)).flatMap(classesOf));
	for (const c of cls) if (!needed.has(c)) table.classList.remove(c);
	if (!table.getAttribute('class')) table.removeAttribute('class');
}

/* ------------------------------------------------------------ pasting */

/**
 * The part of a copied table's or cell's inline style kept on paste: the
 * values the table and cell dialogs make (background and text colour,
 * alignment, the preset paddings, whole borders of 1 to 4px, a percentage
 * width), written tidily. Anything else (styles a browser adds when it
 * copies) goes. The paste cleaner uses it only for the editor's own copies.
 */
export function pastedTableStyle(el: HTMLElement): string {
	if (!el.getAttribute('style')) return '';
	const out: Array<[string, string]> = [];
	const isTable = el.localName === 'table';
	const bg = backgroundKey(el);
	if (bg && !/^rgba\(.*,\s*0\)$/.test(bg)) out.push(['background-color', rgbToHex(bg)]);
	if (!isTable) {
		const c = colorKey(el);
		if (c && c !== OTHER) out.push(['color', rgbToHex(c)]);
		const pad = paddingKey(el);
		if (pad && pad !== OTHER) out.push(['padding', PADDINGS[pad]]);
		for (const prop of ['text-align', 'vertical-align'] as const) {
			const v = alignKey(el, prop, prop === 'text-align' ? H_ALIGNS : V_ALIGNS);
			if (v && v !== OTHER) out.push([prop, v]);
		}
	}
	const k = keyParts(borderKey(el));
	const wholePx = Number.isInteger(k.width) && k.width >= 1 && k.width <= MAX_BORDER_WIDTH;
	if (k.kind === 'none') out.push(['border', 'none']);
	else if (k.kind === 'all' && wholePx) out.push(...cellBorderDecls('all', k.width, rgbToHex(k.color)));
	else if (k.kind === 'horizontal' && wholePx && !isTable) out.push(...cellBorderDecls('horizontal', k.width, rgbToHex(k.color)));
	if (isTable) {
		const w = declared(el, 'width');
		if (/^\d+(\.\d+)?%$/.test(w)) out.push(['width', w]);
		if (declared(el, 'border-collapse') === 'collapse') out.push(['border-collapse', 'collapse']);
	}
	return joinDecls(out);
}
