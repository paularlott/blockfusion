/**
 * Matrix contexts (CORE-PLAN.md 4.2): fixture snippets, each with the
 * selections that apply to it written in with markers (`|`, `[`, `]`, see
 * test/edit/markers.ts). A context is loaded between two neighbour
 * paragraphs (`<p>before</p>` … `<p>after</p>`) so the locality oracle has
 * untouched blocks to check, unless `edges` says the context is about the
 * column's own start or end.
 *
 * Selection ids are those of selections.ts. A context lists only the
 * selections that make sense in it; T2 runs every operation over every
 * (context, selection) pair listed here.
 */

export const EMBED = '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe></div>';
/** The embed as the model stores it (neutral classes): what expected strings use. */
export const EMBED_SAVED = '<div class="bf-embed bf-embed-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe></div>';
export const IMG = '<img src="../demo/test-image.png" alt="pic" width="40" height="40">';
export const table = (...cells: string[]) => `<table class="table"><tbody><tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr></tbody></table>`;

export interface Context {
	id: string;
	description: string;
	/** Marked fixtures by selection id. */
	sel: Record<string, string>;
	/**
	 * 'start' / 'end' / 'both': the context is about that edge of the column,
	 * so no neighbour paragraph goes there.
	 */
	edges?: 'start' | 'end' | 'both';
	/** Several columns (the selection is in the marked one). Replaces the neighbours. */
	cols?: Record<string, string[]>;
}

/** The before/after neighbours a context is loaded between. */
export const BEFORE = '<p>before</p>';
export const AFTER = '<p>after</p>';

export function withNeighbours(ctx: Context, marked: string): string {
	const start = ctx.edges === 'start' || ctx.edges === 'both' ? '' : BEFORE;
	const end = ctx.edges === 'end' || ctx.edges === 'both' ? '' : AFTER;
	return start + marked + end;
}

const leaf = (open: string, close: string, text: string, word: string): Record<string, string> => {
	const i = text.indexOf(word);
	const mid = Math.floor(text.length / 2);
	return {
		start: `${open}|${text}${close}`,
		mid: `${open}${text.slice(0, mid)}|${text.slice(mid)}${close}`,
		end: `${open}${text}|${close}`,
		word: `${open}${text.slice(0, i)}[${word}]${text.slice(i + word.length)}${close}`,
		backwards: `${open}${text.slice(0, i)}]${word}[${text.slice(i + word.length)}${close}`,
	};
};

