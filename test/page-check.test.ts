import { describe, expect, it, vi } from 'vitest';
import { ALL_CAPS_WORDS, capsRun, checkHtml, LONG_PARAGRAPH_WORDS, linkName, RULES, summarise, unhelpfulAlt, type RuleId } from '../src/a11y/page-check';
import { firstRowHeaders } from '../src/plugins/checker';

const rules = (html: string | string[], opts = {}) => checkHtml(html, opts).map((i) => i.rule);
const only = (html: string | string[], rule: RuleId, opts = {}) => checkHtml(html, opts).filter((i) => i.rule === rule);

describe('page check: images', () => {
	it('flags an image with no alt attribute', () => {
		const [i] = only('<p><img src="a.jpg"></p>', 'img-alt-missing');
		expect(i).toMatchObject({ level: 'problem', group: 'images', target: 'image 1', where: 'row 1, column 1' });
		expect(i.el?.tagName).toBe('IMG');
	});

	it('allows alt="" (decorative) and a real description', () => {
		expect(rules('<img src="a.jpg" alt=""><img src="b.jpg" alt="Two people at a desk">')).toEqual([]);
	});

	it('flags alt text that is a file name or a placeholder word', () => {
		expect(unhelpfulAlt('IMG_1234.JPG')).toBe(true);
		expect(unhelpfulAlt('DSC00042')).toBe(true);
		expect(unhelpfulAlt('image')).toBe(true);
		expect(unhelpfulAlt('Picture')).toBe(true);
		expect(unhelpfulAlt('an image')).toBe(true);
		expect(unhelpfulAlt('team-photo', '/media/team-photo.webp')).toBe(true);
		expect(unhelpfulAlt('Image of our team at the summer party')).toBe(false);
		expect(unhelpfulAlt('Photograph by Ana')).toBe(false);
		expect(only('<img src="x.png" alt="x.png"><img src="y.png" alt="picture">', 'img-alt-unhelpful').map((i) => i.target)).toEqual(['image 1', 'image 2']);
	});

	it('numbers images through the page, across columns', () => {
		expect(only(['<img src="a.jpg" alt="A cat">', '<img src="b.jpg">'], 'img-alt-missing')[0]).toMatchObject({ target: 'image 2', where: 'row 2, column 1' });
	});
});

describe('page check: headings', () => {
	it('flags an empty heading', () => {
		expect(only('<h2> </h2>', 'heading-empty')).toHaveLength(1);
		expect(only('<h2><img src="a.png" alt="Our logo"></h2>', 'heading-empty')).toHaveLength(0);
	});

	it('flags a skipped level, across columns', () => {
		const [i] = only(['<h2>A</h2>', '<h4>B</h4>'], 'heading-skipped');
		expect(i).toMatchObject({ target: 'heading 2', suggestedLevel: 3 });
		expect(i.message).toBe('Heading 4 skips down from heading 2');
		expect(rules('<h2>A</h2><h3>B</h3><h2>C</h2><h3>D</h3>')).toEqual([]);
	});

	it('starts at heading 2 by default and flags content headings above it', () => {
		expect(only('<h1>Title</h1><h2>Section</h2>', 'heading-start')[0]).toMatchObject({ suggestedLevel: 2, target: 'heading 1' });
		const [skip] = only('<h3>First</h3>', 'heading-skipped');
		expect(skip.message).toBe('Heading 3 skips down from the start (heading 2)');
		expect(skip.suggestedLevel).toBe(2);
	});

	it('follows headingStart', () => {
		expect(rules('<h1>Title</h1><h2>Section</h2>', { headingStart: 1 })).toEqual([]);
		expect(rules('<h2>Section</h2>', { headingStart: 1 })).toEqual(['heading-skipped']);
		expect(rules('<h3>Section</h3><h2>Up</h2>', { headingStart: 3 })).toEqual(['heading-start']);
	});
});

