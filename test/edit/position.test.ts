/**
 * position.ts (CORE-PLAN 2.4). Rows carry the selection inline in the HTML:
 * `|` a caret, `[` the anchor and `]` the focus (`]…[` is backwards), the same
 * convention as P0's test/edit/markers.ts, so the rows can move into its
 * table format. A marker alone between nodes is a point (parent, index); a
 * marker in text is a point in that text node.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
	comparePos,
	domFromPos,
	elementAt,
	firstCaretIn,
	isBackward,
	isCollapsed,
	isNodeSel,
	lastCaretIn,
	pathOf,
	type Pos,
	positionsIn,
	posFromDom,
	readSel,
	resolveCaret,
	resolveSel,
	samePos,
	selRange,
	type DomPoint,
	writeSel,
} from '../../src/edit/position';

/* ---------------------------------------------------------------- */
/* Markers                                                           */
/* ---------------------------------------------------------------- */

const CARET = '';
const ANCHOR = '';
const FOCUS = '';

function toSentinels(html: string): string {
	let out = '';
	let inTag = false;
	for (const c of html) {
		if (inTag) {
			out += c;
			if (c === '>') inTag = false;
		} else if (c === '<') {
			inTag = true;
			out += c;
		} else out += c === '|' ? CARET : c === '[' ? ANCHOR : c === ']' ? FOCUS : c;
	}
	return out;
}

/** A column root holding the marked HTML, attached to the document, and its marked points. */
function col(marked: string, id = 'c1'): { root: HTMLElement; caret?: DomPoint; anchor?: DomPoint; focus?: DomPoint } {
	const root = document.createElement('div');
	root.setAttribute('data-bf-content', id);
	root.setAttribute('contenteditable', 'true');
	root.innerHTML = toSentinels(marked);
	document.body.append(root);
	const found: Record<string, DomPoint> = {};
	const texts: Text[] = [];
	const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (/[-]/.test(n.data)) texts.push(n);
	for (const t of texts) {
		let clean = '';
		const here: Array<[string, number]> = [];
		for (const c of t.data) {
			if (c === CARET || c === ANCHOR || c === FOCUS) here.push([c, clean.length]);
			else clean += c;
		}
		if (!clean) {
			const parent = t.parentNode!;
			const i = Array.prototype.indexOf.call(parent.childNodes, t);
			t.remove();
			for (const [c] of here) found[c] = { node: parent, offset: i };
		} else {
			t.data = clean;
			for (const [c, off] of here) found[c] = { node: t, offset: off };
		}
	}
	return { root, caret: found[CARET], anchor: found[ANCHOR], focus: found[FOCUS] };
}

/** The root's HTML with markers at one point (|) or two ([ and ]). */
function print(root: Element, a: DomPoint, f?: DomPoint): string {
	const path = (n: Node) => {
		const p: number[] = [];
		for (let x: Node = n; x !== root; x = x.parentNode!) p.unshift(Array.prototype.indexOf.call(x.parentNode!.childNodes, x));
		return p;
	};
	const copy = root.cloneNode(true) as Element;
	const at = (p: number[]) => p.reduce<Node>((n, i) => n.childNodes[i], copy);
	const same = !f || (f.node === a.node && f.offset === a.offset);
	const pts = same ? [{ pt: a, m: '|' }] : [{ pt: a, m: '[' }, { pt: f!, m: ']' }];
	const targets = pts.map(({ pt, m }) => {
		const node = at(path(pt.node));
		return { node, offset: pt.offset, before: node.nodeType === 3 ? null : (node.childNodes[pt.offset] ?? null), m };
	});
	// Text points from the end, so earlier offsets stay right
	targets.sort((x, y) => (x.node === y.node ? y.offset - x.offset : 0));
	for (const t of targets) {
		if (t.node.nodeType === 3) (t.node as Text).insertData(t.offset, t.m);
		else t.node.insertBefore(document.createTextNode(t.m), t.before);
	}
	return copy.innerHTML;
}

const strip = (marked: string) => marked.replace(/[|[\]]/g, '');

beforeEach(() => {
	document.body.innerHTML = '';
	document.getSelection()?.removeAllRanges();
});

/* ---------------------------------------------------------------- */
/* Fixtures                                                          */
/* ---------------------------------------------------------------- */

const TABLE = '<table><tbody><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></tbody></table>';
const TYPING = '<p data-bf-typing="" data-bf-ui="data-bf-typing"><br></p>';
const EMBED = '<div data-bf-embed="video"><iframe src="about:blank" title="v"></iframe></div>';

/* ---------------------------------------------------------------- */
/* posFromDom / domFromPos rows                                      */
/* ---------------------------------------------------------------- */

interface PosRow {
	name: string;
	/** The fixture with the DOM point marked. */
	html: string;
	pos: Pos;
	/** Where domFromPos(pos) puts the point when the marked one is not the canonical one. */
	canon?: string;
}

const P = (block: number[], offset: number, side?: -1 | 1): Pos => (side ? { block, offset, side } : { block, offset });
const G = (block: number[], offset: number): Pos => ({ block, offset, gap: true });

