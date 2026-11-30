/**
 * serialiseCol's per-top-level-block cache (CORE-PLAN 2.1, P7): the cached
 * read-back is byte-identical to serialising the whole column at once, a
 * block is serialised again only after it changes, and the converter's
 * mapHtml (classes and embed wrappers) is safe block by block.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { registerBuiltinConverters } from '../../src/converters/index';
import { getConverter } from '../../src/converters/registry';
import type { Converter } from '../../src/converters/types';
import { cachedBlock, invalidate, serialiseCol, serialiseColWhole } from '../../src/edit/serialise';
import { CORPUS } from './corpus';

registerBuiltinConverters();
const conv = (id: string) => getConverter(id) as Converter;

function column(html: string): HTMLElement {
	const el = document.createElement('div');
	el.setAttribute('data-bf-content', 'c1');
	el.contentEditable = 'true';
	el.innerHTML = html;
	document.body.append(el);
	return el;
}

afterEach(() => document.body.replaceChildren());

// Framework markup the converters map on the way in: classes, styled tables, embed wrappers
const MAPPED = [
	'<p class="text-center lead">centred</p><table class="table table-striped"><tbody><tr><td>x</td></tr></tbody></table>',
	'<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/abc123def45" title="A video"></iframe></div><p>after</p>',
	'<p>a</p>\n<div class="ratio ratio-4x3"><iframe src="https://example.com/x" title="Map"></iframe></div>\n<p><img class="float-start" src="a.png" alt=""> text</p>',
	'<div class="embed-responsive embed-responsive-16by9"><iframe class="embed-responsive-item" src="https://example.com/v" title="V"></iframe></div>',
	'bare text <strong>in</strong> the column<br><p>then a block</p>  ',
	'<p>one</p><!-- a comment --><p>two &amp; three&nbsp;&lt;x&gt;</p>',
	'<p>typed<span class="bf-dictation">interim</span></p><p data-bf-typing=""></p><p><img class="bf-selected" src="a.png" alt=""></p>',
];

describe('serialiseCol with the block cache', () => {
	for (const id of ['bootstrap5', 'bootstrap3', 'foundation6', 'tailwind', 'fusioncss', 'cssgrid']) {
		it(`gives the whole-column result for every fixture (${id})`, () => {
			const c = conv(id);
			for (const html of [...CORPUS, ...MAPPED]) {
				const el = column(html);
				const want = serialiseColWhole(el, c);
				expect(serialiseCol(el, c)).toBe(want);
				// And again from the cache
				expect(serialiseCol(el, c)).toBe(want);
				el.remove();
			}
		});
	}

	it('re-serialises only the block that changed', () => {
		const c = conv('bootstrap5');
		const el = column('<p>one</p><p>two <strong>b</strong></p><ul><li>three</li></ul>');
		serialiseCol(el, c);
		const [a, b, list] = Array.from(el.children);
		const was = [cachedBlock(a), cachedBlock(b), cachedBlock(list)];
		expect(was.every((x) => x !== undefined)).toBe(true);
		// A text change deep in the second block
		(b.querySelector('strong')!.firstChild as Text).data = 'bold';
		// (the observer's records are taken on the next read, not left to a later task)
		expect(serialiseCol(el, c)).toBe('<p>one</p><p>two <strong>bold</strong></p><ul><li>three</li></ul>');
		expect(cachedBlock(a)).toBe(was[0]);
		expect(cachedBlock(list)).toBe(was[2]);
		expect(cachedBlock(b)).toBe('<p>two <strong>bold</strong></p>');
		// An attribute on a nested element, and a node added inside a block
		list.querySelector('li')!.setAttribute('class', 'x');
		list.append(Object.assign(document.createElement('li'), { textContent: 'four' }));
		expect(serialiseCol(el, c)).toBe('<p>one</p><p>two <strong>bold</strong></p><ul><li class="x">three</li><li>four</li></ul>');
		expect(cachedBlock(a)).toBe(was[0]);
	});

	it('is exact when blocks move, leave and come back changed', async () => {
		const c = conv('bootstrap5');
		const el = column('<p>one</p><p>two</p><p>three</p>');
		serialiseCol(el, c);
		const [a, , z] = Array.from(el.children);
		el.append(a);
		expect(serialiseCol(el, c)).toBe('<p>two</p><p>three</p><p>one</p>');
		z.remove();
		// Changed while out of the column, after the observer has delivered its records
		await new Promise((r) => setTimeout(r, 0));
		z.textContent = 'THREE';
		el.prepend(z);
		expect(serialiseCol(el, c)).toBe('<p>THREE</p><p>two</p><p>one</p>');
		// Into another column that has never been read: not trusted there either
		const other = column('');
		other.append(a);
		a.textContent = 'moved';
		expect(serialiseCol(other, c)).toBe('<p>moved</p>');
	});

	it('keeps a cache per converter, and invalidate() forgets a block', () => {
		const el = column('<p class="text-center">x</p>');
		const b5 = conv('bootstrap5');
		const fc = conv('fusioncss');
		const neutral = serialiseCol(el, b5);
		expect(serialiseCol(el, fc)).toBe(serialiseColWhole(el, fc));
		expect(serialiseCol(el, b5)).toBe(neutral);
		const p = el.firstElementChild!;
		expect(cachedBlock(p)).toBeDefined();
		invalidate(p);
		expect(cachedBlock(p)).toBeUndefined();
		expect(serialiseCol(el, b5)).toBe(neutral);
	});

	it('an empty column, or one empty paragraph, is empty', () => {
		const c = conv('bootstrap5');
		expect(serialiseCol(column(''), c)).toBe('');
		expect(serialiseCol(column('<p><br></p>'), c)).toBe('');
		expect(serialiseCol(column('  <p></p>\n'), c)).toBe('');
		expect(serialiseCol(column('<p data-bf-typing=""><br></p>'), c)).toBe('');
	});

	it('saves the author\'s markup as it is: <b>, trailing breaks, style="" and spaces (the strict round trip)', () => {
		const c = conv('bootstrap5');
		const html = '<p><b>x</b> <i>y</i> <u>z</u> <strike>s</strike></p><p>line<br></p><p style="">a&nbsp;</p><p style="color: red; ">b </p><p></p><p>gap<br><br></p>';
		const el = column(html);
		expect(serialiseCol(el, c)).toBe(html);
		expect(serialiseColWhole(el, c)).toBe(html);
	});

	it('saves an empty table cell without the placeholder <br> that holds the caret, and a cell with text as it is', () => {
		const c = conv('bootstrap5');
		const el = column('<table><tbody><tr><td><br></td><td>a<br></td><td><br><br></td><th> <br></th><td><img src="x.png"><br></td></tr></tbody></table><p><br>x</p>');
		expect(serialiseCol(el, c)).toBe('<table><tbody><tr><td></td><td>a<br></td><td><br><br></td><th> </th><td><img src="x.png"><br></td></tr></tbody></table><p><br>x</p>');
	});
});
