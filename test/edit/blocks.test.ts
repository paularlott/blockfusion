/**
 * Block transforms (src/edit/blocks.ts), as tables of rows
 * `{ name, html, op, expect }`. The selection is written in `html` and
 * `expect` with markers, as in the P0 Level A tables: `|` a caret, `[` the
 * anchor, `]` the focus (`]…[` backwards). `op` may be a list, applied in
 * turn (on, off, on). `range` rows check blockRangeOf.
 *
 * Positions go through the plan's Pos encoding (leaf path + units), so a row
 * also checks the selection each transform returns: same leaves and offsets.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { alignOf, applyBlock, blockRangeOf, blockStateOf, leavesOf, type BlockOp } from '../../src/edit/blocks';
import { canonical, load, print } from './sel-markers';

// ---------------------------------------------------------------------------
// Rows

interface Row {
	name: string;
	html: string;
	op: BlockOp | BlockOp[];
	expect: string;
	/** Expected `changed` of the (last) op, when it matters. */
	changed?: boolean;
	bug?: string;
}

const H2: BlockOp = { type: 'setBlockType', tag: 'h2' };
const P: BlockOp = { type: 'setBlockType', tag: 'p' };
const PRE: BlockOp = { type: 'setBlockType', tag: 'pre' };
const UL: BlockOp = { type: 'toggleList', kind: 'ul' };
const OL: BlockOp = { type: 'toggleList', kind: 'ol' };
const IN: BlockOp = { type: 'indent' };
const OUT: BlockOp = { type: 'outdent' };
const Q: BlockOp = { type: 'toggleQuote' };
const CENTER: BlockOp = { type: 'align', value: 'center' };
const LEFT: BlockOp = { type: 'align', value: 'left' };
const RIGHT: BlockOp = { type: 'align', value: 'right' };
const LIFT: BlockOp = { type: 'lift' };

const tbl = (cells: string) => `<table><tbody><tr>${cells}</tr></tbody></table>`;
const ATTRS = 'class="lead" id="x" style="color: red;" lang="fr" dir="ltr"';
/** R5-6: from a cell to a nested list item, across a heading and an RTL paragraph. */
const R56 = `${tbl('<td>c[ell</td><td>two</td>')}<h2>heading</h2><p dir="rtl">שלום</p><ol><li>one<ol><li>nes]ted</li></ol></li></ol>`;