const posRows: PosRow[] = [
	// Text
	{ name: 'text: start', html: '<p>|alpha</p>', pos: P([0], 0) },
	{ name: 'text: middle', html: '<p>al|pha</p>', pos: P([0], 2) },
	{ name: 'text: end', html: '<p>alpha|</p>', pos: P([0], 5) },
	{ name: 'text: second block', html: '<p>one</p><p>tw|o</p>', pos: P([1], 2) },
	{ name: 'text: heading', html: '<h2>Ti|tle</h2>', pos: P([0], 2) },
	{ name: 'text: pre keeps newlines as units', html: '<pre>line 1\nli|ne 2</pre>', pos: P([0], 9) },
	{ name: 'text: collapsible spaces counted as in the DOM', html: '<p>a  |b</p>', pos: P([0], 3) },
	{ name: 'text: author nbsp', html: '<p>10&nbsp;|km</p>', pos: P([0], 3) },

	// Marks
	{ name: 'mark: end inside strong binds before', html: '<p><strong>bold|</strong>word</p>', pos: P([0], 4, -1) },
	{ name: 'mark: after strong binds after', html: '<p><strong>bold</strong>|word</p>', pos: P([0], 4, 1) },
	{ name: 'mark: before strong binds before', html: '<p>bold|<strong>word</strong></p>', pos: P([0], 4, -1) },
	{ name: 'mark: start inside strong binds after', html: '<p>bold<strong>|word</strong></p>', pos: P([0], 4, 1) },
	{ name: 'mark: inside a mark, mid text', html: '<p>a<strong>bo|ld</strong>b</p>', pos: P([0], 3) },
	{ name: 'mark: leaf start in a mark is side 1', html: '<p><strong>|bold</strong></p>', pos: P([0], 0, 1) },
	{ name: 'mark: leaf start outside a mark goes in', html: '<p>|<strong>bold</strong></p>', pos: P([0], 0, 1), canon: '<p><strong>|bold</strong></p>' },
	{ name: 'mark: leaf end outside a mark goes in', html: '<p><em>it</em>|</p>', pos: P([0], 2, -1), canon: '<p><em>it|</em></p>' },
	{ name: 'mark: between nested closers, inside strong', html: '<p><strong><em>bold</em>|</strong>word</p>', pos: P([0], 4, -1), canon: '<p><strong><em>bold|</em></strong>word</p>' },
	{ name: 'mark: between two marks binds before', html: '<p><b>x</b>|<i>y</i></p>', pos: P([0], 1, -1), canon: '<p><b>x|</b><i>y</i></p>' },
	{ name: 'mark: start of the second of two marks', html: '<p><b>x</b><i>|y</i></p>', pos: P([0], 1, 1) },
	{ name: 'mark: same chain both sides is no boundary', html: '<p><strong>ab|<em></em>cd</strong></p>', pos: P([0], 2) },
	{ name: 'mark: style span', html: '<p><span style="color: red;">red|</span> text</p>', pos: P([0], 3, -1) },

	// Links and opaque spans
	{ name: 'link: inside', html: '<p>see <a href="#l">th|is</a> link</p>', pos: P([0], 6) },
	{ name: 'link: end inside', html: '<p>see <a href="#l">this|</a> link</p>', pos: P([0], 8, -1) },
	{ name: 'link: just after', html: '<p>see <a href="#l">this</a>| link</p>', pos: P([0], 8, 1) },
	{ name: 'link: just before', html: '<p>see |<a href="#l">this</a> link</p>', pos: P([0], 4, -1) },
	{ name: 'link: start inside', html: '<p>see <a href="#l">|this</a> link</p>', pos: P([0], 4, 1) },
	{ name: 'link: in strong, after the link', html: '<p><strong>see <a href="#l">this link</a>|</strong> end</p>', pos: P([0], 13, -1), canon: '<p><strong>see <a href="#l">this link|</a></strong> end</p>' },
	{ name: 'opaque: class span end', html: '<p><span class="badge">label|</span> text</p>', pos: P([0], 5, -1) },
	{ name: 'opaque: code start', html: '<p>run <code>|npm</code></p>', pos: P([0], 4, 1) },

	// Inline atoms
	{ name: 'br: end of line one', html: '<p>line one|<br>line two</p>', pos: P([0], 8) },
	{ name: 'br: start of line two', html: '<p>line one<br>|line two</p>', pos: P([0], 9) },
	{ name: 'br: blank last line', html: '<p>a<br>|<br></p>', pos: P([0], 2) },
	{ name: 'br: after the last br', html: '<p>a<br><br>|</p>', pos: P([0], 3) },
	{ name: 'br: lone trailing br counts', html: '<p>abc<br>|</p>', pos: P([0], 4) },
	{ name: 'img: before', html: '<p>a|<img src="x.png" alt="">b</p>', pos: P([0], 1) },
	{ name: 'img: after', html: '<p>a<img src="x.png" alt="">|b</p>', pos: P([0], 2) },
	{ name: 'img: between two images', html: '<p><img alt="1">|<img alt="2"></p>', pos: P([0], 1) },
	{ name: 'img: leaf end after image', html: '<p>a<img alt="">|</p>', pos: P([0], 2) },
	{ name: 'img: in a link, after', html: '<p>a<a href="#"><img alt=""></a>|b</p>', pos: P([0], 2, 1) },
	{ name: 'img: in a link, before', html: '<p>a<a href="#">|<img alt=""></a>b</p>', pos: P([0], 1, 1) },
	{ name: 'icon: after', html: '<p><i class="fa fa-star"></i>| text</p>', pos: P([0], 1) },
	{ name: 'icon: before', html: '<p>|<i class="fa fa-star"></i> text</p>', pos: P([0], 0) },
	{ name: 'inline non-editable: a point inside is after it', html: '<p>a<span contenteditable="false">x|y</span>b</p>', pos: P([0], 2), canon: '<p>a<span contenteditable="false">xy</span>|b</p>' },

	// Empty blocks
	{ name: 'empty: placeholder br', html: '<p>|<br></p>', pos: P([0], 0) },
	{ name: 'empty: after the placeholder', html: '<p><br>|</p>', pos: P([0], 0), canon: '<p>|<br></p>' },
	{ name: 'empty: no br', html: '<p>|</p>', pos: P([0], 0) },
	{ name: 'empty: placeholder in mark wrappers', html: '<p><strong><em>|<br></em></strong></p>', pos: P([0], 0) },
	{ name: 'empty: outside the wrappers goes in', html: '<p>|<strong><em><br></em></strong></p>', pos: P([0], 0), canon: '<p><strong><em>|<br></em></strong></p>' },
	{ name: 'empty: author p between paragraphs', html: '<p>a</p><p>|</p><p>b</p>', pos: P([1], 0) },
	{ name: 'empty: cell', html: '<table><tbody><tr><td>|</td><td>x</td></tr></tbody></table>', pos: P([0, 0, 0, 0], 0) },

	// Typing lines
	{ name: 'typing line after a table', html: `${TABLE}<p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>`, pos: P([1], 0) },
	{ name: 'typing line between tables', html: `${TABLE}<p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>${TABLE}`, pos: P([1], 0) },

	// Lists
	{ name: 'list: item', html: '<ul><li>one</li><li>tw|o</li></ul>', pos: P([0, 1], 2) },
	{ name: 'list: ordered', html: '<ol><li>|one</li></ol>', pos: P([0, 0], 0) },
	{ name: 'list: nested item', html: '<ul><li>outer<ul><li>inner |one</li><li>inner two</li></ul></li></ul>', pos: P([0, 0, 0, 0], 6) },
	{ name: 'list: bare text before a nested list', html: '<ul><li>out|er<ul><li>inner</li></ul></li></ul>', pos: P([0, 0], 3) },
	{ name: 'list: end of bare text before a nested list', html: '<ul><li>outer|<ul><li>inner</li></ul></li></ul>', pos: P([0, 0], 5) },
	{ name: 'list: item holding paragraphs', html: '<ul><li><p>para</p><p>pa|ra 2</p></li></ul>', pos: P([0, 0, 1], 2) },
	{ name: 'list: definition term', html: '<dl><dt>te|rm</dt><dd>definition</dd></dl>', pos: P([0, 0], 2) },
	{ name: 'list: definition', html: '<dl><dt>term</dt><dd>|definition</dd></dl>', pos: P([0, 1], 0) },

	// Tables
	{ name: 'table: cell', html: '<table><tbody><tr><td>A</td><td>|B</td></tr></tbody></table>', pos: P([0, 0, 0, 1], 0) },
	{ name: 'table: header cell', html: '<table><thead><tr><th>He|ad</th></tr></thead></table>', pos: P([0, 0, 0, 0], 2) },
	{ name: 'table: caption', html: '<table><caption>cap|</caption><tbody><tr><td>A</td></tr></tbody></table>', pos: P([0, 0], 3) },
	{ name: 'table: paragraph in a cell', html: '<table><tbody><tr><td><p>x</p><p>y|</p></td></tr></tbody></table>', pos: P([0, 0, 0, 0, 1], 1) },
	{ name: 'table: second row', html: TABLE.replace('A2', 'A|2'), pos: P([0, 0, 1, 0], 1) },

	// Quotes, divs, figures
	{ name: 'quote: paragraph', html: '<blockquote><p>one</p><p>t|wo</p></blockquote>', pos: P([0, 1], 1) },
	{ name: 'quote: bare text', html: '<blockquote>bare| text</blockquote>', pos: P([0], 4) },
	{ name: 'div: author box with paragraphs', html: '<div class="box"><p>a</p><p>b|</p></div>', pos: P([0, 1], 1) },
	{ name: 'div: bare', html: '<div>te|xt</div>', pos: P([0], 2) },
	{ name: 'figure: caption', html: '<figure><img src="x.png" alt=""><figcaption>c|ap</figcaption></figure>', pos: P([0, 1], 1) },
	{ name: 'root: legacy bare text', html: 'bare| text<p>x</p>', pos: P([], 4) },
	// The mixed-holder rule (schema.ts): container path, offsets over bare inline children only
	{ name: 'mixed: root text after a block continues the count', html: 'ab<p>x</p>c|d', pos: P([], 3) },
	{ name: 'mixed: loose br in the root counts 1', html: 'loose<p>a</p><br>|<p>b</p>', pos: P([], 6), canon: 'loose<p>a</p><br>|<p>b</p>' },
	{ name: 'mixed: li text after a nested list', html: '<ul><li>ab<ul><li>x</li></ul>c|d</li></ul>', pos: P([0, 0], 3) },
	{ name: 'mixed: td text beside a paragraph', html: '<table><tbody><tr><td>te|xt<p>x</p></td></tr></tbody></table>', pos: P([0, 0, 0, 0], 2) },
	{ name: 'mixed: author div, whitespace between blocks skipped', html: '<div class="b"><p>x</p> ab|c <p>y</p></div>', pos: P([0], 3) },
	{ name: 'mixed: mark in a mixed li', html: '<ul><li><b>a|b</b><ul><li>x</li></ul></li></ul>', pos: P([0, 0], 1) },

	// Gaps
	{ name: 'gap: empty column', html: '|', pos: G([], 0) },
	{ name: 'gap: before a leading table', html: `|${TABLE}<p>after</p>`, pos: G([], 0) },
	{ name: 'gap: between two tables', html: `${TABLE}|${TABLE}`, pos: G([], 1) },
	{ name: 'gap: after a final table', html: `<p>a</p>${TABLE}|`, pos: G([], 2) },
	{ name: 'gap: after a final hr', html: '<p>a</p><hr>|', pos: G([], 2) },
	{ name: 'gap: before an hr', html: '<p>a</p>|<hr>', pos: G([], 1) },
	{ name: 'gap: after a final embed', html: `<p>a</p>${EMBED}|`, pos: G([], 2) },
	{ name: 'gap: in a quote', html: '<blockquote><p>a</p>|</blockquote>', pos: G([0], 1) },
	{ name: 'gap: after a nested list', html: '<ul><li>outer<ul><li>in</li></ul>|</li></ul>', pos: G([0, 0], 1) },
	{ name: 'gap: in whitespace between blocks', html: '<p>a</p>\n|\n<p>b</p>', pos: G([], 1), canon: '<p>a</p>\n\n|<p>b</p>' },

	// RTL (offsets are logical)
	{ name: 'rtl: text', html: '<p dir="rtl">שלום| עולם</p>', pos: P([0], 4) },
	{ name: 'rtl: end of a mark', html: '<p dir="rtl">שלום <strong>עולם|</strong></p>', pos: P([0], 9, -1) },
	{ name: 'rtl: after a mark', html: '<p dir="rtl"><strong>שלום</strong>| עולם</p>', pos: P([0], 4, 1) },
	{ name: 'rtl: heading', html: '<h2 dir="rtl">כו|תרת</h2>', pos: P([0], 2) },
	{ name: 'rtl: mixed with latin', html: '<p dir="rtl">abc |שלום</p>', pos: P([0], 4) },
];

