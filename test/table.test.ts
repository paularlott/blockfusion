import { beforeAll, describe, expect, it } from 'vitest';
import {
	appendRow,
	buildTable,
	cellPosition,
	cellsInOrder,
	deleteColumn,
	deleteRow,
	hasHeaderColumn,
	hasHeaderRow,
	hasMergedCells,
	insertBlockAt,
	insertColumn,
	insertRow,
	markNewTables,
	normaliseTable,
	removeTable,
	setCaption,
	setHeaderColumn,
	setHeaderRow,
	styleNewTables,
	tableGrid,
	MERGED_MESSAGE,
} from '../src/commands/table';
import { trailingBreaks } from '../src/commands/normalise-legacy';
import { loadHTML } from '../src/converters/convert';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { cleanPaste } from '../src/paste/clean';

beforeAll(() => registerBuiltinConverters());

const conv = (id: string) => builtinConverters.find((c) => c.id === id)!;

/** A table from markup, in a container (so it can be replaced). */
function make(html: string): HTMLTableElement {
	const box = document.createElement('div');
	box.innerHTML = html;
	document.body.append(box);
	return box.querySelector('table')!;
}

/** Markup without the line breaks new cells hold. */
const tidy = (el: Element) => el.outerHTML.replace(/<br>/g, '');

const cell = (t: HTMLTableElement, r: number, c: number) => tableGrid(t).grid[r][c]!;

describe('buildTable', () => {
	it('makes a header row of th scope=col, body rows of td, and a caption', () => {
		const t = buildTable(document, { cols: 2, rows: 2, header: true, caption: ' Prices ', classes: ['table'] });
		expect(tidy(t)).toBe(
			'<table class="table"><caption>Prices</caption><thead><tr><th scope="col"></th><th scope="col"></th></tr></thead>' +
				'<tbody><tr><td></td><td></td></tr><tr><td></td><td></td></tr></tbody></table>',
		);
		// Every cell can take the caret
		expect(t.querySelectorAll('td > br, th > br')).toHaveLength(6);
	});

	it('makes a header column of th scope=row, and keeps the size in bounds', () => {
		const t = buildTable(document, { cols: 2, rows: 1, headerColumn: true });
		expect(tidy(t)).toBe('<table><tbody><tr><th scope="row"></th><td></td></tr></tbody></table>');
		const big = buildTable(document, { cols: 500, rows: 0 });
		expect(tableGrid(big).width).toBe(20);
		expect(big.rows).toHaveLength(1);
	});
});