const blockTypeRows: Row[] = [
	{ name: 'p to h2', html: '<p>al|pha</p>', op: H2, expect: '<h2>al|pha</h2>' },
	{ name: 'p with <br> lines to h2 keeps the lines', html: '<p>first| line<br>second line</p>', op: H2, expect: '<h2>first| line<br>second line</h2>' },
	{ name: 'p attributes kept', html: `<p ${ATTRS}>te|xt</p>`, op: H2, expect: `<h2 ${ATTRS}>te|xt</h2>` },
	{ name: 'R5-7 RTL p to h2 keeps dir', html: '<p dir="rtl">שלום| עולם</p>', op: H2, expect: '<h2 dir="rtl">שלום| עולם</h2>', bug: 'R5-7' },
	{ name: 'h2 to p keeps dir', html: '<h2 dir="rtl">x|y</h2>', op: P, expect: '<p dir="rtl">x|y</p>' },
	{ name: 'h2 to h3', html: '<h2 class="k">x|y</h2>', op: { type: 'setBlockType', tag: 'h3' }, expect: '<h3 class="k">x|y</h3>' },
	{ name: 'same tag: nothing changes', html: '<h2>x|y</h2>', op: H2, expect: '<h2>x|y</h2>', changed: false },
	{ name: 'marks kept', html: '<p><strong>bo|ld</strong> <em>it</em></p>', op: H2, expect: '<h2><strong>bo|ld</strong> <em>it</em></h2>' },
	{ name: 'p to pre: <br> become newlines', html: '<p>a|<br>b</p>', op: PRE, expect: '<pre>a|\nb</pre>' },
	{ name: 'pre to p: newlines become <br>', html: '<pre>line 1\nli|ne 2</pre>', op: P, expect: '<p>line 1<br>li|ne 2</p>' },
	{ name: 'pre round trip', html: '<p>a<br>b|</p>', op: [PRE, P], expect: '<p>a<br>b|</p>' },
	{ name: 'empty p to pre keeps the placeholder', html: '<p>|<br></p>', op: PRE, expect: '<pre>|<br></pre>' },
	{ name: 'two paragraphs', html: '<p>a[b</p><p>c]d</p>', op: H2, expect: '<h2>a[b</h2><h2>c]d</h2>' },
	{ name: 'backwards selection', html: '<p>a]b</p><p>c[d</p>', op: H2, expect: '<h2>a]b</h2><h2>c[d</h2>' },
	{ name: 'triple click leaves the next block', html: '<p>[ab</p><p>]cd</p>', op: H2, expect: '<h2>[ab</h2><p>]cd</p>' },
	{ name: 'typing line becomes a real heading', html: '<p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>', op: H2, expect: '<h2>|<br></h2>' },
	{ name: 'untouched siblings unchanged', html: '<p>a</p><p>b|</p><p></p><p><b>c</b></p>', op: H2, expect: '<p>a</p><h2>b|</h2><p></p><p><b>c</b></p>' },
	{ name: 'li: heading inside the item', html: '<ul><li>it|em</li><li>x</li></ul>', op: H2, expect: '<ul><li><h2>it|em</h2></li><li>x</li></ul>' },
	{ name: 'li: p leaves bare text as it is', html: '<ul><li>it|em</li></ul>', op: P, expect: '<ul><li>it|em</li></ul>', changed: false },
	{ name: 'li>h2 to p unwraps', html: '<ul><li><h2>it|em</h2></li></ul>', op: P, expect: '<ul><li>it|em</li></ul>' },
	{ name: 'li: heading round trip', html: '<ul><li>it|em</li></ul>', op: [H2, P], expect: '<ul><li>it|em</li></ul>' },
	{ name: 'li>h2 with attributes to p retags', html: '<ul><li><h2 class="k">it|em</h2></li></ul>', op: P, expect: '<ul><li><p class="k">it|em</p></li></ul>' },
	{ name: 'li>p to h2', html: '<ul><li><p>pa|ra</p><p>para 2</p></li></ul>', op: H2, expect: '<ul><li><h2>pa|ra</h2><p>para 2</p></li></ul>' },
	{ name: 'nested li', html: '<ul><li>outer<ul><li>inn|er</li></ul></li></ul>', op: H2, expect: '<ul><li>outer<ul><li><h2>inn|er</h2></li></ul></li></ul>' },
	{ name: 'mixed li: only its own text', html: '<ul><li>out|er<ul><li>inner</li></ul></li></ul>', op: H2, expect: '<ul><li><h2>out|er</h2><ul><li>inner</li></ul></li></ul>' },
	{ name: 'ol item', html: '<ol><li>a|</li></ol>', op: { type: 'setBlockType', tag: 'h4' }, expect: '<ol><li><h4>a|</h4></li></ol>' },
	{ name: 'blockquote>p', html: '<blockquote><p>o|ne</p><p>two</p></blockquote>', op: H2, expect: '<blockquote><h2>o|ne</h2><p>two</p></blockquote>' },
	{ name: 'bare blockquote', html: '<blockquote>ba|re text</blockquote>', op: H2, expect: '<blockquote><h2>ba|re text</h2></blockquote>' },
	{ name: 'bare blockquote: p leaves it', html: '<blockquote>ba|re</blockquote>', op: P, expect: '<blockquote>ba|re</blockquote>', changed: false },
	{ name: 'td text', html: tbl('<td>ce|ll</td><td>b</td>'), op: H2, expect: tbl('<td><h2>ce|ll</h2></td><td>b</td>') },
	{ name: 'td text round trip', html: tbl('<td>ce|ll</td>'), op: [H2, P], expect: tbl('<td>ce|ll</td>') },
	{ name: 'td>p', html: tbl('<td><p>a|</p><p>b</p></td>'), op: H2, expect: tbl('<td><h2>a|</h2><p>b</p></td>') },
	{ name: 'th', html: tbl('<th>he|ad</th>'), op: { type: 'setBlockType', tag: 'h3' }, expect: tbl('<th><h3>he|ad</h3></th>') },
	{ name: 'td to pre', html: tbl('<td>a<br>b|</td>'), op: PRE, expect: tbl('<td><pre>a\nb|</pre></td>') },
	{ name: 'caption: no-op', html: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', op: H2, expect: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', changed: false },
	{ name: 'pre to h2', html: '<pre>a\nb|</pre>', op: H2, expect: '<h2>a<br>b|</h2>' },
	{ name: 'author div keeps the div', html: '<div class="box">te|xt</div>', op: H2, expect: '<div class="box"><h2>te|xt</h2></div>' },
	{ name: 'plain div is retagged', html: '<div>te|xt</div>', op: H2, expect: '<h2>te|xt</h2>' },
	{ name: 'author div with paragraphs', html: '<div class="box"><p>a|</p><p>b</p></div>', op: H2, expect: '<div class="box"><h2>a|</h2><p>b</p></div>' },
	{ name: 'dt: no-op', html: '<dl><dt>te|rm</dt><dd>def</dd></dl>', op: H2, expect: '<dl><dt>te|rm</dt><dd>def</dd></dl>', changed: false },
	{ name: 'dd', html: '<dl><dt>term</dt><dd>de|f</dd></dl>', op: H2, expect: '<dl><dt>term</dt><dd><h2>de|f</h2></dd></dl>' },
	{ name: 'p to li range', html: '<p>a[b</p><ul><li>c]d</li></ul>', op: H2, expect: '<h2>a[b</h2><ul><li><h2>c]d</h2></li></ul>' },
	{
		name: 'R5-6 range: cell to nested list',
		html: R56,
		op: H2,
		expect: `${tbl('<td><h2>c[ell</h2></td><td><h2>two</h2></td>')}<h2>heading</h2><h2 dir="rtl">שלום</h2><ol><li><h2>one</h2><ol><li><h2>nes]ted</h2></li></ol></li></ol>`,
	},
	{ name: 'on, off, on', html: '<p class="k">a|</p>', op: [H2, P, H2], expect: '<h2 class="k">a|</h2>' },
];