describe('posFromDom and domFromPos', () => {
	for (const row of posRows) {
		it(row.name, () => {
			const { root, caret } = col(row.html);
			expect(caret, 'row has a caret').toBeTruthy();
			const pos = posFromDom(root, caret!.node, caret!.offset);
			expect(pos).toEqual(row.pos);
			const back = domFromPos(root, row.pos)!;
			expect(print(root, back)).toBe(row.canon ?? row.html);
			// The canonical point gives the same position again
			expect(posFromDom(root, back.node, back.offset)).toEqual(row.pos);
		});
	}

	it('tells the end of line one from the start of line two', () => {
		const { root } = col('<p>line one<br>line two</p>');
		const p = root.firstElementChild!;
		expect(posFromDom(root, p, 1)).toEqual(P([0], 8));
		expect(posFromDom(root, p, 2)).toEqual(P([0], 9));
		expect(print(root, domFromPos(root, P([0], 8))!)).toBe('<p>line one|<br>line two</p>');
		expect(print(root, domFromPos(root, P([0], 9))!)).toBe('<p>line one<br>|line two</p>');
	});

	it('takes the element point of a mark boundary from the element it is in', () => {
		const { root } = col('<p><strong>bold</strong>word</p>');
		const p = root.firstElementChild!;
		const strong = p.firstElementChild!;
		expect(posFromDom(root, strong, 1)).toEqual(P([0], 4, -1));
		expect(posFromDom(root, p, 1)).toEqual(P([0], 4, 1));
	});

	it('returns null for a node outside the root, and a path that does not fit', () => {
		const { root } = col('<p>a</p>');
		const other = document.createElement('p');
		expect(posFromDom(root, other, 0)).toBeNull();
		expect(domFromPos(root, P([3], 0))).toBeNull();
		expect(domFromPos(root, P([0, 0], 0))).toBeNull();
	});

	it('clamps an offset past the end', () => {
		const { root } = col('<p>abc</p>');
		expect(print(root, domFromPos(root, P([0], 99))!)).toBe('<p>abc|</p>');
	});

	it('puts a point inside a block atom at the gap after it', () => {
		const { root } = col(`<p>a</p>${EMBED}<p>b</p>`);
		const iframe = root.querySelector('iframe')!;
		expect(posFromDom(root, iframe, 0)).toEqual(G([], 2));
		const hrCol = col('<p>a</p><hr>', 'c2').root;
		expect(posFromDom(hrCol, hrCol.querySelector('hr')!, 0)).toEqual(G([], 2));
	});

	it('moves a point in table structure to the nearest cell edge', () => {
		const { root } = col(`<table><caption>cap</caption><tbody><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></tbody></table>`);
		const tbody = root.querySelector('tbody')!;
		const tr = root.querySelector('tr')!;
		const table = root.querySelector('table')!;
		const show = (p: Pos | null) => print(root, domFromPos(root, p!)!);
		// Before a cell: its start; at the row end: the last cell's end
		expect(show(posFromDom(root, tr, 1))).toContain('<td>A1</td><td>|B1</td>');
		expect(show(posFromDom(root, tr, 2))).toContain('<td>B1|</td>');
		// Direction of travel
		expect(show(posFromDom(root, tr, 1, -1))).toContain('<td>A1|</td>');
		expect(show(posFromDom(root, tbody, 1))).toContain('<td>|A2</td>');
		expect(show(posFromDom(root, tbody, 2))).toContain('<td>B2|</td>');
		expect(show(posFromDom(root, table, 0))).toContain('<caption>|cap</caption>');
		expect(show(posFromDom(root, table, 2))).toContain('<td>B2|</td>');
	});

	it('moves a point in a table with no cells beside the table', () => {
		const { root } = col('<p>a</p><table><colgroup><col></colgroup></table><p>b</p>');
		const colgroup = root.querySelector('colgroup')!;
		expect(posFromDom(root, colgroup, 0)).toEqual(G([], 2));
		expect(posFromDom(root, colgroup, 0, -1)).toEqual(G([], 1));
	});

	it('moves a point in a list to the nearest item', () => {
		const { root } = col('<ul><li>one</li><li>two</li></ul>');
		const ul = root.firstElementChild!;
		expect(posFromDom(root, ul, 1)).toEqual(P([0, 1], 0));
		expect(posFromDom(root, ul, 2)).toEqual(P([0, 1], 3));
	});

	it('treats whitespace between inline nodes in bare root text as content', () => {
		const { root } = col('<b>x</b> <i>y</i><p>z</p>');
		const space = root.childNodes[1];
		// After the space, before <i>: a boundary, bound to what is before
		expect(posFromDom(root, space, 1)).toEqual(P([], 2, -1));
		expect(posFromDom(root, space, 0)).toEqual(P([], 1, 1));
	});
});

