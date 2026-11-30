import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, insetShadowCover, toRGBA } from '../src/a11y/contrast';
import { insertColumn, insertRow, markNewTables, styleNewTables } from '../src/commands/table';
import {
	DEFAULT_BORDER_COLOR,
	OTHER,
	cellsInRanges,
	editStyle,
	joinDecls,
	mostCommon,
	parseDecls,
	pastedTableStyle,
	readCell,
	readTable,
	rgbToHex,
	setTableStyle,
	tableBackgroundCells,
	tableStyleOn,
	widenCells,
	writeCells,
	writeTable,
	type TableLook,
} from '../src/commands/tablestyle';
import { bootstrap3 } from '../src/converters/bootstrap3';
import { bootstrap5 } from '../src/converters/bootstrap5';
import { bootstrap6 } from '../src/converters/bootstrap6';
import { cssgrid } from '../src/converters/cssgrid';
import { foundation5 } from '../src/converters/foundation5';
import { foundation6 } from '../src/converters/foundation6';
import { fusioncss } from '../src/converters/fusioncss';
import { tailwind } from '../src/converters/tailwind';
import { TABLE_COPY_MARK, cleanPaste } from '../src/paste/clean';
import { tableCopy } from '../src/plugins/table';
import { colorChoice } from '../src/ui/colorchoice';
import { DEFAULT_COLORS } from '../src/editor';

function table(html = '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>'): HTMLTableElement {
	const box = document.createElement('div');
	box.innerHTML = html;
	document.body.replaceChildren(box);
	return box.querySelector('table')!;
}

const look = (t: HTMLTableElement, patch: Partial<TableLook>) => {
	const before = readTable(t);
	const after = { ...before, ...patch };
	writeTable(t, before, after);
	return after;
};

const styles = (t: HTMLTableElement) => [t, ...Array.from(t.querySelectorAll('td, th'))].map((e) => e.getAttribute('style') ?? '');

describe('style text', () => {
	it('splits declarations, not on semicolons inside url() or quotes', () => {
		expect(parseDecls('color: red; background: url("a;b.png") no-repeat ;font-family:"x;y"')).toEqual([
			['color', 'red'],
			['background', 'url("a;b.png") no-repeat'],
			['font-family', '"x;y"'],
		]);
		expect(joinDecls([['a', 'b'], ['c', 'd']])).toBe('a: b; c: d');
	});

	it('replaces declarations where they were, and drops an empty style', () => {
		const el = document.createElement('td');
		el.setAttribute('style', 'color: red; text-align: left; padding: 1px');
		editStyle(el, (n) => n === 'text-align', [['text-align', 'center']]);
		expect(el.getAttribute('style')).toBe('color: red; text-align: center; padding: 1px');
		editStyle(el, (n) => n === 'border', [['border', 'none']]);
		expect(el.getAttribute('style')).toBe('color: red; text-align: center; padding: 1px; border: none');
		editStyle(el, () => true);
		expect(el.hasAttribute('style')).toBe(false);
	});

	it('writes opaque rgb() as hex, and leaves other colours alone', () => {
		expect(rgbToHex('rgb(31, 79, 143)')).toBe('#1f4f8f');
		expect(rgbToHex('rgba(0, 0, 0, 0.5)')).toBe('rgba(0, 0, 0, 0.5)');
		expect(rgbToHex('red')).toBe('red');
	});

	it('takes the most common value, preferring none on a tie', () => {
		expect(mostCommon(['a', 'b', 'a'])).toBe('a');
		expect(mostCommon(['a', ''])).toBe('');
		expect(mostCommon(['a', 'b'])).toBe('a');
	});
});

