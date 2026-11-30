import { describe, expect, it } from 'vitest';
import { normalise, type DomPoint } from '../../src/edit/normalise';
import { ROOT_ATTR, validate } from '../../src/edit/schema';
import { canonical, run, type NRow } from './normalise-harness';
import { CORPUS } from './corpus';

const TYPING = '<p data-bf-typing="" data-bf-ui="data-bf-typing"><br></p>';
const TABLE = (cell: string): string => `<tbody><tr><td>${cell}</td></tr></tbody>`;
const XTABLE = (cell: string): string => `<x-tbody><x-tr><x-td>${cell}</x-td></x-tr></x-tbody>`;

const N1: NRow[] = [
	{ name: 'whole column: bare text before a block is wrapped', touch: 'root', html: 'text<p>a</p>', expect: '<p>text</p><p>a</p>' },
	{ name: 'touched text run in the root is wrapped', seed: 'loose', html: '<p>a</p>loose text<p>b</p>', expect: '<p>a</p><p>loose text</p><p>b</p>' },
	{ name: 'untouched bare text is left (negative)', html: '<p data-t>a</p>loose<p>b</p>', expect: '<p>a</p>loose<p>b</p>' },
	{ name: 'created inline element in the root is wrapped', html: '<p>a</p><strong data-c>new</strong><p>b</p>', expect: '<p>a</p><p><strong>new</strong></p><p>b</p>' },
	{ name: 'a maximal run of inline nodes goes in one p', seed: 'one', html: 'one <em>two</em> three<p>x</p>', expect: '<p>one <em>two</em> three</p><p>x</p>' },
	{ name: 'whitespace between blocks is left', touch: 'root', html: '<p>a</p>\n  <p>b</p>', expect: '<p>a</p>\n  <p>b</p>' },
	{ name: 'run text keeps its own spaces', touch: 'root', html: '<p>a</p> mid <p>b</p>', expect: '<p>a</p><p> mid </p><p>b</p>' },
	{ name: 'bare text in a flow quote is wrapped', html: '<blockquote data-t>intro<p>para</p></blockquote>', expect: '<blockquote><p>intro</p><p>para</p></blockquote>' },
	{ name: 'a quote of bare inline is a leaf (negative)', html: '<blockquote data-t>just text</blockquote>', expect: '<blockquote>just text</blockquote>' },
	{ name: 'mixed li keeps its leading text (negative)', html: '<ul data-t><li>text<ul><li>n</li></ul></li></ul>', expect: '<ul><li>text<ul><li>n</li></ul></li></ul>' },
	{ name: 'mixed td keeps its text (negative)', html: `<table data-t>${TABLE('text<p>x</p>')}</table>`, expect: `<table>${TABLE('text<p>x</p>')}</table>` },
	{ name: 'mixed div keeps its text (negative)', html: '<div data-t>text<p>x</p></div>', expect: '<div>text<p>x</p></div>' },
	{ name: 'a run of line breaks only is left', touch: 'root', html: '<p>a</p><br><p>b</p>', expect: '<p>a</p><br><p>b</p>' },
	{ name: 'only the touched run of two is wrapped', seed: 'two', html: 'one<p>a</p>two', expect: 'one<p>a</p><p>two</p>' },
	{ name: 'a created inline atom is wrapped', html: '<p>a</p><img src="x.png" data-c>', expect: '<p>a</p><p><img src="x.png"></p>' },
	{ name: 'RTL: neighbour attributes untouched', touch: 'root', html: '<p dir="rtl">שלום</p>עולם', expect: '<p dir="rtl">שלום</p><p>עולם</p>' },
	{ name: 'caret stays in the wrapped text', seed: 'loose', html: '<p>a</p>lo|ose', expect: '<p>a</p><p>lo|ose</p>' },
	{ name: 'typing line is left as it is', touch: 'root', html: `${TYPING}text`, expect: `${TYPING}<p>text</p>` },
	// The mixed-holder rule (schema.ts): root and quote runs are N1's; the untouched run keeps its legacy tags
	{ name: 'mixed root: the untouched run is left byte-identical', seed: 'two', html: '<b>one</b><p>a</p>two', expect: '<b>one</b><p>a</p><p>two</p>' },
	{ name: 'mixed quote: only the touched run is wrapped, the other keeps <i>', seed: 'two', html: '<blockquote><i>one</i><p>a</p>two</blockquote>', expect: '<blockquote><i>one</i><p>a</p><p>two</p></blockquote>' },
	{ name: 'mixed li: text after the nested list is left too (negative)', html: '<ul data-t><li>a<ul><li>n</li></ul>b</li></ul>', expect: '<ul><li>a<ul><li>n</li></ul>b</li></ul>' },
	{ name: 'text deep in a mark directly in the root', seed: 'deep', html: '<p>a</p><strong><em>deep</em></strong>', expect: '<p>a</p><p><strong><em>deep</em></strong></p>' },
];