/* ---------------------------------------------------------------- */
/* Round-trip properties over a corpus                               */
/* ---------------------------------------------------------------- */

const corpus: string[] = [
	...posRows.map((r) => strip(r.html)),
	'<p>alpha beta gamma</p>',
	'<p>first line<br>second line</p>',
	'<p class="lead" id="x" style="color: red;" lang="fr">texte <em>ici</em></p>',
	'<p dir="rtl">שלום עולם טוב</p>',
	'<p>a</p><p></p><p>b</p>',
	'<h2>Heading</h2><h2 dir="rtl">כותרת</h2>',
	'<pre>line 1\nline 2</pre>',
	'<ul><li>one</li><li>two</li><li>three</li></ul><ol><li>one</li><li>two</li><li>three</li></ol>',
	'<ul><li>outer<ul><li>inner one</li><li>inner two</li></ul></li></ul>',
	'<ul><li><p>para</p><p>para 2</p></li></ul>',
	'<blockquote><p>one</p><p>two</p></blockquote>',
	'<blockquote>bare text</blockquote>',
	`<table><caption>Cap <strong>tion</strong></caption><thead><tr><th>H1</th><th>H2</th></tr></thead><tbody><tr><td>a<br>b</td><td></td></tr><tr><td><p>x</p><p>y</p></td><td><img alt=""></td></tr></tbody></table>`,
	'<div class="box">text</div><div class="box"><p>a</p><p>b</p></div><div>text</div>',
	'<dl><dt>term</dt><dd>definition</dd></dl>',
	'<figure><img src="x.png" alt=""><figcaption>cap</figcaption></figure>',
	'<p>go <a href="#l">here</a> now</p>',
	'<p><strong>see <a href="#l">this link</a></strong> end</p>',
	'<p><a href="#l">see <strong>this</strong> link</a></p>',
	'<p><span style="color: rgb(200, 0, 0);">coloured text</span></p>',
	'<p><span class="badge">label</span></p>',
	'<p><code>inline</code></p>',
	'<p><b>bold</b> and <i>italic</i></p><p><b>bold</b> and <i>italic</i></p>',
	'<p><i class="fa fa-star"></i> text</p>',
	'<p>text <img src="x.png" alt=""> text</p>',
	'<p>10&nbsp;km</p>',
	`<p>a</p>${TABLE}`,
	`<p>a</p><hr>`,
	`<p>a</p>${EMBED}`,
	`${TABLE}${TABLE}`,
	`${TABLE}<p>after</p>`,
	`${TABLE}${TYPING}`,
	'',
	'<hr><hr>',
	'<p><strong><em><br></em></strong></p>',
	'<p><strong><em>a</em></strong><em><strong>b</strong></em><u>c</u>d</p>',
	'<p><img alt=""><img alt=""><br><br></p>',
	'<p>a<a href="#"><img alt=""></a>b</p>',
	'bare <b>root</b> text<p>x</p>',
	'<p>a</p>\n  <p>b</p>\n',
	'<blockquote><table><tbody><tr><td>q</td></tr></tbody></table><ul><li>x<ul><li>y</li></ul></li></ul></blockquote>',
];