const listRows: Row[] = [
	{ name: 'p to ul', html: '<p>al|pha</p>', op: UL, expect: '<ul><li>al|pha</li></ul>' },
	{ name: 'R5-2 p with <br> lines: one item, in order', html: '<p>first line<br>sec|ond line</p>', op: UL, expect: '<ul><li>first line<br>sec|ond line</li></ul>', bug: 'R5-2' },
	{ name: 'R5-2 caret on the first line', html: '<p>fir|st line<br>second line</p>', op: OL, expect: '<ol><li>fir|st line<br>second line</li></ol>', bug: 'R5-2' },
	{ name: 'p attributes move to the li', html: `<p ${ATTRS}>a|b</p>`, op: UL, expect: `<ul><li ${ATTRS}>a|b</li></ul>` },
	{ name: 'attributes round trip', html: `<p ${ATTRS}>a|b</p>`, op: [UL, UL], expect: `<p ${ATTRS}>a|b</p>` },
	{ name: 'RTL p', html: '<p dir="rtl">של|ום</p>', op: UL, expect: '<ul><li dir="rtl">של|ום</li></ul>' },
	{ name: 'two paragraphs: one list', html: '<p>a[b</p><p>c]d</p>', op: UL, expect: '<ul><li>a[b</li><li>c]d</li></ul>' },
	{ name: 'triple click leaves the next block', html: '<p>[ab</p><p>]cd</p>', op: UL, expect: '<ul><li>[ab</li></ul><p>]cd</p>' },
	{ name: 'heading keeps its element', html: '<h2 dir="rtl">h|</h2>', op: UL, expect: '<ul><li><h2 dir="rtl">h|</h2></li></ul>' },
	{ name: 'heading list off', html: '<ul><li><h2>h|</h2></li></ul>', op: UL, expect: '<h2>h|</h2>' },
	{ name: 'pre goes inside the item', html: '<pre>a\nb|</pre>', op: UL, expect: '<ul><li><pre>a\nb|</pre></li></ul>' },
	{ name: 'existing list merged in', html: '<p>a[b</p><ul><li>c]d</li><li>e</li></ul>', op: UL, expect: '<ul><li>a[b</li><li>c]d</li><li>e</li></ul>' },
	{ name: 'list of the other kind merged in', html: '<ol class="k"><li>a[b</li></ol><p>c]d</p>', op: UL, expect: '<ul class="k"><li>a[b</li><li>c]d</li></ul>' },
	{ name: 'off: first item', html: '<ul><li>a|b</li><li>cd</li></ul>', op: UL, expect: '<p>a|b</p><ul><li>cd</li></ul>' },
	{ name: 'off: middle item splits the list', html: '<ul class="k" id="l"><li>a</li><li>b|</li><li>c</li></ul>', op: UL, expect: '<ul class="k" id="l"><li>a</li></ul><p>b|</p><ul class="k"><li>c</li></ul>' },
	{ name: 'off: all items', html: '<ul><li>[a</li><li>b]</li></ul>', op: UL, expect: '<p>[a</p><p>b]</p>' },
	{ name: 'off: li value attribute dropped', html: '<ol><li value="3" class="k">a|</li></ol>', op: OL, expect: '<p class="k">a|</p>' },
	{ name: 'ul to ol retags, attributes kept', html: '<ul class="x" id="y"><li>a|</li><li>b</li></ul>', op: OL, expect: '<ol class="x" id="y"><li>a|</li><li>b</li></ol>' },
	{ name: 'ol to ul', html: '<ol start="3"><li>a|</li></ol>', op: UL, expect: '<ul start="3"><li>a|</li></ul>' },
	{ name: 'ul to ol: only the innermost list', html: '<ul><li>outer<ul><li>in|ner</li></ul></li></ul>', op: OL, expect: '<ul><li>outer<ol><li>in|ner</li></ol></li></ul>' },
	{ name: 'items in two kinds of list: retag the other, which joins the list above', html: '<ul><li>a[</li></ul><ol><li>b]</li></ol>', op: UL, expect: '<ul><li>a[</li><li>b]</li></ul>' },
	{ name: 'nested item off: out of every level', html: '<ul><li>outer<ul><li>inn|er one</li><li>inner two</li></ul></li></ul>', op: UL, expect: '<ul><li>outer</li></ul><p>inn|er one</p><ul><li>inner two</li></ul>' },
	{ name: 'outer and nested item off: both out of the list', html: '<ul><li>o[uter<ul><li>in]ner</li></ul></li><li>next</li></ul>', op: UL, expect: '<p>o[uter</p><p>in]ner</p><ul><li>next</li></ul>' },
	{ name: 'item with a nested list off: nested items lifted one level', html: '<ul><li>ou|ter<ul><li>inner</li></ul></li><li>next</li></ul>', op: UL, expect: '<p>ou|ter</p><ul><li>inner</li><li>next</li></ul>' },
	{ name: 'li>p off', html: '<ul><li><p>pa|ra</p><p>para 2</p></li></ul>', op: UL, expect: '<p>pa|ra</p><p>para 2</p>' },
	{ name: 'li>p to ol', html: '<ul><li><p>pa|ra</p></li></ul>', op: OL, expect: '<ol><li><p>pa|ra</p></li></ol>' },
	{ name: 'td text', html: tbl('<td>ce|ll</td><td>b</td>'), op: UL, expect: tbl('<td><ul><li>ce|ll</li></ul></td><td>b</td>') },
	{ name: 'td text on, off', html: tbl('<td>ce|ll</td>'), op: [UL, UL], expect: tbl('<td>ce|ll</td>') },
	{ name: 'td text with lines', html: tbl('<td>a<br>b|</td>'), op: OL, expect: tbl('<td><ol><li>a<br>b|</li></ol></td>') },
	{ name: 'td>p', html: tbl('<td><p>a|</p><p>b</p></td>'), op: UL, expect: tbl('<td><ul><li>a|</li></ul><p>b</p></td>') },
	{ name: 'th', html: tbl('<th>he|ad</th>'), op: UL, expect: tbl('<th><ul><li>he|ad</li></ul></th>') },
	{ name: 'caption: no-op', html: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', op: UL, expect: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', changed: false },
	{ name: 'blockquote>p', html: '<blockquote><p>o|ne</p><p>two</p></blockquote>', op: UL, expect: '<blockquote><ul><li>o|ne</li></ul><p>two</p></blockquote>' },
	{ name: 'bare blockquote', html: '<blockquote>ba|re</blockquote>', op: UL, expect: '<blockquote><ul><li>ba|re</li></ul></blockquote>' },
	{ name: 'author div', html: '<div class="box">te|xt</div>', op: UL, expect: '<div class="box"><ul><li>te|xt</li></ul></div>' },
	{ name: 'plain div becomes the item', html: '<div>te|xt</div>', op: UL, expect: '<ul><li>te|xt</li></ul>' },
	{ name: 'dt: no-op', html: '<dl><dt>te|rm</dt><dd>def</dd></dl>', op: UL, expect: '<dl><dt>te|rm</dt><dd>def</dd></dl>', changed: false },
	{ name: 'dd text', html: '<dl><dt>term</dt><dd>de|f</dd></dl>', op: UL, expect: '<dl><dt>term</dt><dd><ul><li>de|f</li></ul></dd></dl>' },
	{ name: 'table in the range breaks the list; its cell gets a list of its own', html: `<p>[a</p>${tbl('<td>x</td>')}<p>b]</p>`, op: UL, expect: `<ul><li>[a</li></ul>${tbl('<td><ul><li>x</li></ul></td>')}<ul><li>b]</li></ul>` },
	{ name: 'quote and hr in the range break the list', html: '<p>[a</p><blockquote><p>q</p></blockquote><p>b</p><hr><p>c]</p>', op: UL, expect: '<ul><li>[a</li></ul><blockquote><p>q</p></blockquote><ul><li>b</li></ul><hr><ul><li>c]</li></ul>' },
	{ name: 'untouched siblings unchanged', html: '<p>x</p><p>a|</p><p></p>', op: UL, expect: '<p>x</p><ul><li>a|</li></ul><p></p>' },
	{
		name: 'R5-6 range: cell to nested list',
		html: R56,
		op: UL,
		expect: `${tbl('<td><ul><li>c[ell</li></ul></td><td><ul><li>two</li></ul></td>')}<ul><li><h2>heading</h2></li><li dir="rtl">שלום</li><li>one<ol><li>nes]ted</li></ol></li></ul>`,
	},
	{ name: 'caret inside a mark at its start', html: '<p>x<strong>|bold</strong></p>', op: UL, expect: '<ul><li>x<strong>|bold</strong></li></ul>' },
	{ name: 'caret after a mark', html: '<p><strong>bold</strong>|x</p>', op: UL, expect: '<ul><li><strong>bold</strong>|x</li></ul>' },
	{ name: 'on, off, on', html: '<p>a|</p>', op: [UL, UL, UL], expect: '<ul><li>a|</li></ul>' },
	{ name: 'ul, ol, off', html: '<p>a|</p>', op: [UL, OL, OL], expect: '<p>a|</p>' },
	// Joining lists beside the new one (owner decision: as word processors do)
	{ name: 'joins the list of the same kind above', html: '<ul><li>a</li></ul><p>b|</p>', op: UL, expect: '<ul><li>a</li><li>b|</li></ul>' },
	{ name: 'joins the list of the same kind below', html: '<p>a|</p><ol><li>b</li></ol>', op: OL, expect: '<ol><li>a|</li><li>b</li></ol>' },
	{ name: 'joins the lists above and below', html: '<ul class="k"><li>a</li></ul><p>b|</p><ul><li>c</li></ul>', op: UL, expect: '<ul class="k"><li>a</li><li>b|</li><li>c</li></ul>' },
	{ name: 'a list of the other kind above is left', html: '<ol><li>a</li></ol><p>b|</p>', op: UL, expect: '<ol><li>a</li></ol><ul><li>b|</li></ul>' },
	{ name: 'lists with different attributes are not joined', html: '<ul class="x"><li>a</li></ul><ul class="y"><li>b|</li></ul>', op: OL, expect: '<ul class="x"><li>a</li></ul><ol class="y"><li>b|</li></ol>' },
	{ name: 'N9: ul to ol joins the numbered list below', html: '<ul><li>a|</li></ul><ol><li>b</li></ol>', op: OL, expect: '<ol><li>a|</li><li>b</li></ol>' },
	{ name: 'a paragraph between keeps the lists apart', html: '<ul><li>a</li></ul><p>x</p><p>b|</p>', op: UL, expect: '<ul><li>a</li></ul><p>x</p><ul><li>b|</li></ul>' },
	// Ranges over table cells: per cell (owner decision)
	{ name: 'two cells: a list in each', html: tbl('<td>a[</td><td>b]</td><td>c</td>'), op: UL, expect: tbl('<td><ul><li>a[</li></ul></td><td><ul><li>b]</li></ul></td><td>c</td>') },
	{ name: 'two cells of paragraphs', html: tbl('<td><p>a[</p><p>x</p></td><td><p>b]</p></td>'), op: OL, expect: tbl('<td><ol><li>a[</li><li>x</li></ol></td><td><ol><li>b]</li></ol></td>') },
	{ name: 'two cells on, off', html: tbl('<td>a[</td><td>b]</td>'), op: [UL, UL], expect: tbl('<td>a[</td><td>b]</td>') },
	{ name: 'paragraph into a cell', html: `<p>o[ut</p>${tbl('<td>c]ell</td><td>two</td>')}`, op: UL, expect: `<ul><li>o[ut</li></ul>${tbl('<td><ul><li>c]ell</li></ul></td><td>two</td>')}` },
	// A typing line made into a list item is a real block
	{ name: 'typing line', html: '<p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>', op: UL, expect: '<ul><li>|<br></li></ul>' },
];

