import { beforeAll, describe, expect, it } from 'vitest';
import { normalizeBlock } from '../src/blocks/normalize';
import { convertHTML, loadHTML, parseWith } from '../src/converters/convert';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { getConverter } from '../src/converters/registry';
import { stackBreakpoint, withoutIds } from '../src/model/doc';
import type { Doc, Row, Span } from '../src/model/types';

beforeAll(() => registerBuiltinConverters());

const ids = builtinConverters.map((c) => c.id);

function row(spans: Span[], reverse = true, extra: Partial<Row> = {}): Row {
	const r: Row = {
		id: 'r',
		kind: 'grid',
		cols: spans.map((span, i) => ({ id: `c${i}`, kind: 'rich', span, html: `<p>Column ${i + 1}</p>` })),
		...extra,
	};
	if (reverse) r.reverse = true;
	return r;
}

/** Stacked rows of several shapes, all within the breakpoints every converter has. */
function sample(): Doc {
	return {
		rows: [
			row([{ base: 12, md: 6 }, { base: 12, md: 6 }]),
			// Widths that change from one breakpoint to the next
			row([{ base: 12, sm: 4, md: 3 }, { base: 12, sm: 8, md: 9 }], true, { attrs: { className: 'intro', tag: 'section' } }),
			row([{ base: 12, md: 3, lg: 4 }, { base: 12, md: 6, lg: 4 }, { base: 12, md: 3, lg: 4 }]),
			// Not filling the row
			row([{ base: 12, md: 4 }, { base: 12, md: 4 }]),
			row([{ base: 12, md: 6 }, { base: 12, md: 6 }], false),
		],
	};
}

describe('stackBreakpoint', () => {
	it('is the first breakpoint the columns go side by side at', () => {
		expect(stackBreakpoint(row([{ base: 12, md: 6 }, { base: 12, md: 6 }]).cols)).toBe('md');
		expect(stackBreakpoint(row([{ base: 12, sm: 12, lg: 6 }, { base: 12, lg: 6 }]).cols)).toBe('lg');
	});
	it('is null when the columns never stack', () => {
		expect(stackBreakpoint(row([{ base: 6 }, { base: 6 }]).cols)).toBeNull();
		expect(stackBreakpoint(row([{ base: 12 }, { base: 12 }]).cols)).toBeNull();
		expect(stackBreakpoint(row([{ base: 12, md: 6 }]).cols)).toBeNull();
	});
});