/** Every DOM point under root: each offset of each node (root included). */
function domPoints(root: Element): DomPoint[] {
	const out: DomPoint[] = [];
	const visit = (n: Node) => {
		const max = n.nodeType === 3 ? (n as Text).length : n.childNodes.length;
		for (let i = 0; i <= max; i++) out.push({ node: n, offset: i });
		for (const c of Array.from(n.childNodes)) visit(c);
	};
	visit(root);
	return out;
}

function domOrder(a: DomPoint, b: DomPoint): number {
	const r = document.createRange();
	r.setStart(a.node, a.offset);
	return -r.comparePoint(b.node, b.offset);
}

describe('round trip over the corpus', () => {
	it('has a non-trivial corpus', () => {
		expect(corpus.length).toBeGreaterThan(100);
	});

	it('posFromDom(domFromPos(p)) is p for every position', () => {
		let n = 0;
		for (const html of corpus) {
			document.body.innerHTML = '';
			const { root } = col(html);
			for (const p of positionsIn(root)) {
				const d = domFromPos(root, p);
				expect(d, `${html} ${JSON.stringify(p)}`).not.toBeNull();
				expect(posFromDom(root, d!.node, d!.offset), `${html} ${JSON.stringify(p)}`).toEqual(p);
				n++;
			}
		}
		expect(n).toBeGreaterThan(1000);
	});

	it('every DOM point maps to a canonical position that maps back to itself', () => {
		for (const html of corpus) {
			document.body.innerHTML = '';
			const { root } = col(html);
			const all = positionsIn(root);
			for (const d of domPoints(root)) {
				const p = posFromDom(root, d.node, d.offset);
				const where = `${html} @ ${print(root, d)}`;
				expect(p, where).not.toBeNull();
				expect(
					all.some((q) => samePos(q, p!) && q.side === p!.side),
					`${where} gave ${JSON.stringify(p)}`,
				).toBe(true);
				const back = domFromPos(root, p!)!;
				expect(posFromDom(root, back.node, back.offset), where).toEqual(p);
			}
		}
	});

	it('resolveCaret keeps every leaf position and is idempotent everywhere', () => {
		for (const html of corpus) {
			document.body.innerHTML = '';
			const { root } = col(html);
			for (const p of positionsIn(root)) {
				const r = resolveCaret(root, p);
				if (!p.gap) expect(r, `${html} ${JSON.stringify(p)}`).toEqual(p);
				expect(resolveCaret(root, r), `${html} ${JSON.stringify(p)}`).toEqual(r);
			}
		}
	});

	it('comparePos agrees with DOM order', () => {
		for (const html of corpus) {
			document.body.innerHTML = '';
			const { root } = col(html);
			const all = positionsIn(root).map((p) => ({ p, d: domFromPos(root, p)! }));
			for (const a of all) {
				for (const b of all) {
					const dom = Math.sign(domOrder(a.d, b.d));
					const pos = comparePos(a.p, b.p, root);
					if (dom !== 0) expect(pos, `${html} ${JSON.stringify(a.p)} vs ${JSON.stringify(b.p)}`).toBe(dom);
					else expect(pos, `${html} ${JSON.stringify(a.p)} vs ${JSON.stringify(b.p)}`).toBe(0);
				}
			}
		}
	});
});

/* ---------------------------------------------------------------- */
/* resolveCaret                                                      */
/* ---------------------------------------------------------------- */

interface ResolveRow {
	name: string;
	html: string;
	pos: Pos;
	/** The resolved point, marked in the HTML. */
	expect: string;
	gap?: boolean;
}

