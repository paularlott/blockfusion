/**
 * Level A tables for the inline model (src/edit/runs.ts, CORE-PLAN 2.7).
 *
 * Rows are `{ name, html, op, from, to, expect }`: `html` is the leaf's innerHTML (a `<p>`
 * unless `leaf` says otherwise), offsets follow the position encoding (text code units and
 * inline atoms count 1), `expect` is the leaf's innerHTML afterwards.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { roleOf } from '../../src/edit/schema';
import type { Mark, MarkSpec } from '../../src/edit/marks';
import {
	addMark,
	clearMarks,
	editLeaf,
	marksAt,
	marksIn,
	removeMark,
	render,
	renderInto,
	runsLength,
	setStyle,
	toRuns,
	type Run,
} from '../../src/edit/runs';
import { DEFAULT_BLOCKS } from '../../src/blocks/defaults';

type Op = { add: Mark } | { remove: MarkSpec } | { style: [string, string | null] } | { clear: true };

interface Row {
	name: string;
	html: string;
	op: Op;
	from: number;
	to: number;
	expect: string;
	leaf?: string;
	attrs?: Record<string, string>;
}

const bold: Op = { add: { type: 'bold' } };
const italic: Op = { add: { type: 'italic' } };
const unbold: Op = { remove: 'bold' };

function leafOf(html: string, tag = 'p', attrs: Record<string, string> = {}): Element {
	const host = tag === 'td' || tag === 'th' ? document.createElement('tr') : document.body;
	const el = document.createElement(tag);
	for (const [n, v] of Object.entries(attrs)) el.setAttribute(n, v);
	el.innerHTML = html;
	host.appendChild(el);
	return el;
}

function apply(runs: Run[], op: Op, from: number, to: number): Run[] {
	if ('add' in op) return addMark(runs, from, to, op.add);
	if ('remove' in op) return removeMark(runs, from, to, op.remove);
	if ('style' in op) return setStyle(runs, from, to, op.style[0], op.style[1]);
	return clearMarks(runs, from, to);
}

function htmlOf(frag: DocumentFragment): string {
	const div = document.createElement('div');
	div.appendChild(frag);
	return div.innerHTML;
}

/* ------------------------------------------------------------ round trip */

const ROUND_TRIP: Array<{ name: string; html: string; leaf?: string }> = [
	{ name: 'plain text', html: 'alpha beta gamma' },
	{ name: 'nested marks, both orders', html: '<strong>bold <em>both</em></strong> and <em>it <strong>bi</strong></em>' },
	{ name: 'legacy and other mark tags', html: '<b>b</b><i>i</i><u>u</u><strike>s</strike><s>s</s><del>d</del><sub>2</sub><sup>3</sup>' },
	{ name: 'link with classes and marks', html: '<a href="/x" class="btn primary" target="_blank" rel="noopener">link <strong>bold</strong></a> after' },
	{ name: 'author spans', html: '<span class="author" style="color: red;" data-x="1">x</span><span style="font-family: Georgia; color:#333">y</span>' },
	{ name: 'code and kbd with entities', html: '<code>a &lt; b &amp;&amp; c</code> <kbd>Ctrl</kbd>' },
	{ name: 'abbr', html: '<abbr title="HyperText Markup Language">HTML</abbr> rocks' },
	{ name: 'line breaks', html: 'line one<br>line two<br><br>' },
	{ name: 'inline image', html: 'text <img src="a.png" alt="A" width="10"> more' },
	{ name: 'entities and nbsp', html: 'a&nbsp;b © — 10&nbsp;km &lt;tag&gt; &amp; "q"' },
	{ name: 'whitespace kept as is', html: '  leading and   multiple   spaces  \n newline\t tab ' },
	{ name: 'icon', html: '<i class="fa fa-star"></i> star' },
	{ name: 'empty mark', html: '<strong></strong>empty mark' },
	{ name: 'empty anchor', html: '<a href="#"></a>empty anchor' },
	{ name: 'same marks in different orders', html: '<em><strong>x</strong></em><strong><em>y</em></strong>' },
	{ name: 'RTL', html: '<span dir="rtl">שלום</span> עולם <bdi>abc</bdi> مرحبا' },
	{ name: 'comment', html: '<!-- note -->text<!---->' },
	{ name: 'bare span', html: '<span>bare span</span>' },
	{ name: 'other inline elements', html: '<q cite="x">quote</q> <mark>hl</mark> <small>s</small> <time datetime="2020-01-01">t</time> <var>v</var> <samp>s</samp> <cite>c</cite> <dfn>d</dfn> <ins>i</ins>' },
	{ name: 'font', html: '<font color="red" face="Arial">old</font>' },
	{ name: 'svg', html: 'a<svg width="10" height="10"><circle r="5"></circle></svg>b' },
	{ name: 'form controls', html: '<input type="checkbox" checked=""> label <button type="button">go</button>' },
	{ name: 'non-editable chip', html: '<span contenteditable="false">chip</span> after' },
	{ name: 'empty', html: '' },
	{ name: 'placeholder br', html: '<br>' },
	{ name: 'placeholder br in a mark', html: '<strong><br></strong>' },
	{ name: 'cell', html: 'cell <strong>bold</strong>', leaf: 'td' },
	{ name: 'list item', html: '<em>a</em> b', leaf: 'li' },
	{ name: 'image link', html: '<a href="x"><img src="i.png" alt=""></a>' },
	{ name: 'link in a style span', html: '<span style="color: red;"><a href="#">in</a></span>' },
	{ name: 'style with quotes and urls', html: '<span style="font-family: &quot;Open Sans&quot;, sans-serif; background-image: url(a;b.png)">x</span>' },
	{ name: 'mark with attributes', html: '<strong title="t" data-x="1">abc</strong>' },
	{ name: 'deep nesting', html: '<span style="color: red;"><strong><em><u><s><sub>x</sub></s></u></em></strong></span>' },
];