describe('rows and columns', () => {
	const T = '<table><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>';

	it('inserts a row above or below, like its neighbours, with the caret in the same column', () => {
		const t = make(T);
		const res = insertRow(cell(t, 1, 1), 'below');
		expect(res.ok).toBe(true);
		expect(tidy(t)).toContain('<tr><td>1</td><td>2</td></tr><tr><td></td><td></td></tr><tr><td>3</td>');
		expect(res.ok && cellPosition(res.caret as HTMLTableCellElement)).toEqual({ row: 2, col: 1 });
		insertRow(cell(t, 1, 0), 'above');
		expect(tidy(t)).toContain('<tbody><tr><td></td><td></td></tr><tr><td>1</td>');
	});

	it('a row below the header row is the first body row; above it, another header row', () => {
		const t = make(T);
		insertRow(cell(t, 0, 0), 'below');
		expect(tidy(t)).toContain('</thead><tbody><tr><td></td><td></td></tr><tr><td>1</td>');
		insertRow(cell(t, 0, 0), 'above');
		expect(tidy(t)).toContain('<thead><tr><th scope="col"></th><th scope="col"></th></tr><tr><th scope="col">A</th>');
	});

	it('keeps the header column in new rows', () => {
		const t = make('<table><tbody><tr><th scope="row">X</th><td>1</td></tr></tbody></table>');
		insertRow(cell(t, 0, 1), 'below');
		expect(tidy(t)).toContain('<tr><th scope="row"></th><td></td></tr>');
	});

	it('appends a row at the end (Tab in the last cell)', () => {
		const t = make(T);
		const res = appendRow(t);
		expect(t.rows).toHaveLength(4);
		expect(res.ok && (res.caret as HTMLTableCellElement).parentElement).toBe(t.rows[3]);
	});

	it('inserts a column on either side, th in the header', () => {
		const t = make(T);
		const res = insertColumn(cell(t, 1, 0), 'after');
		expect(tidy(t)).toContain('<tr><th scope="col">A</th><th scope="col"></th><th scope="col">B</th></tr>');
		expect(tidy(t)).toContain('<tr><td>1</td><td></td><td>2</td></tr>');
		expect(res.ok && cellPosition(res.caret as HTMLTableCellElement)).toEqual({ row: 1, col: 1 });
		insertColumn(cell(t, 2, 0), 'before');
		expect(tableGrid(t).width).toBe(4);
		expect(tidy(t)).toContain('<tr><td></td><td>3</td>');
	});

	it('a column added before the header column becomes the header column', () => {
		const t = make('<table><tbody><tr><th scope="row">X</th><td>1</td></tr><tr><th scope="row">Y</th><td>2</td></tr></tbody></table>');
		insertColumn(cell(t, 0, 0), 'before');
		expect(tidy(t)).toBe('<table><tbody><tr><th scope="row"></th><td>X</td><td>1</td></tr><tr><th scope="row"></th><td>Y</td><td>2</td></tr></tbody></table>');
		expect(hasHeaderColumn(t)).toBe(true);
	});

	it('deletes a row or column, with the caret next to it', () => {
		const t = make(T);
		let res = deleteRow(cell(t, 1, 1));
		expect(tidy(t)).not.toContain('<td>1</td>');
		expect(res.ok && (res.caret as Element).textContent).toBe('4');
		res = deleteColumn(cell(t, 1, 1));
		expect(tidy(t)).toBe('<table><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td>3</td></tr></tbody></table>');
		expect(res.ok && (res.caret as Element).textContent).toBe('3');
	});

	it('deleting the header row takes the thead away', () => {
		const t = make(T);
		deleteRow(cell(t, 0, 0));
		expect(t.tHead).toBeNull();
		expect(hasHeaderRow(t)).toBe(false);
	});

	it('refuses to delete the only row or column', () => {
		const t = make('<table><tbody><tr><td>a</td></tr></tbody></table>');
		expect(deleteRow(cell(t, 0, 0))).toEqual({ ok: false, error: expect.stringMatching(/only row/) });
		expect(deleteColumn(cell(t, 0, 0))).toEqual({ ok: false, error: expect.stringMatching(/only column/) });
		expect(tidy(t)).toBe('<table><tbody><tr><td>a</td></tr></tbody></table>');
	});

	it('leaves a table with merged cells unchanged, with a message', () => {
		const html = '<table><tbody><tr><td colspan="2">a</td></tr><tr><td rowspan="2">b</td><td>c</td></tr><tr><td>d</td></tr></tbody></table>';
		const t = make(html);
		expect(hasMergedCells(t)).toBe(true);
		const c = cell(t, 1, 1);
		for (const res of [insertRow(c, 'below'), insertColumn(c, 'after'), deleteRow(c), deleteColumn(c), appendRow(t)]) {
			expect(res).toEqual({ ok: false, error: MERGED_MESSAGE });
		}
		expect(t.outerHTML).toBe(html);
	});

	it('maps merged cells onto the grid', () => {
		const t = make('<table><tbody><tr><td colspan="2">a</td><td rowspan="2">b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>');
		const { grid, width } = tableGrid(t);
		expect(width).toBe(3);
		expect(grid.map((r) => r.map((c) => c?.textContent))).toEqual([
			['a', 'a', 'b'],
			['c', 'd', 'b'],
		]);
		expect(cellsInOrder(t).map((c) => c.textContent)).toEqual(['a', 'b', 'c', 'd']);
	});
});