const resolveRows: ResolveRow[] = [
	{ name: 'leaf position stays', html: '<p>abc</p>', pos: P([0], 1), expect: '<p>a|bc</p>' },
	{ name: 'offset past the end is clamped', html: '<p>abc</p>', pos: P([0], 10), expect: '<p>abc|</p>' },
	{ name: 'negative offset is clamped', html: '<p>abc</p>', pos: P([0], -3), expect: '<p>|abc</p>' },
	{ name: 'gap between paragraphs: end of the first', html: '<p>a</p><p>b</p>', pos: G([], 1), expect: '<p>a|</p><p>b</p>' },
	{ name: 'gap at the start: start of the first leaf', html: '<p>a</p><p>b</p>', pos: G([], 0), expect: '<p>|a</p><p>b</p>' },
	// P5: a table is passed like an atom-block on both sides: a caret before a leading table or between two stays a gap (a typing line goes there)
	{ name: 'gap before a leading table stays (like an atom-block)', html: `${TABLE}<p>x</p>`, pos: G([], 0), expect: `|${TABLE}<p>x</p>`, gap: true },
	{ name: 'gap between two tables stays', html: `${TABLE}${TABLE}`, pos: G([], 1), expect: `${TABLE}|${TABLE}`, gap: true },
	{ name: 'gap between a table and a paragraph: start of the paragraph', html: `${TABLE}<p>x</p>`, pos: G([], 1), expect: `${TABLE}<p>|x</p>` },
	// P2: a table that ends its container is passed like an atom-block (a typing line goes after it)
	{ name: 'gap after a final table stays (like an atom-block)', html: `<p>a</p>${TABLE}`, pos: G([], 2), expect: `<p>a</p>${TABLE}|`, gap: true },
	{ name: 'gap after a final table in a quote stays', html: `<blockquote><p>a</p>${TABLE}</blockquote>`, pos: G([0], 2), expect: `<blockquote><p>a</p>${TABLE}|</blockquote>`, gap: true },
	{ name: 'gap between p and hr: end of p', html: '<p>a</p><hr><p>b</p>', pos: G([], 1), expect: '<p>a|</p><hr><p>b</p>' },
	{ name: 'gap after an hr: start of the next block', html: '<p>a</p><hr><p>b</p>', pos: G([], 2), expect: '<p>a</p><hr><p>|b</p>' },
	{ name: 'gap before a leading hr stays (no leaf before, the hr next)', html: '<hr><p>b</p>', pos: G([], 0), expect: '|<hr><p>b</p>', gap: true },
	{ name: 'gap after a final hr stays', html: '<p>a</p><hr>', pos: G([], 2), expect: '<p>a</p><hr>|', gap: true },
	{ name: 'gap between two hrs stays', html: '<hr><hr>', pos: G([], 1), expect: '<hr>|<hr>', gap: true },
	{ name: 'gap before a lone hr stays', html: '<hr>', pos: G([], 0), expect: '|<hr>', gap: true },
	{ name: 'gap after a final embed stays', html: `<p>a</p>${EMBED}`, pos: G([], 2), expect: `<p>a</p>${EMBED}|`, gap: true },
	{ name: 'gap after an embed: next block', html: `${EMBED}<p>b</p>`, pos: G([], 1), expect: `${EMBED}<p>|b</p>` },
	{ name: 'empty column stays a gap', html: '', pos: G([], 0), expect: '|', gap: true },
	{ name: 'gap past the last child is clamped', html: '<p>a</p><hr>', pos: G([], 9), expect: '<p>a</p><hr>|', gap: true },
	{ name: 'gap in a quote: end of its paragraph', html: '<blockquote><p>a</p></blockquote>', pos: G([0], 1), expect: '<blockquote><p>a|</p></blockquote>' },
	{ name: 'gap after a list: end of its last item', html: '<ul><li>a</li><li>b</li></ul><hr>', pos: G([], 1), expect: '<ul><li>a</li><li>b|</li></ul><hr>' },
	{ name: 'gap after a nested list: end of the inner item', html: '<ul><li>outer<ul><li>in</li></ul></li></ul>', pos: G([0, 0], 1), expect: '<ul><li>outer<ul><li>in|</li></ul></li></ul>' },
	{ name: 'gap in a row (not a flow container): nearest cell', html: TABLE, pos: G([0, 0, 0], 1), expect: TABLE.replace('B1', '|B1') },
	{ name: 'inside an hr: the gap after it, then the next block', html: '<p>a</p><hr><p>b</p>', pos: P([1], 0), expect: '<p>a</p><hr><p>|b</p>' },
	{ name: 'inside a final hr: the gap after it', html: '<p>a</p><hr>', pos: P([1], 0), expect: '<p>a</p><hr>|', gap: true },
	{ name: 'inside an embed at the end', html: `<p>a</p>${EMBED}`, pos: P([1, 0], 0), expect: `<p>a</p>${EMBED}|`, gap: true },
	{ name: 'typing line gone after a table: the gap after it (undo makes the line again)', html: TABLE, pos: P([1], 0), expect: `${TABLE}|`, gap: true },
	{ name: 'typing line gone between a table and a paragraph: the paragraph', html: `${TABLE}<p>b</p>`, pos: P([1], 0), expect: `${TABLE}<p>|b</p>` },
	{ name: 'typing line gone after an hr: the gap after it', html: '<p>a</p><hr>', pos: P([2], 0), expect: '<p>a</p><hr>|', gap: true },
	{ name: 'path deeper than the leaf: nearest point in it', html: '<p>ab</p>', pos: P([0, 2], 0), expect: '<p>ab|</p>' },
	{ name: 'path to a quote of paragraphs, offset 0: first leaf', html: '<blockquote><p>a</p><p>b</p></blockquote>', pos: P([0], 0), expect: '<blockquote><p>|a</p><p>b</p></blockquote>' },
	{ name: 'path to a quote of paragraphs, offset > 0: last leaf end', html: '<blockquote><p>a</p><p>b</p></blockquote>', pos: P([0], 3), expect: '<blockquote><p>a</p><p>b|</p></blockquote>' },
	{ name: 'path to a list: first item', html: '<ul><li>a</li></ul>', pos: P([0], 0), expect: '<ul><li>|a</li></ul>' },
	{ name: 'path to a table: first cell', html: TABLE, pos: P([0], 0), expect: TABLE.replace('A1', '|A1') },
	{ name: 'side at a non-boundary is dropped', html: '<p>abc</p>', pos: P([0], 1, 1), expect: '<p>a|bc</p>' },
	{ name: 'side 1 kept at a mark boundary', html: '<p><b>ab</b>cd</p>', pos: P([0], 2, 1), expect: '<p><b>ab</b>|cd</p>' },
	{ name: 'side -1 forced to 1 at the leaf start', html: '<p><b>ab</b></p>', pos: P([0], 0, -1), expect: '<p><b>|ab</b></p>' },
	{ name: 'empty leaf: before the placeholder', html: '<p><br></p>', pos: P([0], 3), expect: '<p>|<br></p>' },
];