function corpus(): Array<{ name: string; leaf: Element }> {
	const out: Array<{ name: string; leaf: Element }> = [];
	const add = (name: string, html: string): void => {
		const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
		doc.body.querySelectorAll('*').forEach((el, i) => {
			if (roleOf(el) === 'leaf') out.push({ name: `${name} #${i} <${el.localName}>`, leaf: el });
		});
	};
	const root = resolve(__dirname, '../..');
	for (const f of ['demo/index.html', 'test/fixtures/word-mac-lists.html', 'e2e/harness.html']) {
		add(f, readFileSync(resolve(root, f), 'utf8'));
	}
	const htmls: string[] = [];
	const visit = (v: unknown): void => {
		if (Array.isArray(v)) v.forEach(visit);
		else if (v && typeof v === 'object')
			for (const [k, x] of Object.entries(v)) {
				if (k === 'html' && typeof x === 'string') htmls.push(x);
				else visit(x);
			}
	};
	visit(JSON.parse(readFileSync(resolve(root, 'demo/blocks.json'), 'utf8')));
	visit(DEFAULT_BLOCKS);
	htmls.forEach((h, i) => add(`block html ${i}`, h));
	return out;
}

describe('adjacent identical marks (owner decision 3)', () => {
	// Only edited leaves are rendered: there they merge, as N4 merges them
	for (const [html, want] of [
		['<strong>a</strong><strong>b</strong>', '<strong>ab</strong>'],
		['<em>a</em><em>b</em> c', '<em>ab</em> c'],
		['<b>a</b><strong>b</strong>', '<b>a</b><strong>b</strong>'],
		['<span style="color: red;">a</span><span style="color:red">b</span>', '<span style="color: red;">ab</span>'],
		['<span class="x">a</span><span class="x">b</span>', '<span class="x">a</span><span class="x">b</span>'],
		['<a href="#">a</a><a href="#">b</a>', '<a href="#">a</a><a href="#">b</a>'],
	] as const) {
		it(html, () => {
			expect(htmlOf(render(toRuns(leafOf(html)), document))).toBe(want);
		});
	}
});

describe('toRuns / render round trip', () => {
	for (const row of ROUND_TRIP) {
		it(row.name, () => {
			const leaf = leafOf(row.html, row.leaf);
			const before = leaf.innerHTML;
			expect(htmlOf(render(toRuns(leaf), document))).toBe(before);
			// renderInto of unchanged runs does not touch the DOM at all.
			const obs = new MutationObserver(() => {});
			obs.observe(leaf, { subtree: true, childList: true, attributes: true, characterData: true });
			renderInto(leaf, toRuns(leaf));
			expect(obs.takeRecords()).toEqual([]);
			obs.disconnect();
			expect(leaf.innerHTML).toBe(before);
		});
	}

	it('every leaf in the fixture corpus re-renders byte-identically', () => {
		const leaves = corpus();
		expect(leaves.length).toBeGreaterThan(30);
		for (const { name, leaf } of leaves) {
			const before = leaf.innerHTML;
			expect(htmlOf(render(toRuns(leaf), leaf.ownerDocument)), name).toBe(before);
			renderInto(leaf, toRuns(leaf));
			expect(leaf.innerHTML, name).toBe(before);
		}
	});
});

describe('offsets', () => {
	const rows: Array<[string, number]> = [
		['abc', 3],
		['a<br>b', 3],
		['<br>', 0],
		['<strong><br></strong>', 0],
		['', 0],
		['x<br><br>', 3],
		['a<img src="x.png">b', 3],
		['<!--c-->ab', 2],
		['<i class="fa fa-star"></i> x', 3],
		['<strong>ab</strong><em>cd</em>', 4],
		['a&nbsp;b', 3],
		['😀', 2],
	];
	for (const [html, len] of rows) it(`${JSON.stringify(html)} has ${len} units`, () => expect(runsLength(toRuns(leafOf(html)))).toBe(len));
});

/* ------------------------------------------------------------ operations */

