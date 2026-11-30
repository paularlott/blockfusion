/**
 * Structural primitives (src/edit/dom.ts, CORE-PLAN 2.9) as Level A rows:
 * a marked fixture, a primitive run in a transaction, the touched blocks
 * normalised as the editor does, and the result with the caret drawn in.
 * Covers the Enter context table (2.10), delete boundary pairs, the table
 * rules of deleteRange, fragments (paste) and block atoms.
 */
import { describe, expect, it } from 'vitest';
import { afterInlineAtom, deleteInline, deleteRange, iconBeside, insertBlockAtom, itemBefore, insertFragment, insertLineBreak, insertText, joinBackward, joinForward, splitBlock } from '../../src/edit/dom';
import { normaliseSel } from '../../src/edit/sel-points';
import { Transaction, type Tr } from '../../src/edit/transaction';
import { load, print } from './sel-markers';

type Op = (tr: Tr) => unknown;

function run(marked: string, op: Op): string {
	const { root, sel } = load(marked);
	const tr = new Transaction(document, root, 'c', sel, null);
	op(tr);
	const touched = [...tr.touched].filter((n) => n.isConnected && root.contains(n));
	const out = touched.length ? normaliseSel(touched, { root, created: tr.made }, tr.sel).sel : tr.sel;
	return print(root, out);
}

const frag = (html: string) => {
	const t = document.createElement('template');
	t.innerHTML = html;
	return t.content;
};

const rows = (name: string, op: Op, table: Array<[string, string]>) =>
	describe(name, () => {
		for (const [html, want] of table) it(html, () => expect(run(html, op)).toBe(want));
	});

rows('splitBlock (Enter by context)', (tr) => splitBlock(tr), [
	// p: start, middle, end, attributes cloned without the id
	['<p>|alpha</p>', '<p><br></p><p>|alpha</p>'],
	['<p>al|pha</p>', '<p>al</p><p>|pha</p>'],
	['<p>alpha|</p>', '<p>alpha</p><p>|<br></p>'],
	['<p class="lead" id="x" dir="rtl">ab|cd</p>', '<p class="lead" id="x" dir="rtl">ab</p><p class="lead" dir="rtl">|cd</p>'],
	// Inline elements open at the caret are carried to both halves
	['<p>abc <span style="color: red;">red |text</span> end</p>', '<p>abc <span style="color: red;">red </span></p><p><span style="color: red;">|text</span> end</p>'],
	['<p><a href="#l">li|nk</a></p>', '<p><a href="#l">li</a></p><p><a href="#l">|nk</a></p>'],
	// Headings: the end gives a paragraph (direction and alignment carried), the start an empty paragraph before
	['<h2 class="t" dir="rtl" style="text-align: center;">Head|</h2>', '<h2 class="t" dir="rtl" style="text-align: center;">Head</h2><p dir="rtl" style="text-align: center;">|<br></p>'],
	['<h2>|Head</h2>', '<p><br></p><h2>|Head</h2>'],
	['<h2>He|ad</h2>', '<h2>He</h2><h2>|ad</h2>'],
	// One-block holders: a line break
	['<table><caption>Cap|</caption><tbody><tr><td>a</td></tr></tbody></table>', '<table><caption>Cap<br>|<br></caption><tbody><tr><td>a</td></tr></tbody></table>'],
	['<table><tbody><tr><td>ce|ll</td></tr></tbody></table>', '<table><tbody><tr><td>ce<br>|ll</td></tr></tbody></table>'],
	['<figure><figcaption>ca|p</figcaption></figure>', '<figure><figcaption>ca<br>|p</figcaption></figure>'],
	['<dl><dt>te|rm</dt><dd>d</dd></dl>', '<dl><dt>te<br>|rm</dt><dd>d</dd></dl>'],
	// A cell of paragraphs splits the paragraph
	['<table><tbody><tr><td><p>fi|rst</p></td></tr></tbody></table>', '<table><tbody><tr><td><p>fi</p><p>|rst</p></td></tr></tbody></table>'],
	// pre: a newline (two at the end)
	['<pre>line 1\nli|ne 2</pre>', '<pre>line 1\nli\n|ne 2</pre>'],
	['<pre>line|</pre>', '<pre>line\n|\n</pre>'],
	['<pre>|line</pre>', '<p><br></p><pre>|line</pre>'],
	// Lists
	['<ul><li>o|ne</li></ul>', '<ul><li>o</li><li>|ne</li></ul>'],
	['<ul><li>one|</li></ul>', '<ul><li>one</li><li>|<br></li></ul>'],
	['<ul><li>one</li><li>|</li><li>three</li></ul>', '<ul><li>one</li></ul><p>|<br></p><ul><li>three</li></ul>'],
	['<ul><li>one</li><li>|</li></ul>', '<ul><li>one</li></ul><p>|<br></p>'],
	['<ul><li>outer<ul><li>inner</li><li>|</li></ul></li></ul>', '<ul><li>outer<ul><li>inner</li></ul></li><li>|<br></li></ul>'],
	['<ul><li>ou|ter<ul><li>inner</li></ul></li></ul>', '<ul><li>ou</li><li>|ter<ul><li>inner</li></ul></li></ul>'],
	// Quotes: an empty line leaves, splitting the quote
	['<blockquote><p>one</p><p>|</p></blockquote>', '<blockquote><p>one</p></blockquote><p>|<br></p>'],
	['<blockquote><p>one</p><p>|</p><p>three</p></blockquote>', '<blockquote><p>one</p></blockquote><p>|<br></p><blockquote><p>three</p></blockquote>'],
	['<blockquote><p>tw|o</p></blockquote>', '<blockquote><p>tw</p><p>|o</p></blockquote>'],
	['<blockquote>ba|re</blockquote>', '<blockquote><p>ba</p><p>|re</p></blockquote>'],
	// Author divs split like paragraphs
	['<div class="box">te|xt</div>', '<div class="box">te</div><div class="box">|xt</div>'],
	// A typing line becomes a paragraph
	['<p data-bf-typing="" data-bf-ui="data-bf-typing">ab|</p>', '<p>ab</p><p>|<br></p>'],
	// A range goes first
	['<p>a[bc</p><p>de]f</p>', '<p>a</p><p>|f</p>'],
]);