describe('resolveCaret', () => {
	for (const row of resolveRows) {
		it(row.name, () => {
			const { root } = col(row.html);
			const r = resolveCaret(root, row.pos);
			expect(!!r.gap, JSON.stringify(r)).toBe(!!row.gap);
			const d = domFromPos(root, r)!;
			expect(print(root, d)).toBe(row.expect);
			// Pure: the DOM is unchanged
			expect(root.innerHTML).toBe(row.html);
		});
	}

	it('does not change the DOM', () => {
		const html = `<p>a</p><hr>${TABLE}`;
		const { root } = col(html);
		for (let i = 0; i <= 3; i++) resolveCaret(root, G([], i));
		resolveCaret(root, P([9], 0));
		expect(root.innerHTML).toBe(html);
	});

	it('keeps a node selection of an hr and resolves other selections', () => {
		const { root } = col('<p>a</p><hr><p>b</p>');
		const node = { col: 'c1', anchor: G([], 1), focus: G([], 2) };
		expect(isNodeSel(root, node)).toBe(true);
		expect(resolveSel(root, node)).toEqual(node);
		const range = { col: 'c1', anchor: G([], 0), focus: G([], 2) };
		expect(isNodeSel(root, range)).toBe(false);
		expect(resolveSel(root, range)).toEqual({ col: 'c1', anchor: P([0], 0), focus: P([2], 0) });
		// A table is not a node-selectable atom
		const t = col(`<p>a</p>${TABLE}`, 'c2').root;
		expect(isNodeSel(t, { anchor: G([], 1), focus: G([], 2) })).toBe(false);
	});
});

/* ---------------------------------------------------------------- */
/* Ordering                                                          */
/* ---------------------------------------------------------------- */

describe('comparePos and samePos', () => {
	const rows: Array<[string, Pos, Pos, -1 | 0 | 1]> = [
		['offsets in one leaf', P([0], 1), P([0], 2), -1],
		['same position', P([0], 2), P([0], 2), 0],
		['missing side is -1', P([0], 2), P([0], 2, -1), 0],
		['side -1 before side 1', P([0], 2, -1), P([0], 2, 1), -1],
		['earlier block first', P([0], 9), P([1], 0), -1],
		['later sibling path', P([2, 0], 0), P([1, 5], 9), 1],
		['gap before its child', G([], 1), P([1], 0), -1],
		['gap after the previous child', P([0], 99), G([], 1), -1],
		['gap before a nested leaf', G([], 1), P([1, 0, 0, 0], 0), -1],
		['gap after a nested leaf', P([0, 3, 2], 5), G([], 1), -1],
		['gaps by offset', G([], 1), G([], 2), -1],
		['inner gap before outer gap', G([0], 1), G([], 1), -1],
		['bare text before a nested block', P([0, 0], 5), P([0, 0, 0, 0], 0), -1],
	];
	for (const [name, a, b, want] of rows) {
		it(name, () => {
			expect(comparePos(a, b)).toBe(want);
			expect(comparePos(b, a)).toBe(-want || 0);
			expect(samePos(a, b)).toBe(want === 0);
		});
	}

	it('a gap and a leaf with the same numbers are not the same', () => {
		expect(samePos(G([0], 1), P([0], 1))).toBe(false);
	});

	it('orders a selection and keeps its direction', () => {
		const fwd = { anchor: P([0], 1), focus: P([1], 0) };
		const back = { anchor: P([1], 0), focus: P([0], 1) };
		expect(isBackward(fwd)).toBe(false);
		expect(isBackward(back)).toBe(true);
		expect(selRange(back)).toEqual({ from: P([0], 1), to: P([1], 0) });
		expect(selRange(fwd)).toEqual({ from: P([0], 1), to: P([1], 0) });
		expect(isCollapsed({ anchor: P([0], 1), focus: P([0], 1, -1) })).toBe(true);
		expect(isCollapsed(fwd)).toBe(false);
	});
});

/* ---------------------------------------------------------------- */
/* Helpers                                                           */
/* ---------------------------------------------------------------- */

describe('paths and caret edges', () => {
	it('paths count element children only', () => {
		const { root } = col('text <p>a</p> more <ul><li>x</li></ul>');
		const li = root.querySelector('li')!;
		expect(pathOf(root, li)).toEqual([1, 0]);
		expect(elementAt(root, [1, 0])).toBe(li);
		expect(elementAt(root, [5])).toBeNull();
	});

	it('finds the first and last caret places in a block', () => {
		const { root } = col(`<blockquote>${TABLE}<ul><li>x<ul><li>y</li></ul></li></ul></blockquote><hr>`);
		const q = root.firstElementChild!;
		expect(firstCaretIn(root, q)).toEqual(P([0, 0, 0, 0, 0], 0));
		expect(lastCaretIn(root, q)).toEqual(P([0, 1, 0, 0, 0], 1));
		expect(firstCaretIn(root, root.querySelector('hr')!)).toBeNull();
		expect(lastCaretIn(root, root.querySelector('li')!)).toEqual(P([0, 1, 0, 0, 0], 1));
	});
});

/* ---------------------------------------------------------------- */
/* Live selection                                                    */
/* ---------------------------------------------------------------- */