const LINK = 'see <a href="#l">this link</a> end';
const STRONG_A = '<strong>see <a href="#l">this link</a></strong> end';
const A_STRONG = '<a href="#l">see <strong>this</strong> link</a>';

const ROWS: Row[] = [
	// addMark
	{ name: 'bold a word', html: 'alpha beta gamma', op: bold, from: 6, to: 10, expect: 'alpha <strong>beta</strong> gamma' },
	{ name: 'bold everything', html: 'alpha beta gamma', op: bold, from: 0, to: 16, expect: '<strong>alpha beta gamma</strong>' },
	{ name: 'bold over bold is a no-op', html: '<strong>alpha</strong> beta', op: bold, from: 0, to: 5, expect: '<strong>alpha</strong> beta' },
	{ name: 'bold over <b> is a no-op', html: '<b>alpha</b> beta', op: bold, from: 1, to: 3, expect: '<b>alpha</b> beta' },
	{ name: 'bold joins neighbouring bold', html: '<strong>ab</strong>cd<strong>ef</strong>', op: bold, from: 2, to: 4, expect: '<strong>abcdef</strong>' },
	{ name: 'bold extends bold', html: '<strong>abc</strong>def', op: bold, from: 1, to: 5, expect: '<strong>abcde</strong>f' },
	{ name: 'italic inside bold', html: '<strong>bold text</strong>', op: italic, from: 5, to: 9, expect: '<strong>bold <em>text</em></strong>' },
	{ name: 'bold inside italic', html: '<em>italic</em>', op: bold, from: 2, to: 4, expect: '<em>it<strong>al</strong>ic</em>' },
	{ name: 'bold over a whole em: canonical order', html: '<em>x</em>', op: bold, from: 0, to: 1, expect: '<strong><em>x</em></strong>' },
	// Owner decision: fewer elements over strict canonical order
	{ name: 'italic across a bold edge: one em around the strong', html: 'ab<strong>cd</strong>ef', op: italic, from: 1, to: 5, expect: 'a<em>b<strong>cd</strong>e</em>f' },
	{ name: 'bold across an em: one strong', html: 'ab<em>cd</em>ef', op: bold, from: 0, to: 6, expect: '<strong>ab<em>cd</em>ef</strong>' },
	{ name: 'italic over part of a bold run stays inside it', html: '<strong>abcd</strong>', op: italic, from: 1, to: 3, expect: '<strong>a<em>bc</em>d</strong>' },
	{ name: 'bold over text and a whole code element: one strong', html: 'a <code>b</code> c', op: bold, from: 0, to: 5, expect: '<strong>a <code>b</code> c</strong>' },
	{ name: 'bold over a link partly covered: inside the link, link not split', html: LINK, op: bold, from: 6, to: 17, expect: 'see <a href="#l">th<strong>is link</strong></a><strong> end</strong>' },
	{ name: 'italic over two adjacent strongs merges them', html: '<strong>a</strong><strong>b</strong>', op: italic, from: 0, to: 2, expect: '<strong><em>ab</em></strong>' },
	{ name: 'bold into a link: marks go inside, one link', html: LINK, op: bold, from: 2, to: 7, expect: 'se<strong>e </strong><a href="#l"><strong>thi</strong>s link</a> end' },
	{ name: 'bold over a link and the text around it: one strong', html: LINK, op: bold, from: 0, to: 17, expect: '<strong>see <a href="#l">this link</a> end</strong>' },
	{ name: 'bold over exactly a whole link: inside it', html: LINK, op: bold, from: 4, to: 13, expect: 'see <a href="#l"><strong>this link</strong></a> end' },
	{ name: 'bold inside a link keeps its attributes', html: '<a href="/x" class="btn" target="_blank">click here</a>', op: bold, from: 0, to: 5, expect: '<a href="/x" class="btn" target="_blank"><strong>click</strong> here</a>' },
	{ name: 'italic inside a mark keeps its attributes', html: '<strong title="t" data-x="1">abc</strong>', op: italic, from: 1, to: 2, expect: '<strong title="t" data-x="1">a<em>b</em>c</strong>' },
	{ name: 'underline', html: 'abc', op: { add: { type: 'underline' } }, from: 0, to: 1, expect: '<span style="text-decoration-line: underline;">a</span>bc' },
	{ name: 'underline over <u> is a no-op', html: '<u>abc</u>', op: { add: { type: 'underline' } }, from: 0, to: 3, expect: '<u>abc</u>' },
	{ name: 'strike', html: 'abc', op: { add: { type: 'strike' } }, from: 1, to: 3, expect: 'a<s>bc</s>' },
	{ name: 'sub replaces sup', html: 'x<sup>2</sup>', op: { add: { type: 'sub' } }, from: 1, to: 2, expect: 'x<sub>2</sub>' },
	{ name: 'sup replaces sub on part', html: 'H<sub>20</sub>', op: { add: { type: 'sup' } }, from: 2, to: 3, expect: 'H<sub>2</sub><sup>0</sup>' },
	{ name: 'sub sits innermost', html: '<strong>x2</strong>', op: { add: { type: 'sub' } }, from: 1, to: 2, expect: '<strong>x<sub>2</sub></strong>' },
	{ name: 'bold wraps an icon', html: '<i class="fa fa-star"></i> star', op: bold, from: 0, to: 6, expect: '<strong><i class="fa fa-star"></i> star</strong>' },
	{ name: 'italic wraps an image', html: 'a<img src="x.png">b', op: italic, from: 0, to: 3, expect: '<em>a<img src="x.png">b</em>' },
	{ name: 'bold across a line break', html: 'one<br>two', op: bold, from: 0, to: 7, expect: '<strong>one<br>two</strong>' },
	{ name: 'bold keeps nbsp', html: 'a&nbsp;b c', op: bold, from: 0, to: 3, expect: '<strong>a&nbsp;b</strong> c' },
	{ name: 'bold keeps entities', html: '&lt;tag&gt; &amp; x', op: bold, from: 0, to: 5, expect: '<strong>&lt;tag&gt;</strong> &amp; x' },
	{ name: 'bold over an empty mark removes it', html: 'a<strong></strong>b', op: bold, from: 0, to: 2, expect: '<strong>ab</strong>' },
	{ name: 'bold over an empty anchor removes it', html: 'a<a href="#"></a>b', op: bold, from: 0, to: 2, expect: '<strong>ab</strong>' },
	{ name: 'empty mark at the range edge goes', html: '<em></em>ab', op: bold, from: 0, to: 2, expect: '<strong>ab</strong>' },
	{ name: 'empty classed anchor is kept (an atom)', html: 'a<a class="anchor" href="#x"></a>b', op: bold, from: 0, to: 3, expect: '<strong>a<a class="anchor" href="#x"></a>b</strong>' },
	{ name: 'empty anchor with an id is kept', html: 'a<a id="top"></a>b', op: bold, from: 0, to: 2, expect: '<strong>a<a id="top"></a>b</strong>' },
	{ name: 'empty mark outside the range stays', html: '<strong></strong>ab', op: italic, from: 1, to: 2, expect: '<strong></strong>a<em>b</em>' },
	{ name: 'RTL: bold a word', html: 'שלום עולם טוב', op: bold, from: 5, to: 9, expect: 'שלום <strong>עולם</strong> טוב', leaf: 'p', attrs: { dir: 'rtl' } },
	{ name: 'bold in a cell', html: 'cell text', op: bold, from: 0, to: 4, expect: '<strong>cell</strong> text', leaf: 'td' },
	{ name: 'collapsed range does nothing', html: 'abc', op: bold, from: 1, to: 1, expect: 'abc' },

	// removeMark
	{ name: 'R5-3: bold off on the end of a link in strong', html: STRONG_A, op: unbold, from: 9, to: 13, expect: '<strong>see </strong><a href="#l"><strong>this </strong>link</a> end' },
	{ name: 'R5-3: bold off in the middle of a link in strong', html: STRONG_A, op: unbold, from: 6, to: 10, expect: '<strong>see </strong><a href="#l"><strong>th</strong>is l<strong>ink</strong></a> end' },
	{ name: 'bold off on the whole link in strong', html: STRONG_A, op: unbold, from: 4, to: 13, expect: '<strong>see </strong><a href="#l">this link</a> end' },
	{ name: 'bold off before the link in strong', html: STRONG_A, op: unbold, from: 0, to: 4, expect: 'see <strong><a href="#l">this link</a></strong> end' },
	{ name: 'bold off everything', html: STRONG_A, op: unbold, from: 0, to: 17, expect: 'see <a href="#l">this link</a> end' },
	{ name: 'bold off strong inside a link', html: A_STRONG, op: unbold, from: 4, to: 8, expect: '<a href="#l">see this link</a>' },
	{ name: 'bold off part of strong inside a link', html: A_STRONG, op: unbold, from: 5, to: 7, expect: '<a href="#l">see <strong>t</strong>hi<strong>s</strong> link</a>' },
	{ name: 'bold off <b>', html: '<b>bold</b> and <i>italic</i>', op: unbold, from: 0, to: 4, expect: 'bold and <i>italic</i>' },
	{ name: 'bold off the middle of <b>', html: '<b>bold</b> and <i>italic</i>', op: unbold, from: 1, to: 3, expect: '<b>b</b>ol<b>d</b> and <i>italic</i>' },
	{ name: 'bold off keeps the mark attributes on both halves', html: '<strong title="t" data-x="1">abc</strong>', op: unbold, from: 1, to: 2, expect: '<strong title="t" data-x="1">a</strong>b<strong title="t" data-x="1">c</strong>' },
	{ name: 'bold over font-weight bold is a no-op', html: '<span style="font-weight: bold;">ab</span>', op: bold, from: 0, to: 2, expect: '<span style="font-weight: bold;">ab</span>' },
	{ name: 'bold off takes font-weight: 700 off a style span', html: '<span style="color: red; font-weight: 700;">ab</span>', op: unbold, from: 0, to: 2, expect: '<span style="color: red;">ab</span>' },
	{ name: 'bold off drops a span that only had font-weight', html: 'a<span style="font-weight: bold;">b</span>c', op: unbold, from: 0, to: 3, expect: 'abc' },
	{ name: 'bold off leaves font-weight: 400', html: '<span style="font-weight: 400;">ab</span>', op: unbold, from: 0, to: 2, expect: '<span style="font-weight: 400;">ab</span>' },
	{ name: 'italic off nested in bold', html: '<strong><em>both</em></strong>', op: { remove: 'italic' }, from: 0, to: 4, expect: '<strong>both</strong>' },
	{ name: 'bold off inside em', html: '<em>a<strong>b</strong>c</em>', op: unbold, from: 0, to: 3, expect: '<em>abc</em>' },
	{ name: 'bold off splits strong around code (code hoisted)', html: 'x<strong>a<code>bc</code>d</strong>', op: unbold, from: 2, to: 3, expect: 'x<strong>a</strong><code>b<strong>c</strong></code><strong>d</strong>' },
	{ name: 'bold off around a classed span keeps it whole', html: '<strong>a<span class="badge">bc</span></strong>', op: unbold, from: 0, to: 2, expect: 'a<span class="badge">b<strong>c</strong></span>' },
	{ name: 'underline off <u> part', html: '<u>abc</u>', op: { remove: 'underline' }, from: 1, to: 2, expect: '<u>a</u>b<u>c</u>' },
	{ name: 'underline off a span keeps line-through', html: '<span style="text-decoration: underline line-through;">x</span>', op: { remove: 'underline' }, from: 0, to: 1, expect: '<span style="text-decoration: line-through;">x</span>' },
	{ name: 'underline off a span with colour keeps the colour', html: '<span style="color: red; text-decoration-line: underline;">x</span>', op: { remove: 'underline' }, from: 0, to: 1, expect: '<span style="color: red;">x</span>' },
	{ name: 'strike off <strike> and <del>', html: '<strike>a</strike><del>b</del>', op: { remove: 'strike' }, from: 0, to: 2, expect: 'ab' },
	{ name: 'remove a style property', html: '<span style="color: red; font-size: 2em;">abc</span>', op: { remove: { style: 'color' } }, from: 0, to: 3, expect: '<span style="font-size: 2em;">abc</span>' },
	{ name: 'remove the last style property drops the span', html: 'a<span style="color: red;">b</span>c', op: { remove: { style: 'color' } }, from: 0, to: 3, expect: 'abc' },
	{ name: 'remove a mark that is not there is a no-op', html: '<em>abc</em>', op: unbold, from: 0, to: 3, expect: '<em>abc</em>' },
	{ name: 'RTL: bold off part of a word', html: 'שלום <strong>עולם</strong>', op: unbold, from: 5, to: 7, expect: 'שלום עו<strong>לם</strong>', leaf: 'p', attrs: { dir: 'rtl' } },
	{ name: 'RTL: bold off inside an rtl link', html: '<strong>א <a href="#" dir="rtl">בגד הו</a></strong>', op: unbold, from: 4, to: 7, expect: '<strong>א </strong><a href="#" dir="rtl"><strong>בג</strong>ד ה<strong>ו</strong></a>' },

	// setStyle
	{ name: 'colour a letter', html: 'abc', op: { style: ['color', 'red'] }, from: 1, to: 2, expect: 'a<span style="color: red;">b</span>c' },
	{ name: 'recolour a whole span', html: '<span style="color: red;">abc</span>', op: { style: ['color', 'blue'] }, from: 0, to: 3, expect: '<span style="color: blue;">abc</span>' },
	{ name: 'recolour part of a span', html: '<span style="color: red;">abc</span>', op: { style: ['color', 'blue'] }, from: 1, to: 2, expect: '<span style="color: red;">a</span><span style="color: blue;">b</span><span style="color: red;">c</span>' },
	{ name: 'second property joins a span covering the range', html: '<span style="color: red;">abc</span>', op: { style: ['font-size', '2em'] }, from: 0, to: 3, expect: '<span style="color: red; font-size: 2em;">abc</span>' },
	{ name: 'second property on part nests', html: '<span style="color: red;">abc</span>', op: { style: ['font-size', '2em'] }, from: 1, to: 2, expect: '<span style="color: red;">a<span style="font-size: 2em;">b</span>c</span>' },
	{ name: 'style null removes the property', html: '<span style="color: red; font-size: 2em;">abc</span>', op: { style: ['color', null] }, from: 0, to: 3, expect: '<span style="font-size: 2em;">abc</span>' },
	{ name: 'style span sits outside strong', html: '<strong>ab</strong>', op: { style: ['color', 'red'] }, from: 0, to: 2, expect: '<span style="color: red;"><strong>ab</strong></span>' },
	{ name: 'style inside a link', html: '<a href="#">ab</a>', op: { style: ['color', 'red'] }, from: 0, to: 2, expect: '<a href="#"><span style="color: red;">ab</span></a>' },
	{ name: 'classed author span is opaque: colour nests inside', html: '<span class="badge" style="color: red;">label</span>', op: { style: ['color', 'blue'] }, from: 0, to: 5, expect: '<span class="badge" style="color: red;"><span style="color: blue;">label</span></span>' },
	{ name: 'style via addMark', html: 'abc', op: { add: { type: 'style', prop: 'background-color', value: 'yellow' } }, from: 0, to: 3, expect: '<span style="background-color: yellow;">abc</span>' },
	{ name: 'style on a mark with its own style', html: '<strong style="color: red;">ab</strong>', op: { style: ['color', null] }, from: 0, to: 2, expect: '<strong>ab</strong>' },

	// clearMarks
	{ name: 'clear keeps links and code', html: '<strong>a<em>b</em></strong> <a href="#">c<strong>d</strong></a> <code>e</code>', op: { clear: true }, from: 0, to: 7, expect: 'ab <a href="#">cd</a> <code>e</code>' },
	{ name: 'clear part of strong around a link', html: STRONG_A, op: { clear: true }, from: 6, to: 10, expect: '<strong>see </strong><a href="#l"><strong>th</strong>is l<strong>ink</strong></a> end' },
	{ name: 'clear style spans, keep classed spans', html: '<span style="color: red;">a</span><span class="x">b</span>', op: { clear: true }, from: 0, to: 2, expect: 'a<span class="x">b</span>' },
	{ name: 'clear legacy tags', html: '<b><i><u>abc</u></i></b>', op: { clear: true }, from: 1, to: 2, expect: '<b><i><u>a</u></i></b>b<b><i><u>c</u></i></b>' },
	{ name: 'clear over an empty anchor removes it', html: 'a<a href="#"></a>b', op: { clear: true }, from: 0, to: 2, expect: 'ab' },
];