rows('insertLineBreak', (tr) => insertLineBreak(tr), [
	['<p>ab|cd</p>', '<p>ab<br>|cd</p>'],
	['<p>abcd|</p>', '<p>abcd<br>|<br></p>'],
	// An empty paragraph holds one placeholder only (N3): no blank line in it
	['<p>|<br></p>', '<p>|<br></p>'],
	['<p>abc <span style="color: red;">red |text</span></p>', '<p>abc <span style="color: red;">red <br>|text</span></p>'],
	['<pre>ab|cd</pre>', '<pre>ab\n|cd</pre>'],
]);

rows('insertText', (tr) => insertText(tr, 'x'), [
	['<p>ab|cd</p>', '<p>abx|cd</p>'],
	['<p>|<br></p>', '<p>x|</p>'],
	// At the end of a link: after it
	['<p>see <a href="#l">link|</a> end</p>', '<p>see <a href="#l">link</a>x| end</p>'],
	['<p><strong>see <a href="#l">link|</a></strong></p>', '<p><strong>see <a href="#l">link</a>x|</strong></p>'],
	['<p>a</p>[<hr>]<p>b</p>', '<p>a</p><p>x|</p><p>b</p>'],
	['<p>a[b</p><p>c]d</p>', '<p>ax|d</p>'],
	['<table><tbody><tr><td>a</td></tr></tbody></table>|<table><tbody><tr><td>b</td></tr></tbody></table>', '<table><tbody><tr><td>a</td></tr></tbody></table><p>x|</p><table><tbody><tr><td>b</td></tr></tbody></table>'],
	['|<table><tbody><tr><td>a</td></tr></tbody></table>', '<p>x|</p><table><tbody><tr><td>a</td></tr></tbody></table>'],
]);

rows('insertText: spaces that would collapse', (tr) => insertText(tr, ' '), [
	['<p>ab|</p>', '<p>ab |</p>'.replace(' ', '&nbsp;')],
	['<p>ab|cd</p>', '<p>ab |cd</p>'],
	['<pre>ab|</pre>', '<pre>ab |</pre>'],
]);