const indentRows: Row[] = [
	{ name: 'indent an item under the previous one', html: '<ul><li>a</li><li>b|</li></ul>', op: IN, expect: '<ul><li>a<ul><li>b|</li></ul></li></ul>' },
	{ name: 'first item: no-op', html: '<ul><li>a|</li><li>b</li></ul>', op: IN, expect: '<ul><li>a|</li><li>b</li></ul>', changed: false },
	{ name: 'first two items: no-op', html: '<ul><li>[a</li><li>b]</li></ul>', op: IN, expect: '<ul><li>[a</li><li>b]</li></ul>', changed: false },
	{ name: 'two items', html: '<ul><li>a</li><li>[b</li><li>c]</li></ul>', op: IN, expect: '<ul><li>a<ul><li>[b</li><li>c]</li></ul></li></ul>' },
	{ name: 'joins the previous item\'s list', html: '<ul><li>a<ul><li>x</li></ul></li><li>b|</li></ul>', op: IN, expect: '<ul><li>a<ul><li>x</li><li>b|</li></ul></li></ul>' },
	{ name: 'ol keeps its type', html: '<ol type="a"><li>a</li><li>b|</li></ol>', op: IN, expect: '<ol type="a"><li>a<ol type="a"><li>b|</li></ol></li></ol>' },
	{ name: 'item attributes kept', html: '<ul><li>a</li><li dir="rtl" class="k">b|</li></ul>', op: IN, expect: '<ul><li>a<ul><li dir="rtl" class="k">b|</li></ul></li></ul>' },
	{ name: 'li>p item', html: '<ul><li><p>a</p></li><li><p>b|</p></li></ul>', op: IN, expect: '<ul><li><p>a</p><ul><li><p>b|</p></li></ul></li></ul>' },
	{ name: 'outdent a nested item', html: '<ul><li>a<ul><li>b|</li><li>c</li></ul></li></ul>', op: OUT, expect: '<ul><li>a</li><li>b|<ul><li>c</li></ul></li></ul>' },
	{ name: 'outdent the last nested item', html: '<ul><li>a<ul><li>x</li><li>b|</li></ul></li><li>c</li></ul>', op: OUT, expect: '<ul><li>a<ul><li>x</li></ul></li><li>b|</li><li>c</li></ul>' },
	{ name: 'outdent two nested items', html: '<ul><li>a<ul><li>[b</li><li>c]</li></ul></li></ul>', op: OUT, expect: '<ul><li>a</li><li>[b</li><li>c]</li></ul>' },
	{ name: 'outdent a top-level item leaves the list', html: '<ul><li>a</li><li>b|</li></ul>', op: OUT, expect: '<ul><li>a</li></ul><p>b|</p>' },
	{ name: 'indent then outdent', html: '<ul><li>a</li><li>b|</li><li>c</li></ul>', op: [IN, OUT], expect: '<ul><li>a</li><li>b|</li><li>c</li></ul>' },
	{ name: 'p: margin', html: '<p>a|</p>', op: IN, expect: '<p style="margin-left: 40px;">a|</p>' },
	{ name: 'p: twice', html: '<p>a|</p>', op: [IN, IN], expect: '<p style="margin-left: 80px;">a|</p>' },
	{ name: 'p: other style kept', html: '<p style="color: red;">a|</p>', op: IN, expect: '<p style="color: red; margin-left: 40px;">a|</p>' },
	{ name: 'p: outdent to nothing', html: '<p style="margin-left: 40px;">a|</p>', op: OUT, expect: '<p>a|</p>' },
	{ name: 'p: outdent at 0 is a no-op', html: '<p>a|</p>', op: OUT, expect: '<p>a|</p>', changed: false },
	{ name: 'RTL h2', html: '<h2 dir="rtl">a|</h2>', op: IN, expect: '<h2 dir="rtl" style="margin-left: 40px;">a|</h2>' },
	{ name: 'blockquote>p: the paragraph', html: '<blockquote><p>a|</p></blockquote>', op: IN, expect: '<blockquote><p style="margin-left: 40px;">a|</p></blockquote>' },
	{ name: 'td text: no-op', html: tbl('<td>a|</td>'), op: IN, expect: tbl('<td>a|</td>'), changed: false },
	{ name: 'td>p', html: tbl('<td><p>a|</p></td>'), op: IN, expect: tbl('<td><p style="margin-left: 40px;">a|</p></td>') },
	{ name: 'p and list item together', html: '<ul><li>a</li><li>[b</li></ul><p>c]</p>', op: IN, expect: '<ul><li>a<ul><li>[b</li></ul></li></ul><p style="margin-left: 40px;">c]</p>' },
];