describe('mark operations', () => {
	for (const row of ROWS) {
		it(row.name, () => {
			const leaf = leafOf(row.html, row.leaf, row.attrs);
			const runs = apply(toRuns(leaf), row.op, row.from, row.to);
			expect(htmlOf(render(runs, document)), 'render').toBe(row.expect);
			renderInto(leaf, runs);
			expect(leaf.innerHTML, 'renderInto').toBe(row.expect);
			// The result re-reads and re-renders byte-identically.
			expect(htmlOf(render(toRuns(leaf), document))).toBe(row.expect);
			// No empty, unnamed anchors or empty marks were produced.
			const created = row.expect.replace(/<(a|strong|em|s|sub|sup|span)( [^>]*)?><\/\1>/g, m => (/ (class|id)=/.test(m) || row.html.includes(m) ? '' : m));
			expect(created).not.toMatch(/<(a|strong|em|s|sub|sup|span)( [^>]*)?><\/\1>/);
			// Applying the same operation again changes nothing.
			if (!('clear' in row.op) && !('remove' in row.op)) {
				editLeaf(leaf, r => apply(r, row.op, row.from, row.to));
				expect(leaf.innerHTML, 'idempotent').toBe(row.expect);
			}
		});
	}
});

/* ------------------------------------------------------------ marksAt */