rows('joinBackward (Backspace at the start)', (tr) => joinBackward(tr), [
	['<p>one</p><p>|two</p>', '<p>one|two</p>'],
	['<p>one</p><h2>|two</h2>', '<p>one|two</p>'],
	['<h2>one</h2><p>|two</p>', '<h2>one|two</h2>'],
	['<p>one</p><p>|<br></p>', '<p>one|</p>'],
	['<p>one</p><ul><li>|two</li></ul>', '<p>one</p><p>|two</p>'],
	['<ul><li>one</li></ul><p>|two</p>', '<ul><li>one|two</li></ul>'],
	['<ul><li>one</li><li>|two</li></ul>', '<ul><li>one|two</li></ul>'],
	['<ul><li>one<ul><li>|two</li></ul></li></ul>', '<ul><li>one</li><li>|two</li></ul>'],
	['<p>one</p><blockquote><p>|two</p></blockquote>', '<p>one</p><p>|two</p><blockquote></blockquote>'.replace('<blockquote></blockquote>', '')],
	['<blockquote><p>one</p></blockquote><p>|two</p>', '<blockquote><p>one|two</p></blockquote>'],
	['<table><tbody><tr><td>a</td></tr></tbody></table><p>|two</p>', '<table><tbody><tr><td>a|</td></tr></tbody></table><p>two</p>'],
	['<table><tbody><tr><td>a</td></tr></tbody></table><p>|<br></p>', '<table><tbody><tr><td>a|</td></tr></tbody></table>'],
	['<p>one</p><hr><p>|two</p>', '<p>one</p>[<hr>]<p>two</p>'],
	// The empty line after it stays (R2-10, owner decision): a second Backspace deletes the divider and the caret is back in it
	['<p>one</p><hr><p>|<br></p>', '<p>one</p>[<hr>]<p><br></p>'],
	['<table><tbody><tr><td>a</td><td>|b</td></tr></tbody></table>', '<table><tbody><tr><td>a</td><td>|b</td></tr></tbody></table>'],
	['<table><caption>|Cap</caption><tbody><tr><td>a</td></tr></tbody></table>', '<table><caption>|Cap</caption><tbody><tr><td>a</td></tr></tbody></table>'],
	['<p>one</p><p><span style="color: red;">|red</span> tail</p>', '<p>one|<span style="color: red;">red</span> tail</p>'],
]);

rows('joinForward (Delete at the end)', (tr) => joinForward(tr), [
	['<p>one|</p><p>two</p>', '<p>one|two</p>'],
	['<p>one|</p><h2>two</h2>', '<p>one|two</p>'],
	['<h2>one|</h2><p>two</p>', '<h2>one|two</h2>'],
	['<p>one|</p><ul><li>two</li><li>three</li></ul>', '<p>one|two</p><ul><li>three</li></ul>'],
	['<ul><li>one|</li><li>two</li></ul>', '<ul><li>one|two</li></ul>'],
	['<ul><li>one|</li></ul><p>two</p>', '<ul><li>one|two</li></ul>'],
	['<ul><li>one|<ul><li>two</li></ul></li></ul>', '<ul><li>one|two</li></ul>'],
	['<p>one|</p><blockquote><p>two</p></blockquote>', '<p>one|two</p>'],
	['<p>one|</p><hr><p>two</p>', '<p>one</p>[<hr>]<p>two</p>'],
	['<p>|<br></p><hr><p>two</p>', '[<hr>]<p>two</p>'],
	['<p>one|</p><table><tbody><tr><td>a</td></tr></tbody></table>', '<p>one</p><table><tbody><tr><td>|a</td></tr></tbody></table>'],
	['<table><tbody><tr><td>a|</td><td>b</td></tr></tbody></table>', '<table><tbody><tr><td>a|</td><td>b</td></tr></tbody></table>'],
]);