const quoteRows: Row[] = [
	{ name: 'p', html: '<p>a|</p>', op: Q, expect: '<blockquote><p>a|</p></blockquote>' },
	{ name: 'p with lines', html: '<p>a<br>b|</p>', op: Q, expect: '<blockquote><p>a<br>b|</p></blockquote>' },
	{ name: 'attributes stay on the p', html: `<p ${ATTRS}>a|</p>`, op: Q, expect: `<blockquote><p ${ATTRS}>a|</p></blockquote>` },
	{ name: 'two paragraphs in one quote', html: '<p>[a</p><p>b]</p><p>c</p>', op: Q, expect: '<blockquote><p>[a</p><p>b]</p></blockquote><p>c</p>' },
	{ name: 'heading quoted as it is', html: '<h2>[h</h2><p>b]</p>', op: Q, expect: '<blockquote><h2>[h</h2><p>b]</p></blockquote>' },
	{ name: 'pre', html: '<pre>a\nb|</pre>', op: Q, expect: '<blockquote><pre>a\nb|</pre></blockquote>' },
	{ name: 'list item: the whole list', html: '<p>x</p><ul><li>a|</li><li>b</li></ul>', op: Q, expect: '<p>x</p><blockquote><ul><li>a|</li><li>b</li></ul></blockquote>' },
	{ name: 'nested list item: the nested list in its item', html: '<ul><li>outer<ul><li>in|ner</li></ul></li></ul>', op: Q, expect: '<ul><li>outer<blockquote><ul><li>in|ner</li></ul></blockquote></li></ul>' },
	{ name: 'li>p: the paragraph in its item', html: '<ul><li><p>pa|ra</p><p>para 2</p></li></ul>', op: Q, expect: '<ul><li><blockquote><p>pa|ra</p></blockquote><p>para 2</p></li></ul>' },
	{ name: 'R4 td text: quote with a p in the cell', html: tbl('<td>ce|ll</td><td>b</td>'), op: Q, expect: tbl('<td><blockquote><p>ce|ll</p></blockquote></td><td>b</td>'), bug: 'R4' },
	{ name: 'td text on, off', html: tbl('<td>ce|ll</td>'), op: [Q, Q], expect: tbl('<td>ce|ll</td>') },
	{ name: 'td>p', html: tbl('<td><p>a|</p><p>b</p></td>'), op: Q, expect: tbl('<td><blockquote><p>a|</p></blockquote><p>b</p></td>') },
	{ name: 'th', html: tbl('<th>h|</th>'), op: Q, expect: tbl('<th><blockquote><p>h|</p></blockquote></th>') },
	{ name: 'two cells: the table whole', html: tbl('<td>a[</td><td>b]</td>'), op: Q, expect: `<blockquote>${tbl('<td>a[</td><td>b]</td>')}</blockquote>` },
	{ name: 'cell and paragraph: the table whole', html: `${tbl('<td>a[</td>')}<p>b]</p>`, op: Q, expect: `<blockquote>${tbl('<td>a[</td>')}<p>b]</p></blockquote>` },
	{ name: 'caption: the table whole', html: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', op: Q, expect: '<blockquote><table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table></blockquote>' },
	{ name: 'figure caption: the figure whole', html: '<p>x</p><figure><img src="a.png" alt=""><figcaption>ca|p</figcaption></figure>', op: Q, expect: '<p>x</p><blockquote><figure><img src="a.png" alt=""><figcaption>ca|p</figcaption></figure></blockquote>' },
	{ name: 'details summary: the details whole', html: '<details><summary>s|um</summary><p>body</p></details>', op: Q, expect: '<blockquote><details><summary>s|um</summary><p>body</p></details></blockquote>' },
	{ name: 'R5-6 cell to nested list: one quote, table whole, heading kept', html: R56, op: Q, expect: `<blockquote>${R56}</blockquote>`, bug: 'R5-6' },
	{ name: 'author div text: quote inside the div', html: '<div class="box">te|xt</div>', op: Q, expect: '<div class="box"><blockquote><p>te|xt</p></blockquote></div>' },
	{ name: 'plain div quoted as a block', html: '<div>te|xt</div>', op: Q, expect: '<blockquote><div>te|xt</div></blockquote>' },
	{ name: 'dt: the whole list', html: '<dl><dt>te|rm</dt><dd>def</dd></dl>', op: Q, expect: '<blockquote><dl><dt>te|rm</dt><dd>def</dd></dl></blockquote>' },
	{ name: 'dd text: inside the dd', html: '<dl><dt>term</dt><dd>de|f</dd></dl>', op: Q, expect: '<dl><dt>term</dt><dd><blockquote><p>de|f</p></blockquote></dd></dl>' },
	{ name: 'node-selected hr', html: '<p>a</p>[<hr>]<p>b</p>', op: Q, expect: '<p>a</p><blockquote>[<hr>]</blockquote><p>b</p>' },
	{ name: 'quoted and unquoted lines: one quote', html: '<blockquote><p>[a</p></blockquote><p>b]</p>', op: Q, expect: '<blockquote><p>[a</p><p>b]</p></blockquote>' },
	{ name: 'quote off: middle line splits the quote', html: '<blockquote class="q" id="z"><p>one</p><p>tw|o</p><p>three</p></blockquote>', op: Q, expect: '<blockquote class="q" id="z"><p>one</p></blockquote><p>tw|o</p><blockquote class="q"><p>three</p></blockquote>', bug: 'R4' },
	{ name: 'quoted line and the line after: extend the quote', html: '<blockquote><p>a</p><p>[b</p></blockquote><p>c]</p>', op: Q, expect: '<blockquote><p>a</p><p>[b</p><p>c]</p></blockquote>' },
	{ name: 'quote off: first line', html: '<blockquote><p>o|ne</p><p>two</p></blockquote>', op: Q, expect: '<p>o|ne</p><blockquote><p>two</p></blockquote>' },
	{ name: 'quote off: last line', html: '<blockquote><p>one</p><p>tw|o</p></blockquote>', op: Q, expect: '<blockquote><p>one</p></blockquote><p>tw|o</p>' },
	{ name: 'quote off: all lines', html: '<blockquote><p>[one</p><p>two]</p></blockquote>', op: Q, expect: '<p>[one</p><p>two]</p>' },
	{ name: 'quote off: heading moved, not unwrapped', html: '<blockquote><h2 dir="rtl">h|</h2><p>b</p></blockquote>', op: Q, expect: '<h2 dir="rtl">h|</h2><blockquote><p>b</p></blockquote>' },
	{ name: 'quote off: bare quote becomes a p', html: '<blockquote class="q" cite="u">ba|re</blockquote>', op: Q, expect: '<p class="q">ba|re</p>' },
	{ name: 'quote off: list inside', html: '<blockquote><ul><li>a|</li></ul><p>b</p></blockquote>', op: Q, expect: '<ul><li>a|</li></ul><blockquote><p>b</p></blockquote>' },
	{ name: 'quote off: innermost quote only', html: '<blockquote><p>a</p><blockquote><p>b|</p></blockquote></blockquote>', op: Q, expect: '<blockquote><p>a</p><p>b|</p></blockquote>' },
	{ name: 'quote off in a cell with lines left', html: tbl('<td><blockquote><p>a|</p><p>b</p></blockquote></td>'), op: Q, expect: tbl('<td><p>a|</p><blockquote><p>b</p></blockquote></td>') },
	{ name: 'wrapQuote on a quoted line nests', html: '<blockquote><p>a|</p></blockquote>', op: { type: 'wrapQuote' }, expect: '<blockquote><blockquote><p>a|</p></blockquote></blockquote>' },
	{ name: 'unwrapQuote outside a quote: no-op', html: '<p>a|</p>', op: { type: 'unwrapQuote' }, expect: '<p>a|</p>', changed: false },
	{ name: 'untouched siblings unchanged', html: '<p>x</p><p>a|</p><p></p>', op: Q, expect: '<p>x</p><blockquote><p>a|</p></blockquote><p></p>' },
	{ name: 'on, off, on', html: '<p dir="rtl">a|</p>', op: [Q, Q, Q], expect: '<blockquote><p dir="rtl">a|</p></blockquote>' },
	{ name: 'on, off', html: '<h2>[a</h2><ul><li>b]</li></ul>', op: [Q, Q], expect: '<h2>[a</h2><ul><li>b]</li></ul>' },
];

const alignRows: Row[] = [
	{ name: 'p centre', html: '<p>a|</p>', op: CENTER, expect: '<p style="text-align: center;">a|</p>' },
	{ name: 'left removes it', html: '<p style="text-align: center;">a|</p>', op: LEFT, expect: '<p>a|</p>' },
	{ name: 'left on an unaligned p: no-op', html: '<p>a|</p>', op: LEFT, expect: '<p>a|</p>', changed: false },
	{ name: 'other style kept', html: '<p style="color: red;">a|</p>', op: RIGHT, expect: '<p style="color: red; text-align: right;">a|</p>' },
	{ name: 'justify', html: '<p>a|</p>', op: { type: 'align', value: 'justify' }, expect: '<p style="text-align: justify;">a|</p>' },
	{ name: 'R3 align attribute removed', html: '<p align="center">a|</p>', op: RIGHT, expect: '<p style="text-align: right;">a|</p>', bug: 'R3' },
	{ name: 'align attribute removed by left', html: '<p align="center">a|</p>', op: LEFT, expect: '<p>a|</p>' },
	{ name: 'left over a centring class sets left', html: '<p class="c">a|</p>', op: LEFT, expect: '<p class="c" style="text-align: left;">a|</p>' },
	{ name: 'left inside a centred div sets left', html: '<div style="text-align: center;"><p>a|</p></div>', op: LEFT, expect: '<div style="text-align: center;"><p style="text-align: left;">a|</p></div>' },
	{ name: 'RTL left sets left', html: '<p dir="rtl">של|ום</p>', op: LEFT, expect: '<p dir="rtl" style="text-align: left;">של|ום</p>' },
	{ name: 'RTL right', html: '<p dir="rtl">של|ום</p>', op: RIGHT, expect: '<p dir="rtl" style="text-align: right;">של|ום</p>' },
	{ name: 'p attributes kept', html: `<p ${ATTRS}>a|</p>`, op: CENTER, expect: `<p class="lead" id="x" style="color: red; text-align: center;" lang="fr" dir="ltr">a|</p>` },
	{ name: 'h2', html: '<h2>a|</h2>', op: CENTER, expect: '<h2 style="text-align: center;">a|</h2>' },
	{ name: 'pre', html: '<pre>a|</pre>', op: CENTER, expect: '<pre style="text-align: center;">a|</pre>' },
	{ name: 'li', html: '<ul><li>a|</li><li>b</li></ul>', op: CENTER, expect: '<ul><li style="text-align: center;">a|</li><li>b</li></ul>' },
	{ name: 'nested li', html: '<ul><li>outer<ul><li>in|ner</li></ul></li></ul>', op: CENTER, expect: '<ul><li>outer<ul><li style="text-align: center;">in|ner</li></ul></li></ul>' },
	{ name: 'mixed root text: wrapped, then aligned', html: 'te|xt<p>a</p>', op: CENTER, expect: '<p style="text-align: center;">te|xt</p><p>a</p>' },
	{ name: 'mixed li', html: '<ul><li>out|er<ul><li>inner</li></ul></li></ul>', op: CENTER, expect: '<ul><li style="text-align: center;">out|er<ul><li>inner</li></ul></li></ul>' },
	{ name: 'li>p: the paragraph', html: '<ul><li><p>a|</p></li></ul>', op: CENTER, expect: '<ul><li><p style="text-align: center;">a|</p></li></ul>' },
	{ name: 'blockquote>p: the paragraph', html: '<blockquote><p>a|</p></blockquote>', op: CENTER, expect: '<blockquote><p style="text-align: center;">a|</p></blockquote>' },
	{ name: 'bare blockquote', html: '<blockquote>a|</blockquote>', op: CENTER, expect: '<blockquote style="text-align: center;">a|</blockquote>' },
	{ name: 'td text: the cell', html: tbl('<td>a|</td><td>b</td>'), op: CENTER, expect: tbl('<td style="text-align: center;">a|</td><td>b</td>') },
	{ name: 'td>p: the paragraph, not the cell', html: tbl('<td><p>a|</p></td>'), op: CENTER, expect: tbl('<td><p style="text-align: center;">a|</p></td>') },
	{ name: 'th', html: tbl('<th>a|</th>'), op: RIGHT, expect: tbl('<th style="text-align: right;">a|</th>') },
	{ name: 'two cells', html: tbl('<td>a[</td><td>b]</td><td>c</td>'), op: CENTER, expect: tbl('<td style="text-align: center;">a[</td><td style="text-align: center;">b]</td><td>c</td>') },
	{ name: 'caption', html: '<table><caption>ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', op: CENTER, expect: '<table><caption style="text-align: center;">ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>' },
	{ name: 'author div', html: '<div class="box">a|</div>', op: CENTER, expect: '<div class="box" style="text-align: center;">a|</div>' },
	{ name: 'dt and dd', html: '<dl><dt>[t</dt><dd>d]</dd></dl>', op: CENTER, expect: '<dl><dt style="text-align: center;">[t</dt><dd style="text-align: center;">d]</dd></dl>' },
	{ name: 'triple click leaves the next block', html: '<p>[a</p><p>]b</p>', op: CENTER, expect: '<p style="text-align: center;">[a</p><p>]b</p>' },
	{
		name: 'R5-6 range: every text block',
		html: R56,
		op: CENTER,
		expect: `${tbl('<td style="text-align: center;">c[ell</td><td style="text-align: center;">two</td>')}<h2 style="text-align: center;">heading</h2><p dir="rtl" style="text-align: center;">שלום</p><ol><li style="text-align: center;">one<ol><li style="text-align: center;">nes]ted</li></ol></li></ol>`,
	},
	{ name: 'centre then left', html: '<p>a|</p>', op: [CENTER, LEFT], expect: '<p>a|</p>' },
	{ name: 'twice is the same', html: '<p>a|</p>', op: [CENTER, CENTER], expect: '<p style="text-align: center;">a|</p>', changed: false },
];

function runRows(title: string, rows: Row[]) {
	describe(title, () => {
		for (const row of rows) {
			it(row.name + (row.bug ? ` (${row.bug})` : ''), () => {
				const want = canonical(row.expect);
				const { root, sel: start } = load(row.html);
				let sel = start;
				let changed = false;
				for (const op of Array.isArray(row.op) ? row.op : [row.op]) {
					const r = applyBlock(root, sel, op);
					sel = r.sel;
					changed = r.changed;
					for (const el of r.touched) expect(root.contains(el)).toBe(true);
				}
				expect(print(root, sel)).toBe(want);
				if (row.changed !== undefined) expect(changed).toBe(row.changed);
			});
		}
	});
}

beforeAll(() => {
	document.head.innerHTML = '<style>.c { text-align: center; }</style>';
});

runRows('setBlockType', blockTypeRows);
runRows('toggleList', listRows);
runRows('indentList / outdentList', indentRows);
runRows('toggleQuote', quoteRows);
runRows('setAlign', alignRows);

// What Enter on an empty list item or quote line runs (P5)
const liftRows: Row[] = [
	{ name: 'empty last item leaves the list', html: '<ul><li>a</li><li>|<br></li></ul>', op: LIFT, expect: '<ul><li>a</li></ul><p>|<br></p>' },
	{ name: 'empty middle item splits the list', html: '<ol><li>a</li><li>|<br></li><li>c</li></ol>', op: LIFT, expect: '<ol><li>a</li></ol><p>|<br></p><ol><li>c</li></ol>' },
	{ name: 'a truly empty item still gives a line', html: '<ul><li>a</li><li>|</li></ul>', op: LIFT, expect: '<ul><li>a</li></ul><p>|<br></p>' },
	{ name: 'empty nested item: one level out', html: '<ul><li>a<ul><li>b</li><li>|<br></li></ul></li></ul>', op: LIFT, expect: '<ul><li>a<ul><li>b</li></ul></li><li>|<br></li></ul>' },
	{ name: 'empty item keeps its attributes on the line', html: '<ul><li>a</li><li dir="rtl">|<br></li></ul>', op: LIFT, expect: '<ul><li>a</li></ul><p dir="rtl">|<br></p>' },
	{ name: 'empty quote line leaves the quote', html: '<blockquote><p>a</p><p>|<br></p></blockquote>', op: LIFT, expect: '<blockquote><p>a</p></blockquote><p>|<br></p>' },
	{ name: 'empty middle quote line splits the quote', html: '<blockquote cite="u"><p>a</p><p>|<br></p><p>c</p></blockquote>', op: LIFT, expect: '<blockquote cite="u"><p>a</p></blockquote><p>|<br></p><blockquote cite="u"><p>c</p></blockquote>' },
	{ name: 'empty bare quote becomes a paragraph', html: '<blockquote>|<br></blockquote>', op: LIFT, expect: '<p>|<br></p>' },
	{ name: 'list in a quote: the item leaves the list, not the quote', html: '<blockquote><ul><li>a</li><li>|<br></li></ul></blockquote>', op: LIFT, expect: '<blockquote><ul><li>a</li></ul><p>|<br></p></blockquote>' },
	{ name: 'a plain paragraph: nothing', html: '<p>|<br></p>', op: LIFT, expect: '<p>|<br></p>', changed: false },
];
runRows('lift', liftRows);

// ---------------------------------------------------------------------------
// Ranges and state

interface RangeRow {
	name: string;
	html: string;
	/** `<container path>:<from>-<to>`, the container as element-child indexes from the root ('' for the root). */
	range: string;
	leaves?: number;
}

const rangeRows: RangeRow[] = [
	{ name: 'caret in a p', html: '<p>x</p><p>a|</p>', range: ':1-2', leaves: 1 },
	{ name: 'two blocks', html: '<p>[a</p><h2>b]</h2><p>c</p>', range: ':0-2', leaves: 2 },
	{ name: 'triple click', html: '<p>[a</p><p>]b</p>', range: ':0-1', leaves: 1 },
	{ name: 'td text: the cell, inline', html: tbl('<td>a|</td>'), range: '0.0.0.0:0-0', leaves: 1 },
	{ name: 'td text with an inline element', html: tbl('<td><strong>a|</strong></td>'), range: '0.0.0.0:0-1', leaves: 1 },
	{ name: 'td>p: the cell', html: tbl('<td><p>x</p><p>a|</p></td>'), range: '0.0.0.0:1-2', leaves: 1 },
	{ name: 'two cells: the table', html: `<p>x</p>${tbl('<td>a[</td><td>b]</td>')}`, range: ':1-2', leaves: 2 },
	{ name: 'R5-6 cell to nested list', html: R56, range: ':0-4', leaves: 6 },
	{ name: 'list item: the list', html: '<ul><li>a|</li></ul>', range: ':0-1', leaves: 1 },
	{ name: 'nested item: the nested list in its item', html: '<ul><li>o<ul><li>a|</li></ul></li></ul>', range: '0.0:0-1', leaves: 1 },
	{ name: 'mixed item and its nested item: the list', html: '<ul><li>[o<ul><li>a]</li></ul></li></ul>', range: ':0-1', leaves: 2 },
	{ name: 'quote>p: the quote', html: '<blockquote><p>a|</p></blockquote>', range: '0:0-1', leaves: 1 },
	{ name: 'bare quote: inline', html: '<blockquote>a|</blockquote>', range: '0:0-0', leaves: 1 },
	{ name: 'mixed root text is a text block', html: 'lo|ose<p>a</p>', range: ':0-1', leaves: 1 },
	{ name: 'mixed td text is a text block (range ops wrap it first)', html: tbl('<td>a|<p>x</p></td>'), range: ':0-1', leaves: 1 },
	{ name: 'caption: the table', html: '<table><caption>c|</caption><tbody><tr><td>a</td></tr></tbody></table>', range: ':0-1', leaves: 1 },
	{ name: 'node-selected hr', html: '<p>a</p>[<hr>]<p>b</p>', range: ':1-2', leaves: 0 },
];

describe('blockRangeOf / leavesOf', () => {
	for (const row of rangeRows) {
		it(row.name, () => {
			const { root, sel } = load(row.html);
			const r = blockRangeOf(root, sel)!;
			const path: number[] = [];
			for (let e: Element = r.container; e !== root; e = e.parentElement!) path.unshift(Array.prototype.indexOf.call(e.parentElement!.children, e));
			expect(`${path.join('.')}:${r.from}-${r.to}`).toBe(row.range);
			if (row.leaves !== undefined) expect(leavesOf(root, sel).length).toBe(row.leaves);
		});
	}
});

describe('alignOf / blockStateOf', () => {
	const cases: Array<[string, string]> = [
		['<p>a|</p>', 'left'],
		['<p style="text-align: center;">a|</p>', 'center'],
		['<p dir="rtl">a|</p>', 'right'],
		['<p dir="rtl" style="text-align: end;">a|</p>', 'left'],
		['<p style="text-align: justify;">a|</p>', 'justify'],
		['<p class="c">a|</p>', 'center'],
		['<div style="text-align: right;"><p>a|</p></div>', 'right'],
	];
	for (const [html, want] of cases) {
		it(`${html} is ${want}`, () => {
			const { root, sel } = load(html);
			expect(alignOf(leavesOf(root, sel)[0])).toBe(want);
		});
	}
	it('block state in a quoted list item', () => {
		const { root, sel } = load('<blockquote><ol><li><h3>a|</h3></li></ol></blockquote>');
		expect(blockStateOf(root, sel)).toEqual({ tag: 'h3', list: 'ol', quote: true, align: 'left' });
	});
	it('block state in a plain paragraph', () => {
		const { root, sel } = load('<p>a|</p>');
		expect(blockStateOf(root, sel)).toEqual({ tag: 'p', list: null, quote: false, align: 'left' });
	});
});

describe('selection mapping', () => {
	it('keeps a backwards selection backwards', () => {
		const { root, sel } = load('<p>a]b</p><p>c[d</p>');
		const r = applyBlock(root, sel, UL);
		expect(r.sel.anchor.block).toEqual([0, 1]);
		expect(r.sel.focus.block).toEqual([0, 0]);
		expect(r.sel.anchor.offset).toBe(1);
		expect(r.sel.focus.offset).toBe(1);
	});
	it('reports touched blocks for the normaliser', () => {
		const { root, sel } = load('<p>x</p><p>a|</p>');
		const r = applyBlock(root, sel, UL);
		expect(r.touched.map((e) => e.tagName)).toEqual(expect.arrayContaining(['UL', 'LI']));
		expect(r.touched.some((e) => e.textContent === 'x')).toBe(false);
	});
});