const N2: NRow[] = [
	{ name: 'list inside p: split around it', html: '<x-p data-t>before<ul><li>x</li></ul>after</x-p>', expect: '<p>before</p><ul><li>x</li></ul><p>after</p>' },
	{ name: 'attributes kept on both halves, id only on the first (RTL)', html: '<x-p data-t class="lead" id="k" dir="rtl" style="color: red;">a<div>b</div>c</x-p>', expect: '<p class="lead" id="k" dir="rtl" style="color: red;">a</p><div>b</div><p class="lead" dir="rtl" style="color: red;">c</p>' },
	{ name: 'block at the start: empty first half removed', html: '<x-p data-t><div>b</div>c</x-p>', expect: '<div>b</div><p>c</p>' },
	{ name: 'block at the end: empty second half removed', html: '<x-p data-t>a<div>b</div></x-p>', expect: '<p>a</p><div>b</div>' },
	{ name: 'block alone: the leaf goes', html: '<x-p data-t><div>b</div></x-p>', expect: '<div>b</div>' },
	{ name: 'inside a mark: the mark is split too', html: '<x-p data-t><strong>a<div>b</div>c</strong></x-p>', expect: '<p><strong>a</strong></p><div>b</div><p><strong>c</strong></p>' },
	{ name: 'id moves to the second half when the first is empty', html: '<x-p data-t id="k"><div>b</div>c</x-p>', expect: '<div>b</div><p id="k">c</p>' },
	{ name: 'two blocks', html: '<x-p data-t>a<div>b</div>c<div>d</div>e</x-p>', expect: '<p>a</p><div>b</div><p>c</p><div>d</div><p>e</p>' },
	{ name: 'p inside a heading', html: '<h2 data-t>a<p>b</p>c</h2>', expect: '<h2>a</h2><p>b</p><h2>c</h2>' },
	{ name: 'table inside a heading', html: `<h3 data-t>x<table>${TABLE('c')}</table></h3>`, expect: `<h3>x</h3><table>${TABLE('c')}</table>` },
	{ name: 'hr inside pre', html: '<pre data-t>a<hr>b</pre>', expect: '<pre>a</pre><hr><pre>b</pre>' },
	{ name: 'caption: blocks become lines', html: `<table data-t><caption>Cap<p>one</p><p>two</p></caption>${TABLE('c')}</table>`, expect: `<table><caption>Cap<br>one<br>two</caption>${TABLE('c')}</table>` },
	{ name: 'figcaption: a list becomes lines', html: '<figure data-t><img src="a.png"><figcaption><ul><li>x</li><li>y</li></ul></figcaption></figure>', expect: '<figure><img src="a.png"><figcaption>x<br>y</figcaption></figure>' },
	{ name: 'summary: a div becomes a line', html: '<details data-t><summary>S<div>d</div></summary><p>body</p></details>', expect: '<details><summary>S<br>d</summary><p>body</p></details>' },
	{ name: 'dt: an hr becomes one line break', html: '<dl data-t><dt>term<hr>more</dt><dd>d</dd></dl>', expect: '<dl><dt>term<br>more</dt><dd>d</dd></dl>' },
	{ name: 'the hoisted block is normalised too', html: '<x-p data-t>a<blockquote><b>x</b></blockquote></x-p>', expect: '<p>a</p><blockquote><strong>x</strong></blockquote>' },
	{ name: 'a leaf of inline content is left (negative)', html: '<p data-t>plain <strong>text</strong></p>', expect: '<p>plain <strong>text</strong></p>' },
	{ name: 'caret in the first half', html: '<x-p data-t>be|fore<div>b</div>after</x-p>', expect: '<p>be|fore</p><div>b</div><p>after</p>' },
	{ name: 'caret in the second half', html: '<x-p data-t>a<div>b</div>af|ter</x-p>', expect: '<p>a</p><div>b</div><p>af|ter</p>' },
	{ name: 'an untouched leaf holding a block is left', html: '<x-p>a<div>b</div></x-p><p data-t>x</p>', expect: '<x-p>a<div>b</div></x-p><p>x</p>' },
	{ name: 'a link is split with its attributes, id on the first part only', html: '<x-p data-t><a href="#l" id="a1">see<div>b</div>more</a></x-p>', expect: '<p><a href="#l" id="a1">see</a></p><div>b</div><p><a href="#l">more</a></p>' },
	{ name: 'R5-2 shape: a list inside a <br> paragraph keeps document order', html: '<x-p data-t>first line<br>second line<ul><li>x</li></ul></x-p>', expect: '<p>first line<br>second line</p><ul><li>x</li></ul>' },
	{ name: 'embed inside a caption goes after the table', html: `<table data-t><caption>c<div data-bf-embed="">e</div></caption>${TABLE('x')}</table>`, expect: `<table><caption>c</caption>${TABLE('x')}</table><div data-bf-embed="">e</div>` },
];

const N9: NRow[] = [
	{ name: 'text directly in ul goes in an item', html: '<ul data-t>stray<li>a</li></ul>', expect: '<ul><li>stray</li><li>a</li></ul>' },
	{ name: 'nested list after an item moves into it', html: '<ul data-t><li>a</li><ul><li>b</li></ul></ul>', expect: '<ul><li>a<ul><li>b</li></ul></li></ul>' },
	{ name: 'nested list first gets its own item', html: '<ul data-t><ul><li>b</li></ul><li>a</li></ul>', expect: '<ul><li><ul><li>b</li></ul></li><li>a</li></ul>' },
	{ name: 'p directly in ol goes in an item', html: '<ol data-t><li>a</li><p>para</p></ol>', expect: '<ol><li>a</li><li><p>para</p></li></ol>' },
	{ name: 'a run of inline goes in one new item (normalised)', html: '<ul data-t><li>a</li>one <b>two</b><li>c</li></ul>', expect: '<ul><li>a</li><li>one <strong>two</strong></li><li>c</li></ul>' },
	{ name: 'whitespace between items is left (negative)', html: '<ul data-t>\n<li>a</li>\n</ul>', expect: '<ul>\n<li>a</li>\n</ul>' },
	{ name: 'a list of whitespace is removed', html: '<ul data-t> </ul>', expect: '' },
	{ name: 'an empty list is removed', html: '<ol data-t></ol>', expect: '' },
	{ name: 'adjacent touched lists merge', html: '<ul data-t><li>a</li></ul><ul data-t><li>b</li></ul>', expect: '<ul><li>a</li><li>b</li></ul>' },
	{ name: 'a created list merges with a changed one', html: '<ul data-t><li>a</li></ul><ul data-c><li>b</li></ul>', expect: '<ul><li>a</li><li>b</li></ul>' },
	{ name: 'no merge with an untouched list (negative)', html: '<ul data-t><li>a</li></ul><ul><li>b</li></ul>', expect: '<ul><li>a</li></ul><ul><li>b</li></ul>' },
	{ name: 'no merge across tags (negative)', html: '<ul data-t><li>a</li></ul><ol data-t><li>b</li></ol>', expect: '<ul><li>a</li></ul><ol><li>b</li></ol>' },
	{ name: 'no merge with different attributes (negative)', html: '<ul data-t class="x"><li>a</li></ul><ul data-t><li>b</li></ul>', expect: '<ul class="x"><li>a</li></ul><ul><li>b</li></ul>' },
	{ name: 'merge across whitespace', html: '<ul data-t><li>a</li></ul>\n<ul data-t><li>b</li></ul>', expect: '<ul><li>a</li><li>b</li></ul>' },
	{ name: 'the list of a touched item is in scope', html: '<ul><li data-t>a</li>stray</ul>', expect: '<ul><li>a</li><li>stray</li></ul>' },
	{ name: 'dl is not changed by N9 (negative)', html: '<dl data-t>text<dt>t</dt></dl>', expect: '<dl>text<dt>t</dt></dl>' },
	{ name: 'style compared by declarations; first list attributes win', html: '<ul data-t style="color: red; margin: 0;"><li>a</li></ul><ul data-t style="margin: 0; color: red;"><li>b</li></ul>', expect: '<ul style="color: red; margin: 0;"><li>a</li><li>b</li></ul>' },
	{ name: 'caret moves with the stray text', html: '<ul data-t>st|ray<li>a</li></ul>', expect: '<ul><li>st|ray</li><li>a</li></ul>' },
	{ name: 'RTL lists merge keeping dir', html: '<ol data-t dir="rtl"><li>א</li></ol><ol data-c dir="rtl"><li>ב</li></ol>', expect: '<ol dir="rtl"><li>א</li><li>ב</li></ol>' },
	{ name: 'three touched lists become one', html: '<ul data-t><li>a</li></ul><ul data-t><li>b</li></ul><ul data-t><li>c</li></ul>', expect: '<ul><li>a</li><li>b</li><li>c</li></ul>' },
	{ name: 'a nested list in the touched subtree is fixed too', html: '<ul data-t><li>a<ol>x<li>b</li></ol></li></ul>', expect: '<ul><li>a<ol><li>x</li><li>b</li></ol></li></ul>' },
];