describe('headers and caption', () => {
	it('turns the header row on and off', () => {
		const t = make('<table><caption>C</caption><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
		setHeaderRow(t, true);
		expect(tidy(t)).toBe('<table><caption>C</caption><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
		expect(hasHeaderRow(t)).toBe(true);
		setHeaderRow(t, false);
		expect(tidy(t)).toBe('<table><caption>C</caption><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
	});

	it('turns the header column on and off, leaving the header row alone', () => {
		const t = make('<table><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
		setHeaderColumn(t, true);
		expect(tidy(t)).toContain('<thead><tr><th scope="col">A</th>');
		expect(tidy(t)).toContain('<tbody><tr><th scope="row">1</th><td>2</td></tr>');
		expect(hasHeaderColumn(t)).toBe(true);
		// Header row off: its first cell becomes a row header, as the header column says
		setHeaderRow(t, false);
		expect(tidy(t)).toBe('<table><tbody><tr><th scope="row">A</th><td>B</td></tr><tr><th scope="row">1</th><td>2</td></tr></tbody></table>');
		setHeaderColumn(t, false);
		expect(tidy(t)).toBe('<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
	});

	it('keeps cell content and spans when changing a cell to a header', () => {
		const t = make('<table><tbody><tr><td colspan="2"><strong>A</strong></td></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
		setHeaderRow(t, true);
		expect(tidy(t)).toContain('<thead><tr><th colspan="2" scope="col"><strong>A</strong></th></tr></thead>');
	});

	it('adds and removes a caption, first in the table', () => {
		const t = make('<table><tbody><tr><td>a</td></tr></tbody></table>');
		const res = setCaption(t, true);
		expect(tidy(t)).toBe('<table><caption>Caption</caption><tbody><tr><td>a</td></tr></tbody></table>');
		expect(res.ok && res.caret).toBe(t.caption);
		setCaption(t, false);
		expect(t.caption).toBeNull();
	});
});

describe('inserting and removing a table', () => {
	const at = (content: HTMLElement, node: Node, offset: number) => {
		const r = document.createRange();
		r.setStart(node, offset);
		return r;
	};
	const T = () => buildTable(document, { cols: 1, rows: 1 });

	it('splits the paragraph at the caret', () => {
		const c = document.createElement('div');
		c.innerHTML = '<p>Hello world</p>';
		insertBlockAt(c, at(c, c.querySelector('p')!.firstChild!, 5), T());
		expect(c.innerHTML.replace(/<br>/g, '')).toBe('<p>Hello</p><table><tbody><tr><td></td></tr></tbody></table><p> world</p>');
	});

	it('replaces an empty paragraph, with a typing line after to type in', () => {
		const c = document.createElement('div');
		c.innerHTML = '<p><br></p>';
		insertBlockAt(c, at(c, c.querySelector('p')!, 0), T());
		expect(c.innerHTML).toBe('<table><tbody><tr><td><br></td></tr></tbody></table><p data-bf-typing="" data-bf-ui="data-bf-typing"><br></p>');
	});

	it('at the start of a paragraph, goes before it; in a list, after the list', () => {
		const c = document.createElement('div');
		c.innerHTML = '<h2>Title</h2><ul><li>One</li></ul>';
		insertBlockAt(c, at(c, c.querySelector('h2')!.firstChild!, 0), T());
		expect(c.children[0].tagName).toBe('TABLE');
		expect(c.children[1].outerHTML).toBe('<h2>Title</h2>');
		insertBlockAt(c, at(c, c.querySelector('li')!.firstChild!, 2), T());
		expect(Array.from(c.children).map((e) => e.tagName)).toEqual(['TABLE', 'H2', 'UL', 'TABLE', 'P']);
	});

	it('removes a table, giving the caret the next block, the previous or a new paragraph', () => {
		const c = document.createElement('div');
		c.innerHTML = '<p>a</p><table><tbody><tr><td>x</td></tr></tbody></table><p>b</p>';
		expect(removeTable(c.querySelector('table')!)).toEqual({ el: c.querySelectorAll('p')[1], atStart: true });
		c.innerHTML = '<p>a</p><table></table>';
		expect(removeTable(c.querySelector('table')!)).toEqual({ el: c.querySelector('p'), atStart: false });
		c.innerHTML = '<table></table>';
		removeTable(c.querySelector('table')!);
		expect(c.innerHTML).toBe('<p><br></p>');
	});
});

describe('normalising pasted tables', () => {
	it('makes a first row of header cells the thead, with scopes', () => {
		const t = make('<table><colgroup><col><col></colgroup><tbody><tr><th>A</th><th>B</th></tr><tr><th>1</th><td>2</td></tr></tbody></table>');
		normaliseTable(t);
		expect(t.outerHTML).toBe('<table><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><th scope="row">1</th><td>2</td></tr></tbody></table>');
	});

	it('leaves a table of data cells, and merged header cells, as they are', () => {
		const data = '<table><tbody><tr><td>A</td></tr><tr><td>1</td></tr></tbody></table>';
		const t = make(data);
		normaliseTable(t);
		expect(t.outerHTML).toBe(data);
		const merged = make('<table><tbody><tr><th rowspan="2">A</th><th>B</th></tr><tr><td>1</td></tr></tbody></table>');
		normaliseTable(merged);
		expect(merged.tHead).toBeNull();
	});

	it('runs on paste', () => {
		const html = '<table border="1" class="x"><tr><th style="color:red">Name</th><th>Qty</th></tr><tr><td>Apple</td><td>3</td></tr></table>';
		expect(cleanPaste(html).replace(/\n/g, '')).toBe(
			'<table><thead><tr><th scope="col">Name</th><th scope="col">Qty</th></tr></thead><tbody><tr><td>Apple</td><td>3</td></tr></tbody></table>',
		);
	});

	it('pasted tables get the framework class once placed', () => {
		const box = document.createElement('div');
		box.innerHTML = markNewTables('<p>x</p><table><tbody><tr><td>a</td></tr></tbody></table>');
		styleNewTables(box, conv('bootstrap5'));
		expect(box.innerHTML).toBe('<p>x</p><table class="table"><tbody><tr><td>a</td></tr></tbody></table>');
		box.innerHTML = markNewTables('<table><tbody><tr><td>a</td></tr></tbody></table>');
		styleNewTables(box, conv('tailwind'));
		expect(box.innerHTML).toBe('<table><tbody><tr><td>a</td></tr></tbody></table>');
	});
});

describe('saving tables', () => {
	it('an empty cell is saved without its line break', () => {
		const c = document.createElement('div');
		c.innerHTML = '<table><tbody><tr><td><br></td><td>a<br></td><td><br><br></td></tr></tbody></table><p><br></p>';
		trailingBreaks(c);
		expect(c.innerHTML).toBe('<table><tbody><tr><td></td><td>a</td><td><br><br></td></tr></tbody></table><p><br></p>');
	});

	it('maps the neutral table class to each framework, on tables only', () => {
		const expected: Record<string, string> = {
			bootstrap3: 'table',
			bootstrap5: 'table',
			bootstrap6: 'table',
			fusioncss: '',
			foundation5: '',
			foundation6: '',
			tailwind: '',
			cssgrid: '',
		};
		for (const c of builtinConverters) {
			const t = document.createElement('table');
			// Foundation 6 stripes every table: one without stripes says so
			const first = c.id === 'foundation6' ? 'unstriped' : expected[c.id];
			expect(c.toFramework(['table', 'x'], t).join(' '), c.id).toBe(`${first ? first + ' ' : ''}x`);
			// Not on other elements
			expect(c.toFramework(['table'], document.createElement('div')), c.id).toEqual(['table']);
			if (expected[c.id]) expect(c.toNeutral(['table', 'x'], t), c.id).toEqual(['table', 'x']);
			// Where bare tables are styled, every table is a neutral table
			else expect(c.toNeutral(['x'], t), c.id).toEqual(['table', 'x', ...(['foundation5', 'foundation6'].includes(c.id) ? ['table-striped'] : [])]);
		}
	});

	it('writes one row per line, and loads back to the same model', () => {
		const html = '<table class="table"><caption>Prices</caption><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>1</td><td></td></tr></tbody></table><p>After</p>';
		const c = conv('bootstrap5');
		const doc = { rows: [{ id: 'r', kind: 'grid' as const, cols: [{ id: 'c', kind: 'rich' as const, span: { base: 12 }, html }] }] };
		const out = c.render(doc);
		expect(out).toBe(
			'<div class="row">\n\t<div class="col-12">\n' +
				'\t\t<table class="table">\n' +
				'\t\t\t<caption>Prices</caption>\n' +
				'\t\t\t<thead>\n\t\t\t\t<tr><th scope="col">A</th><th scope="col">B</th></tr>\n\t\t\t</thead>\n' +
				'\t\t\t<tbody>\n\t\t\t\t<tr><td>1</td><td></td></tr>\n\t\t\t</tbody>\n' +
				'\t\t</table>\n\t\t<p>After</p>\n' +
				'\t</div>\n</div>',
		);
		expect(loadHTML(out, c).rows[0].cols[0].html).toBe(html);
		// In a framework without a table class the table is bare, and the model the same
		const tw = conv('tailwind');
		const bare = tw.render(doc);
		expect(bare).toContain('<table>\n');
		expect(loadHTML(bare, tw).rows[0].cols[0].html).toBe(html);
	});

	const SHAPE = '<tbody><tr><td>a</td></tr></tbody>';
	const tableIn = (out: string) => out.match(/<table[^>]*>/)![0];
	const page = (id: string, html: string) => conv(id).render({ rows: [{ id: 'r', kind: 'grid' as const, cols: [{ id: 'c', kind: 'rich' as const, span: { base: 12 }, html }] }] });
	const save = (id: string, model: string) => tableIn(page(id, model));
	const load = (id: string, tag: string) => loadHTML(page(id, '<p>X</p>').replace('<p>X</p>', `${tag}${SHAPE}</table>`), conv(id)).rows[0].cols[0].html;
	const via = (from: string, tag: string, to: string) => save(to, load(from, tag));

	it('a table from a framework that styles bare tables gets the table class in Bootstrap', () => {
		for (const fw of ['fusioncss', 'foundation5', 'foundation6', 'tailwind', 'cssgrid']) {
			expect(via(fw, '<table>', 'bootstrap5'), fw).toMatch(/^<table class="table( table-striped)?">$/);
			expect(via(fw, '<table>', 'bootstrap3'), fw).toMatch(/^<table class="table( table-striped)?">$/);
		}
		// A bare Bootstrap table stays bare in Bootstrap
		expect(via('bootstrap5', '<table>', 'bootstrap5')).toBe('<table>');
	});

	it('translates table styles between frameworks, dropping what the target lacks', () => {
		const bs = '<table class="table table-striped table-bordered table-hover table-sm">';
		expect(via('bootstrap5', bs, 'fusioncss')).toBe('<table class="striped bordered rowhover">');
		expect(via('bootstrap5', bs, 'bootstrap3')).toBe('<table class="table table-striped table-bordered table-hover table-condensed">');
		// Foundation 6 stripes by default; it has hover, no borders or compact rows
		expect(via('bootstrap5', bs, 'foundation6')).toBe('<table class="hover">');
		expect(via('bootstrap5', '<table class="table">', 'foundation6')).toBe('<table class="unstriped">');
		expect(via('bootstrap5', bs, 'tailwind')).toBe('<table>');
		expect(via('bootstrap5', bs, 'foundation5')).toBe('<table>');
		expect(via('fusioncss', '<table class="striped rowhover">', 'bootstrap5')).toBe('<table class="table table-striped table-hover">');
		expect(via('foundation6', '<table>', 'bootstrap5')).toBe('<table class="table table-striped">');
		expect(via('foundation6', '<table class="unstriped hover stack">', 'bootstrap5')).toBe('<table class="table table-hover">');
		expect(via('bootstrap3', '<table class="table table-condensed">', 'bootstrap6')).toBe('<table class="table table-sm">');
		// Foundation 5 stripes every table (with no class to turn it off): striped elsewhere
		expect(via('foundation5', '<table>', 'bootstrap5')).toBe('<table class="table table-striped">');
		expect(via('foundation5', '<table>', 'foundation6')).toBe('<table>');
		expect(via('foundation5', '<table>', 'fusioncss')).toBe('<table class="striped">');
		expect(via('foundation6', '<table class="unstriped">', 'foundation5')).toBe('<table>');
		// Bootstrap 5's borderless has no Bootstrap 3 class
		expect(via('bootstrap5', '<table class="table table-borderless">', 'bootstrap3')).toBe('<table class="table">');
	});

	it('Bootstrap 5 to fusionCSS and back keeps table and its styles', () => {
		const bs = '<table class="table table-striped table-bordered">';
		expect(via('fusioncss', via('bootstrap5', bs, 'fusioncss'), 'bootstrap5')).toBe(bs);
	});

	describe('within one framework, every table loads and saves exactly as it was', () => {
		// The framework's table class, if it has one
		const base: Record<string, string> = { bootstrap3: 'table', bootstrap5: 'table', bootstrap6: 'table' };
		const body =
			'<caption>Prices <em>2024</em></caption>' +
			'<thead><tr><th scope="col">Item</th><th scope="col" style="text-align: right">Price</th><th scope="colgroup" colspan="2">Notes</th></tr></thead>' +
			'<tbody>' +
			'<tr><th scope="row">Soup</th><td style="background-color: #fbefb7; border: 1px solid #8a94a3">6</td><td colspan="2">Hot</td></tr>' +
			'<tr><th scope="row" rowspan="2">Bread</th><td style="vertical-align: top; padding: 8px">2</td><td>a</td><td></td></tr>' +
			'<tr><td>3</td><td><strong>b</strong><br>c</td><td><a href="#x">link</a></td></tr>' +
			'</tbody><tfoot><tr><td colspan="4">Total</td></tr></tfoot>';
		const roundTrip = (id: string, tag: string, inner = SHAPE) => {
			const input = page(id, '<p>X</p>').replace('<p>X</p>', `${tag}${inner}</table><p>After</p>`);
			const out = conv(id).render(loadHTML(input, conv(id)));
			// Saved again, unchanged too
			expect(conv(id).render(loadHTML(out, conv(id))), `${id} twice`).toBe(out);
			return /<table[\s\S]*<\/table>/.exec(out.replace(/>\s+</g, '><'))![0];
		};
		for (const c of builtinConverters) {
			const cls = (more: string) => [base[c.id], more].filter(Boolean).join(' ');
			const tag = (more: string) => (cls(more) ? `<table class="${cls(more)}">` : '<table>');
			const styles = (c.tableStyles ?? []).map((s) => s.value);
			it(`${c.id}: the plain table, bare, and each style alone`, () => {
				for (const t of [tag(''), '<table>', ...styles.map(tag)]) expect(roundTrip(c.id, t), `${c.id} ${t}`).toBe(`${t}${SHAPE}</table>`);
			});
			it(`${c.id}: every style together, in either order`, () => {
				if (!styles.length) return;
				for (const list of [styles, [...styles].reverse()]) {
					const t = tag(list.join(' '));
					expect(roundTrip(c.id, t), `${c.id} ${t}`).toBe(`${t}${SHAPE}</table>`);
				}
			});
			it(`${c.id}: caption, header row and column, merged cells, a footer and cell styles`, () => {
				const t = `<table class="${cls(styles[0] ?? 'x')}" style="width: 75%; border-collapse: collapse">`;
				expect(roundTrip(c.id, t, body)).toBe(`${t}${body}</table>`);
				// A table nested in a cell keeps its own classes
				const nested = body.replace('<td>a</td>', `<td>${tag('')}${SHAPE}</table></td>`);
				expect(roundTrip(c.id, tag(''), nested)).toBe(`${tag('')}${nested}</table>`);
			});
			it(`${c.id}: a site's own class and inline style on the table are kept`, () => {
				const t = `<table class="${cls('prices')}" style="width: 50%">`;
				expect(roundTrip(c.id, t)).toBe(`${t}${SHAPE}</table>`);
			});
		}
	});

	it('every framework loads and saves its own tables unchanged, and conversions settle', () => {
		const own: Record<string, string[]> = {
			bootstrap3: ['<table>', '<table class="table">', '<table class="table table-striped table-bordered table-hover table-condensed">'],
			bootstrap5: ['<table>', '<table class="table">', '<table class="table table-striped table-bordered table-borderless table-hover table-sm">'],
			bootstrap6: ['<table class="table table-sm table-striped">'],
			fusioncss: ['<table>', '<table class="striped bordered rowhover">'],
			foundation5: ['<table>'],
			foundation6: ['<table>', '<table class="unstriped">', '<table class="hover stack">', '<table class="unstriped hover">'],
			tailwind: ['<table>'],
			cssgrid: ['<table>'],
		};
		for (const [fw, tags] of Object.entries(own)) {
			for (const tag of tags) {
				expect(via(fw, tag, fw), `${fw} ${tag}`).toBe(tag);
				// Through any other framework and back, then again: no further change
				for (const other of Object.keys(own)) {
					const once = via(other, via(fw, tag, other), fw);
					expect(via(other, via(fw, once, other), fw), `${fw} via ${other}: ${tag}`).toBe(once);
				}
			}
		}
	});
});