const name = (m: Mark): string => (m.type === 'style' ? `${m.prop}=${m.value}` : m.type);

describe('marksAt / marksIn', () => {
	const rows: Array<{ html: string; at: number; side?: -1 | 1; expect: string[]; to?: number }> = [
		{ html: '<strong>bold</strong>word', at: 4, expect: ['bold'] },
		{ html: '<strong>bold</strong>word', at: 4, side: 1, expect: [] },
		{ html: '<strong>bold</strong>word', at: 0, side: -1, expect: ['bold'] },
		{ html: '<strong>bold</strong>word', at: 8, side: 1, expect: [] },
		{ html: '<strong>a<em>b</em></strong>', at: 2, expect: ['bold', 'italic'] },
		{ html: '<b>x</b><i>y</i>', at: 1, side: 1, expect: ['italic'] },
		{ html: '<span style="color: red;"><span style="color: blue;">x</span></span>', at: 1, expect: ['color=blue'] },
		{ html: '<span style="text-decoration: underline line-through;">x</span>', at: 1, expect: ['underline', 'strike'] },
		{ html: '<span style="font-family: Georgia; font-size: 2em; text-transform: uppercase">x</span>', at: 1, expect: ['font-family=Georgia', 'font-size=2em', 'text-transform=uppercase'] },
		{ html: '<a href="#">link</a>', at: 2, expect: [] },
		{ html: '<strong><a href="#">link</a></strong>', at: 2, expect: ['bold'] },
		{ html: '<span class="x" style="color: red;">opaque</span>', at: 2, expect: [] },
		{ html: '<strong><br></strong>', at: 0, expect: ['bold'] },
		{ html: '<sub>2</sub>', at: 1, expect: ['sub'] },
		// Owner decision: font-weight bold / 700+ in a style span reads as bold
		{ html: '<span style="font-weight: bold;">x</span>', at: 1, expect: ['bold'] },
		{ html: '<span style="font-weight: 700;">x</span>', at: 1, expect: ['bold'] },
		{ html: '<span style="font-weight: 900; color: red;">x</span>', at: 1, expect: ['bold', 'color=red'] },
		{ html: '<span style="font-weight: 600;">x</span>', at: 1, expect: [] },
		{ html: '<span style="font-weight: normal;">x</span>', at: 1, expect: [] },
		{ html: '<span class="x" style="font-weight: bold;">x</span>', at: 1, expect: [] },
		{ html: 'שלום <strong>עולם</strong>', at: 7, expect: ['bold'] },
		// marksIn
		{ html: '<strong>ab</strong>c', at: 0, to: 3, expect: [] },
		{ html: '<strong>ab</strong>c', at: 0, to: 2, expect: ['bold'] },
		{ html: '<strong>a<em>b</em>c</strong>', at: 1, to: 2, expect: ['bold', 'italic'] },
		{ html: '<strong>a<img src="x.png">b</strong>', at: 0, to: 3, expect: ['bold'] },
	];
	for (const r of rows) {
		const label = `${r.html} ${r.to === undefined ? `@${r.at}${r.side === 1 ? '+' : ''}` : `[${r.at},${r.to})`}`;
		it(label, () => {
			const runs = toRuns(leafOf(r.html));
			const got = r.to === undefined ? marksAt(runs, r.at, r.side) : marksIn(runs, r.at, r.to);
			expect(got.map(name)).toEqual(r.expect);
		});
	}
});