const N8: NRow[] = [
	{ name: 'a second caption joins the first', html: `<x-table data-t><x-caption>one</x-caption>${XTABLE('c')}<x-caption>two</x-caption></x-table>`, expect: `<table><caption>one<br>two</caption>${TABLE('c')}</table>` },
	{ name: 'the caption moves first', html: `<x-table data-t>${XTABLE('c')}<x-caption>cap</x-caption></x-table>`, expect: `<table><caption>cap</caption>${TABLE('c')}</table>` },
	{ name: 'text directly in the table goes into the previous cell', html: `<x-table data-t>${XTABLE('c')}loose</x-table>`, expect: `<table>${TABLE('cloose')}</table>` },
	{ name: 'text before every cell goes into the first cell', html: `<x-table data-t>lead${XTABLE('c')}</x-table>`, expect: `<table>${TABLE('leadc')}</table>` },
	{ name: 'an empty span in a row is removed', html: '<x-table data-t><x-tbody><x-tr><x-td>a</x-td><span></span><x-td>b</x-td></x-tr></x-tbody></x-table>', expect: '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>' },
	{ name: 'a stray br in a row is removed', html: '<x-table data-t><x-tbody><x-tr><br><x-td>a</x-td></x-tr></x-tbody></x-table>', expect: `<table>${TABLE('a')}</table>` },
	{ name: 'whitespace between table parts is kept (negative)', html: '<table data-t>\n<tbody>\n<tr><td>a</td></tr>\n</tbody>\n</table>', expect: '<table>\n<tbody>\n<tr><td>a</td></tr>\n</tbody>\n</table>' },
	{ name: 'an element in tbody goes into the previous cell', html: '<x-table data-t><x-tbody><x-tr><x-td>a</x-td></x-tr><strong>b</strong></x-tbody></x-table>', expect: `<table>${TABLE('a<strong>b</strong>')}</table>` },
	{ name: 'a br after a touched table is removed', html: `<table data-t>${TABLE('a')}</table><br><p>x</p>`, expect: `<table>${TABLE('a')}</table><p>x</p>` },
	{ name: 'a br before a touched table is removed', html: `<p>x</p><br><table data-t>${TABLE('a')}</table>`, expect: `<p>x</p><table>${TABLE('a')}</table>` },
	{ name: 'a br beside an untouched table is kept (negative)', html: `<table>${TABLE('a')}</table><br><p data-t>x</p>`, expect: `<table>${TABLE('a')}</table><br><p>x</p>` },
	{ name: 'the table of a touched cell is in scope', html: '<x-table><x-tbody><x-tr><x-td data-t>a</x-td></x-tr></x-tbody><x-caption>late</x-caption></x-table>', expect: `<table><caption>late</caption>${TABLE('a')}</table>` },
	{ name: 'no cell: stray text is left (never adds cells)', html: '<x-table data-t>text</x-table>', expect: '<x-table>text</x-table>' },
	{ name: 'an empty second caption adds no line break', html: `<x-table data-t><x-caption>one</x-caption><x-caption></x-caption>${XTABLE('c')}<x-caption>three</x-caption></x-table>`, expect: `<table><caption>one<br>three</caption>${TABLE('c')}</table>` },
	{ name: 'caret moves with stray text into the cell', html: `<x-table data-t>${XTABLE('c')}lo|ose</x-table>`, expect: `<table>${TABLE('clo|ose')}</table>` },
	{ name: 'a nested table keeps its stray text', html: `<x-table data-t><x-tbody><x-tr><x-td>o<x-table>${XTABLE('i')}s</x-table></x-td></x-tr></x-tbody></x-table>`, expect: `<table><tbody><tr><td>o<table>${TABLE('is')}</table></td></tr></tbody></table>` },
	{ name: 'RTL caption keeps its attributes when another joins', html: `<x-table data-t><x-caption dir="rtl">א</x-caption>${XTABLE('c')}<x-caption>ב</x-caption></x-table>`, expect: `<table><caption dir="rtl">א<br>ב</caption>${TABLE('c')}</table>` },
];