rows('deleteRange', (tr) => deleteRange(tr), [
	['<p>a[bc]d</p>', '<p>a|d</p>'],
	['<h2>He[ad</h2><p>pa]ra</p>', '<h2>He|ra</h2>'],
	['<ul><li>i[tem</li></ul><p>pa]ra</p>', '<ul><li>i|ra</li></ul>'],
	['<blockquote><p>q[q</p></blockquote><p>pa]ra</p>', '<blockquote><p>q|ra</p></blockquote>'],
	['<h2>He[ad</h2><p><span style="color: red;">r]ed</span> tail</p>', '<h2>He|<span style="color: red;">ed</span> tail</h2>'],
	['<p>a[</p><hr><p>]b</p>', '<p>a|b</p>'],
	['<p>a</p>[<hr>]<p>b</p>', '<p>a|</p><p>b</p>'],
	// Across cells of one table: cleared, nothing structural goes (R4-4, NEW-3)
	['<table><tbody><tr><td>[one</td><td>two]</td></tr></tbody></table>', '<table><tbody><tr><td>|<br></td><td></td></tr></tbody></table>'],
	['<table><tbody><tr><td>o[ne</td><td>two</td></tr><tr><td>th]ree</td><td>four</td></tr></tbody></table>', '<table><tbody><tr><td>o|</td><td></td></tr><tr><td>ree</td><td>four</td></tr></tbody></table>'],
	// Partly covered from outside: the covered cells cleared, no join across the edge
	['<p>out[side</p><table><tbody><tr><td>ce]ll one</td><td>cell two</td></tr></tbody></table>', '<p>out|</p><table><tbody><tr><td>ll one</td><td>cell two</td></tr></tbody></table>'],
	['<table><caption>C[ap</caption><tbody><tr><td>a</td></tr></tbody></table><p>af]ter</p>', '<table><caption>C|</caption><tbody><tr><td></td></tr></tbody></table><p>ter</p>'],
	// Wholly covered: removed
	['<p>a[b</p><table><tbody><tr><td>x</td></tr></tbody></table><p>c]d</p>', '<p>a|d</p>'],
	// Everything
	['[<p>one</p><h2>two</h2>]', '<p>|<br></p>'],
]);

rows('insertFragment', (tr) => insertFragment(tr, frag('<p>one</p><p>two <b>bold</b></p>')), [
	['<p>r|</p>', '<p>rone</p><p>two <strong>bold|</strong></p>'],
	['<p>ab|cd</p>', '<p>abone</p><p>two <strong>bold|</strong>cd</p>'],
	['<p>|<br></p>', '<p>one</p><p>two <strong>bold|</strong></p>'],
	['<h2>ab|</h2>', '<h2>abone</h2><p>two <strong>bold|</strong></p>'],
	['<table><caption>Ca|p</caption><tbody><tr><td>a</td></tr></tbody></table>', '<table><caption>Caone<br>two <strong>bold|</strong>p</caption><tbody><tr><td>a</td></tr></tbody></table>'],
	// BUG-10: paragraphs into a cell, item or definition of text become its lines (as Enter makes them there)
	['<table><tbody><tr><td>ce|ll</td></tr></tbody></table>', '<table><tbody><tr><td>ceone<br>two <strong>bold|</strong>ll</td></tr></tbody></table>'],
	['<table><tbody><tr><td>|</td></tr></tbody></table>', '<table><tbody><tr><td>one<br>two <strong>bold|</strong></td></tr></tbody></table>'],
	['<ul><li>it|em</li></ul>', '<ul><li>itone<br>two <strong>bold|</strong>em</li></ul>'],
	['<dl><dt>t</dt><dd>de|f</dd></dl>', '<dl><dt>t</dt><dd>deone<br>two <strong>bold|</strong>f</dd></dl>'],
	// A cell holding paragraphs: the paragraph splits as anywhere
	['<table><tbody><tr><td><p>ce|ll</p></td></tr></tbody></table>', '<table><tbody><tr><td><p>ceone</p><p>two <strong>bold|</strong>ll</p></td></tr></tbody></table>'],
	// BUG-11: a code block takes the lines as new lines
	['<pre>co|de</pre>', '<pre>coone\ntwo <strong>bold|</strong>de</pre>'],
	['|<table><tbody><tr><td>a</td></tr></tbody></table>', '<p>one</p><p>two <strong>bold|</strong></p><table><tbody><tr><td>a</td></tr></tbody></table>'],
	['<p>a[b</p><p>c]d</p>', '<p>aone</p><p>two <strong>bold|</strong>d</p>'],
]);

rows('insertFragment: inline', (tr) => insertFragment(tr, frag('some <b>bold</b> text')), [
	['<p>alpha|</p>', '<p>alphasome <strong>bold</strong> text|</p>'],
	['<table><tbody><tr><td>ce|ll</td></tr></tbody></table>', '<table><tbody><tr><td>cesome <strong>bold</strong> text|ll</td></tr></tbody></table>'],
]);

rows('insertFragment: one paragraph is inline', (tr) => insertFragment(tr, frag('<p>Pasted <b>line</b></p>')), [
	['<table><tbody><tr><td>ce|ll</td></tr></tbody></table>', '<table><tbody><tr><td>cePasted <strong>line|</strong>ll</td></tr></tbody></table>'],
	['|<table><tbody><tr><td>a</td></tr></tbody></table>', '<p>Pasted <strong>line|</strong></p><table><tbody><tr><td>a</td></tr></tbody></table>'],
]);