/* ------------------------------------------------------------ mixed holders */

describe('mixed holders (schema mixed-holder rule)', () => {
	const holder = (html: string, tag: string): Element => {
		const root = document.createElement('div');
		root.setAttribute('data-bf-content', '');
		root.innerHTML = html;
		return tag === ':root' ? root : root.querySelector(tag)!;
	};
	const rows: Array<{ name: string; html: string; at: string; len: number; op?: Op; from?: number; to?: number; expect?: string }> = [
		{ name: 'li: bare text then a nested list', html: '<ul><li>ab<ul><li>x</li></ul></li></ul>', at: 'li', len: 2 },
		{ name: 'li: text both sides of a nested list', html: '<ul><li>ab<ul><li>x</li></ul>cd</li></ul>', at: 'li', len: 4 },
		{ name: 'whitespace between blocks counts 0', html: '<div class="b">ab <p>x</p> <p>y</p></div>', at: 'div', len: 3 },
		{ name: 'root: legacy bare text and a loose br', html: 'loose<p>a</p><br><p>b</p>', at: ':root', len: 6 },
		{ name: 'placeholder br of a mixed holder counts 0', html: '<ul><li><br><ul><li>x</li></ul></li></ul>', at: 'li', len: 0 },
		{
			name: 'bold over both runs leaves the nested list alone',
			html: '<ul><li>ab<ul><li>x</li></ul>cd</li></ul>',
			at: 'li',
			len: 4,
			op: bold,
			from: 0,
			to: 4,
			expect: '<strong>ab</strong><ul><li>x</li></ul><strong>cd</strong>',
		},
		{ name: 'bold in a mixed cell', html: '<table><tbody><tr><td>ab<p>x</p></td></tr></tbody></table>', at: 'td', len: 2, op: bold, from: 0, to: 2, expect: '<strong>ab</strong><p>x</p>' },
	];
	for (const r of rows) {
		it(r.name, () => {
			const el = holder(r.html, r.at);
			const before = el.innerHTML;
			expect(runsLength(toRuns(el))).toBe(r.len);
			expect(htmlOf(render(toRuns(el), document))).toBe(before);
			if (r.op) {
				const block = el.querySelector('ul, p');
				editLeaf(el, (runs) => apply(runs, r.op!, r.from!, r.to!));
				expect(el.innerHTML).toBe(r.expect);
				expect(el.querySelector('ul, p')).toBe(block);
			}
		});
	}
});

