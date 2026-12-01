import { beforeAll, describe, expect, it } from 'vitest';
import { convertHTML, loadHTML, parseWith } from '../src/converters/convert';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { markdownToHtml } from '../src/markdown/parse';
import { htmlToMarkdown, markdownLink } from '../src/markdown/write';
import { withoutIds } from '../src/model/doc';
import type { Doc } from '../src/model/types';

beforeAll(() => registerBuiltinConverters());

const T = { tableClass: 'table' };
/** Markdown to HTML without the line ends inside code (none of these have any). */
const md = (s: string) => markdownToHtml(s, T);
/** HTML as the browser writes it (quotes in text and so on). */
const norm = (html: string) => {
	const d = document.createElement('div');
	d.innerHTML = html;
	return d.innerHTML;
};

describe('Markdown to HTML (CommonMark examples for the subset)', () => {
	const cases: Array<[string, string]> = [
		// ATX headings
		['# foo', '<h1>foo</h1>'],
		['###### foo', '<h6>foo</h6>'],
		['####### foo', '<p>####### foo</p>'],
		['#5 bolt\n\n#hashtag', '<p>#5 bolt</p><p>#hashtag</p>'],
		['\\## foo', '<p>## foo</p>'],
		['# foo *bar* \\*baz\\*', '<h1>foo <em>bar</em> *baz*</h1>'],
		['## foo ##', '<h2>foo</h2>'],
		['### foo ### b', '<h3>foo ### b</h3>'],
		['# foo#', '<h1>foo#</h1>'],
		['### foo \\###', '<h3>foo ###</h3>'],
		['#', '<h1></h1>'],
		// Setext headings
		['Foo *bar*\n=========', '<h1>Foo <em>bar</em></h1>'],
		['Foo\n---', '<h2>Foo</h2>'],
		['Foo\nbar\n===', '<h1>Foo\nbar</h1>'],
		// Thematic breaks
		['***\n---\n___', '<hr><hr><hr>'],
		['+++', '<p>+++</p>'],
		[' - - -', '<hr>'],
		['Foo\n***\nbar', '<p>Foo</p><hr><p>bar</p>'],
		// Indented and fenced code
		['    a simple\n      indented code block', '<pre><code>a simple\n  indented code block\n</code></pre>'],
		['```\n<\n >\n```', '<pre><code>&lt;\n &gt;\n</code></pre>'],
		['~~~\naaa\n~~~', '<pre><code>aaa\n</code></pre>'],
		['```ruby\ndef foo(x)\n  return 3\nend\n```', '<pre><code class="language-ruby">def foo(x)\n  return 3\nend\n</code></pre>'],
		['````\naaa\n```\n``````', '<pre><code>aaa\n```\n</code></pre>'],
		['Foo\n    bar', '<p>Foo\nbar</p>'],
		// Paragraphs
		['aaa\n\nbbb', '<p>aaa</p><p>bbb</p>'],
		['  aaa\n bbb', '<p>aaa\nbbb</p>'],
		// Block quotes
		['> # Foo\n> bar\n> baz', '<blockquote><h1>Foo</h1><p>bar\nbaz</p></blockquote>'],
		['> bar\nbaz\n> foo', '<blockquote><p>bar\nbaz\nfoo</p></blockquote>'],
		['> foo\n---', '<blockquote><p>foo</p></blockquote><hr>'],
		['> - foo\n- bar', '<blockquote><ul><li>foo</li></ul></blockquote><ul><li>bar</li></ul>'],
		// Lists
		['- foo\n- bar\n+ baz', '<ul><li>foo</li><li>bar</li></ul><ul><li>baz</li></ul>'],
		['1. foo\n2. bar\n3) baz', '<ol><li>foo</li><li>bar</li></ol><ol start="3"><li>baz</li></ol>'],
		['- foo\n\n- bar', '<ul><li><p>foo</p></li><li><p>bar</p></li></ul>'],
		['- a\n  - b\n    - c', '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>'],
		['1. a\n\n   b', '<ol><li><p>a</p><p>b</p></li></ol>'],
		['- a\nb', '<ul><li>a\nb</li></ul>'],
		['The number of windows in my house is\n14.  The number of doors is 6.', '<p>The number of windows in my house is\n14.  The number of doors is 6.</p>'],
		['10) foo\n    - bar', '<ol start="10"><li>foo<ul><li>bar</li></ul></li></ol>'],
		['- foo\n\n  bar', '<ul><li><p>foo</p><p>bar</p></li></ul>'],
		['-\n  foo', '<ul><li>foo</li></ul>'],
		['- # Foo\n- Bar\n  ---\n  baz', '<ul><li><h1>Foo</h1></li><li><h2>Bar</h2>baz</li></ul>'],
		// Emphasis
		['*foo bar*', '<p><em>foo bar</em></p>'],
		['a * foo bar*', '<p>a * foo bar*</p>'],
		['foo*bar*', '<p>foo<em>bar</em></p>'],
		['_foo_bar', '<p>_foo_bar</p>'],
		['snake_case_word', '<p>snake_case_word</p>'],
		['**foo bar**', '<p><strong>foo bar</strong></p>'],
		['__foo, __bar__, baz__', '<p><strong>foo, <strong>bar</strong>, baz</strong></p>'],
		['*foo**bar**baz*', '<p><em>foo<strong>bar</strong>baz</em></p>'],
		['***strong emph***', '<p><em><strong>strong emph</strong></em></p>'],
		['*(**foo**)*', '<p><em>(<strong>foo</strong>)</em></p>'],
		['**foo*', '<p>*<em>foo</em></p>'],
		['foo***bar***baz', '<p>foo<em><strong>bar</strong></em>baz</p>'],
		['*foo _bar* baz_', '<p><em>foo _bar</em> baz_</p>'],
		['~~Hi~~ Hello', '<p><del>Hi</del> Hello</p>'],
		// Code spans
		['`foo`', '<p><code>foo</code></p>'],
		['`` foo ` bar ``', '<p><code>foo ` bar</code></p>'],
		['`  ``  `', '<p><code> `` </code></p>'],
		['`foo\nbar`', '<p><code>foo bar</code></p>'],
		['`*foo*` *a`*`', '<p><code>*foo*</code> *a<code>*</code></p>'],
		['```foo``', '<p>```foo``</p>'],
		// Links and images
		['[link](/uri "title")', '<p><a href="/uri" title="title">link</a></p>'],
		['[link](/uri)', '<p><a href="/uri">link</a></p>'],
		['[link]()', '<p><a href="">link</a></p>'],
		['[link](\\(foo\\))', '<p><a href="(foo)">link</a></p>'],
		['[link](foo(and)bar)', '<p><a href="foo(and)bar">link</a></p>'],
		['[a](<b)c>)', '<p><a href="b)c">a</a></p>'],
		['[link [foo [bar]]](/uri)', '<p><a href="/uri">link [foo [bar]]</a></p>'],
		['[link *foo **bar** `#`*](/uri)', '<p><a href="/uri">link <em>foo <strong>bar</strong> <code>#</code></em></a></p>'],
		['[foo [bar](/uri)](/uri)', '<p>[foo <a href="/uri">bar</a>](/uri)</p>'],
		['[foo][bar]\n\n[bar]: /url "title"', '<p><a href="/url" title="title">foo</a></p>'],
		['[foo]\n\n[foo]: /url', '<p><a href="/url">foo</a></p>'],
		['[Foo][]\n\n[foo]: /url', '<p><a href="/url">Foo</a></p>'],
		['[foo]', '<p>[foo]</p>'],
		['![foo](/url "title")', '<p><img src="/url" alt="foo" title="title"></p>'],
		['![foo *bar*](/url)', '<p><img src="/url" alt="foo bar"></p>'],
		// Autolinks
		['<http://foo.bar.baz>', '<p><a href="http://foo.bar.baz">http://foo.bar.baz</a></p>'],
		['<foo@bar.example.com>', '<p><a href="mailto:foo@bar.example.com">foo@bar.example.com</a></p>'],
		['<http://foo.bar/baz bim>', '<p>&lt;http://foo.bar/baz bim&gt;</p>'],
		['http://example.com', '<p>http://example.com</p>'],
		// Raw HTML, inline and blocks
		['<a><bab><c2c>', '<p><a><bab><c2c></p>'],
		['foo <!-- this is a\ncomment - with hyphen -->', '<p>foo <!-- this is a\ncomment - with hyphen --></p>'],
		['<div>\n*hello*\n</div>', '<div>\n*hello*\n</div>'],
		['<div class="x">\n\n*Markdown*\n\n</div>', '<div class="x"><p><em>Markdown</em></p></div>'],
		['<span class="a">*b*</span>', '<p><span class="a"><em>b</em></span></p>'],
		['<pre>\nkeep\n\n  this\n</pre>', '<pre>\nkeep\n\n  this\n</pre>'],
		['<!-- note -->', '<!-- note -->'],
		// Hard breaks
		['foo  \nbaz', '<p>foo<br>baz</p>'],
		['foo\\\nbaz', '<p>foo<br>baz</p>'],
		['foo  ', '<p>foo</p>'],
		// Entities and escapes
		['&nbsp; &amp; &copy; &#35; &x;', '<p>\u00a0 &amp; © # &amp;x;</p>'],
		['\\*not emphasized*', '<p>*not emphasized*</p>'],
		['\\\\*emphasis*', '<p>\\<em>emphasis</em></p>'],
		['\\[\\]\\`\\_\\~ \\a', '<p>[]`_~ \\a</p>'],
		// GFM tables
		['| a | b |\n| --- | :-: |\n| 1 | 2 |', '<table class="table"><thead><tr><th scope="col">a</th><th scope="col" style="text-align: center;">b</th></tr></thead><tbody><tr><td>1</td><td style="text-align: center;">2</td></tr></tbody></table>'],
		['| a \\| b | `c` |\n|---|---|\n| x |', '<table class="table"><thead><tr><th scope="col">a | b</th><th scope="col"><code>c</code></th></tr></thead><tbody><tr><td>x</td><td></td></tr></tbody></table>'],
		['| a |\n| - |', '<table class="table"><thead><tr><th scope="col">a</th></tr></thead></table>'],
		['a | b\n-- | --\n1 | 2\n\nafter', '<table class="table"><thead><tr><th scope="col">a</th><th scope="col">b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><p>after</p>'],
	];
	it.each(cases)('%j', (input, html) => expect(md(input)).toBe(html));

	it('shows code a rich column cannot hold as text', () => {
		expect(md('<script>alert(1)</script>')).toBe('&lt;script>alert(1)&lt;/script>');
		expect(md('a <style>b</style> <iframe src="x"></iframe>')).toBe('<p>a &lt;style>b&lt;/style> <iframe src="x"></iframe></p>');
		expect(markdownToHtml('<iframe src="x"></iframe>', { noFrames: true })).toBe('&lt;iframe src="x">&lt;/iframe>');
	});

	it('handles carriage returns, tabs and long input', () => {
		expect(md('a\r\nb\r\n\r\n- c\r\n\r\n\tcode')).toBe('<p>a\nb</p><ul><li><p>c</p><p>code</p></li></ul>');
		expect(md('a\r\n\r\n\tcode')).toBe('<p>a</p><pre><code>code\n</code></pre>');
		const long = Array.from({ length: 2000 }, (_, i) => `Line *${i}* with [a link](/x${i})`).join('\n\n');
		const t = performance.now();
		expect(md(long).match(/<p>/g)?.length).toBe(2000);
		expect(performance.now() - t).toBeLessThan(2000);
	});
});