const N10: NRow[] = [
	{ name: 'an empty quote is removed', html: '<blockquote data-t></blockquote>', expect: '' },
	{ name: 'a quote holding an empty p is removed', html: '<blockquote data-t><p></p></blockquote>', expect: '' },
	{ name: 'a quote of whitespace is removed', html: '<blockquote data-t> </blockquote>', expect: '' },
	{ name: 'a quote holding a placeholder br is kept (negative)', html: '<blockquote data-t><p><br></p></blockquote>', expect: '<blockquote><p><br></p></blockquote>' },
	{ name: 'a quote holding the caret is kept', rule: 'N3', html: '<blockquote data-t><p>|</p></blockquote>', expect: '<blockquote><p>|<br></p></blockquote>' },
	{ name: 'an untouched empty quote is kept (negative)', html: '<blockquote></blockquote><p data-t>x</p>', expect: '<blockquote></blockquote><p>x</p>' },
	{ name: 'a created quote in a quote is unwrapped', html: '<blockquote data-t><blockquote data-c><p>a</p></blockquote></blockquote>', expect: '<blockquote><p>a</p></blockquote>' },
	{ name: 'an author quote in a quote is kept (negative)', html: '<blockquote data-t><blockquote><p>a</p></blockquote></blockquote>', expect: '<blockquote><blockquote><p>a</p></blockquote></blockquote>' },
	{ name: 'an inner quote with attributes is kept', html: '<blockquote data-t><blockquote data-c class="pull"><p>a</p></blockquote></blockquote>', expect: '<blockquote><blockquote class="pull"><p>a</p></blockquote></blockquote>' },
	{ name: 'an outer quote with attributes keeps its inner quote', html: '<blockquote data-t cite="x"><blockquote data-c><p>a</p></blockquote></blockquote>', expect: '<blockquote cite="x"><blockquote><p>a</p></blockquote></blockquote>' },
	{ name: 'the quote of a touched leaf is in scope', html: '<blockquote><p data-t></p></blockquote>', expect: '' },
	{ name: 'a quote holding an image is kept', html: '<blockquote data-t><img src="a.png"></blockquote>', expect: '<blockquote><img src="a.png"></blockquote>' },
	{ name: 'a quote holding a no-break space is kept', html: '<blockquote data-t>&nbsp;</blockquote>', expect: '<blockquote>&nbsp;</blockquote>' },
	{ name: 'a quote holding an anchor is kept (and gets a placeholder)', rule: 'N3', html: '<blockquote data-t><a id="x"></a></blockquote>', expect: '<blockquote><a id="x"></a><br></blockquote>' },
	{ name: 'an empty quote inside a quote goes', html: '<blockquote data-t><p>a</p><blockquote></blockquote></blockquote>', expect: '<blockquote><p>a</p></blockquote>' },
	{ name: 'unwrapping keeps the caret', html: '<blockquote data-t><p>a</p><blockquote data-c><p>b|</p></blockquote></blockquote>', expect: '<blockquote><p>a</p><p>b|</p></blockquote>' },
	{ name: 'RTL quote with content is kept', html: '<blockquote data-t dir="rtl"><p>שלום</p></blockquote>', expect: '<blockquote dir="rtl"><p>שלום</p></blockquote>' },
];

const N4: NRow[] = [
	{ name: 'adjacent same marks merge', html: '<p data-t><strong>a</strong><strong>b</strong></p>', expect: '<p><strong>ab</strong></p>' },
	{ name: 'a space between keeps them apart (negative)', html: '<p data-t><strong>a</strong> <strong>b</strong></p>', expect: '<p><strong>a</strong> <strong>b</strong></p>' },
	{ name: 'different marks stay (negative)', html: '<p data-t><strong>a</strong><em>b</em></p>', expect: '<p><strong>a</strong><em>b</em></p>' },
	{ name: 'style spans merge by declarations', html: '<p data-t><span style="color: red; font-size: 12px;">a</span><span style="font-size: 12px; color: red;">b</span></p>', expect: '<p><span style="color: red; font-size: 12px;">ab</span></p>' },
	{ name: 'different style spans stay (negative)', html: '<p data-t><span style="color: red;">a</span><span style="color: blue;">b</span></p>', expect: '<p><span style="color: red;">a</span><span style="color: blue;">b</span></p>' },
	{ name: 'an empty mark goes', html: '<p data-t>a<strong></strong>b</p>', expect: '<p>ab</p>' },
	{ name: 'an empty link goes', html: '<p data-t>a<a href="#x"></a></p>', expect: '<p>a</p>' },
	{ name: 'an empty anchor with an id is kept', html: '<p data-t>a<a id="x"></a></p>', expect: '<p>a<a id="x"></a></p>' },
	{ name: 'an icon is kept', html: '<p data-t><i class="fa fa-star"></i> text</p>', expect: '<p><i class="fa fa-star"></i> text</p>' },
	{ name: 'a mark inside the same mark is unwrapped', html: '<p data-t><strong>a<strong>b</strong>c</strong></p>', expect: '<p><strong>abc</strong></p>' },
	{ name: 'indirectly nested through a link', html: '<p data-t><em>a<a href="#l"><em>b</em></a></em></p>', expect: '<p><em>a<a href="#l">b</a></em></p>' },
	{ name: 'links never merge (negative)', html: '<p data-t><a href="#l">a</a><a href="#l">b</a></p>', expect: '<p><a href="#l">a</a><a href="#l">b</a></p>' },
	{ name: 'classed spans never merge (negative)', html: '<p data-t><span class="x">a</span><span class="x">b</span></p>', expect: '<p><span class="x">a</span><span class="x">b</span></p>' },
	{ name: 'merging goes on inside', html: '<p data-t><strong><em>a</em></strong><strong><em>b</em></strong></p>', expect: '<p><strong><em>ab</em></strong></p>' },
	{ name: '<b> beside <strong> merges after N5', html: '<p data-t><b>a</b><strong>b</strong></p>', expect: '<p><strong>ab</strong></p>' },
	{ name: 'a mark holding only a space is kept', html: '<p data-t>a<strong> </strong>b</p>', expect: '<p>a<strong> </strong>b</p>' },
	{ name: 'caret survives a merge', html: '<p data-t><strong>a</strong><strong>|b</strong></p>', expect: '<p><strong>a|b</strong></p>' },
	{ name: 'untouched neighbour keeps its adjacent marks', html: '<p><strong>a</strong><strong>b</strong></p><p data-t>x</p>', expect: '<p><strong>a</strong><strong>b</strong></p><p>x</p>' },
	{ name: 'mixed td: its inline children are normalised, its paragraph is not', html: `<table>${TABLE('<b data-t>x</b><p><b>y</b></p>')}</table>`, expect: `<table>${TABLE('<strong>x</strong><p><b>y</b></p>')}</table>`, rule: 'N5' },
	{ name: 'mixed li: its inline children are normalised', html: '<ul><li data-t><strong>a</strong><strong>b</strong><ul><li>n</li></ul></li></ul>', expect: '<ul><li><strong>ab</strong><ul><li>n</li></ul></li></ul>' },
	{ name: 'merge keeps the attributes of the mark (title)', html: '<p data-t><em title="t">a</em><em title="t">b</em></p>', expect: '<p><em title="t">ab</em></p>' },
];

