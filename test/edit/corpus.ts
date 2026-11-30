/**
 * Fixture corpus for the property tests: the context fixtures of CORE-PLAN 4.2,
 * every column of the demo blocks, and the Word paste fixture's body.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');

export const CONTEXTS: Record<string, string> = {
	p: '<p>alpha beta gamma</p>',
	'p-br': '<p>first line<br>second line</p>',
	'p-attrs': '<p class="lead" id="x" style="color: red;" lang="fr">texte</p>',
	'p-rtl': '<p dir="rtl">שלום עולם טוב</p>',
	'p-empty-author': '<p>one</p><p></p><p>two</p>',
	h2: '<h2>Heading</h2><p>after</p>',
	'h2-rtl': '<h2 dir="rtl">כותרת</h2>',
	pre: '<pre>line 1\nline 2</pre>',
	ul: '<ul><li>one</li><li>two</li><li>three</li></ul>',
	ol: '<ol><li>one</li><li>two</li><li>three</li></ol>',
	'li-nested': '<ul><li>outer<ul><li>inner one</li><li>inner two</li></ul></li></ul>',
	'li-p': '<ul><li><p>para</p><p>para 2</p></li></ul>',
	'quote-p': '<blockquote><p>one</p><p>two</p></blockquote>',
	'quote-bare': '<blockquote>bare text</blockquote>',
	'td-bare': '<table><tbody><tr><th>head</th></tr><tr><td>cell</td></tr></tbody></table>',
	'td-p': '<table><tbody><tr><td><p>a</p><p>b</p></td></tr></tbody></table>',
	caption: '<table><caption>Caption</caption><tbody><tr><td>x</td></tr></tbody></table>',
	'div-author': '<div class="box">text</div><div class="box"><p>a</p><p>b</p></div>',
	'div-bare': '<div>text</div>',
	dl: '<dl><dt>term</dt><dd>definition</dd></dl>',
	figure: '<figure><img src="a.png" alt=""><figcaption>cap</figcaption></figure>',
	'in-a': '<p>go <a href="#l">there</a> now</p>',
	'in-strong-a': '<p><strong>see <a href="#l">this link</a></strong> end</p>',
	'in-a-strong': '<p><a href="#l">see <strong>this</strong> link</a></p>',
	'in-span-style': '<p><span style="color: rgb(200, 0, 0);">coloured text</span></p>',
	'in-span-class': '<p><span class="badge">label</span></p>',
	'in-code': '<p>run <code>inline</code></p>',
	'b-author': '<p><b>bold</b> and <i>italic</i></p><p><b>bold</b> and <i>italic</i></p>',
	icon: '<p><i class="fa fa-star"></i> text</p>',
	'img-inline': '<p>text <img src="a.png" alt=""> text</p>',
	'nbsp-author': '<p>10&nbsp;km</p>',
	'after-table': '<p>x</p><table><tbody><tr><td>a</td></tr></tbody></table>',
	'after-hr': '<p>x</p><hr>',
	'after-embed': '<p>x</p><div data-bf-embed="" class="ratio"><iframe src="about:blank"></iframe></div>',
	'between-tables': '<table><tbody><tr><td>a</td></tr></tbody></table><table><tbody><tr><td>b</td></tr></tbody></table>',
	'before-table': '<table><tbody><tr><td>a</td></tr></tbody></table><p>x</p>',
	'empty-col': '',
	'style-empty': '<p style="">x</p><p class="">y</p>',
	'legacy-mix': '<p><font color="red">r</font> <u>u</u> <strike>s</strike></p><div><span>bare</span></div>',
	'loose-root': 'loose<p>a</p><br><p>b</p>',
	'typing-line': '<p>x</p><p data-bf-typing="" data-bf-ui="data-bf-typing"><br></p>',
	details: '<details><summary>More</summary><p>body</p></details>',
	'trailing-br': '<p>text<br></p><p>a<br><br></p>',
};

function demoColumns(): string[] {
	const out: string[] = [];
	const walk = (v: unknown): void => {
		if (Array.isArray(v)) v.forEach(walk);
		else if (v && typeof v === 'object') {
			for (const [k, x] of Object.entries(v)) {
				if ((k === 'html' || k === 'rows') && typeof x === 'string') out.push(x);
				else walk(x);
			}
		}
	};
	walk(JSON.parse(readFileSync(join(ROOT, 'demo', 'blocks.json'), 'utf8')));
	return out;
}

function wordBody(): string {
	const html = readFileSync(join(ROOT, 'test', 'fixtures', 'word-mac-lists.html'), 'utf8');
	return new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
}

export const CORPUS: string[] = [...Object.values(CONTEXTS), ...demoColumns(), wordBody()];