/* ------------------------------------------------------------ identity */

describe('renderInto reuses nodes', () => {
	it('keeps untouched text nodes and elements', () => {
		const leaf = leafOf('alpha <strong>beta</strong> gamma');
		const [t1, strong] = [leaf.childNodes[0], leaf.childNodes[1]];
		const inner = strong.firstChild;
		editLeaf(leaf, r => addMark(r, 11, 16, { type: 'italic' }));
		expect(leaf.innerHTML).toBe('alpha <strong>beta</strong> <em>gamma</em>');
		expect(leaf.childNodes[0]).toBe(t1);
		expect(leaf.childNodes[1]).toBe(strong);
		expect(strong.firstChild).toBe(inner);
	});

	it('keeps the text node before a change (the caret survives)', () => {
		const leaf = leafOf('abc def');
		const text = leaf.firstChild as Text;
		editLeaf(leaf, r => addMark(r, 4, 7, { type: 'bold' }));
		expect(leaf.innerHTML).toBe('abc <strong>def</strong>');
		expect(leaf.firstChild).toBe(text);
	});

	it('keeps the link element when bold is taken off inside it', () => {
		const leaf = leafOf(STRONG_A);
		const a = leaf.querySelector('a')!;
		a.addEventListener('click', () => {});
		editLeaf(leaf, r => removeMark(r, 9, 13, 'bold'));
		expect(leaf.innerHTML).toBe('<strong>see </strong><a href="#l"><strong>this </strong>link</a> end');
		expect(leaf.querySelector('a')).toBe(a);
	});

	it('keeps atoms', () => {
		const leaf = leafOf('a<img src="x.png">b');
		const img = leaf.querySelector('img');
		editLeaf(leaf, r => addMark(r, 0, 3, { type: 'bold' }));
		expect(leaf.querySelector('img')).toBe(img);
	});

	it('only replaces the changed children', () => {
		const leaf = leafOf('<em>one</em> two <code>three</code>');
		const obs = new MutationObserver(() => {});
		obs.observe(leaf, { childList: true, subtree: true });
		editLeaf(leaf, r => addMark(r, 4, 7, { type: 'bold' }));
		const recs = obs.takeRecords();
		obs.disconnect();
		expect(leaf.innerHTML).toBe('<em>one</em> <strong>two</strong> <code>three</code>');
		const touched = recs.flatMap(m => [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)]);
		expect(touched.some(n => n.nodeName === 'EM' || n.nodeName === 'CODE')).toBe(false);
	});

	it('does not mutate the input runs', () => {
		const runs = toRuns(leafOf(STRONG_A));
		const snapshot = runs.map(r => [r.text, r.stack.map(s => s.tag).join('>')]);
		removeMark(runs, 6, 10, 'bold');
		addMark(runs, 0, 3, { type: 'italic' });
		expect(runs.map(r => [r.text, r.stack.map(s => s.tag).join('>')])).toEqual(snapshot);
	});
});