const N5: NRow[] = [
	{ name: 'b to strong', html: '<p data-t><b>x</b></p>', expect: '<p><strong>x</strong></p>' },
	{ name: 'i to em', html: '<p data-t><i>x</i></p>', expect: '<p><em>x</em></p>' },
	{ name: 'strike to s', html: '<p data-t><strike>x</strike></p>', expect: '<p><s>x</s></p>' },
	{ name: 'u to an underlined span', html: '<p data-t><u>x</u></p>', expect: '<p><span style="text-decoration-line: underline;">x</span></p>' },
	{ name: 'u keeps its style', html: '<p data-t><u style="color: red">x</u></p>', expect: '<p><span style="color: red; text-decoration-line: underline;">x</span></p>' },
	{ name: 'font to a styled span', html: '<p data-t><font face="Arial" size="5" color="#f00">x</font></p>', expect: '<p><span style="font-family: Arial; font-size: x-large; color: #f00;">x</span></p>' },
	{ name: 'font relative size', html: '<p data-t><font size="+1">x</font></p>', expect: '<p><span style="font-size: large;">x</span></p>' },
	{ name: 'font with nothing to map goes (N6)', html: '<p data-t>a<font>x</font></p>', expect: '<p>ax</p>' },
	{ name: 'b with a class is kept (negative)', html: '<p data-t><b class="k">x</b></p>', expect: '<p><b class="k">x</b></p>' },
	{ name: 'u with a class is kept, an annotation such as a misspelling (negative)', html: '<p data-t><u class="spelling">teh</u></p>', expect: '<p><u class="spelling">teh</u></p>' },
	{ name: 'nested b and i both become semantic', html: '<p data-t><b><i>both</i></b></p>', expect: '<p><strong><em>both</em></strong></p>' },
	{ name: 'icon i is kept (negative)', html: '<p data-t><i class="fa fa-star"></i></p>', expect: '<p><i class="fa fa-star"></i></p>' },
	{ name: 'b with an id is kept (negative)', html: '<p data-t><b id="k">x</b></p>', expect: '<p><b id="k">x</b></p>' },
	{ name: 'other attributes carried over (RTL)', html: '<p data-t><b title="t" dir="rtl">x</b></p>', expect: '<p><strong title="t" dir="rtl">x</strong></p>' },
	{ name: 'owner decision 1: untouched block keeps <b>', html: '<p><b>x</b></p><p data-t><b>y</b></p>', expect: '<p><b>x</b></p><p><strong>y</strong></p>' },
	{ name: 'b inside strong ends as one strong', html: '<p data-t><strong>a<b>b</b></strong></p>', expect: '<p><strong>ab</strong></p>' },
	{ name: 'in a touched list item', html: '<ul><li data-t><i>x</i></li></ul>', expect: '<ul><li><em>x</em></li></ul>' },
	{ name: 'in a touched cell', html: `<table>${TABLE('<b data-t>x</b>')}</table>`, expect: `<table>${TABLE('<strong>x</strong>')}</table>` },
	{ name: 'caret survives the retag', html: '<p data-t><b>a|b</b></p>', expect: '<p><strong>a|b</strong></p>' },
	{ name: 'in a caption', html: `<table data-t><caption><b>c</b></caption>${TABLE('x')}</table>`, expect: `<table><caption><strong>c</strong></caption>${TABLE('x')}</table>` },
	{ name: 'u that already says underline', html: '<p data-t><u style="text-decoration-line: underline">x</u></p>', expect: '<p><span style="text-decoration-line: underline;">x</span></p>' },
	{ name: 'font style wins over its attributes', html: '<p data-t><font color="red" style="color: blue">x</font></p>', expect: '<p><span style="color: blue;">x</span></p>' },
	{ name: 'a touched sibling item does not touch the next item', html: '<ul><li data-t><b>a</b></li><li><b>b</b></li></ul>', expect: '<ul><li><strong>a</strong></li><li><b>b</b></li></ul>' },
];