describe('page check: links', () => {
	it('flags a link with no name, but not one with an image alt or aria-label', () => {
		expect(only('<a href="/a"></a><a href="/b"><img src="x.png" alt=""></a>', 'link-empty')).toHaveLength(2);
		expect(rules('<a href="/a"><img src="x.png" alt="Home"></a><a href="/b" aria-label="Search"><i></i></a>')).toEqual([]);
		expect(linkName(new DOMParser().parseFromString('<a href="/"> Our <b>news</b> </a>', 'text/html').querySelector('a')!)).toBe('Our news');
	});

	it('ignores anchors with no href', () => {
		expect(rules('<a id="top"></a>')).toEqual([]);
	});

	it('flags vague link text', () => {
		for (const t of ['Click here', 'here', 'Read more…', 'More', 'link', 'Read more »']) {
			expect(only(`<a href="/x">${t}</a>`, 'link-vague'), t).toHaveLength(1);
		}
		expect(rules('<a href="/x">Read more about pricing</a>')).toEqual([]);
	});

	it('flags the same text going to different addresses', () => {
		const issues = only(['<a href="/a">Prices</a>', '<a href="/b">prices</a><a href="/a">Prices</a>'], 'link-same-text');
		expect(issues).toHaveLength(1);
		expect(issues[0].target).toBe('link 2');
		expect(rules('<a href="/a">Prices</a><a href="/a">Prices</a>')).toEqual([]);
	});

	it('flags javascript: links', () => {
		expect(rules('<a href="javascript:void(0)">Open the map</a>')).toEqual(['link-javascript']);
		expect(rules('<a href=" JavaScript:go()"></a>')).toEqual(['link-javascript', 'link-empty']);
	});
});

describe('page check: tables and embeds', () => {
	it('flags a table without header cells', () => {
		expect(rules('<table><tr><td>a</td><td>b</td></tr></table>')).toEqual(['table-no-header']);
		expect(rules('<table><tr><th>a</th></tr><tr><td>1</td></tr></table>')).toEqual([]);
		expect(rules('<table role="presentation"><tr><td>a</td></tr></table>')).toEqual([]);
	});

	it('makes the first row headers, in a thead', () => {
		const doc = new DOMParser().parseFromString('<table><tbody><tr><td>Name</td><td>Age</td></tr><tr><td>Ann</td><td>40</td></tr></tbody></table>', 'text/html');
		const t = doc.querySelector('table')!;
		firstRowHeaders(t);
		expect(t.innerHTML).toBe('<thead><tr><th scope="col">Name</th><th scope="col">Age</th></tr></thead><tbody><tr><td>Ann</td><td>40</td></tr></tbody>');
	});

	it('flags an iframe or embed without a title', () => {
		expect(rules('<iframe src="https://example.com/map"></iframe><embed src="a.pdf">')).toEqual(['embed-no-title', 'embed-no-title']);
		expect(rules('<iframe src="https://example.com/map" title="Map of the office"></iframe>')).toEqual([]);
	});
});

describe('page check: suggestions', () => {
	it('flags paragraphs over the word limit', () => {
		const long = Array(LONG_PARAGRAPH_WORDS + 1).fill('word').join(' ');
		const ok = Array(LONG_PARAGRAPH_WORDS).fill('word').join(' ');
		const [i] = only(`<p>${long}</p><p>${ok}</p>`, 'text-long');
		expect(i).toMatchObject({ level: 'suggestion', target: 'paragraph 1', message: `Paragraph has ${LONG_PARAGRAPH_WORDS + 1} words` });
		expect(only(`<p>${ok}</p>`, 'text-long')).toHaveLength(0);
	});

	it('flags runs of words in capitals, not acronyms', () => {
		expect(capsRun('BOOK YOUR PLACE AT THE CONFERENCE today')).toBe(6);
		expect(capsRun('The NHS and the BBC, on TV')).toBe(1);
		expect(rules('<p>BOOK YOUR PLACE AT THE CONFERENCE</p>')).toEqual(['text-caps']);
		expect(rules(`<p>${Array(ALL_CAPS_WORDS - 1).fill('SALE').join(' ')} now</p>`)).toEqual([]);
		// The innermost block only: a list item, not its list's paragraph too
		expect(rules('<ul><li>FREE DELIVERY ON ALL ORDERS TODAY</li></ul>')).toEqual(['text-caps']);
	});

	it('flags typed bullets and numbers', () => {
		expect(only('<p>• Apples</p><p>• Pears</p><p>Fruit</p>', 'list-fake')[0]).toMatchObject({ level: 'suggestion', message: '2 paragraphs start with typed bullets or numbers', target: 'paragraph 1' });
		expect(rules('<p>1) First<br>2) Second</p>')).toEqual(['list-fake']);
		expect(rules('<p>1. One</p><p>2. Two</p><p>3. Three</p>')).toEqual(['list-fake']);
		expect(rules('<p>- one</p><p>- two</p>')).toEqual(['list-fake']);
		// One numbered line on its own, and ordinary text, are fine
		expect(rules('<p>1. Introduction</p><p>We start here.</p>')).toEqual([]);
		expect(rules('<p>e.g. this</p><p>i.e. that</p>')).toEqual([]);
	});
});