describe('table look: write and read back', () => {
	it('a bare table reads as the site defaults', () => {
		expect(readTable(table())).toEqual({ border: '', borderColor: '', borderWidth: 1, background: '', width: '', padding: '', align: '', valign: '' });
	});

	it('all cells: a border on every cell and collapsed edges', () => {
		const t = table();
		look(t, { border: 'all', borderColor: '#1f4f8f', borderWidth: 2 });
		expect(styles(t)).toEqual(['border-collapse: collapse', ...Array(6).fill('border: 2px solid #1f4f8f')]);
		expect(readTable(t)).toMatchObject({ border: 'all', borderColor: '#1f4f8f', borderWidth: 2 });
	});

	it('outside only: the table has the border, the cells none', () => {
		const t = table();
		look(t, { border: 'outside', borderColor: '#000000', borderWidth: 3 });
		expect(styles(t)).toEqual(['border: 3px solid #000000; border-collapse: collapse', ...Array(6).fill('')]);
		expect(readTable(t)).toMatchObject({ border: 'outside', borderColor: '#000000', borderWidth: 3 });
	});

	it('horizontal lines: top and bottom of each cell', () => {
		const t = table();
		look(t, { border: 'horizontal', borderColor: '#8a94a3' });
		expect(styles(t).slice(1)).toEqual(Array(6).fill('border-top: 1px solid #8a94a3; border-bottom: 1px solid #8a94a3'));
		expect(readTable(t)).toMatchObject({ border: 'horizontal', borderColor: '#8a94a3', borderWidth: 1 });
	});

	it('none: borders off everywhere, even the framework’s', () => {
		const t = table();
		look(t, { border: 'none' });
		expect(styles(t)).toEqual(['border: none; border-collapse: collapse', ...Array(6).fill('border: none')]);
		expect(readTable(t).border).toBe('none');
	});

	it('switching between modes replaces the old borders, and site default takes them all off', () => {
		const t = table();
		look(t, { border: 'all', borderColor: '#000000' });
		look(t, { border: 'horizontal' });
		expect(readTable(t)).toMatchObject({ border: 'horizontal', borderColor: '#000000' });
		look(t, { border: 'outside' });
		expect(styles(t)).toEqual(['border: 1px solid #000000; border-collapse: collapse', ...Array(6).fill('')]);
		look(t, { border: '' });
		expect(styles(t)).toEqual(Array(7).fill(''));
	});

	it('a missing colour or a width out of range is made sensible', () => {
		const t = table();
		look(t, { border: 'all', borderColor: '', borderWidth: 9 });
		expect(t.querySelector('td')!.getAttribute('style')).toBe(`border: 4px solid ${DEFAULT_BORDER_COLOR}`);
	});

	it('background, width, padding and alignment', () => {
		const t = table();
		look(t, { background: '#fbefb7', width: '100%', padding: 'roomy', align: 'right', valign: 'middle' });
		expect(styles(t)[0]).toBe('width: 100%');
		expect(styles(t)[1]).toBe('background-color: #fbefb7; padding: 0.875rem 1.25rem; text-align: right; vertical-align: middle');
		expect(readTable(t)).toEqual({ border: '', borderColor: '', borderWidth: 1, background: '#fbefb7', width: '100%', padding: 'roomy', align: 'right', valign: 'middle' });
		look(t, { background: '', width: '', padding: '', align: '', valign: '' });
		expect(styles(t)).toEqual(Array(7).fill(''));
	});

	it('only what changed is written, and a cell with its own value keeps it', () => {
		const t = table();
		look(t, { background: '#c8ecd3', align: 'center' });
		const own = t.querySelectorAll('td')[1];
		writeCells([own], { background: '#1f4f8f', align: 'left' });
		look(t, { background: '#c9def2', align: 'right' });
		expect(own.getAttribute('style')).toBe('background-color: #1f4f8f; text-align: left');
		expect(t.querySelectorAll('td')[0].getAttribute('style')).toBe('background-color: #c9def2; text-align: right');
		expect(tableBackgroundCells(t)).not.toContain(own);
		// Unchanged fields leave other styles alone
		own.setAttribute('style', own.getAttribute('style') + '; font-style: italic');
		look(t, { width: '50%' });
		expect(own.getAttribute('style')).toBe('background-color: #1f4f8f; text-align: left; font-style: italic');
	});

	it('a table background moves onto the cells, where frameworks let it show', () => {
		const t = table();
		t.setAttribute('style', 'background-color: #fbefb7');
		expect(readTable(t).background).toBe('#fbefb7');
		look(t, { background: '#c8ecd3' });
		expect(styles(t)).toEqual(['', ...Array(6).fill('background-color: #c8ecd3')]);
	});

	it('values the dialog doesn’t offer read as other and are kept', () => {
		const t = table();
		for (const c of Array.from(t.querySelectorAll('td, th'))) c.setAttribute('style', 'text-align: justify; padding: 3px; border-left: 1px solid red');
		const r = readTable(t);
		expect([r.align, r.padding, r.border]).toEqual([OTHER, OTHER, OTHER]);
		writeTable(t, r, { ...r, valign: 'top' });
		expect(t.querySelector('td')!.getAttribute('style')).toBe('text-align: justify; padding: 3px; border-left: 1px solid red; vertical-align: top');
	});
});