/* ------------------------------------------------------------ properties */

describe('random operations over the corpus', () => {
	// Small deterministic PRNG so failures reproduce.
	let seed = Number(process.env.RUNS_SEED ?? 12345);
	const rnd = (n: number): number => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % n;
	};
	const OPS: Op[] = [
		bold,
		italic,
		unbold,
		{ remove: 'italic' },
		{ add: { type: 'underline' } },
		{ add: { type: 'sup' } },
		{ style: ['color', 'red'] },
		{ style: ['color', null] },
		{ clear: true },
	];
	const opaqueCount = (el: Element): number =>
		Array.from(el.querySelectorAll('*')).filter(e => roleOf(e) === 'opaque' && e.childNodes.length).length;

	// Empty marks, anchors and plain spans (an edit never creates one).
	const empties = (el: Element): number =>
		Array.from(el.querySelectorAll('a, strong, b, em, i, u, s, sub, sup, span')).filter(
			e => !e.childNodes.length && !e.hasAttribute('class') && !e.hasAttribute('id'),
		).length;

	it('keep text, keep every opaque element whole, and re-render stably', () => {
		const extra = [STRONG_A, A_STRONG, LINK, ...ROUND_TRIP.map(r => r.html), ...ROWS.map(r => r.html)];
		const leaves = [...corpus(), ...extra.map((h, i) => ({ name: `row ${i}`, leaf: leafOf(h) }))].filter(
			l => (l.leaf.textContent ?? '').trim().length > 1,
		);
		let checked = 0;
		for (const { name: leafName, leaf } of leaves) {
			for (let k = 0; k < 8; k++) {
				const len = runsLength(toRuns(leaf));
				const a = rnd(len + 1);
				const b = rnd(len + 1);
				const [from, to] = a <= b ? [a, b] : [b, a];
				const op = OPS[rnd(OPS.length)];
				const text = leaf.textContent;
				const opaque = opaqueCount(leaf);
				const emptyBefore = empties(leaf);
				const label = `${leafName} ${JSON.stringify(op)} [${from},${to}) on ${leaf.innerHTML}`;
				const runs = apply(toRuns(leaf), op, from, to);
				renderInto(leaf, runs);
				expect(leaf.textContent, label).toBe(text);
				expect(opaqueCount(leaf), label).toBe(opaque);
				expect(runsLength(toRuns(leaf)), label).toBe(len);
				expect(htmlOf(render(toRuns(leaf), document)), label).toBe(leaf.innerHTML);
				expect(empties(leaf), label).toBeLessThanOrEqual(emptyBefore);
				const after = marksIn(toRuns(leaf), from, to).map(name);
				if (from < to) {
					if ('add' in op) expect(after, label).toContain(name(op.add));
					if ('remove' in op && typeof op.remove === 'string') expect(after, label).not.toContain(op.remove);
					if ('clear' in op) expect(after, label).toEqual([]);
					if ('style' in op) {
						const colour = after.filter(m => m.startsWith('color='));
						expect(colour, label).toEqual(op.style[1] === null ? [] : [`color=${op.style[1]}`]);
					}
				}
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(100);
	});
});
