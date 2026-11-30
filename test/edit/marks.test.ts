/**
 * Marks and stored marks (CORE-PLAN 2.6, phase P3): the effective marks at a
 * selection, the stored marks that make a wanted set effective, typing with
 * them through the inline model, and links over ranges (2.7).
 */
import { describe, expect, it } from 'vitest';
import { load } from './sel-markers';
import { Transaction } from '../../src/edit/transaction';
import {
	applyStoredMarks,
	effectiveMarks,
	plainTextMarks,
	markOff,
	markOn,
	selMarks,
	storedAt,
	withStored,
	type Mark,
	type StoredMarks,
} from '../../src/edit/marks';
import { addLink, removeLinks, renderInto, setMarks, toRuns } from '../../src/edit/runs';
import { elementAt } from '../../src/edit/position';
import { insertText, markHooks, splitBlock } from '../../src/edit/dom';

markHooks.plainText = plainTextMarks;

const B: Mark = { type: 'bold' };
const I: Mark = { type: 'italic' };
const names = (ms: Mark[]) => ms.map((m) => (m.type === 'style' ? `${m.prop}:${m.value}` : m.type)).sort();

describe('effective marks', () => {
	for (const [html, want] of [
		['<p><strong>bo|ld</strong></p>', ['bold']],
		['<p><strong>bold|</strong> x</p>', ['bold']],
		['<p><strong>bold</strong>| x</p>', []],
		['<h2>head|ing</h2>', []],
		['<p><span style="font-weight: bold">x|y</span></p>', ['bold']],
		['<p><a href="#"><em>a|b</em></a></p>', ['italic']],
		['<p><span style="color: red;">r|ed</span></p>', ['color:red']],
		['<p>[<strong>a</strong><strong>b</strong>]</p>', ['bold']],
		['<p>[a<strong>b</strong>]</p>', []],
		['<p><em>[a</em></p><p><em>b]</em></p>', ['italic']],
	] as const) {
		it(html, () => {
			const { root, sel } = load(html);
			expect(names(selMarks(root, sel))).toEqual([...want].sort());
		});
	}

	it('stored marks apply at their spot only', () => {
		const { root, sel } = load('<p><strong>bo|ld</strong></p>');
		const stored: StoredMarks = { col: 'c', at: sel.focus, add: [I], remove: ['bold'] };
		expect(names(effectiveMarks(root, sel, stored))).toEqual(['italic']);
		const elsewhere = { ...sel, anchor: { ...sel.anchor, offset: 1 }, focus: { ...sel.focus, offset: 1 } };
		expect(names(effectiveMarks(root, elsewhere, stored))).toEqual(['bold']);
		expect(names(effectiveMarks(root, { ...sel, col: 'other' }, stored))).toEqual(['bold']);
	});

	it('a style value added replaces the property; sub and sup exclude each other', () => {
		expect(names(withStored([{ type: 'style', prop: 'color', value: 'red' }], { add: [{ type: 'style', prop: 'color', value: 'blue' }], remove: [] }))).toEqual(['color:blue']);
		expect(names(markOn([{ type: 'sub' }, B], { type: 'sup' }))).toEqual(['bold', 'sup']);
		expect(names(markOff([B, I, { type: 'style', prop: 'color', value: 'red' }], { style: 'color' }))).toEqual(['bold', 'italic']);
	});

	it('storedAt gives what differs from the DOM, or null', () => {
		const { root, sel } = load('<p><strong>bo|ld</strong></p>');
		expect(storedAt(root, 'c', sel.focus, [B])).toBeNull();
		const s = storedAt(root, 'c', sel.focus, [I])!;
		expect(s.add).toEqual([I]);
		expect(s.remove).toEqual(['bold']);
	});
});

function tr(html: string, marks?: (root: HTMLElement, sel: ReturnType<typeof load>['sel']) => StoredMarks | null) {
	const { root, sel } = load(html);
	const t = new Transaction(document, root, 'c', sel, marks ? marks(root, sel) : null);
	return { root, t };
}