export const CONTEXTS: Context[] = [
	{ id: 'p', description: 'a paragraph', sel: leaf('<p>', '</p>', 'alpha beta gamma', 'beta') },
	{
		id: 'p-br',
		description: 'a paragraph with a line break',
		sel: { start: '<p>|first line<br>second line</p>', mid: '<p>fi|rst line<br>second line</p>', end: '<p>first line<br>second line|</p>', word: '<p>first line<br>[second] line</p>', 'across-inline': '<p>first [line<br>second] line</p>' },
	},
	{ id: 'p-attrs', description: 'a paragraph with attributes', sel: leaf('<p class="lead" id="x" style="color: red;" lang="fr">', '</p>', 'bonjour le monde', 'le') },
	{ id: 'p-rtl', description: 'a right-to-left paragraph', sel: leaf('<p dir="rtl">', '</p>', 'שלום עולם טוב', 'עולם') },
	{ id: 'p-empty-author', description: "the author's empty paragraph between two others", sel: { mid: '<p>one</p><p></p><p>tw|o</p>', word: '<p>one</p><p></p><p>[two]</p>' } },
	{ id: 'h2', description: 'a heading', sel: leaf('<h2>', '</h2>', 'heading words', 'words') },
	{ id: 'h2-rtl', description: 'a right-to-left heading', sel: leaf('<h2 dir="rtl">', '</h2>', 'כותרת ראשית', 'ראשית') },
	{ id: 'pre', description: 'preformatted text', sel: { start: '<pre>|line 1\nline 2</pre>', mid: '<pre>line 1\nli|ne 2</pre>', end: '<pre>line 1\nline 2|</pre>', word: '<pre>line 1\n[line] 2</pre>' } },
	{ id: 'ul', description: 'a bulleted list', sel: { start: '<ul><li>one</li><li>|two</li><li>three</li></ul>', mid: '<ul><li>one</li><li>t|wo</li><li>three</li></ul>', end: '<ul><li>one</li><li>two</li><li>three|</li></ul>', 'two-blocks': '<ul><li>o[ne</li><li>tw]o</li><li>three</li></ul>' } },
	{ id: 'ol', description: 'a numbered list', sel: { start: '<ol><li>|one</li><li>two</li><li>three</li></ol>', mid: '<ol><li>one</li><li>t|wo</li><li>three</li></ol>', end: '<ol><li>one</li><li>two</li><li>three|</li></ol>' } },
	{ id: 'li-nested', description: 'a nested list', sel: { mid: '<ul><li>outer<ul><li>inner| one</li><li>inner two</li></ul></li></ul>', end: '<ul><li>outer<ul><li>inner one</li><li>inner two|</li></ul></li></ul>', start: '<ul><li>|outer<ul><li>inner one</li><li>inner two</li></ul></li></ul>' } },
	{ id: 'li-p', description: 'list items holding paragraphs', sel: { mid: '<ul><li><p>pa|ra</p><p>para 2</p></li></ul>', end: '<ul><li><p>para</p><p>para 2|</p></li></ul>' } },
	{ id: 'quote-p', description: 'a quote of paragraphs', sel: { start: '<blockquote><p>one</p><p>|two</p></blockquote>', mid: '<blockquote><p>one</p><p>t|wo</p></blockquote>', end: '<blockquote><p>one</p><p>two|</p></blockquote>', 'two-blocks': '<blockquote><p>o[ne</p><p>tw]o</p></blockquote>' } },
	{ id: 'quote-3', description: 'a quote of three lines', sel: { mid: '<blockquote><p>one</p><p>tw|o</p><p>three</p></blockquote>' } },
	{ id: 'quote-bare', description: 'a quote of bare text', sel: { mid: '<blockquote>bare| text</blockquote>', end: '<blockquote>bare text|</blockquote>' } },
	{
		id: 'td-bare',
		description: 'a table of text cells',
		sel: { start: table('|cell one', 'cell two'), mid: table('cell| one', 'cell two'), end: table('cell one', 'cell two|'), word: table('cell [one]', 'cell two'), 'cell-cell': table('[cell one', 'cell two]') },
	},
	{ id: 'th-bare', description: 'a header cell of text', sel: { mid: '<table class="table"><thead><tr><th scope="col">Hea|der</th></tr></thead><tbody><tr><td>x</td></tr></tbody></table>' } },
	{ id: 'td-p', description: 'a cell holding paragraphs', sel: { mid: table('<p>fi|rst</p><p>second</p>'), end: table('<p>first</p><p>second|</p>') } },
	{ id: 'caption', description: 'a table caption', sel: { mid: '<table class="table"><caption>Cap|tion</caption><tbody><tr><td>a</td></tr></tbody></table>', end: '<table class="table"><caption>Caption|</caption><tbody><tr><td>a</td></tr></tbody></table>' } },
	{ id: 'div-author', description: "the author's divs", sel: { mid: '<div class="box">te|xt</div>', 'two-blocks': '<div class="box"><p>[a</p><p>b]</p></div>', end: '<div class="box"><p>a</p><p>b|</p></div>' } },
	{ id: 'div-bare', description: 'a bare div', sel: { mid: '<div>te|xt</div>' } },
	{ id: 'dl', description: 'a definition list', sel: { mid: '<dl><dt>te|rm</dt><dd>definition</dd></dl>', end: '<dl><dt>term</dt><dd>definition|</dd></dl>' } },
	{ id: 'figure', description: 'a figure with a caption', sel: { end: `<figure>${IMG}<figcaption>cap|</figcaption></figure>` } },
	{ id: 'in-a', description: 'inside a link', sel: { mid: '<p>see <a href="#l">th|is link</a> end</p>', 'before-a': '<p>see|<a href="#l">link</a> end</p>', 'end-a': '<p>see <a href="#l">link|</a> end</p>' } },
	{ id: 'in-strong-a', description: 'a link inside bold', sel: { mid: '<p><strong>see <a href="#l">this| link</a></strong> end</p>', end: '<p><strong>see <a href="#l">this link|</a></strong> end</p>' } },
	{ id: 'in-a-strong', description: 'bold inside a link', sel: { mid: '<p><a href="#l">see <strong>th|is</strong> link</a></p>' } },
	{ id: 'in-span-style', description: 'inside a coloured span', sel: { mid: '<p>abc <span style="color: rgb(200, 0, 0);">red |text here</span> end</p>', word: '<p>abc <span style="color: rgb(200, 0, 0);">red [text] here</span> end</p>' } },
	{ id: 'in-span-class', description: 'inside a span with a class', sel: { mid: '<p>a <span class="badge">la|bel</span> b</p>' } },
	{ id: 'in-code', description: 'inside inline code', sel: { mid: '<p>run <code>inl|ine</code> now</p>' } },
	{ id: 'in-strong', description: 'inside bold', sel: { mid: '<p><strong>boldwo|rd</strong> rest</p>', end: '<p><strong>boldword|</strong> rest</p>' } },
	{ id: 'li-strong', description: 'a bold list item', sel: { end: '<ul><li><strong>item|</strong></li></ul>' } },
	{ id: 'b-author', description: "the author's <b> and <i>", sel: { mid: '<p><b>bold</b> and <i>ita|lic</i></p><p><b>other</b> block</p>', end: '<p><b>bold</b> and <i>italic</i></p><p><b>other</b> block|</p>' } },
	{ id: 'icon', description: 'an icon element', sel: { end: '<p><i class="fa fa-star"></i> text|</p>', start: '<p><i class="fa fa-star"></i>| text</p>' } },
	{ id: 'img-inline', description: 'an image in text', sel: { mid: `<p>text ${IMG}| more</p>`, 'img-node': `<p>text [${IMG}] more</p>` } },
	{ id: 'nbsp-author', description: "the author's non-breaking space", sel: { end: '<p>10&nbsp;km|</p>', mid: '<p>10&nbsp;k|m</p>' } },
	{ id: 'after-table', description: 'a column ending with a table', edges: 'end', sel: { end: table('one|'), mid: table('o|ne') } },
	{ id: 'after-hr', description: 'a column ending with a divider', edges: 'end', sel: { end: '<p>text|</p><hr>', 'hr-node': '<p>text</p>[<hr>]' } },
	{ id: 'after-embed', description: 'a column ending with an embed', edges: 'end', sel: { end: `<p>x|</p>${EMBED}`, 'embed-node': `<p>x</p>[${EMBED}]` } },
	{ id: 'hr-mid', description: 'a divider between paragraphs', sel: { 'hr-node': '<p>a</p>[<hr>]<p>b</p>' } },
	{ id: 'between-tables', description: 'two tables, a divider and a paragraph', edges: 'both', sel: { 'cell-start': `${table('a')}<hr>${table('|b')}<p>end</p>`, 'cell-end': `${table('a')}<hr>${table('b|')}<p>end</p>` } },
	{ id: 'before-table', description: 'a column starting with two tables', edges: 'start', sel: { 'cell-end': `${table('a')}${table('b|')}` } },
	{ id: 'empty-col', description: 'an empty column', edges: 'both', sel: { empty: '<p>|</p>' } },
	{ id: 'mixed', description: 'paragraph, heading, list, quote, paragraph', sel: {
		'p-h2': '<p>pa[ra one</p><h2>he]ad two</h2><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>',
		'p-li': '<p>para one</p><h2>head two</h2><ul><li>it[em three</li></ul><blockquote><p>quote four</p></blockquote><p>pa]ra five</p>',
		'h2-p': '<p>pa]ra one</p><h2>he[ad two</h2><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>',
		'quote-p': '<p>para one</p><h2>head two</h2><ul><li>item three</li></ul><blockquote><p>quo[te four</p></blockquote><p>pa]ra five</p>',
		triple: '<p>[para one</p><h2>]head two</h2><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>',
		all: '[<p>para one</p><h2>head two</h2><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>]',
	}, edges: 'both' },
	{ id: 'into-cell', description: 'from a paragraph into a table', sel: { 'into-cell': `<p>out[side</p>${table('ce]ll one', 'cell two')}` } },
	{ id: 'cell-to-nested-list', description: 'from a cell into a nested list (R5-6)', sel: { 'cell-to-nested-list': `${table('[cell words')}<p>middle</p><ul><li>outer<ul><li>in]ner one</li></ul></li></ul>` } },
	{ id: 'two-cols', description: 'two columns', sel: {}, cols: { mid: ['<p>left co|lumn</p>', '<p>right column</p>'] } },
];

export const contextById = (id: string): Context => {
	const c = CONTEXTS.find((x) => x.id === id);
	if (!c) throw new Error(`No matrix context ${id}`);
	return c;
};