// BUG-9: a list into a list item of text: its items join the list
rows('insertFragment: a list into a list item', (tr) => insertFragment(tr, frag('<ul><li>X</li><li>Y</li></ul>')), [
	['<ul><li>ab|</li></ul>', '<ul><li>abX</li><li>Y|</li></ul>'],
	['<ul><li>ab|cd</li><li>e</li></ul>', '<ul><li>abX</li><li>Y|cd</li><li>e</li></ul>'],
	['<ol><li>|<br></li></ol>', '<ol><li>X</li><li>Y|</li></ol>'],
	// The item's own sub-list goes with the last pasted item, as Enter takes it
	['<ul><li>a</li><li>b|<ul><li>n</li></ul></li></ul>', '<ul><li>a</li><li>bX</li><li>Y|<ul><li>n</li></ul></li></ul>'],
]);

rows('insertFragment: a nested list into a list item', (tr) => insertFragment(tr, frag('<ol><li>X<ul><li>n</li></ul></li><li>Y<ul><li>m</li></ul></li></ol>')), [
	['<ul><li>ab|cd</li></ul>', '<ul><li>abX<ul><li>n</li></ul></li><li>Y<ul><li>m|cd</li></ul></li></ul>'],
]);

rows('insertFragment: one item into a list item', (tr) => insertFragment(tr, frag('<ul><li><p>X</p></li></ul>')), [
	['<ul><li>ab|cd</li></ul>', '<ul><li>abX|cd</li></ul>'],
]);

// R2-3: the text after the caret joins the last pasted block, whatever its type
rows('insertFragment: blocks ending in a heading', (tr) => insertFragment(tr, frag('<p>one</p><h3>two</h3>')), [
	['<p>ab|cd</p>', '<p>abone</p><h3>two|cd</h3>'],
]);

// R2-4: what is pasted brings its own formatting: it goes outside the marks at the caret; links never nest, and identical neighbours join
rows('insertFragment: formatting from the fragment, not the caret', (tr) => insertFragment(tr, frag('<span style="color: red;">e</span>d')), [
	['<p>x<span style="color: red;">r|</span></p>', '<p>x<span style="color: red;">re</span>d|</p>'],
	['<p><strong>a|b</strong></p>', '<p><strong>a</strong><span style="color: red;">e</span>d|<strong>b</strong></p>'],
]);
rows('insertFragment: links', (tr) => insertFragment(tr, frag('<a href="#l">in</a>')), [
	['<p><a href="#l">l|k</a></p>', '<p><a href="#l">lin|k</a></p>'],
	['<p>x|<a href="#l">k</a></p>', '<p>x<a href="#l">in|k</a></p>'],
]);

// R2-16 and the copy's round trip: lists into items, lists then blocks, blocks then a list
rows('insertFragment: a list into an item of paragraphs', (tr) => insertFragment(tr, frag('<ul><li>X</li><li>Y</li></ul>')), [
	['<ul><li><p>ab|cd</p></li></ul>', '<ul><li><p>abX</p></li><li>Y|cd</li></ul>'],
]);
rows('insertFragment: a list then a paragraph into an item', (tr) => insertFragment(tr, frag('<ul><li>X</li></ul><p>Y</p>')), [
	['<ul><li>ab|cd</li><li>e</li></ul>', '<ul><li>abX</li></ul><p>Y|cd</p><ul><li>e</li></ul>'],
]);
rows('insertFragment: a paragraph then a list into a paragraph', (tr) => insertFragment(tr, frag('<p>X</p><ul><li>Y</li></ul>')), [
	['<p>ab|cd</p>', '<p>abX</p><ul><li>Y|cd</li></ul>'],
]);