describe('HTML to Markdown', () => {
	const cases: Array<[string, string]> = [
		['<p>Hello <strong>world</strong></p>', 'Hello **world**'],
		['<h3>Title</h3><p>a</p>', '### Title\n\na'],
		['<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>', '- a\n- b\n  - c'],
		['<ol start="3"><li>a</li><li>b</li></ol>', '3. a\n4. b'],
		['<ul><li><p>a</p></li><li><p>b</p></li></ul>', '- a\n\n- b'],
		['<blockquote><p>q</p><p>r</p></blockquote>', '> q\n>\n> r'],
		['<pre><code class="language-js">let a = 1;\n</code></pre>', '```js\nlet a = 1;\n```'],
		['<pre><code>a ``` b</code></pre>', '````\na ``` b\n````'],
		['<hr>', '---'],
		['<p>a<br>b</p>', 'a\\\nb'],
		['<p><a href="/x" title="T">t</a> <img src="/i.png" alt="A" title="B"></p>', '[t](/x "T") ![A](/i.png "B")'],
		['<p><a href="https://x.y">https://x.y</a> <a href="/a b">s</a> <a href="/p(1)">p</a></p>', '<https://x.y> [s](</a b>) [p](/p\\(1\\))'],
		['<p><code>a`b</code> <code>`</code></p>', '``a`b`` `` ` ``'],
		['<p><del>gone</del> <em><strong>both</strong></em> <strong><em>both</em></strong></p>', '~~gone~~ _**both**_ __*both*__'],
		['<p><b>bold</b> <i>it</i></p>', '**bold** *it*'],
		['<table class="table"><thead><tr><th scope="col">a</th><th scope="col" style="text-align: right;">b</th></tr></thead><tbody><tr><td>1</td><td style="text-align: right;"><br></td></tr></tbody></table>', '| a | b |\n| --- | ---: |\n| 1 |  |'],
		['<p><br></p><p></p><p>x</p>', 'x'],
		['Bare <em>text</em>', 'Bare *text*'],
		['<ul><li>a</li></ul><ul><li>b</li></ul><ol><li>c</li></ol><ol><li>d</li></ol>', '- a\n\n* b\n\n1. c\n\n1) d'],
	];
	it.each(cases)('%j', (html, out) => expect(htmlToMarkdown(html, T)).toBe(out));

	// Anything Markdown can't say stays as HTML, exactly as written
	const islands = [
		'<p class="lead">x</p>',
		'<div class="ratio ratio-16x9"><iframe src="https://www.youtube.com/embed/x" allowfullscreen=""></iframe></div>',
		'<figure><img src="a.png" alt=""><figcaption>c</figcaption></figure>',
		'<table class="table"><caption>Cap</caption><tbody><tr><td>1</td></tr></tbody></table>',
		'<table class="table"><tbody><tr><td colspan="2">1</td></tr></tbody></table>',
		'<table class="table table-striped"><thead><tr><th scope="col">a</th></tr></thead></table>',
		'<p style="text-align: center;">centred</p>',
		'<pre>  keep\n\n  this</pre>',
		'<h2 id="a">x</h2>',
		'<ul class="list-unstyled"><li>a</li></ul>',
		'<dl><dt>a</dt><dd>b</dd></dl>',
	];
	it.each(islands)('keeps %j as HTML', (html) => {
		const out = htmlToMarkdown(html, T);
		expect(out).toBe(html);
		expect(md(out)).toBe(html);
	});

	// Inline HTML: the tags kept, the text inside still Markdown
	const inline = [
		['<p>H<sub>2</sub>O <u>u</u> <span style="color: red;">r *x*</span></p>', 'H<sub>2</sub>O <u>u</u> <span style="color: red;">r \\*x\\*</span>'],
		['<p><a class="btn btn-primary" href="/x">Go <strong>now</strong></a></p>', '<a class="btn btn-primary" href="/x">Go **now**</a>'],
		['<p>An <img class="img-fluid" src="x.png" alt="y"></p>', 'An <img class="img-fluid" src="x.png" alt="y">'],
		['<p><a href="/x" target="_blank">t</a></p>', '<a href="/x" target="_blank">t</a>'],
		['<p>x<strong>"q"</strong>y</p>', 'x<strong>"q"</strong>y'],
	];
	it.each(inline)('%j', (html, out) => {
		expect(htmlToMarkdown(html, T)).toBe(out);
		expect(norm(md(out))).toBe(html);
	});

	// Text with Markdown's special characters comes back as it was
	const texts = [
		'<p>*not* _em_ [x] \\ `tick` &lt;div&gt; a_b_c &amp;copy; ~~x~~ #tag</p>',
		'<p># not heading<br>- not list<br>+ nor this<br>1. not ol<br>2) nor this<br>&gt; not quote<br>---<br>===<br>    indented</p>',
		'<p>a\u00a0b</p>',
		'<h2>C# and F# #</h2>',
		'<ul><li>1. one</li><li># two</li></ul>',
		'<table class="table"><thead><tr><th scope="col">a | b</th></tr></thead><tbody><tr><td>*c*</td></tr></tbody></table>',
		'<p>[x](y) ![z](w) &lt;https://a.b&gt;</p>',
	];
	it.each(texts)('round-trips %j', (html) => {
		const out = htmlToMarkdown(html, T);
		expect(norm(md(out))).toBe(norm(html.replace(/    indented/, 'indented')));
	});

	it('gives each top-level element its offset in the Markdown', () => {
		const starts: number[] = [];
		const out = htmlToMarkdown('<h2>A</h2><p>bb</p><p><br></p><ul><li>c</li></ul>', T, starts);
		expect(out).toBe('## A\n\nbb\n\n- c');
		expect(starts).toEqual([0, 6, 10, 10]);
	});

	it('writes a link from the link dialog', () => {
		expect(markdownLink('a [b]', 'https://x.y/a b', 'T "q"')).toBe('[a \\[b\\]](<https://x.y/a b> "T \\"q\\"")');
		expect(md(markdownLink('a [b]', '/p(1)', ''))).toBe('<p><a href="/p(1)">a [b]</a></p>');
	});
});