const N6: NRow[] = [
	{ name: 'style="" on the leaf', html: '<p data-t style="">x</p>', expect: '<p>x</p>' },
	{ name: 'class="" on the leaf', html: '<p data-t class="">x</p>', expect: '<p>x</p>' },
	{ name: 'style="" on a mark', html: '<p data-t><strong style="">x</strong></p>', expect: '<p><strong>x</strong></p>' },
	{ name: 'trailing whitespace of style', html: '<p data-t style="color: red; ">x</p>', expect: '<p style="color: red;">x</p>' },
	{ name: 'leading whitespace of style is left (negative)', html: '<p data-t style=" color: red;">x</p>', expect: '<p style=" color: red;">x</p>' },
	{ name: 'a span with no attributes is unwrapped', html: '<p data-t>a<span>b</span>c</p>', expect: '<p>abc</p>' },
	{ name: 'a span left bare by class="" is unwrapped', html: '<p data-t><span class="">x</span></p>', expect: '<p>x</p>' },
	{ name: 'a span left bare by style="" is unwrapped', html: '<p data-t><span style="">x</span></p>', expect: '<p>x</p>' },
	{ name: 'a span with a data attribute is kept (negative)', html: '<p data-t><span data-x="1">x</span></p>', expect: '<p><span data-x="1">x</span></p>' },
	{ name: 'obsolete align goes when text-align was set', html: '<p data-t data-a align="center" style="text-align: center;">x</p>', expect: '<p style="text-align: center;">x</p>' },
	{ name: 'align is kept when the transaction did not align (negative)', html: '<p data-t align="center">x</p>', expect: '<p align="center">x</p>' },
	{ name: 'untouched style="" is kept', html: '<p style="">x</p><p data-t>y</p>', expect: '<p style="">x</p><p>y</p>' },
	{ name: 'whitespace-only style goes', html: '<p data-t style="  ">x</p>', expect: '<p>x</p>' },
	{ name: 'style="" on a touched cell', html: `<table><tbody><tr><td data-t style="">a</td></tr></tbody></table>`, expect: `<table>${TABLE('a')}</table>` },
	{ name: 'style="" on an image in the leaf', html: '<p data-t><img src="a.png" style=""></p>', expect: '<p><img src="a.png"></p>' },
	{ name: 'caret survives unwrapping a span', html: '<p data-t>a<span>b|</span>c</p>', expect: '<p>ab|c</p>' },
	{ name: 'RTL: dir kept, style="" goes', html: '<p data-t dir="rtl" style="">שלום</p>', expect: '<p dir="rtl">שלום</p>' },
];

const N7: NRow[] = [
	{ name: 'provisional nbsp between words becomes a space', html: '<p data-t>one~&nbsp;two</p>', expect: '<p>one two</p>' },
	{ name: 'provisional nbsp at the end stays while typing', html: '<p data-t>one~&nbsp;</p>', expect: '<p>one&nbsp;</p>' },
	{ name: 'provisional nbsp at the end becomes a space at seal', seal: true, html: '<p data-t>one~&nbsp;</p>', expect: '<p>one </p>' },
	{ name: 'provisional nbsp after another space stays', html: '<p data-t>one&nbsp;~&nbsp;two</p>', expect: '<p>one&nbsp;&nbsp;two</p>' },
	{ name: 'across inline boundaries', html: '<p data-t><strong>one</strong>~&nbsp;<em>two</em></p>', expect: '<p><strong>one</strong> <em>two</em></p>' },
	{ name: 'before a line break it stays', html: '<p data-t>one~&nbsp;<br>two</p>', expect: '<p>one&nbsp;<br>two</p>' },
	{ name: 'in pre nothing changes', html: '<pre data-t>one~&nbsp;two</pre>', expect: '<pre>one&nbsp;two</pre>' },
	{ name: 'with white-space: pre-wrap nothing changes', html: '<p data-t style="white-space: pre-wrap;">one~&nbsp;two</p>', expect: '<p style="white-space: pre-wrap;">one&nbsp;two</p>' },
	{ name: 'an author nbsp is never changed', html: '<p data-t>10&nbsp;km</p>', expect: '<p>10&nbsp;km</p>' },
	{ name: 'an author nbsp at the end is never changed, even at seal', seal: true, html: '<p data-t>end&nbsp;</p>', expect: '<p>end&nbsp;</p>' },
	{ name: 'at the leaf start it stays', html: '<p data-t>~&nbsp;word</p>', expect: '<p>&nbsp;word</p>' },
	{ name: 'after a space at the end it stays at seal', seal: true, html: '<p data-t>a ~&nbsp;</p>', expect: '<p>a &nbsp;</p>' },
	{
		name: 'adjacent and empty text nodes are merged',
		invisible: true,
		html: '<p data-t>abc</p>',
		expect: '<p>abc</p>',
		prep: (root) => {
			const t = root.querySelectorAll('p')[2].firstChild as Text;
			t.splitText(1).splitText(1);
			t.after(document.createTextNode(''));
		},
	},
	{ name: 'caret after the provisional space', html: '<p data-t>one~&nbsp;|two</p>', expect: '<p>one |two</p>' },
	{ name: 'an untouched leaf is not looked at', html: '<p>one~&nbsp;two</p><p data-t>x</p>', expect: '<p>one&nbsp;two</p><p>x</p>' },
	{ name: 'RTL words', html: '<p data-t dir="rtl">שלום~&nbsp;עולם</p>', expect: '<p dir="rtl">שלום עולם</p>' },
	{ name: 'beside an image it stays', html: '<p data-t>a~&nbsp;<img src="i.png"></p>', expect: '<p>a&nbsp;<img src="i.png"></p>' },
	{
		name: 'caret kept through a text merge',
		invisible: true,
		html: '<p data-t>ab|cd</p>',
		expect: '<p>ab|cd</p>',
		prep: (root) => (root.querySelectorAll('p')[2].firstChild as Text).splitText(1),
	},
];