describe('stacking order', () => {
	for (const id of ids) {
		describe(id, () => {
			it('round-trips reversed rows', () => {
				const conv = getConverter(id)!;
				const html = conv.render(sample());
				expect(withoutIds(parseWith(conv, html))).toEqual(withoutIds(sample()));
				expect(conv.render(parseWith(conv, html))).toBe(html);
			});

			it('can reverse a row that stacks, and says below which breakpoint', () => {
				const conv = getConverter(id)!;
				expect(conv.reverseAt?.(sample().rows[0])).toBe('md');
				expect(conv.reverseAt?.(row([{ base: 6 }, { base: 6 }]))).toBeNull();
			});

			it('writes nothing for a reversed row that never stacks', () => {
				const conv = getConverter(id)!;
				const plain = conv.render({ rows: [row([{ base: 6 }, { base: 6 }], false)] });
				expect(conv.render({ rows: [row([{ base: 6 }, { base: 6 }])] })).toBe(plain);
			});
		});
	}

	describe('cross conversion', () => {
		for (const from of ids) {
			for (const to of ids) {
				if (from === to) continue;
				it(`${from} -> ${to}`, () => {
					const out = convertHTML(getConverter(from)!.render(sample()), to);
					expect(out).toBe(getConverter(to)!.render(sample()));
					expect(withoutIds(loadHTML(out, getConverter(to)))).toEqual(withoutIds(sample()));
				});
			}
		}
	});

	const first = (id: string) => getConverter(id)!.render({ rows: [row([{ base: 12, md: 6 }, { base: 12, md: 6 }])] });

	it('uses each framework’s own classes', () => {
		expect(first('fusioncss')).toContain('<div class="row flex-column-reverse flex-m-row">');
		expect(first('bootstrap5')).toContain('<div class="row flex-column-reverse flex-md-row">');
		expect(first('bootstrap6')).toContain('<div class="row flex-column-reverse md:flex-row">');
		expect(first('foundation6')).toContain('<div class="grid-x grid-padding-x flex-dir-column-reverse large-flex-dir-row">');
		expect(first('tailwind')).toContain('<div class="grid grid-cols-12 gap-6 max-md:flex max-md:flex-col-reverse">');
		expect(first('cssgrid')).toContain('<div class="bf-grid bf-reverse-below-md">');
	});

	it('writes float grids last first, put back with push and pull', () => {
		const bs3 = first('bootstrap3');
		expect(bs3.indexOf('Column 2')).toBeLessThan(bs3.indexOf('Column 1'));
		expect(bs3).toContain('<div class="col-md-6 col-md-push-6">\n\t\t<p>Column 2</p>');
		expect(bs3).toContain('<div class="col-md-6 col-md-pull-6">\n\t\t<p>Column 1</p>');
		const f5 = first('foundation5');
		expect(f5).toContain('<div class="columns large-6 large-push-6">\n\t\t<p>Column 2</p>');
		expect(f5).toContain('<div class="columns large-6 large-pull-6">\n\t\t<p>Column 1</p>');
	});

	it('resets push and pull where the widths change', () => {
		const html = getConverter('bootstrap3')!.render({ rows: [row([{ base: 12, sm: 4, md: 3 }, { base: 12, sm: 8, md: 9 }])] });
		// Column 2 is written first and pushed past column 1; column 1 is pulled back to the start
		expect(html).toContain('<div class="col-sm-8 col-md-9 col-sm-push-4 col-md-push-3">');
		expect(html).toContain('<div class="col-sm-4 col-md-3 col-sm-pull-8 col-md-pull-9">');
	});

	it('keeps the order in a float grid where the columns wrap', () => {
		const wrapped = row([{ base: 12, md: 8 }, { base: 12, md: 8 }]);
		const conv = getConverter('bootstrap3')!;
		expect(conv.reverseAt!(wrapped)).toBeNull();
		expect(conv.render({ rows: [wrapped] })).toBe(conv.render({ rows: [{ ...wrapped, reverse: undefined }] }));
	});

	it('reads Bootstrap 3’s main-first pattern as a reversed row', () => {
		const html = '<div class="row">\n\t<div class="col-md-9 col-md-push-3">\n\t\t<p>Main</p>\n\t</div>\n\t<div class="col-md-3 col-md-pull-9">\n\t\t<p>Side</p>\n\t</div>\n</div>';
		const conv = getConverter('bootstrap3')!;
		const doc = parseWith(conv, html);
		expect(doc.rows[0].reverse).toBe(true);
		expect(doc.rows[0].cols.map((c) => c.html)).toEqual(['<p>Side</p>', '<p>Main</p>']);
		expect(doc.rows[0].cols[0].attrs).toBeUndefined();
		expect(conv.render(doc)).toBe(html);
	});

	it('leaves push and pull classes that are not a reversed row as they are', () => {
		const html = '<div class="row">\n\t<div class="col-md-6 col-md-push-6">\n\t\t<p>A</p>\n\t</div>\n\t<div class="col-md-6">\n\t\t<p>B</p>\n\t</div>\n</div>';
		const conv = getConverter('bootstrap3')!;
		const doc = parseWith(conv, html);
		expect(doc.rows[0].reverse).toBeUndefined();
		expect(doc.rows[0].cols[0].attrs?.className).toBe('col-md-push-6');
		expect(conv.render(doc)).toBe(html);
	});

	it('leaves reverse classes for another breakpoint as the row’s own', () => {
		const html = '<div class="row flex-column-reverse flex-lg-row">\n\t<div class="col-md-6">\n\t\t<p>A</p>\n\t</div>\n\t<div class="col-md-6">\n\t\t<p>B</p>\n\t</div>\n</div>';
		const conv = getConverter('bootstrap5')!;
		const doc = parseWith(conv, html);
		expect(doc.rows[0].reverse).toBeUndefined();
		expect(doc.rows[0].attrs?.className).toBe('flex-column-reverse flex-lg-row');
		expect(conv.render(doc)).toBe(html);
	});

	it('shows a float grid’s stacked order in the canvas', () => {
		expect(getConverter('bootstrap3')!.canvasCss).toContain('@media (max-width:991.98px){[data-bf-row][data-bf-reverse="md"]{display:flex;flex-direction:column-reverse}}');
		expect(getConverter('bootstrap5')!.canvasCss).toBeUndefined();
	});

	it('is read from a block', () => {
		const block = normalizeBlock({ id: 'b', name: 'B', rows: [{ reverse: true, cols: [{ span: 6, html: '<p>A</p>' }, { span: 6, html: '<p>B</p>' }] }] });
		expect((block!.rows as Row[])[0].reverse).toBe(true);
	});

	it('the CSS grid stylesheet stacks last first below each breakpoint', () => {
		expect(getConverter('cssgrid')!.stylesheet).toContain('@media (max-width:991.98px){.bf-grid.bf-reverse-below-md{display:flex;flex-direction:column-reverse}}');
	});
});
