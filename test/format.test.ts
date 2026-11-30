import { beforeAll, describe, expect, it } from 'vitest';
import { convertHTML, loadHTML } from '../src/converters/convert';
import { formatBlocks, normaliseBlocks } from '../src/converters/format';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { withoutIds } from '../src/model/doc';
import type { Doc } from '../src/model/types';

beforeAll(() => registerBuiltinConverters());

const PRE = '<pre>  keep\n\tthis   as\n  it is</pre>';
const RAW = '<script>if (a < b) {\n\t  go();\n}</script>\n<div id=x></div>';

function doc(): Doc {
	return {
		rows: [
			{
				id: 'r1',
				kind: 'grid',
				cols: [
					{
						id: 'c1',
						kind: 'rich',
						span: { base: 12, md: 6 },
						html:
							'<h2>Title</h2><p>Some <strong>bold</strong> text</p><ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul>' +
							'<blockquote><p>Quote</p></blockquote>' +
							PRE +
							'<table class="table"><tbody><tr><td>a</td><td><p>b</p><p>c</p></td></tr></tbody></table>',
					},
					{ id: 'c2', kind: 'rich', span: { base: 12, md: 6 }, html: 'Just text and <em>inline</em> bits' },
				],
			},
			{ id: 'r2', kind: 'raw', cols: [], raw: RAW },
			{
				id: 'r3',
				kind: 'grid',
				cols: [
					{ id: 'c3', kind: 'raw', span: { base: 12 }, html: '<div>\n  <p>code</p>\n</div>' },
				],
			},
		],
	};
}

describe('formatBlocks', () => {
	it('puts each block on its own line and indents nested blocks', () => {
		expect(formatBlocks('<p>a</p><ul><li>b</li><li>c</li></ul>')).toBe('<p>a</p>\n<ul><li>b</li><li>c</li></ul>');
		expect(formatBlocks('<div><p>a</p></div>', 2)).toBe('\t\t<div>\n\t\t\t<p>a</p>\n\t\t</div>');
	});

	it('leaves mixed and inline content alone', () => {
		for (const html of ['text <b>x</b>', '<p>a</p> loose text', '<li>a<ul><li>b</li></ul></li>', '<span>a</span><p>b</p>']) {
			expect(formatBlocks(html)).toBe(html);
		}
		// Lists stay on one line: list items are often inline-block (menus, tags), where spaces between them show
		const list = '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>';
		expect(formatBlocks(list)).toBe(list);
		expect(formatBlocks('<dl><dt>a</dt><dd>b</dd></dl>')).toBe('<dl><dt>a</dt><dd>b</dd></dl>');
	});

	it('never changes whitespace in pre, scripts or raw code', () => {
		const out = formatBlocks(`<div>${PRE}<p>x</p></div>`);
		expect(out).toContain(PRE);
		expect(formatBlocks(`<p>a</p><!--bf:raw-->${RAW}<!--/bf:raw-->`)).toBe(`<p>a</p><!--bf:raw-->${RAW}<!--/bf:raw-->`);
		expect(formatBlocks('<p>a</p><script>x</script>')).toBe('<p>a</p><script>x</script>');
	});

	it('keeps everything inside an element whose style keeps whitespace', () => {
		for (const ws of ['pre', 'pre-wrap', 'pre-line', 'break-spaces']) {
			const html = `<div style="white-space: ${ws}"><p>a</p><div><p>b</p></div></div>`;
			expect(formatBlocks(`<h2>t</h2>${html}`)).toBe(`<h2>t</h2>\n${html}`);
			expect(normaliseBlocks(`<div style="white-space:${ws}">\n<p>a</p>\n</div>`)).toBe(`<div style="white-space:${ws}">\n<p>a</p>\n</div>`);
		}
	});

	it('keeps no-break spaces and inline-styled blocks', () => {
		expect(formatBlocks('<div>&nbsp;<p>a</p></div>')).toBe('<div>&nbsp;<p>a</p></div>');
		const inline = '<div class="d-inline-block">a</div><div class="d-inline-block">b</div>';
		expect(formatBlocks(inline)).toBe(inline);
		const styled = '<div style="display: inline">a</div><div>b</div>';
		expect(formatBlocks(styled)).toBe(styled);
	});

	it('is stable: formatting formatted markup changes nothing, and normalising undoes it', () => {
		const flat = '<h2>T</h2><div><p>a</p><ol><li>x</li></ol></div>';
		const once = formatBlocks(flat, 1);
		expect(formatBlocks(once, 1)).toBe(once);
		expect(formatBlocks(normaliseBlocks(once), 1)).toBe(once);
		expect(normaliseBlocks(once.trim())).toBe(flat);
	});
});