// R2-1: cells copied from a table fill the cells (one each), when they fit
rows('insertFragment: cells into cells', (tr) => insertFragment(tr, frag('<table><tbody><tr><td>X</td><td>Y</td></tr></tbody></table>'), { cellsStart: true, cellsEnd: true }), [
	// R3-2/R3-3: the first at the caret, the others into empty cells or cells the selection covered
	['<table><tbody><tr><td>a|</td><td></td></tr></tbody></table>', '<table><tbody><tr><td>aX</td><td>Y|</td></tr></tbody></table>'],
	['<table><tbody><tr><td>[a</td><td>b]</td></tr></tbody></table>', '<table><tbody><tr><td>X</td><td>Y|</td></tr></tbody></table>'],
	['<table><tbody><tr><td>a[b</td><td>c]d</td></tr></tbody></table>', '<table><tbody><tr><td>aX</td><td>Y|d</td></tr></tbody></table>'],
	// A cell holding text in the way, or too wide: a table after the table, never one inside a cell
	['<table><tbody><tr><td>a|</td><td>b</td></tr></tbody></table>', '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><table><tbody><tr><td>X</td><td>Y|</td></tr></tbody></table>'],
	['<table><tbody><tr><td>a</td><td>b|</td></tr></tbody></table>', '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><table><tbody><tr><td>X</td><td>Y|</td></tr></tbody></table>'],
]);
// R3-1: a copy of nothing but paragraph ends is the paragraph breaks it held
rows('insertFragment: only empty paragraphs', (tr) => insertFragment(tr, frag('<p></p><p></p>'), { own: true }), [
	['<p>ab|cd</p>', '<p>ab</p><p>|cd</p>'],
	['<h2>a|b</h2>', '<h2>a</h2><h2>|b</h2>'],
	['<p>a[b</p><p>c]d</p>', '<p>a</p><p>|d</p>'],
]);
rows('insertFragment: empty input', (tr) => insertFragment(tr, frag('')), [['<p>ab|cd</p>', '<p>ab|cd</p>']]);
rows('insertFragment: an own copy from the end of a paragraph into the next', (tr) => insertFragment(tr, frag('<p></p><p>X</p>'), { own: true }), [
	['<p>ab|cd</p>', '<p>ab</p><p>X|cd</p>'],
]);

// R3-5: text blocks before a list pasted into an item are items too
rows('insertFragment: a heading and a list into an item', (tr) => insertFragment(tr, frag('<h2>He</h2><ul><li>x</li></ul>')), [
	['<ul><li>q|</li></ul>', '<ul><li>qHe</li><li>x|</li></ul>'],
]);

rows('insertFragment: a paragraph and the first cells before their table', (tr) => insertFragment(tr, frag('<p>X</p><table><tbody><tr><td>Y</td></tr></tbody></table>'), { cellsEnd: true }), [
	// Over a selection that ended in the table: its cells filled
	['<p>a[b</p><table><tbody><tr><td>]c</td></tr></tbody></table>', '<p>aX</p><table><tbody><tr><td>Y|c</td></tr></tbody></table>'],
	// At a caret: any table after it is not the one the cells came from
	['<p>ab|</p><table><tbody><tr><td>c</td></tr></tbody></table>', '<p>abX</p><table><tbody><tr><td>Y|</td></tr></tbody></table><table><tbody><tr><td>c</td></tr></tbody></table>'],
]);

rows('insertFragment: a table', (tr) => insertFragment(tr, frag('<table><tbody><tr><td>t</td></tr></tbody></table>')), [
	['<p>ab|cd</p>', '<p>ab</p><table><tbody><tr><td>t|</td></tr></tbody></table><p>cd</p>'],
	['<table><tbody><tr><td>Pear|</td></tr></tbody></table>', '<table><tbody><tr><td>Pear<table><tbody><tr><td>t|</td></tr></tbody></table></td></tr></tbody></table>'],
]);

rows('insertBlockAtom (a table, as Insert > Table makes it)', (tr) => insertBlockAtom(tr, (() => { const t = document.createElement('table'); t.innerHTML = '<tbody><tr><td><br></td></tr></tbody>'; return t; })()), [
	['<p>Hello| world</p>', '<p>Hello</p><table><tbody><tr><td></td></tr></tbody></table><p>| world</p>'],
	['<p>|<br></p>', '<table><tbody><tr><td></td></tr></tbody></table><p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>'],
	['<h2>|Title</h2><ul><li>One</li></ul>', '<table><tbody><tr><td></td></tr></tbody></table><h2>|Title</h2><ul><li>One</li></ul>'],
	['<h2>Title</h2><ul><li>On|e</li></ul>', '<h2>Title</h2><ul><li>One</li></ul><table><tbody><tr><td></td></tr></tbody></table><p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>'],
]);