describe('readSel and writeSel', () => {
	const select = (a: DomPoint, f: DomPoint) => document.getSelection()!.setBaseAndExtent(a.node, a.offset, f.node, f.offset);

	interface SelRow {
		name: string;
		html: string;
		anchor: Pos;
		focus: Pos;
	}
	const selRows: SelRow[] = [
		{ name: 'caret', html: '<p>ab|c</p>', anchor: P([0], 2), focus: P([0], 2) },
		{ name: 'range in one leaf', html: '<p>a[bc]d</p>', anchor: P([0], 1), focus: P([0], 3) },
		{ name: 'backwards range', html: '<p>a]bc[d</p>', anchor: P([0], 3), focus: P([0], 1) },
		{ name: 'across blocks', html: '<p>a[b</p><h2>c]d</h2>', anchor: P([0], 1), focus: P([1], 1) },
		{ name: 'across blocks backwards', html: '<p>a]b</p><h2>c[d</h2>', anchor: P([1], 1), focus: P([0], 1) },
		{ name: 'across a mark boundary', html: '<p>a[b<strong>c]d</strong></p>', anchor: P([0], 1), focus: P([0], 3) },
		{ name: 'line two to line one, backwards', html: '<p>line one]<br>[line two</p>', anchor: P([0], 9), focus: P([0], 8) },
		{ name: 'node-selected hr', html: '<p>a</p>[<hr>]<p>b</p>', anchor: G([], 1), focus: G([], 2) },
		{ name: 'from a cell into a nested list', html: `<table><tbody><tr><td>c[ell</td></tr></tbody></table><ul><li>x<ul><li>y]</li></ul></li></ul>`, anchor: P([0, 0, 0, 0], 1), focus: P([1, 0, 0, 0], 1) },
		{ name: 'rtl range', html: '<p dir="rtl">ש[לו]ם</p>', anchor: P([0], 1), focus: P([0], 3) },
	];

	for (const row of selRows) {
		it(`reads: ${row.name}`, () => {
			const m = col(row.html);
			select(m.anchor ?? m.caret!, m.focus ?? m.caret!);
			expect(readSel(document)).toEqual({ col: 'c1', anchor: row.anchor, focus: row.focus });
		});
		it(`writes: ${row.name}`, () => {
			const m = col(row.html);
			const a = m.anchor ?? m.caret!;
			const f = m.focus ?? m.caret!;
			// Start from elsewhere
			document.getSelection()!.collapse(m.root, 0);
			expect(writeSel({ doc: document }, { col: 'c1', anchor: row.anchor, focus: row.focus })).toBe(true);
			const s = document.getSelection()!;
			const got = print(m.root, { node: s.anchorNode!, offset: s.anchorOffset }, { node: s.focusNode!, offset: s.focusOffset });
			expect(got).toBe(print(m.root, domFromPos(m.root, row.anchor)!, domFromPos(m.root, row.focus)!));
			// And it reads back the same, direction included
			expect(readSel(document)).toEqual({ col: 'c1', anchor: row.anchor, focus: row.focus });
			// The marked points were canonical, so the live selection is exactly them
			expect(got).toBe(print(m.root, a, f));
		});
	}

	it('reads null when the selection is outside every column', () => {
		col('<p>a</p>');
		const outside = document.createElement('p');
		outside.textContent = 'x';
		document.body.append(outside);
		document.getSelection()!.collapse(outside.firstChild!, 0);
		expect(readSel(document)).toBeNull();
		document.getSelection()!.removeAllRanges();
		expect(readSel({ doc: document })).toBeNull();
		expect(readSel({ doc: null })).toBeNull();
	});

	it('clamps a focus in another column to the anchor column', () => {
		const one = col('<p>abc</p>', 'c1');
		const two = col('<p>def</p>', 'c2');
		select({ node: one.root.querySelector('p')!.firstChild!, offset: 1 }, { node: two.root.querySelector('p')!.firstChild!, offset: 1 });
		expect(readSel(document)).toEqual({ col: 'c1', anchor: P([0], 1), focus: G([], 1) });
		select({ node: two.root.querySelector('p')!.firstChild!, offset: 1 }, { node: one.root.querySelector('p')!.firstChild!, offset: 1 });
		expect(readSel(document)).toEqual({ col: 'c2', anchor: P([0], 1), focus: G([], 0) });
	});

	it('reads structure points inwards at each end of a range', () => {
		const { root } = col(TABLE);
		const tr = root.querySelector('tr')!;
		select({ node: tr, offset: 0 }, { node: tr, offset: 2 });
		expect(readSel(document)).toEqual({ col: 'c1', anchor: P([0, 0, 0, 0], 0), focus: P([0, 0, 0, 1], 2) });
		select({ node: tr, offset: 2 }, { node: tr, offset: 0 });
		expect(readSel(document)).toEqual({ col: 'c1', anchor: P([0, 0, 0, 1], 2), focus: P([0, 0, 0, 0], 0) });
	});

	it('writes into the right column and fails for an unknown one or a bad path', () => {
		col('<p>abc</p>', 'c1');
		const two = col('<p>def</p>', 'c2');
		expect(writeSel(document, { col: 'c2', anchor: P([0], 1), focus: P([0], 2) })).toBe(true);
		expect(two.root.contains(document.getSelection()!.anchorNode)).toBe(true);
		expect(writeSel(document, { col: 'nope', anchor: P([0], 1), focus: P([0], 1) })).toBe(false);
		expect(writeSel(document, { col: 'c1', anchor: P([4], 1), focus: P([0], 1) })).toBe(false);
		expect(writeSel({ doc: null }, { col: 'c1', anchor: P([0], 1), focus: P([0], 1) })).toBe(false);
	});

	it('does not touch a selection that is already there', () => {
		const { root } = col('<p>abc</p>');
		const t = root.querySelector('p')!.firstChild!;
		select({ node: t, offset: 1 }, { node: t, offset: 1 });
		const before = document.getSelection()!.getRangeAt(0);
		writeSel(document, { col: 'c1', anchor: P([0], 1), focus: P([0], 1) });
		expect(document.getSelection()!.getRangeAt(0)).toBe(before);
	});

	it('writes a caret into an empty leaf inside its mark wrappers', () => {
		const { root } = col('<p>a</p><p><strong><br></strong></p>');
		writeSel(document, { col: 'c1', anchor: P([1], 0), focus: P([1], 0) });
		expect(document.getSelection()!.anchorNode).toBe(root.querySelector('strong'));
	});
});