const N3: NRow[] = [
	{ name: 'empty p gets a placeholder', html: '<p data-t></p>', expect: '<p><br></p>' },
	{ name: 'whitespace-only p gets a placeholder', html: '<p data-t> </p>', expect: '<p><br></p>' },
	{ name: 'trailing br after text goes', html: '<p data-t>text<br></p>', expect: '<p>text</p>' },
	{ name: 'a blank last line is kept (negative)', html: '<p data-t>text<br><br></p>', expect: '<p>text<br><br></p>' },
	{ name: 'a br between lines is kept (negative)', html: '<p data-t>a<br>b</p>', expect: '<p>a<br>b</p>' },
	{ name: 'trailing br inside a mark goes', html: '<p data-t><strong>a<br></strong></p>', expect: '<p><strong>a</strong></p>' },
	{ name: 'trailing br in its own mark goes with the mark', html: '<p data-t>a<strong><br></strong></p>', expect: '<p>a</p>' },
	{ name: 'empty cell without the caret is truly empty', html: '<table><tbody><tr><td data-t><br></td></tr></tbody></table>', expect: `<table>${TABLE('')}</table>` },
	{ name: 'empty cell holding the caret gets a placeholder', html: '<table><tbody><tr><td data-t>|</td></tr></tbody></table>', expect: `<table>${TABLE('|<br>')}</table>` },
	{ name: 'empty li gets a placeholder', html: '<ul><li data-t></li></ul>', expect: '<ul><li><br></li></ul>' },
	{ name: 'two placeholders become one', html: '<p data-t><br><br></p>', expect: '<p><br></p>' },
	{ name: 'untouched author <p></p> is kept', html: '<p></p><p data-t>x</p>', expect: '<p></p><p>x</p>' },
	{ name: 'a nbsp-only p is not empty (negative)', html: '<p data-t>&nbsp;</p>', expect: '<p>&nbsp;</p>' },
	{ name: 'trailing br after an image goes', html: '<p data-t><img src="a.png"><br></p>', expect: '<p><img src="a.png"></p>' },
	{ name: 'an anchor is kept in an empty leaf', html: '<p data-t><a id="x"></a></p>', expect: '<p><a id="x"></a><br></p>' },
	{ name: 'a typing line is left as it is', html: TYPING.replace('<p ', '<p data-t '), expect: TYPING },
	{ name: 'empty pre gets a placeholder', html: '<pre data-t></pre>', expect: '<pre><br></pre>' },
	{ name: 'caret goes before the placeholder', html: '<p data-t><strong>|</strong></p>', expect: '<p>|<br></p>' },
	{ name: 'RTL empty p keeps dir', html: '<p data-t dir="rtl"></p>', expect: '<p dir="rtl"><br></p>' },
	{ name: 'br after br in a mark is kept (negative)', html: '<p data-t>a<br><strong><br></strong></p>', expect: '<p>a<br><strong><br></strong></p>' },
	{ name: 'empty caption gets a placeholder', html: `<table><caption data-t></caption>${TABLE('x')}</table>`, expect: `<table><caption><br></caption>${TABLE('x')}</table>` },
	{ name: 'a caption keeps its lines, without the break that only held an empty last line open', html: `<table><caption data-t>Cap<br>Next<br></caption>${TABLE('x')}</table><table><caption data-t>Cap<br><br></caption>${TABLE('y')}</table>`, expect: `<table><caption>Cap<br>Next</caption>${TABLE('x')}</table><table><caption>Cap<br><br></caption>${TABLE('y')}</table>` },
	{ name: 'an untouched author trailing br is kept (negative)', html: '<p>and the second<br></p><p data-t>x</p>', expect: '<p>and the second<br></p><p>x</p>' },
	// A mixed holder: a br ending the text before a nested list makes no line (BUG-7: the new item's line once typed in)
	{ name: 'mixed li: a br after text before the nested list goes', html: '<ul><li data-t>X<br><ul><li>n</li></ul></li></ul>', expect: '<ul><li>X<ul><li>n</li></ul></li></ul>' },
	{ name: 'mixed li: a br alone before the nested list is kept (the empty line)', html: '<ul><li data-t><br><ul><li>n</li></ul></li></ul>', expect: '<ul><li><br><ul><li>n</li></ul></li></ul>' },
	{ name: 'mixed li: a blank line before the nested list is kept (negative)', html: '<ul><li data-t>X<br><br><ul><li>n</li></ul></li></ul>', expect: '<ul><li>X<br><br><ul><li>n</li></ul></li></ul>' },
];

const RULES: Array<[string, NRow[]]> = [
	['N1', N1],
	['N2', N2],
	['N3', N3],
	['N4', N4],
	['N5', N5],
	['N6', N6],
	['N7', N7],
	['N8', N8],
	['N9', N9],
	['N10', N10],
];

for (const [rule, rows] of RULES) {
	describe(`normalise ${rule}`, () => {
		it('has at least 15 rows', () => expect(rows.length).toBeGreaterThanOrEqual(15));
		for (const row of rows) {
			it(row.name, () => {
				const o = run(row);
				// Locality: the untouched sentinel blocks come out byte-identical
				expect(o.sentinelsKept, `sentinels changed: ${o.after}`).toBe(true);
				expect(o.middle).toBe(canonical(row.expect));
				const visible = o.before !== o.after;
				expect(o.changed).toBe(visible || !!row.invisible);
				// validate is the same rules in check-only mode
				if (o.changed) expect(o.violationsBefore.map((v) => v.rule)).toContain(row.rule ?? rule);
				else expect(o.violationsBefore).toEqual([]);
				expect(o.violationsAfter).toEqual([]);
				// Idempotent
				expect(o.again).toBe(false);
				expect(o.afterAgain).toBe(o.after);
			});
		}
	});
}