describe('cell look', () => {
	it('reads and writes a cell’s colours, alignment and borders', () => {
		const t = table();
		const td = t.querySelector('td')!;
		writeCells([td], { background: '#1f4f8f', color: '#ffffff', align: 'center', valign: 'bottom', border: 'all', borderColor: '#000000', borderWidth: 2 });
		expect(td.getAttribute('style')).toBe('background-color: #1f4f8f; color: #ffffff; text-align: center; vertical-align: bottom; border: 2px solid #000000');
		expect(readCell(td)).toEqual({ background: '#1f4f8f', color: '#ffffff', align: 'center', valign: 'bottom', border: 'all', borderColor: '#000000', borderWidth: 2 });
		writeCells([td], { border: 'horizontal', borderColor: '#000000', borderWidth: 1 });
		expect(readCell(td).border).toBe('horizontal');
		writeCells([td], { background: '', color: '', align: '', valign: '', border: '' });
		expect(td.hasAttribute('style')).toBe(false);
	});

	it('Apply to: the selected cells, their rows or their columns', () => {
		const t = table();
		const [, , c1, , c3] = Array.from(t.querySelectorAll<HTMLTableCellElement>('td, th'));
		expect(widenCells([c1], 'row').map((c) => c.textContent)).toEqual(['1', '2']);
		expect(widenCells([c1], 'col').map((c) => c.textContent)).toEqual(['A', '1', '3']);
		expect(widenCells([c1, c3], 'col').map((c) => c.textContent)).toEqual(['A', '1', '3']);
	});

	it('the selection: the caret’s cell, or every cell it reaches into (not one it only touches)', () => {
		const t = table();
		const cells = Array.from(t.querySelectorAll('td, th'));
		const r = document.createRange();
		r.setStart(cells[2].firstChild!, 0);
		expect(cellsInRanges(t, [r]).map((c) => c.textContent)).toEqual(['1']);
		r.setEnd(cells[4].firstChild!, 1);
		expect(cellsInRanges(t, [r]).map((c) => c.textContent)).toEqual(['1', '2', '3']);
		// Triple-click: from the start of one cell to the start of the next
		r.setEnd(cells[3].firstChild!, 0);
		expect(cellsInRanges(t, [r]).map((c) => c.textContent)).toEqual(['1']);
	});

	it('new rows and columns copy their neighbour’s style', () => {
		const t = table();
		look(t, { border: 'all', borderColor: '#000000', background: '#fbefb7' });
		const td = t.querySelector('td')!;
		const cell = 'border: 1px solid #000000; background-color: #fbefb7';
		const row = insertRow(td, 'below');
		expect(row.ok).toBe(true);
		const col = insertColumn(td, 'after');
		expect(col.ok).toBe(true);
		expect(Array.from(t.querySelectorAll('td, th')).every((c) => c.getAttribute('style') === cell)).toBe(true);
	});
});

