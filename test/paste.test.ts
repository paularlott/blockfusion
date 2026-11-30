import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockLineBreaks, cleanPaste, cleanPasteResult, ownCopyFragment, textToHtml, textToTable } from '../src/paste/clean';

describe('cleanPaste', () => {
	it('strips Word markup, styles and classes but keeps semantics', () => {
		const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body>
<!--StartFragment--><p class="MsoNormal" style="margin:0cm;font-family:Calibri"><b>Bold</b> and <i>italic</i><o:p></o:p></p>
<!--[if !supportLists]--><span style="mso-list:Ignore">1.</span><!--[endif]-->
<h2 class="MsoHeading2" style="color:red">Title</h2><!--EndFragment--></body></html>`;
		expect(cleanPaste(word)).toBe('<p><b>Bold</b> and <i>italic</i></p>\n<h2>Title</h2>');
	});

	it('turns Google Docs styled spans into tags and drops the wrapper', () => {
		const gdocs =
			'<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-abc"><p dir="ltr" style="line-height:1.38"><span style="font-weight:700;font-size:11pt">Strong</span><span style="font-style:italic"> slanted</span><span style="text-decoration:underline"> under</span></p></b>';
		expect(cleanPaste(gdocs)).toBe('<p dir="ltr"><strong>Strong</strong><em> slanted</em><u> under</u></p>');
	});

	it('keeps links, images, lists and tables with safe attributes only', () => {
		const html =
			'<ul class="x"><li style="color:red"><a href="https://example.com" onclick="evil()" class="y">link</a></li></ul>' +
			'<img src="/a.png" alt="A" style="width:10px" data-x="1"><table border="1"><tr><td colspan="2" class="z">c</td></tr></table>';
		expect(cleanPaste(html)).toBe(
			'<ul>\n<li><a href="https://example.com">link</a></li>\n</ul>\n<img src="/a.png" alt="A"><table><tbody><tr><td colspan="2">c</td></tr>\n</tbody></table>',
		);
	});

	it('removes scripts, styles, event handlers and javascript: urls', () => {
		const html = '<p>a<script>alert(1)</script><style>p{}</style><a href="javascript:alert(1)">x</a></p><iframe src="x"></iframe>';
		expect(cleanPaste(html)).toBe('<p>ax</p>');
	});

	it('turns divs without blocks into paragraphs and unwraps others', () => {
		expect(cleanPaste('<div>one</div><div><p>two</p></div>')).toBe('<p>one</p>\n<p>two</p>');
	});

	it('drops empty paragraphs and wrappers', () => {
		expect(cleanPaste('<p> </p><p><b></b>text</p>')).toBe('<p>text</p>');
	});

	it('runs paste filters first', () => {
		expect(cleanPaste('<p>foo</p>', [(h) => h.replace('foo', 'bar')])).toBe('<p>bar</p>');
	});
});

describe('textToHtml', () => {
	it('makes paragraphs and line breaks and escapes', () => {
		expect(textToHtml('a <b>\nb\n\nc')).toBe('<p>a &lt;b&gt;<br>b</p><p>c</p>');
	});
});

// As Word for Windows puts it on the clipboard (trimmed)
const WORD_LISTS = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><style>p.MsoListParagraph{}</style></head><body lang=EN-GB>
<!--StartFragment-->
<p class=MsoTitle>Report</p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>First<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Nested<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Second<o:p></o:p></p>
<p class=MsoNormal>Between</p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>One<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;text-indent:-18.0pt;mso-list:l1 level2 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>a.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Sub<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>2.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Two<o:p></o:p></p>
<!--EndFragment--></body></html>`;

describe('cleanPaste: Word', () => {
	it('rebuilds Word lists as nested lists, bullets and numbers', () => {
		expect(cleanPaste(WORD_LISTS)).toBe(
			'<h1>Report</h1>\n' +
				'<ul>\n<li>First\n<ul>\n<li>Nested</li>\n</ul>\n</li>\n<li>Second</li>\n</ul>\n' +
				'<p>Between</p>\n' +
				'<ol>\n<li>One\n<ol type="a">\n<li>Sub</li>\n</ol>\n</li>\n<li>Two</li>\n</ol>',
		);
	});

	it('reads list markers written as comments (Word for Mac)', () => {
		const mac =
			'<p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><!--[if !supportLists]--><span style="mso-list:Ignore">3.<span>&nbsp; </span></span><!--[endif]-->Three</p>';
		expect(cleanPaste(mac)).toBe('<ol start="3">\n<li>Three</li>\n</ol>');
	});

	it('drops pictures that are files on the copier\'s computer, and counts them', () => {
		const html =
			'<p>Text<![if !vml]><img width=100 height=50 src="file:///C:/Users/a/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png" v:shapes="Picture_x0020_1"><![endif]></p><p><img src="https://example.com/a.png" alt="A"></p>';
		const r = cleanPasteResult(html);
		expect(r.html).toBe('<p>Text</p>\n<p><img src="https://example.com/a.png" alt="A"></p>');
		expect(r.droppedImages).toBe(1);
		expect(r.hasText).toBe(true);
	});

	it('removes comments, tracked deletions and internal anchors', () => {
		const html =
			'<p>Keep<a style="mso-footnote-id:ftn1" href="#_ftn1" name="_ftnref1"><sup>[1]</sup></a> <del cite="mailto:Ann" datetime="2026-01-01T00:00">gone</del><ins cite="mailto:Ann" datetime="2026-01-01T00:00">new</ins><span class=MsoCommentReference>[PA1]</span></p>' +
			'<div style="mso-element:comment-list"><p>A comment</p></div>';
		expect(cleanPaste(html)).toBe('<p>Keep<sup>[1]</sup> new</p>');
	});

	it('keeps table cells plain and collapses Word spacing', () => {
		const html =
			'<table class=MsoTableGrid border=1 style="border-collapse:collapse"><tr><td width=200 valign=top style="width:150pt"><p class=MsoNormal>Cell&nbsp;&nbsp; one</p></td><td><p>a</p><p>b</p></td></tr></table><p>Ten&nbsp;kg</p>';
		expect(cleanPaste(html)).toBe('<table><tbody><tr><td>Cell one</td><td><p>a</p>\n<p>b</p>\n</td></tr>\n</tbody></table>\n<p>Ten&nbsp;kg</p>');
	});

	it('says when the paste is only a picture', () => {
		expect(cleanPasteResult('<img src="https://example.com/a.png">').hasText).toBe(false);
	});
});

describe('textToTable', () => {
	it('turns tab-separated rows into a table', () => {
		expect(textToTable('Name\tQty\nApple\t3\n')).toBe('<table><tbody><tr><td>Name</td><td>Qty</td></tr><tr><td>Apple</td><td>3</td></tr></tbody></table>');
	});

	it('leaves other text alone', () => {
		expect(textToTable('one line\ttab')).toBeNull();
		expect(textToTable('a\tb\nc')).toBeNull();
	});
});

describe('cleanPaste: whitespace', () => {
	it('leaves no blank lines from the source layout, one block a line, and unwraps Word\'s line wrapping', () => {
		const html =
			"<html><body>\r\n<!--StartFragment-->\r\n\r\n<p class=MsoNormal>Line one wrapped\r\nby Word<o:p></o:p></p>\r\n\r\n<p class=MsoNormal><o:p>&nbsp;</o:p></p>\r\n\r\n" +
			"<table class=MsoTableGrid>\r\n <tr>\r\n  <td width=200>\r\n  <p class=MsoNormal>a<o:p></o:p></p>\r\n  </td>\r\n </tr>\r\n</table>\r\n\r\n" +
			"<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span><span style='mso-list:Ignore'>·<span>&nbsp; </span></span></span><![endif]>Item<o:p></o:p></p>\r\n\r\n<!--EndFragment-->\r\n</body></html>";
		expect(cleanPaste(html)).toBe('<p>Line one wrapped by Word</p>\n<table><tbody><tr><td>a</td></tr>\n</tbody></table>\n<ul>\n<li>Item</li>\n</ul>');
	});

	it('keeps spaces between inline elements and inside pre', () => {
		expect(cleanPaste('<p><b>a</b> <i>b</i></p>\n<pre>x\n  y</pre>')).toBe('<p><b>a</b> <i>b</i></p>\n<pre>x\n  y</pre>');
	});
});

describe('cleanPaste: Word for Mac clipboard', () => {
	// Copied from Word 15 for Mac (the head trimmed): a bulleted list whose third
	// item continues with indented paragraphs and sub-lists, then a fourth item
	const html = readFileSync(resolve(process.cwd(), 'test/fixtures/word-mac-lists.html'), 'utf8');

	it('keeps indented paragraphs and their sub-lists inside the item above, and every item', () => {
		const out = cleanPaste(html);
		expect(out).toContain(
			'<li><b>PHP 5</b>.2 – clearFusionCMS required PHP 5.2.1 or later, this is normally installed and configured by your web host.\n' +
				'<p>The following features and modules are required to be enabled:</p>\n<ul>\n<li>simplexml extension</li>',
		);
		expect(out).toContain('<li>MySQL or preferably MySQLi</li>\n</ul>\n<p>The following are not required but strongly recommended:</p>\n');
		expect(out).toContain('<li>Register globals off</li>\n</ul>\n</li>\n<li><b>MySQL 5 </b>– PHP must be configured');
		expect(out).toMatch(/full access permissions to\.<\/li>\n<\/ul>\n<h3>Large Scale Systems<\/h3>\n<p>For large scale systems/);
	});

	it('leaves no blank lines, empty paragraphs or Word line-break fallbacks', () => {
		const out = cleanPaste(html);
		expect(out).not.toMatch(/\n\s*\n/);
		expect(out).not.toMatch(/<p>\s*<\/p>|<br>/);
		expect(out).not.toMatch(/mso|class=|style=/i);
	});
});

describe('cleanPaste: Word breaks', () => {
	it('drops page and section breaks and paragraphs that are only line breaks', () => {
		const html =
			"<p class=MsoNormal>One</p>\r\n<span style='font-size:12.0pt'><br clear=all style='mso-special-character:line-break;page-break-before:always'>\r\n</span>\r\n" +
			"<p class=MsoNormal><span><br clear=all style='page-break-before:always;mso-break-type:section-break'></span></p>\r\n<p class=MsoNormal><br>\r\n<br>\r\n</p>\r\n<p class=MsoNormal>Two<br>three</p>";
		expect(cleanPaste(html)).toBe('<p>One</p>\n<p>Two<br>three</p>');
	});
});

describe('blockLineBreaks', () => {
	it('adds only the missing line breaks, so it can run on a column again', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p>a</p><ul><li>b</li>\n<li>c<ol><li>d</li></ol></li></ul><h3>e</h3><pre>x\ny</pre>';
		blockLineBreaks(root);
		const once = root.innerHTML;
		expect(once).toBe('<p>a</p>\n<ul>\n<li>b</li>\n<li>c\n<ol>\n<li>d</li>\n</ol>\n</li>\n</ul>\n<h3>e</h3>\n<pre>x\ny</pre>\n');
		blockLineBreaks(root);
		expect(root.innerHTML).toBe(once);
	});
});

describe('ownCopyFragment (the editor\'s own copy, pasted back)', () => {
	const html = (f: DocumentFragment) => {
		const d = document.createElement('div');
		d.append(f);
		return d.innerHTML;
	};
	it('keeps classes, styles, data attributes, images, media and dividers', () => {
		const src = '<p class="lead" data-x="1"><span style="color: red;">a</span><img src="a.png" alt="A"></p><hr><video src="v.mp4" controls=""></video>';
		expect(html(ownCopyFragment(document, src))).toBe(src);
	});
	it('keeps an embed its check accepts, drops any other frame', () => {
		const ok = (f: Element) => (f.getAttribute('src') ?? '').startsWith('https://www.youtube-nocookie.com/');
		expect(html(ownCopyFragment(document, '<div class="bf-embed"><iframe src="https://www.youtube-nocookie.com/embed/x" title="V"></iframe></div><iframe src="https://evil.example/"></iframe>', ok))).toBe('<div class="bf-embed"><iframe src="https://www.youtube-nocookie.com/embed/x" title="V"></iframe></div>');
	});
	it('drops what runs code', () => {
		expect(html(ownCopyFragment(document, '<a href="javascript:x()" onclick="y()">a</a><script>z()</script><iframe srcdoc="<script>1</script>"></iframe><span style="background: url(x)">b</span>', () => true))).toBe('<a>a</a><iframe></iframe><span>b</span>');
	});
	it('keeps an id the page does not have yet (a cut pasted back), drops one it has (a copy)', () => {
		document.body.insertAdjacentHTML('beforeend', '<p id="taken">t</p>');
		expect(html(ownCopyFragment(document, '<h2 id="taken">a</h2><h2 id="free">b</h2>'))).toBe('<h2>a</h2><h2 id="free">b</h2>');
		document.getElementById('taken')!.remove();
	});
});