describe('page check: the results', () => {
	it('has a level, group and explanation for every rule', () => {
		for (const r of Object.values(RULES)) {
			expect(r.help.length).toBeGreaterThan(20);
			expect(['problem', 'suggestion']).toContain(r.level);
		}
	});

	it('summarises', () => {
		expect(summarise([])).toBe('No problems found');
		expect(summarise(checkHtml('<img src="a.jpg">'))).toBe('1 problem found');
		expect(summarise(checkHtml('<img src="a.jpg"><img src="b.jpg"><p>• a</p><p>• b</p>'))).toBe('2 problems and 1 suggestion found');
		expect(summarise(checkHtml('<p>• a</p><p>• b</p>'))).toBe('No problems found, 1 suggestion');
	});

	it('finds nothing in clean content', () => {
		expect(checkHtml('<h2>About us</h2><p>We make <a href="/chairs">chairs</a>.</p><img src="c.jpg" alt="A wooden chair"><h3>Contact</h3><ul><li>Phone</li></ul>')).toEqual([]);
	});
});

describe('editor.checkPage', () => {
	async function make(opts = {}, value = ''): Promise<import('../src/editor').Editor> {
		const { create } = await import('../src/index');
		document.body.replaceChildren();
		const ta = document.createElement('textarea');
		ta.value = value;
		document.body.append(ta);
		const ed = create(ta, { converter: 'bootstrap5', ...opts });
		const f = ed.canvas.iframe;
		const d = f.contentDocument!;
		d.open();
		d.write(f.srcdoc);
		d.close();
		f.dispatchEvent(new Event('load'));
		await ed.ready;
		return ed;
	}
	const PAGE =
		'<div class="row"><div class="col-md-12"><h1>Title</h1><img src="a.jpg"></div></div>' +
		'<!--bf:raw--><div><iframe src="https://example.com"></iframe><img src="b.jpg"></div><!--/bf:raw-->';

	it('checks the rich columns and leaves code rows out', async () => {
		const ed = await make({}, PAGE);
		const issues = ed.checkPage({ contrast: false });
		expect(issues.map((i) => i.rule)).toEqual(['img-alt-missing', 'heading-start']);
		expect(issues[0].colId).toBe(ed.doc.rows[0].cols[0].id);
		expect(issues[0].el?.ownerDocument).toBe(ed.canvas.doc);
		ed.destroy();
	});

	it('takes headingStart from the options', async () => {
		const ed = await make({ headingStart: 1 }, PAGE);
		expect(ed.checkPage({ contrast: false }).map((i) => i.rule)).toEqual(['img-alt-missing']);
		ed.destroy();
	});

	it('shows the results in a panel, grouped under headings', async () => {
		const ed = await make({}, PAGE);
		ed.exec('check');
		const panel = ed.root.querySelector<HTMLElement>('[data-panel="check"]')!;
		await vi.waitFor(() => expect(panel.querySelector('.bf-check-summary')?.textContent).not.toMatch(/Checking/));
		expect(panel.hidden).toBe(false);
		expect(panel.querySelector('h2')?.textContent).toBe('Check page');
		expect(Array.from(panel.querySelectorAll('h3')).map((h) => h.textContent)).toEqual(['Images (1)', 'Headings (1)']);
		expect(panel.querySelector('.bf-check-summary')?.textContent).toBe('2 problems found.');
		const go = Array.from(panel.querySelectorAll('.bf-check-go')).map((b) => b.getAttribute('aria-label'));
		expect(go).toEqual(['Go to image 1', 'Go to heading 1']);
		expect(Array.from(panel.querySelectorAll('button')).map((b) => b.textContent)).toContain('Add a description…');
		expect(Array.from(panel.querySelectorAll('button')).map((b) => b.textContent)).toContain('Make it heading 2');
		ed.destroy();
	});
});