describe('framework table styles', () => {
	it('turn on and off as classes, keeping what another style still needs', () => {
		const t = table('<table class="table"><tbody><tr><td>x</td></tr></tbody></table>');
		const list = [
			{ name: 'A', value: 'x y' },
			{ name: 'B', value: 'y' },
		];
		setTableStyle(t, list[0], true, list);
		expect(tableStyleOn(t, list[0]) && tableStyleOn(t, list[1])).toBe(true);
		setTableStyle(t, list[0], false, list);
		expect(t.className).toBe('table y');
		setTableStyle(t, list[1], false, list);
		expect(t.className).toBe('table');
	});

	const expected: Array<[string, typeof bootstrap5, string[]]> = [
		['bootstrap3', bootstrap3, ['table-striped', 'table-bordered', 'table-hover', 'table-condensed']],
		['bootstrap5', bootstrap5, ['table-striped', 'table-bordered', 'table-borderless', 'table-hover', 'table-sm']],
		['bootstrap6', bootstrap6, ['table-striped', 'table-bordered', 'table-borderless', 'table-hover', 'table-sm']],
		['foundation6', foundation6, ['hover', 'unstriped', 'stack']],
		['fusioncss', fusioncss, ['striped', 'bordered', 'rowhover']],
	];
	it.each(expected)('%s supplies its own, each a class its CSS has, kept through a round trip', (id, c, values) => {
		expect(c.tableStyles!.map((s) => s.value)).toEqual(values);
		const css = readFileSync(resolve(`demo/vendor/${id}.min.css`), 'utf8');
		for (const v of values) {
			expect(new RegExp(`\\.${v}(?![-\\w])`).test(css), `${id}: .${v}`).toBe(true);
			const html = `<table class="${c.mapHtml('<table class="table"></table>', 'out').match(/class="([^"]*)"/)?.[1] ?? ''} ${v}"><tbody><tr><td>x</td></tr></tbody></table>`;
			expect(c.mapHtml(c.mapHtml(html, 'in'), 'out')).toContain(v);
		}
		expect(new Set(c.tableStyles!.map((s) => s.name)).size).toBe(values.length);
	});

	it('none for Foundation 5 (no table classes), Tailwind and CSS grid', () => {
		expect(foundation5.tableStyles).toBeUndefined();
		expect(tailwind.tableStyles).toBeUndefined();
		expect(cssgrid.tableStyles).toBeUndefined();
	});
});

describe('copy and paste', () => {
	it('a copy of styled cells is kept a table and marked; plain text is tab separated', () => {
		const box = document.createElement('div');
		box.setAttribute('data-bf-content', 'c1');
		box.innerHTML = '<table><tbody><tr><td style="background-color: #fbefb7" contenteditable="false" data-bf-ui="contenteditable">a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>';
		document.body.replaceChildren(box);
		const tds = box.querySelectorAll('td');
		const r = document.createRange();
		r.setStart(tds[0].firstChild!, 0);
		r.setEnd(tds[1].firstChild!, 1);
		const out = tableCopy(r)!;
		expect(out.html).toBe(TABLE_COPY_MARK + '<table><tbody><tr><td style="background-color: #fbefb7">a</td><td>b</td></tr></tbody></table><!--bf:copy--><!--bf:cells-start--><!--bf:cells-end-->');
		expect(out.text).toBe('a\tb');
		// Inside one cell, or nothing styled: the browser's own copy
		r.setEnd(tds[0].firstChild!, 1);
		expect(tableCopy(r)).toBeNull();
		r.setStart(tds[2].firstChild!, 0);
		r.setEnd(tds[3].firstChild!, 1);
		expect(tableCopy(r)).toBeNull();
	});

	it('a paste keeps the table styling only from the editor’s own copy, tidied', () => {
		const html =
			'<table class="table table-striped" style="width: 100%; border-collapse: collapse; margin: 5px"><tbody><tr>' +
			'<td style="border: 2px solid rgb(31, 79, 143); background-color: #fbefb7; padding: 0.25rem 0.5rem; text-align: center; vertical-align: top; font-size: 20px">a</td>' +
			'<td style="border-top: 1px solid rgb(255, 0, 0); border-bottom: 1px solid rgb(255, 0, 0); color: rgb(255, 255, 255)">b</td></tr></tbody></table>';
		expect(cleanPaste(TABLE_COPY_MARK + html).replace(/\n/g, '')).toBe(
			'<table class="table table-striped" style="width: 100%; border-collapse: collapse"><tbody><tr>' +
				'<td style="background-color: #fbefb7; padding: 0.25rem 0.5rem; text-align: center; vertical-align: top; border: 2px solid #1f4f8f">a</td>' +
				'<td style="color: #ffffff; border-top: 1px solid #ff0000; border-bottom: 1px solid #ff0000">b</td></tr></tbody></table>',
		);
		expect(cleanPaste(html).replace(/\n/g, '')).toBe('<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>');
	});

	it('styles are put back after the browser inserts a paste (insertHTML drops parts it finds redundant)', () => {
		const marked = markNewTables('<table style="width: 50%"><tbody><tr><td class="x" style="border: 1px solid #000000">a</td><td>b</td></tr></tbody></table>');
		const box = document.createElement('div');
		box.innerHTML = marked;
		// What Chrome leaves when the page's CSS already says solid
		box.querySelector('td')!.setAttribute('style', 'border-width: 1px; border-color: rgb(0, 0, 0)');
		styleNewTables(box, { toFramework: (t) => t, toNeutral: (t) => t });
		expect(box.innerHTML).toBe('<table style="width: 50%" class="table"><tbody><tr><td class="x" style="border: 1px solid #000000">a</td><td>b</td></tr></tbody></table>');
	});

	it('styles a dialog can’t make are left out of a paste', () => {
		const td = document.createElement('td');
		td.setAttribute('style', 'border: 1.33px solid black; padding: 2px 3px; text-align: justify; width: 50pt');
		expect(pastedTableStyle(td)).toBe('');
	});
});