describe('Markdown columns in every converter', () => {
	const sample = (): Doc => ({
		rows: [
			{
				id: '',
				kind: 'grid',
				cols: [
					{ id: '', kind: 'rich', span: { base: 12, md: 6 }, html: '<h2>Title</h2><p>Some <strong>bold</strong> text</p>', markdown: true },
					{ id: '', kind: 'rich', span: { base: 12, md: 6 }, html: 'Inline <em>only</em>', markdown: true },
				],
			},
			{ id: '', kind: 'grid', cols: [{ id: '', kind: 'rich', span: { base: 12 }, html: '<p>Rich</p>' }] },
		],
	});
	for (const conv of builtinConverters) {
		it(`${conv.id}: the mark is saved and read back`, () => {
			const html = conv.render(sample());
			expect(html.match(/<!--bf:md-->/g)?.length).toBe(2);
			expect(withoutIds(parseWith(conv, html))).toEqual(withoutIds(sample()));
			// Converted to another framework, the tag goes with the column
			for (const other of builtinConverters) expect(withoutIds(loadHTML(convertHTML(html, other.id, conv.id), other))).toEqual(withoutIds(sample()));
		});
		it(`${conv.id}: without raw markers, no mark`, () => {
			const html = conv.render(sample(), { rawMarkers: false });
			expect(html).not.toContain('bf:md');
			const back = parseWith(conv, html);
			expect(back.rows[0].cols.some((c) => c.markdown)).toBe(false);
			expect(back.rows[0].cols[0].html).toBe(sample().rows[0].cols[0].html);
		});
	}

	it('a column holding code is a code column, not Markdown', () => {
		const doc = loadHTML('<div class="row"><div class="col-md-12"><!--bf:md--><script>x()</script></div></div>');
		expect(doc.rows[0].cols[0].kind).toBe('raw');
		expect(doc.rows[0].cols[0].markdown).toBeUndefined();
	});

	it('an untagged page renders exactly as before', () => {
		const conv = builtinConverters[1];
		const plain = sample();
		for (const r of plain.rows) for (const c of r.cols) delete c.markdown;
		expect(conv.render(plain)).not.toContain('bf:md');
	});
});