rows('insertBlockAtom (a divider)', (tr) => insertBlockAtom(tr, document.createElement('hr')), [
	['<p>Above |below</p>', '<p>Above </p><hr><p>|below</p>'],
	['<p>Only|</p>', '<p>Only</p><hr><p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>'],
	['<p>|Only</p>', '<hr><p>|Only</p>'],
	['<ul><li>it|em</li></ul>', '<ul><li>item</li></ul><hr><p data-bf-typing="" data-bf-ui="data-bf-typing">|<br></p>'],
]);

describe('stored marks after Enter', () => {
	it('carries bold to an empty new line as stored marks', () => {
		const { root, sel } = load('<p><strong>bold|</strong></p>');
		const tr = new Transaction(document, root, 'c', sel, null);
		splitBlock(tr);
		expect(tr.marksSet).toBe(true);
		expect(tr.marks?.add).toEqual([{ type: 'bold' }]);
	});
	it('a bold turned off before Enter stays off in the new line', () => {
		const { root, sel } = load('<p><strong>bo|ld</strong></p>');
		const tr = new Transaction(document, root, 'c', sel, { col: 'c', at: sel.focus, add: [], remove: ['bold'] });
		splitBlock(tr);
		expect(tr.marks?.remove).toEqual(['bold']);
	});
});

// Bugs found after the editing-core rewrite (BUG-n in the hunt)

rows('joinBackward keeps the joined text out of the last mark, link or span (BUG-1)', (tr) => joinBackward(tr), [
	['<p><strong>ab</strong></p><p>|cd</p>', '<p><strong>ab|</strong>cd</p>'],
	['<p><a href="#x">ab</a></p><p>|cd</p>', '<p><a href="#x">ab|</a>cd</p>'],
	['<p><span style="color: red;">ab</span></p><p>|cd</p>', '<p><span style="color: red;">ab|</span>cd</p>'],
	['<p><strong><em>ab</em></strong></p><p>|cd</p>', '<p><strong><em>ab|</em></strong>cd</p>'],
	['<ul><li><strong>ab</strong></li><li>|cd</li></ul>', '<ul><li><strong>ab|</strong>cd</li></ul>'],
	['<p><strong>ab</strong></p><p>|<strong>cd</strong></p>', '<p><strong>ab|cd</strong></p>'],
]);

rows('joinForward keeps the joined text out of the last mark (BUG-1)', (tr) => joinForward(tr), [
	['<p><strong>ab|</strong></p><p>cd</p>', '<p><strong>ab|</strong>cd</p>'],
	['<p><a href="#x">ab|</a></p><p>cd</p>', '<p><a href="#x">ab|</a>cd</p>'],
]);

rows('deleteRange across blocks keeps the joined text out of the mark (BUG-1)', (tr) => deleteRange(tr), [
	['<p><strong>a[b</strong></p><p>c]d</p>', '<p><strong>a|</strong>d</p>'],
]);

rows('joinBackward in a quote of bare text lifts it out (BUG-14)', (tr) => joinBackward(tr), [
	['<blockquote>|a</blockquote>', '<p>|a</p>'],
	['<p>x</p><blockquote>|a</blockquote>', '<p>x</p><p>|a</p>'],
	['<blockquote class="q">|a <strong>b</strong></blockquote>', '<p>|a <strong>b</strong></p>'],
]);

rows('splitBlock at the end of an item holding a nested list (BUG-7)', (tr) => splitBlock(tr), [
	['<ul><li>ab|<ul><li>n</li></ul></li></ul>', '<ul><li>ab</li><li>|<br><ul><li>n</li></ul></li></ul>'],
	['<ol><li><strong>ab|</strong><ol><li>n</li></ol></li></ol>', '<ol><li><strong>ab</strong></li><li>|<br><ol><li>n</li></ol></li></ol>'],
]);

rows('splitBlock on a selected inline image moves past it (BUG-15)', (tr) => splitBlock(tr), [
	['<p>ab [<img src="x.png" alt="">] cd</p>', '<p>ab <img src="x.png" alt="">| cd</p>'],
	['<p>[<img src="x.png" alt="">]</p>', '<p><img src="x.png" alt="">|</p>'],
]);

rows('insertText in pre after Enter at its end drops the extra newline (BUG-12)', (tr) => insertText(tr, 'X'), [
	['<pre>ab\n|\n</pre>', '<pre>ab\nX|</pre>'],
	['<pre>ab\n|\ncd</pre>', '<pre>ab\nX|\ncd</pre>'],
	['<pre>ab|\n</pre>', '<pre>abX|\n</pre>'],
]);