describe('insertText (dom.ts) with stored marks (plainTextMarks)', () => {
	for (const [html, add, remove, text, want] of [
		['<p>x|</p>', [B], [], 'o', '<p>x<strong>o</strong></p>'],
		['<p><strong>bo|ld</strong></p>', [], ['bold'], 'X', '<p><strong>bo</strong>X<strong>ld</strong></p>'],
		['<p><strong>see <a href="#l">this| link</a></strong> end</p>', [], ['bold'], 'Q', '<p><strong>see </strong><a href="#l"><strong>this</strong>Q<strong> link</strong></a> end</p>'],
		['<p><strong>see <a href="#l">this link|</a></strong> end</p>', [], ['bold'], '!', '<p><strong>see <a href="#l">this link</a></strong>! end</p>'],
		['<p>x|</p>', [B, I], [], 'y', '<p>x<strong><em>y</em></strong></p>'],
		['<p><strong>B|</strong></p>', [], ['bold'], ' ', '<p><strong>B</strong>&nbsp;</p>'],
		['<p><strong>bo|ld</strong></p>', [], ['bold'], ' ', '<p><strong>bo</strong> <strong>ld</strong></p>'],
		// A no-break space already in the content is the author's: kept (P6; only the editor's provisional spaces turn into spaces)
		['<p>off\u00a0|</p>', [B], [], 'a', '<p>off&nbsp;<strong>a</strong></p>'],
		['<p><br>|</p>', [B], [], 'z', '<p><strong>z</strong></p>'],
		['<pre>a|</pre>', [B], [], ' ', '<pre>a<strong> </strong></pre>'],
	] as const) {
		it(`${html} + ${JSON.stringify(text)}`, () => {
			const { root, t } = tr(html, (r, sel) => ({ col: 'c', at: sel.focus, add: [...add], remove: [...remove] }));
			insertText(t, text);
			expect(root.innerHTML).toBe(want);
			expect(t.sel.focus.offset).toBe(t.sel.anchor.offset);
		});
	}

	it('applyStoredMarks makes inserted text carry exactly the marks', () => {
		const { root, t } = tr('<p><strong>abPLAINcd|</strong></p>');
		const p = t.sel.focus;
		applyStoredMarks(t, { ...p, offset: 2 }, { ...p, offset: 7 }, []);
		expect(root.innerHTML).toBe('<p><strong>ab</strong>PLAIN<strong>cd</strong></p>');
	});

	it('Enter keeps the effective marks for the new line as stored marks', () => {
		const { t } = tr('<p><strong>bo|ld</strong></p>', (r, sel) => ({ col: 'c', at: sel.focus, add: [], remove: ['bold'] }));
		splitBlock(t);
		expect(t.marks?.remove).toEqual(['bold']);
		const { t: t2 } = tr('<p><strong>bo|ld</strong></p>');
		splitBlock(t2);
		expect(t2.marks).toBeNull();
	});
});

describe('runs: marks and links', () => {
	const leaf = (html: string) => {
		const { root } = load(`<p>${html}|</p>`);
		return elementAt(root, [0])!;
	};
	for (const [html, from, to, want] of [
		['ab<strong>cd</strong>', 1, 3, 'a<a href="#n">b<strong>c</strong></a><strong>d</strong>'],
		['<strong>abcd</strong>', 1, 3, '<strong>a<a href="#n">bc</a>d</strong>'],
		['a<a href="#o">bc</a>d', 0, 4, '<a href="#n">abcd</a>'],
		['<em>ab</em>cd', 0, 4, '<a href="#n"><em>ab</em>cd</a>'],
	] as const) {
		it(`addLink ${html} [${from}, ${to})`, () => {
			const el = leaf(html);
			renderInto(el, addLink(toRuns(el), from, to, [['href', '#n']]));
			expect(el.innerHTML).toBe(want);
		});
	}
	it('removeLinks keeps the text and its marks', () => {
		const el = leaf('x<a href="#l">see <strong>this</strong> link</a>');
		renderInto(el, removeLinks(toRuns(el), 0, 14));
		expect(el.innerHTML).toBe('xsee <strong>this</strong> link');
	});
	it('setMarks replaces a style value', () => {
		const el = leaf('<span style="color: red;">ab</span>');
		renderInto(el, setMarks(toRuns(el), 0, 2, [{ type: 'style', prop: 'color', value: 'blue' }]));
		expect(el.innerHTML).toBe('<span style="color: blue;">ab</span>');
	});
});