describe('readable saved output', () => {
	for (const conv of builtinConverters) {
		it(`${conv.id}: load and save again give the same output, with no growing indentation`, () => {
			const first = conv.render(doc());
			const second = conv.render(loadHTML(first, conv));
			const third = conv.render(loadHTML(second, conv));
			expect(second).toBe(first);
			expect(third).toBe(first);
			// The model is unchanged by the formatting (Foundation 5 stripes every table: it reads as
			// striped; Foundation 6 writes a plain table as unstriped, and reads that back)
			const model = JSON.stringify(withoutIds(loadHTML(first, conv)));
			const want = JSON.stringify(withoutIds({ ...doc(), ...(conv.columns !== 12 ? { columns: conv.columns } : {}) }));
			const extra: Record<string, string> = { foundation5: ' table-striped', foundation6: ' table-unstriped' };
			expect(model).toBe(want.replace('class=\\"table\\"', `class=\\"table${extra[conv.id] ?? ''}\\"`));
		});

		it(`${conv.id}: indents column content and keeps code byte for byte`, () => {
			const out = conv.render(doc());
			expect(out).toMatch(/\n\t\t<h2>Title<\/h2>\n\t\t<p>Some <strong>bold<\/strong> text<\/p>\n\t\t<ul><li>One<\/li>/);
			expect(out).toContain(PRE);
			expect(out).toContain(RAW);
			expect(out).toContain('<div>\n  <p>code</p>\n</div>');
			expect(out).toContain('Just text and <em>inline</em> bits');
		});

		it(`${conv.id}: converting to another framework and back is stable`, () => {
			const other = conv.id === 'bootstrap5' ? 'fusioncss' : 'bootstrap5';
			const out = conv.render(doc());
			expect(convertHTML(convertHTML(out, other, conv.id), conv.id, other)).toBe(out);
		});
	}

	it('loads hand-written or older unindented markup into the same model', () => {
		const conv = builtinConverters.find((c) => c.id === 'bootstrap5')!;
		const old = '<div class="row">\n\t<div class="col-12">\n<p>a</p>\n<ul>\n<li>b</li>\n</ul>\n\t</div>\n</div>';
		const d = loadHTML(old, conv);
		// Whitespace inside the list is the author's (it can show between inline-block items)
		expect(d.rows[0].cols[0].html).toBe('<p>a</p><ul>\n<li>b</li>\n</ul>');
		const saved = conv.render(d);
		expect(saved).toBe('<div class="row">\n\t<div class="col-12">\n\t\t<p>a</p>\n\t\t<ul>\n<li>b</li>\n</ul>\n\t</div>\n</div>');
		expect(conv.render(loadHTML(saved, conv))).toBe(saved);
	});

	it('keeps code byte for byte on load and save, even beside other content', () => {
		const conv = builtinConverters.find((c) => c.id === 'bootstrap5')!;
		const code = '<p>x</p>\n\n<div>\n<style>.a { color: red }</style>\n</div>\n<p>y</p>';
		// Loose markup becomes a raw row; in a column, a code column
		for (const html of [code, `<div class="row">\n\t<div class="col-12">\n${code}\n\t</div>\n</div>`]) {
			const d = loadHTML(html, conv);
			const kept = d.rows[0].kind === 'raw' ? d.rows[0].raw : d.rows[0].cols[0].html;
			expect(kept).toBe(code);
			const saved = conv.render(d);
			expect(saved).toContain(code);
			expect(conv.render(loadHTML(saved, conv))).toBe(saved);
		}
	});

	it('leaves a column whose own style keeps whitespace as it is', () => {
		const conv = builtinConverters.find((c) => c.id === 'bootstrap5')!;
		const html = '<div class="row">\n\t<div class="col-12" style="white-space: pre-wrap">\n<p>a</p>\n<p>b</p>\n\t</div>\n</div>';
		const d = loadHTML(html, conv);
		expect(d.rows[0].cols[0].html).toBe('<p>a</p>\n<p>b</p>');
		expect(conv.render(d)).toBe(html);
	});
});