describe('normalise: context and contract', () => {
	const make = (html: string): HTMLElement => {
		const root = document.createElement('div');
		root.setAttribute(ROOT_ATTR, '');
		root.innerHTML = html;
		document.body.appendChild(root);
		return root;
	};

	it('clears the provisional space when it is used, and at seal', () => {
		const root = make('<p>a\u00a0b</p><p>c\u00a0</p>');
		const [p1, p2] = Array.from(root.children);
		const ctx = { root, provisionalSpace: { node: p1.firstChild!, offset: 1 } as DomPoint | null };
		normalise([p1], ctx);
		expect(ctx.provisionalSpace).toBeNull();
		const ctx2 = { root, provisionalSpace: { node: p2.firstChild!, offset: 1 } as DomPoint | null, seal: true };
		normalise([p2], ctx2);
		expect(ctx2.provisionalSpace).toBeNull();
		const ctx3 = { root, provisionalSpace: { node: p2.firstChild!, offset: 1 } as DomPoint | null };
		root.querySelectorAll('p')[1].firstChild!.textContent = 'c\u00a0';
		normalise([p2], ctx3);
		expect(ctx3.provisionalSpace).not.toBeNull();
		root.remove();
	});

	it('keeps an element-container point through a wrap (N1)', () => {
		const root = make('<p>a</p>xy');
		const text = root.lastChild!;
		const pt: DomPoint = { node: root, offset: 1 };
		normalise([text], { root, points: [pt] });
		expect(root.innerHTML).toBe('<p>a</p><p>xy</p>');
		expect(pt.node).toBe(root.lastChild);
		expect(pt.offset).toBe(0);
		root.remove();
	});

	it('keeps a point at the end of a removed mark', () => {
		const root = make('<p>a<strong></strong></p>');
		const strong = root.querySelector('strong')!;
		const pt: DomPoint = { node: strong, offset: 0 };
		normalise([root.firstChild!], { root, points: [pt] });
		expect(root.innerHTML).toBe('<p>a</p>');
		expect(pt.node).toBe(root.firstChild);
		expect(pt.offset).toBe(1);
		root.remove();
	});

	it('a touched inline node stands for its leaf even after it is retagged', () => {
		const root = make('<p><b>x</b><b>y</b></p>');
		const b = root.querySelector('b')!;
		expect(normalise([b], { root })).toBe(true);
		expect(root.innerHTML).toBe('<p><strong>xy</strong></p>');
		expect(normalise([b], { root })).toBe(false);
		root.remove();
	});

	it('touches nothing when the touched node is outside the root', () => {
		const root = make('<p><b>x</b></p>');
		const other = document.createElement('p');
		other.innerHTML = '<b>y</b>';
		expect(normalise([other], { root })).toBe(false);
		expect(other.innerHTML).toBe('<b>y</b>');
		root.remove();
	});

	it('does not enter atoms (svg, contenteditable=false, embeds)', () => {
		const html =
			'<p><svg><text>x</text></svg><span contenteditable="false"><b>y</b><span></span></span></p><div data-bf-embed=""><p></p><b>z</b></div>';
		const root = make(html);
		normalise([root], { root });
		expect(root.innerHTML).toBe(html);
		root.remove();
	});

	it('round-trip contract: a touched block changes, every other top-level block is byte-identical', () => {
		for (const html of CORPUS) {
			const root = make(html);
			const blocks = Array.from(root.children);
			for (let k = 0; k < blocks.length; k++) {
				root.innerHTML = html;
				const kids = Array.from(root.children);
				const before = kids.map((c) => c.outerHTML);
				normalise([kids[k]], { root });
				const now = Array.from(root.children);
				// Untouched blocks: same elements, same HTML
				for (let j = 0; j < kids.length; j++) {
					if (j === k) continue;
					expect(kids[j].isConnected, `block ${j} of ${html}`).toBe(true);
					expect(kids[j].outerHTML).toBe(before[j]);
				}
				expect(now.length).toBeGreaterThanOrEqual(kids.length - 1);
			}
			root.remove();
		}
	});

	it('idempotence over the corpus (whole column touched), and validate(normalise(x)) is empty', () => {
		for (const html of CORPUS) {
			const root = make(html);
			normalise([root], { root });
			const once = root.innerHTML;
			expect(normalise([root], { root }), html).toBe(false);
			expect(root.innerHTML).toBe(once);
			expect(validate(root), html).toEqual([]);
			root.remove();
		}
	});

	it('idempotence over the corpus, one block at a time', () => {
		for (const html of CORPUS) {
			const root = make(html);
			const n = root.children.length;
			for (let k = 0; k < n; k++) {
				root.innerHTML = html;
				const block = root.children[k];
				normalise([block], { root });
				const once = root.innerHTML;
				const touched = block.isConnected ? [block] : [];
				expect(normalise(touched, { root })).toBe(false);
				expect(root.innerHTML).toBe(once);
				expect(validate(root, { touched })).toEqual([]);
			}
			root.remove();
		}
	});
});

describe('validate', () => {
	const make = (html: string): HTMLElement => {
		const root = document.createElement('div');
		root.setAttribute(ROOT_ATTR, '');
		root.innerHTML = html;
		return root;
	};

	it('never changes the tree', () => {
		const html = '<p><b>x</b><span>y</span></p>z<ul>s<li></li></ul>';
		const root = make(html);
		const v = validate(root);
		expect(v.length).toBeGreaterThan(0);
		expect(root.innerHTML).toBe(html);
	});

	it('reports the original nodes', () => {
		const root = make('<p><b>x</b></p>');
		const v = validate(root);
		expect(v).toHaveLength(1);
		expect(v[0].rule).toBe('N5');
		expect(v[0].node).toBe(root.querySelector('b'));
	});

	it('checks only the touched blocks when given', () => {
		const root = make('<p><b>x</b></p><p>y</p>');
		expect(validate(root, { touched: [root.lastChild!] })).toEqual([]);
		expect(validate(root, { touched: [root.firstChild!] }).map((v) => v.rule)).toEqual(['N5']);
	});

	it('reports zero-width characters in touched content', () => {
		const root = make('<p>a​b</p><p>c﻿</p>');
		expect(validate(root, { touched: [root.firstChild!] }).map((v) => v.rule)).toEqual(['zero-width']);
	});

	it('reports editor markers in serialised output only', () => {
		const root = make(`${TYPING}<p class="bf-selected">x</p>`);
		expect(validate(root).filter((v) => v.rule === 'ui-marker')).toEqual([]);
		expect(validate(root, { serialised: true }).filter((v) => v.rule === 'ui-marker')).toHaveLength(2);
	});

	it('an empty leaf without a caret position is a violation', () => {
		const root = make('<p></p>');
		expect(validate(root).map((v) => v.rule)).toEqual(['N3']);
	});

	it('legacy tags in a touched block are violations', () => {
		const root = make('<p><b>1</b><i>2</i><u>3</u><strike>4</strike><font>5</font></p>');
		expect(validate(root).filter((v) => v.rule === 'N5')).toHaveLength(5);
	});
});