rows('insertText into an author\'s empty paragraph (BUG-18)', (tr) => insertText(tr, 'h'), [
	['<p>|</p>', '<p>h|</p>'],
]);

const icon = (back: boolean) => (tr: Tr) => {
	const el = iconBeside(tr.root, tr.sel.focus, back);
	if (el) deleteInline(tr, el);
};

rows('Backspace after an icon deletes the icon (BUG-3)', icon(true), [
	['<p>xy<i class="fa fa-x"></i>| a</p>', '<p>xy| a</p>'],
	['<p>xy <i class="fa fa-x"></i>|a</p>', '<p>xy |a</p>'],
	['<p>xy <strong><span class="ic"></span></strong>|a</p>', '<p>xy |a</p>'],
	['<p>xy|<i class="fa fa-x"></i> a</p>', '<p>xy|<i class="fa fa-x"></i> a</p>'],
	['<p>x<img src="x.png" alt="">|y</p>', '<p>x<img src="x.png" alt="">|y</p>'],
]);

rows('Delete before an icon deletes the icon (BUG-3)', icon(false), [
	['<p>xy|<i class="fa fa-x"></i> a</p>', '<p>xy| a</p>'],
	['<p>xy|<span class="ic"></span>a</p>', '<p>xy|a</p>'],
	['<p>xy<i class="fa fa-x"></i>| a</p>', '<p>xy<i class="fa fa-x"></i>| a</p>'],
]);

describe('afterInlineAtom', () => {
	it('is the position after one selected inline atom, and null for text or a caret', () => {
		const a = load('<p>ab [<img src="x.png" alt="">] cd</p>');
		expect(afterInlineAtom(a.root, a.sel)).toEqual({ block: [0], offset: 4 });
		const b = load('<p>a[b]c</p>');
		expect(afterInlineAtom(b.root, b.sel)).toBeNull();
		const c = load('<p>ab|c</p>');
		expect(afterInlineAtom(c.root, c.sel)).toBeNull();
	});
});

// Round 2 of the hunt (R2-n)

rows('joinBackward into a block ending in a blank line puts the text on that line (R2-14)', (tr) => joinBackward(tr), [
	['<p>ab<br><br></p><p>|cd</p>', '<p>ab<br>|cd</p>'],
	['<p>ab<br></p><p>|cd</p>', '<p>ab|cd</p>'],
	['<p>a<br>b</p><p>|cd</p>', '<p>a<br>b|cd</p>'],
]);

rows('joinForward from a block ending in a blank line (R2-14)', (tr) => joinForward(tr), [
	['<p>ab<br>|<br></p><p>cd</p>', '<p>ab<br>|cd</p>'],
]);

rows('insertLineBreak at the end of an item\'s text before its nested list (R2-6)', (tr) => insertLineBreak(tr), [
	['<ul><li>ab|<ul><li>n</li></ul></li></ul>', '<ul><li>ab<br>|<br><ul><li>n</li></ul></li></ul>'],
]);

describe('itemBefore (R2-8)', () => {
	it('a new empty item before an item that holds only a nested list, the caret in it', () => {
		const { root, sel } = load('<ul><li>z</li><li><ul><li>n|</li></ul></li></ul>');
		const tr = new Transaction(document, root, 'c', sel, null);
		itemBefore(tr, root.querySelectorAll('li')[1]);
		expect(print(root, tr.sel)).toBe('<ul><li>z</li><li>|<br></li><li><ul><li>n</li></ul></li></ul>');
	});
});

// Round 3 of the hunt (R3-n)

rows('insertText over the whole text of a link or a mark keeps it (R3-7)', (tr) => insertText(tr, 'XY'), [
	['<p><a href="#l">[link]</a> x</p>', '<p><a href="#l">XY|</a> x</p>'],
	['<p>a <strong>[bold]</strong> x</p>', '<p>a <strong>XY|</strong> x</p>'],
	['<p>a <strong>b[ol]d</strong> x</p>', '<p>a <strong>bXY|d</strong> x</p>'],
	['<p>[a <strong>bold]</strong> x</p>', '<p>XY|<strong></strong> x</p>'.replace('<strong></strong>', '')],
]);