describe('contrast', () => {
	it('an inset shadow over the whole box counts as a background (Bootstrap 5 stripes)', () => {
		expect(insetShadowCover('rgba(0, 0, 0, 0.05) 0px 0px 0px 9999px inset', { width: 100, height: 40 })).toEqual([0, 0, 0, 0.05]);
		expect(insetShadowCover('rgba(0, 0, 0, 0.5) 0px 2px 4px 0px inset', { width: 100, height: 40 })).toBeNull();
		expect(insetShadowCover('rgb(0, 0, 0) 0px 0px 0px 9999px', { width: 100, height: 40 })).toBeNull();
		expect(insetShadowCover('none', { width: 1, height: 1 })).toBeNull();
	});

	it('the palette’s dark blue takes white text and fails the site’s dark text', () => {
		const blue = toRGBA('rgb(31, 79, 143)')!;
		expect(contrastRatio(blue, toRGBA('rgb(255, 255, 255)')!)).toBeGreaterThan(4.5);
		expect(contrastRatio(blue, toRGBA('rgb(33, 37, 41)')!)).toBeLessThan(4.5);
	});
});

describe('the palette in a dialog', () => {
	it('is a radio group: arrows move and choose, the text follows, one tab stop', () => {
		const c = colorChoice({ label: 'Background colour', colors: DEFAULT_COLORS, value: '', noneLabel: 'No background' });
		document.body.replaceChildren(c.el);
		const radios = Array.from(c.el.querySelectorAll<HTMLElement>('[role="radio"]'));
		expect(radios).toHaveLength(DEFAULT_COLORS.length + 1);
		const none = radios[radios.length - 1];
		expect(none.getAttribute('aria-checked')).toBe('true');
		expect(radios.filter((r) => r.tabIndex === 0)).toEqual([none]);
		expect(c.el.querySelector('[role="radiogroup"]')!.getAttribute('aria-labelledby')).toBe(c.el.querySelector('legend')!.id);
		none.focus();
		none.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		expect(document.activeElement).toBe(radios[0]);
		expect(c.value).toBe(DEFAULT_COLORS[0].value);
		radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Green');
		expect(c.changed).toBe(true);
		// Typing a palette colour checks its swatch
		const text = c.el.querySelector<HTMLInputElement>('input.bf-input')!;
		text.value = '#1F4F8F';
		text.dispatchEvent(new Event('input'));
		expect(c.el.querySelector('[aria-checked="true"]')!.getAttribute('aria-label')).toBe('Dark blue');
		text.value = 'nonsense';
		expect(c.check.validate()).toBe(false);
	});

	it('mixed: nothing checked until a choice is made', () => {
		const c = colorChoice({ label: 'Text colour', colors: DEFAULT_COLORS, value: '', noneLabel: 'Default text colour', mixed: true });
		expect(c.el.querySelector('[aria-checked="true"]')).toBeNull();
		expect(c.changed).toBe(false);
	});
});
