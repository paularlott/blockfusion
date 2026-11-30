import { describe, expect, it } from 'vitest';
import {
	DUAL_TAGS,
	flowParentOf,
	formatStyle,
	hasContent,
	isAtom,
	isBlockRole,
	LEAF_TAGS,
	leafBlockOf,
	isBareInline,
	isMixedHolder,
	isN1Container,
	isTextHolder,
	LIST_TAGS,
	markKey,
	parseStyle,
	ROOT_ATTR,
	roleOf,
	sameMark,
	TABLE_PART_TAGS,
	type Role,
} from '../../src/edit/schema';
import { renameX } from './normalise-harness';

function column(html: string): HTMLElement {
	const root = document.createElement('div');
	root.setAttribute(ROOT_ATTR, '');
	root.innerHTML = html;
	renameX(root);
	return root;
}

interface RoleRow {
	name: string;
	html: string;
	/** The element to classify: the first match in the column. */
	at: string;
	expect: Role;
}

const T = (cell: string): string => `<table><tbody><tr><td>${cell}</td></tr></tbody></table>`;

const ROLES: RoleRow[] = [
	{ name: 'column root', html: '', at: ':scope', expect: 'root' },
	// leaf-only
	...['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'address'].map((t) => ({ name: `<${t}>`, html: `<${t}>x</${t}>`, at: t, expect: 'leaf' as Role })),
	{ name: '<caption>', html: `<table><caption>c</caption><tbody><tr><td>x</td></tr></tbody></table>`, at: 'caption', expect: 'leaf' },
	{ name: '<figcaption>', html: '<figure><img src="a.png"><figcaption>c</figcaption></figure>', at: 'figcaption', expect: 'leaf' },
	{ name: '<dt>', html: '<dl><dt>t</dt><dd>d</dd></dl>', at: 'dt', expect: 'leaf' },
	{ name: '<summary>', html: '<details><summary>s</summary>b</details>', at: 'summary', expect: 'leaf' },
	{ name: 'leaf-only <p> stays a leaf even holding a block', html: '<x-p>a<x-div>b</x-div></x-p>', at: 'p', expect: 'leaf' },
	// dual-role: leaf without a block child, flow with one
	...['blockquote', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'details', 'center', 'fieldset', 'form', 'hgroup', 'search', 'dialog'].flatMap((t) => [
		{ name: `<${t}> of inline is a leaf`, html: `<${t}>text <b>x</b></${t}>`, at: t, expect: 'leaf' as Role },
		{ name: `<${t}> holding a p is flow`, html: `<${t}><p>x</p></${t}>`, at: t, expect: 'flow' as Role },
	]),
	{ name: '<li> of text is a leaf', html: '<ul><li>x</li></ul>', at: 'li', expect: 'leaf' },
	{ name: '<li> holding p is flow', html: '<ul><li><p>x</p></li></ul>', at: 'li', expect: 'flow' },
	{ name: '<li> mixed (text then list) is flow', html: '<ul><li>x<ul><li>y</li></ul></li></ul>', at: 'li', expect: 'flow' },
	{ name: '<td> of text is a leaf', html: T('x'), at: 'td', expect: 'leaf' },
	{ name: '<td> holding p is flow', html: T('<p>x</p>'), at: 'td', expect: 'flow' },
	{ name: '<td> holding an image is a leaf', html: T('<img src="a.png">'), at: 'td', expect: 'leaf' },
	{ name: '<td> holding a table is flow', html: T(T('x')), at: 'td', expect: 'flow' },
	{ name: '<td> holding an iframe is flow (media at block level)', html: T('<iframe src="about:blank"></iframe>'), at: 'td', expect: 'flow' },
	{ name: '<th> of text is a leaf', html: '<table><tbody><tr><th>x</th></tr></tbody></table>', at: 'th', expect: 'leaf' },
	{ name: '<th> holding a list is flow', html: '<table><tbody><tr><th><ul><li>x</li></ul></th></tr></tbody></table>', at: 'th', expect: 'flow' },
	{ name: '<dd> of text is a leaf', html: '<dl><dd>x</dd></dl>', at: 'dd', expect: 'leaf' },
	{ name: '<dd> holding p is flow', html: '<dl><dd><p>x</p></dd></dl>', at: 'dd', expect: 'flow' },
	{ name: '<figure> with media and caption is flow', html: '<figure><img src="a.png"><figcaption>c</figcaption></figure>', at: 'figure', expect: 'flow' },
	{ name: '<figure> of text is a leaf', html: '<figure>text</figure>', at: 'figure', expect: 'leaf' },
	{ name: 'empty <blockquote> is a leaf', html: '<blockquote></blockquote>', at: 'blockquote', expect: 'leaf' },
	{ name: 'RTL dual-role keeps its role', html: '<blockquote dir="rtl"><p>שלום</p></blockquote>', at: 'blockquote', expect: 'flow' },
	// lists
	{ name: '<ul>', html: '<ul><li>x</li></ul>', at: 'ul', expect: 'list' },
	{ name: '<ol>', html: '<ol><li>x</li></ol>', at: 'ol', expect: 'list' },
	{ name: '<dl>', html: '<dl><dt>x</dt></dl>', at: 'dl', expect: 'list' },
	{ name: '<menu>', html: '<menu><li>x</li></menu>', at: 'menu', expect: 'list' },
	// table parts
	...['table', 'tbody', 'tr'].map((t) => ({ name: `<${t}>`, html: T('x'), at: t, expect: 'table-part' as Role })),
	{ name: '<thead>', html: '<table><thead><tr><th>h</th></tr></thead></table>', at: 'thead', expect: 'table-part' },
	{ name: '<tfoot>', html: '<table><tfoot><tr><td>f</td></tr></tfoot></table>', at: 'tfoot', expect: 'table-part' },
	{ name: '<colgroup>', html: '<table><colgroup><col></colgroup><tbody><tr><td>x</td></tr></tbody></table>', at: 'colgroup', expect: 'table-part' },
	{ name: '<col>', html: '<table><colgroup><col></colgroup><tbody><tr><td>x</td></tr></tbody></table>', at: 'col', expect: 'table-part' },
	// atom-blocks
	{ name: '<hr>', html: '<hr>', at: 'hr', expect: 'atom-block' },
	{ name: '[data-bf-embed]', html: '<div data-bf-embed=""><iframe src="about:blank"></iframe></div>', at: 'div', expect: 'atom-block' },
	...['iframe', 'video', 'audio', 'object', 'embed', 'picture', 'canvas'].map((t) => ({
		name: `<${t}> at block level`,
		html: `<${t}></${t}>`.replace('<embed></embed>', '<embed>'),
		at: t,
		expect: 'atom-block' as Role,
	})),
	{ name: '<figure> holding only media', html: '<figure><img src="a.png"></figure>', at: 'figure', expect: 'atom-block' },
	{ name: '<figure> holding a video', html: '<figure> <video></video> </figure>', at: 'figure', expect: 'atom-block' },
	{ name: 'block contenteditable=false', html: '<div contenteditable="false">x</div>', at: 'div', expect: 'atom-block' },
	{ name: 'p contenteditable=false', html: '<p contenteditable="false">x</p>', at: 'p', expect: 'atom-block' },
	{ name: '<script> at block level', html: '<script>1</script>', at: 'script', expect: 'atom-block' },
	// marks
	...['strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'sub', 'sup'].map((t) => ({ name: `<${t}>`, html: `<p><${t}>x</${t}></p>`, at: t, expect: 'mark' as Role })),
	{ name: 'span with only style', html: '<p><span style="color: red;">x</span></p>', at: 'span', expect: 'mark' },
	{ name: 'span with no attributes', html: '<p><span>x</span></p>', at: 'span', expect: 'mark' },
	{ name: 'span with class="" (blank)', html: '<p><span class="">x</span></p>', at: 'span', expect: 'mark' },
	{ name: 'mark with a title is still a mark', html: '<p><strong title="t">x</strong></p>', at: 'strong', expect: 'mark' },
	{ name: 'span with style and a UI attribute', html: '<p><span style="color: red;" data-x="" data-bf-ui="data-x">x</span></p>', at: 'span', expect: 'mark' },
	// opaque
	...['a', 'code', 'kbd', 'samp', 'var', 'abbr', 'cite', 'q', 'mark', 'small', 'ins', 'dfn', 'time', 'bdi', 'bdo', 'font'].map((t) => ({
		name: `<${t}>`,
		html: `<p><${t}>x</${t}></p>`,
		at: t,
		expect: 'opaque' as Role,
	})),
	{ name: 'strong with a class', html: '<p><strong class="k">x</strong></p>', at: 'strong', expect: 'opaque' },
	{ name: 'em with an id', html: '<p><em id="k">x</em></p>', at: 'em', expect: 'opaque' },
	{ name: 'i with a class and text', html: '<p><i class="note">x</i></p>', at: 'i', expect: 'opaque' },
	{ name: 'span with another attribute', html: '<p><span lang="fr">x</span></p>', at: 'span', expect: 'opaque' },
	{ name: 'span with a class', html: '<p><span class="badge">x</span></p>', at: 'span', expect: 'opaque' },
	{ name: 'unknown inline element', html: '<p><my-chip>x</my-chip></p>', at: 'my-chip', expect: 'opaque' },
	{ name: 'empty anchor with an id', html: '<p><a id="top"></a>x</p>', at: 'a', expect: 'opaque' },
	// inline atoms
	...['br', 'img', 'input', 'button', 'select', 'textarea', 'wbr'].map((t) => ({
		name: `<${t}>`,
		html: `<p>a<${t}>${['button', 'select', 'textarea'].includes(t) ? `</${t}>` : ''}b</p>`,
		at: t,
		expect: 'inline-atom' as Role,
	})),
	{ name: '<svg>', html: '<p><svg></svg></p>', at: 'svg', expect: 'inline-atom' },
	{ name: 'icon: empty i with a class', html: '<p><i class="fa fa-star"></i> x</p>', at: 'i', expect: 'inline-atom' },
	{ name: 'icon: empty span with a class', html: '<p><span class="icon"></span></p>', at: 'span', expect: 'inline-atom' },
	{ name: 'inline contenteditable=false', html: '<p><span contenteditable="false">chip</span></p>', at: 'span', expect: 'inline-atom' },
	{ name: '.bf-dictation', html: '<p><span class="bf-dictation">…</span></p>', at: 'span', expect: 'inline-atom' },
	{ name: 'iframe inside a paragraph', html: '<p><iframe src="about:blank"></iframe></p>', at: 'iframe', expect: 'inline-atom' },
	{ name: 'video inside a link', html: '<div><a href="#"><video></video></a></div>', at: 'video', expect: 'inline-atom' },
];

describe('schema roleOf', () => {
	for (const row of ROLES) {
		it(row.name, () => {
			const root = column(row.html);
			const el = row.at === ':scope' ? root : root.querySelector(row.at);
			expect(el, row.html).not.toBeNull();
			expect(roleOf(el!)).toBe(row.expect);
		});
	}

	it('every block-role tag is block-role in a flow container', () => {
		for (const t of [...LEAF_TAGS, ...DUAL_TAGS, ...LIST_TAGS, 'table', 'tbody', 'tr', 'col', 'hr']) {
			const root = column('');
			root.appendChild(document.createElement(t));
			expect(isBlockRole(root.firstElementChild!), t).toBe(true);
		}
		for (const t of ['strong', 'a', 'img', 'br', 'span']) {
			const root = column('');
			root.appendChild(document.createElement(t));
			expect(isBlockRole(root.firstElementChild!), t).toBe(false);
		}
	});

	it('isBlockRole agrees with roleOf', () => {
		// Table parts count too: position.ts walks tables through them
		const block: Role[] = ['leaf', 'flow', 'list', 'table-part', 'atom-block'];
		for (const row of ROLES) {
			const root = column(row.html);
			for (const el of Array.from(root.querySelectorAll('*'))) {
				const r = roleOf(el);
				const expected = block.includes(r) || el.localName === 'table';
				expect(isBlockRole(el), `${el.localName} in ${row.html}`).toBe(expected);
			}
		}
	});
});

describe('schema isAtom', () => {
	const rows: Array<{ html: string; at: string; atom: boolean }> = [
		{ html: '<p>a<br>b</p>', at: 'br', atom: true },
		{ html: '<p><img src="a.png"></p>', at: 'img', atom: true },
		{ html: '<hr>', at: 'hr', atom: true },
		{ html: '<div data-bf-embed=""></div>', at: 'div', atom: true },
		{ html: '<p><i class="fa fa-x"></i></p>', at: 'i', atom: true },
		{ html: '<p><strong>x</strong></p>', at: 'strong', atom: false },
		{ html: '<p><a href="#">x</a></p>', at: 'a', atom: false },
		{ html: T('x'), at: 'table', atom: false },
		{ html: '<p>x</p>', at: 'p', atom: false },
	];
	for (const r of rows) it(`${r.at} in ${r.html}`, () => expect(isAtom(column(r.html).querySelector(r.at)!)).toBe(r.atom));
	it('text is never an atom', () => expect(isAtom(document.createTextNode('x'))).toBe(false));
});

describe('schema leafBlockOf', () => {
	const rows: Array<{ name: string; html: string; from: string; text?: boolean; leaf: string | null }> = [
		{ name: 'text in p', html: '<p>x</p>', from: 'p', text: true, leaf: 'p' },
		{ name: 'text in a mark in p', html: '<p><strong><em>x</em></strong></p>', from: 'em', text: true, leaf: 'p' },
		{ name: 'a mark gives its leaf', html: '<p><strong>x</strong></p>', from: 'strong', leaf: 'p' },
		{ name: 'a leaf gives itself', html: '<h2>x</h2>', from: 'h2', leaf: 'h2' },
		{ name: 'text in a leaf li', html: '<ul><li>x</li></ul>', from: 'li', text: true, leaf: 'li' },
		{ name: 'text in a p in a li', html: '<ul><li><p>x</p></li></ul>', from: 'p', text: true, leaf: 'p' },
		{ name: 'text in a mixed li gives the li', html: '<ul><li>x<ul><li>y</li></ul></li></ul>', from: 'li', text: true, leaf: 'li' },
		{ name: 'text in a cell', html: T('x'), from: 'td', text: true, leaf: 'td' },
		{ name: 'an image in a cell', html: T('<img src="a.png">'), from: 'img', leaf: 'td' },
		{ name: 'text in a caption', html: '<table><caption>c</caption></table>', from: 'caption', text: true, leaf: 'caption' },
		{ name: 'a flow container gives null', html: '<blockquote><p>x</p></blockquote>', from: 'blockquote', leaf: null },
		{ name: 'a list gives null', html: '<ul><li>x</li></ul>', from: 'ul', leaf: null },
		{ name: 'a table part gives null', html: T('x'), from: 'tr', leaf: null },
		{ name: 'an atom-block gives null', html: '<hr>', from: 'hr', leaf: null },
		{ name: 'inside an embed gives null', html: '<div data-bf-embed=""><span>x</span></div>', from: 'span', leaf: null },
		{ name: 'text directly in the root gives the root (mixed holder)', html: 'loose<p>x</p>', from: ':root-text', leaf: 'div' },
		{ name: 'text in a mixed td gives the td', html: T('x<p>y</p>'), from: 'td', text: true, leaf: 'td' },
		{ name: 'text in a mixed div gives the div', html: '<div>x<p>y</p></div>', from: 'div', text: true, leaf: 'div' },
		{ name: 'a mark in a mixed li gives the li', html: '<ul><li><b>x</b><ul><li>y</li></ul></li></ul>', from: 'b', leaf: 'li' },
		{ name: 'whitespace between blocks gives null', html: '<div><p>x</p> <p>y</p></div>', from: ':ws', leaf: null },
		{ name: 'a space between two inline nodes of a mixed li is bare', html: '<ul><li><b>x</b> <i>y</i><ul><li>z</li></ul></li></ul>', from: ':li-space', leaf: 'li' },
		{ name: 'RTL text', html: '<p dir="rtl">שלום</p>', from: 'p', text: true, leaf: 'p' },
	];
	for (const r of rows) {
		it(r.name, () => {
			const root = column(r.html);
			const from =
				r.from === ':root-text'
					? root.firstChild!
					: r.from === ':ws'
						? root.querySelector('p')!.nextSibling!
						: r.from === ':li-space'
							? root.querySelector('b')!.nextSibling!
							: r.text
								? root.querySelector(r.from)!.firstChild!
								: root.querySelector(r.from)!;
			const leaf = leafBlockOf(from, root);
			expect(leaf ? leaf.localName : null).toBe(r.leaf);
		});
	}
	it('outside the root gives null', () => {
		const root = column('<p>x</p>');
		expect(leafBlockOf(document.createElement('p'), root)).toBeNull();
		expect(leafBlockOf(root, root)).toBeNull();
	});
});

describe('schema mixed holders (the mixed-holder rule)', () => {
	const rows: Array<{ html: string; at: string; holder: boolean; mixed: boolean; n1: boolean }> = [
		{ html: '<p>x</p>', at: 'p', holder: true, mixed: false, n1: false },
		{ html: '<ul><li>x</li></ul>', at: 'li', holder: true, mixed: false, n1: false },
		{ html: '<ul><li>x<ul><li>y</li></ul></li></ul>', at: 'li', holder: true, mixed: true, n1: false },
		{ html: '<ul><li> <ul><li>y</li></ul></li></ul>', at: 'li', holder: false, mixed: false, n1: false },
		{ html: '<ul><li><!-- c --><ul><li>y</li></ul></li></ul>', at: 'li', holder: false, mixed: false, n1: false },
		{ html: '<ul><li>&nbsp;<ul><li>y</li></ul></li></ul>', at: 'li', holder: true, mixed: true, n1: false },
		{ html: T('x<p>y</p>'), at: 'td', holder: true, mixed: true, n1: false },
		{ html: '<div class="box">x<p>y</p></div>', at: 'div', holder: true, mixed: true, n1: false },
		{ html: '<blockquote>x<p>y</p></blockquote>', at: 'blockquote', holder: true, mixed: true, n1: true },
		{ html: '<blockquote><p>y</p></blockquote>', at: 'blockquote', holder: false, mixed: false, n1: true },
		{ html: '<blockquote>x</blockquote>', at: 'blockquote', holder: true, mixed: false, n1: false },
		{ html: '<ul><li>x</li></ul>', at: 'ul', holder: false, mixed: false, n1: false },
	];
	for (const r of rows) {
		it(`${r.at} in ${r.html}`, () => {
			const el = column(r.html).querySelector(r.at)!;
			expect(isTextHolder(el), 'holder').toBe(r.holder);
			expect(isMixedHolder(el), 'mixed').toBe(r.mixed);
			expect(isN1Container(el), 'n1').toBe(r.n1);
		});
	}
	it('the root is a mixed holder with loose text, and always an N1 container', () => {
		const root = column('loose<p>a</p>');
		expect(isTextHolder(root, root)).toBe(true);
		expect(isMixedHolder(root, root)).toBe(true);
		expect(isN1Container(root, root)).toBe(true);
		expect(isTextHolder(column('<p>a</p> <p>b</p>'))).toBe(false);
	});
	it('isBareInline: whitespace counts only between inline nodes', () => {
		const root = column('<p>a</p> x <b>y</b> <i>z</i> <p>b</p>');
		const kids = Array.from(root.childNodes);
		expect(kids.map((n) => isBareInline(n))).toEqual([false, true, true, true, true, false, false]);
	});
});

describe('schema flowParentOf', () => {
	it('finds the nearest flow container, skipping lists and table parts', () => {
		const root = column(`<p>a</p><ul><li><p>b</p></li></ul>${T('c')}<blockquote><p>d</p></blockquote>`);
		const [p1, ul, table, quote] = Array.from(root.children);
		expect(flowParentOf(p1, root)).toBe(root);
		expect(flowParentOf(ul.querySelector('p')!, root)).toBe(ul.querySelector('li'));
		expect(flowParentOf(ul.querySelector('li')!, root)).toBe(root);
		expect(flowParentOf(table.querySelector('td')!, root)).toBe(root);
		expect(flowParentOf(quote.querySelector('p')!, root)).toBe(quote);
		expect(flowParentOf(root, root)).toBeNull();
	});
});

describe('schema helpers', () => {
	it('parseStyle and formatStyle', () => {
		expect(parseStyle('color: red; background: url("a;b.png"); FONT-family: "A; B"')).toEqual([
			['color', 'red'],
			['background', 'url("a;b.png")'],
			['font-family', '"A; B"'],
		]);
		expect(parseStyle('')).toEqual([]);
		expect(parseStyle('junk')).toEqual([]);
		expect(formatStyle([['color', 'red'], ['font-size', '12px']])).toBe('color: red; font-size: 12px;');
	});

	it('mark identity: tag and attributes, style by sorted declarations', () => {
		const root = column(
			'<p><span style="color: red; font-size: 1em">a</span><span style="font-size: 1em;color: red;">b</span><span style="color: blue">c</span><b>d</b><strong>e</strong><em title="x">f</em><em>g</em></p>',
		);
		const [s1, s2, s3] = Array.from(root.querySelectorAll('span'));
		expect(markKey(s1)).toBe(markKey(s2));
		expect(sameMark(s1, s2)).toBe(true);
		expect(sameMark(s1, s3)).toBe(false);
		expect(sameMark(root.querySelector('b')!, root.querySelector('strong')!)).toBe(false);
		const [e1, e2] = Array.from(root.querySelectorAll('em'));
		expect(sameMark(e1, e2)).toBe(false);
	});

	it('hasContent', () => {
		const p = (html: string): HTMLElement => column(`<p>${html}</p>`).firstElementChild as HTMLElement;
		expect(hasContent(p(''))).toBe(false);
		expect(hasContent(p(' \n'))).toBe(false);
		expect(hasContent(p('<br>'))).toBe(false);
		expect(hasContent(p('<br>'), { breaks: true })).toBe(true);
		expect(hasContent(p('&nbsp;'))).toBe(true);
		expect(hasContent(p('<img src="a.png">'))).toBe(true);
		expect(hasContent(p('<strong></strong>'))).toBe(false);
		expect(hasContent(p('<a id="x"></a>'))).toBe(false);
		expect(hasContent(p('<a id="x"></a>'), { anchors: true })).toBe(true);
		expect(hasContent(p('<i class="fa"></i>'))).toBe(true);
		const pre = column('<pre> </pre>').firstElementChild!;
		expect(hasContent(pre)).toBe(true);
	});
});

/**
 * The block lists the legacy code keeps (at 72a5a8f, before the P0 split), copied
 * here as data: each must agree with the schema. Differences are listed per list.
 * They go when the lists are replaced by the schema (P3-P8).
 */
describe('legacy block lists agree with the schema', () => {
	const leafCapable = (t: string): boolean => LEAF_TAGS.has(t) || DUAL_TAGS.has(t);
	const roleIn = (t: string, parentHtml = ''): Role => {
		const root = column(parentHtml);
		const host = (parentHtml ? root.firstElementChild : root) as Element;
		const el = document.createElement(t);
		host.appendChild(el);
		return roleOf(el);
	};
	const blockish = (t: string): boolean => leafCapable(t) || LIST_TAGS.has(t) || TABLE_PART_TAGS.has(t) || t === 'hr';

	const lists: Array<{ name: string; where: string; tags: string[]; check: (t: string) => boolean; differences?: Record<string, string> }> = [
		{ name: 'ALIGNABLE', where: 'commands/text.ts:470', tags: 'p h1 h2 h3 h4 h5 h6 li td th caption dt dd pre figcaption address summary blockquote div'.split(' '), check: leafCapable },
		{ name: 'SPACE_BLOCK', where: 'commands/text.ts:326', tags: 'p h1 h2 h3 h4 h5 h6 li td th caption dt dd figcaption blockquote div summary address'.split(' '), check: leafCapable },
		{ name: 'INDENTABLE', where: 'commands/text.ts:625', tags: 'p h1 h2 h3 h4 h5 h6 pre blockquote div'.split(' '), check: leafCapable },
		{ name: 'BLOCK_TAGS', where: 'commands/text.ts:661', tags: 'p h1 h2 h3 h4 h5 h6 pre blockquote li div'.split(' '), check: leafCapable },
		{ name: 'QUOTABLE', where: 'commands/text.ts:708', tags: 'p h1 h2 h3 h4 h5 h6 pre ul ol dl'.split(' '), check: (t) => leafCapable(t) || LIST_TAGS.has(t) },
		{ name: 'trailingBreaks', where: 'commands/text.ts:562', tags: 'p h1 h2 h3 h4 h5 h6 li div blockquote pre td th caption'.split(' '), check: leafCapable },
		{ name: 'TEXT_HOLDER', where: 'ui/canvas.ts:1115', tags: 'p h1 h2 h3 h4 h5 h6 li td th caption dt dd figcaption pre blockquote summary address div'.split(' '), check: leafCapable },
		{
			name: 'NO_TEXT',
			where: 'ui/canvas.ts:1118',
			tags: 'table hr iframe video audio object embed picture img'.split(' '),
			check: (t) => t === 'table' || roleIn(t) === 'atom-block',
			differences: { img: 'an inline atom in the schema (a leaf holds it); NO_TEXT treats a block-level img as a block' },
		},
		{ name: 'SPLITTABLE (divider)', where: 'commands/divider.ts:12', tags: 'p h1 h2 h3 h4 h5 h6 div'.split(' '), check: leafCapable },
		{ name: 'SPLITTABLE (table)', where: 'commands/table.ts:439', tags: 'p h1 h2 h3 h4 h5 h6'.split(' '), check: (t) => LEAF_TAGS.has(t) },
		{
			name: 'BLOCK (format)',
			where: 'converters/format.ts:20',
			tags: 'address article aside blockquote details dialog div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main nav ol p section summary table thead tbody tfoot tr td th caption colgroup col ul menu search pre'.split(' '),
			check: blockish,
		},
		{ name: 'BLOCKS (paste)', where: 'paste/clean.ts:41', tags: 'p h1 h2 h3 h4 h5 h6 blockquote pre ul ol dl table figure hr div'.split(' '), check: (t) => blockish(t) || t === 'figure' },
		{
			name: 'KEEP (paste), inline part',
			where: 'paste/clean.ts:11',
			tags: 'code a strong b em i u s strike del ins sub sup mark small abbr cite q br img'.split(' '),
			check: (t) => ['mark', 'opaque', 'inline-atom'].includes(roleIn(t, '<p></p>')),
		},
	];

	for (const l of lists) {
		it(`${l.name} (${l.where})`, () => {
			const bad = l.tags.filter((t) => !l.check(t) && !(l.differences && t in l.differences));
			expect(bad).toEqual([]);
			for (const t of Object.keys(l.differences ?? {})) expect(l.check(t), `${t} is listed as a difference`).toBe(false);
		});
	}
});
