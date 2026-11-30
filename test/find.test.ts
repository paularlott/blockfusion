/**
 * Find and replace: matching in a column's text (across inline elements,
 * never across blocks), replacing only text, and the bar's commands on a
 * page (code skipped, Replace all as one undo step).
 */
import { describe, expect, it } from 'vitest';
import { countInHtml, findInText, matchRange, replaceInHtml, textMap } from '../src/commands/find';
import { create } from '../src/index';
import type { Editor } from '../src/editor';

const el = (html: string) => {
	const d = document.createElement('div');
	d.innerHTML = html;
	return d;
};
const found = (html: string, q: string, o = {}) => {
	const map = textMap(el(html));
	return findInText(map.text, q, o).map((m) => map.text.slice(m.start, m.end));
};

describe('finding', () => {
	it('finds every match, ignoring case by default', () => {
		expect(found('<p>Cat, cat and CAT.</p>', 'cat')).toEqual(['Cat', 'cat', 'CAT']);
	});

	it('matches case when asked', () => {
		expect(found('<p>Cat, cat and CAT.</p>', 'cat', { matchCase: true })).toEqual(['cat']);
	});

	it('whole words only', () => {
		expect(found('<p>cat catalogue scat cat_x cat.</p>', 'cat', { wholeWord: true })).toEqual(['cat', 'cat']);
		expect(found('<p>café cafés</p>', 'café', { wholeWord: true })).toEqual(['café']);
	});

	it('crosses inline elements but not blocks', () => {
		expect(found('<p>bo<strong>ld</strong> text</p>', 'bold')).toEqual(['bold']);
		expect(found('<p>end</p><p>start</p>', 'endstart')).toEqual([]);
		expect(found('<p>line<br>break</p>', 'linebreak')).toEqual([]);
		expect(found('<ul><li>one</li><li>two</li></ul>', 'onetwo')).toEqual([]);
	});

	it('a space matches no-break spaces and runs of whitespace', () => {
		expect(found('<p>two words and two\n   words</p>', 'two words')).toHaveLength(2);
	});

	it('treats the query as text, not a pattern', () => {
		expect(found('<p>a.b axb (c) [d]</p>', 'a.b')).toEqual(['a.b']);
		expect(found('<p>a.b axb (c) [d]</p>', '(c)')).toEqual(['(c)']);
	});

	it('skips scripts, styles and interim dictation', () => {
		expect(found('<p>cat<script>var cat</script><span class="bf-dictation">cat</span></p>', 'cat')).toEqual(['cat']);
	});

	it('an empty query finds nothing', () => {
		expect(found('<p>text</p>', '')).toEqual([]);
	});

	it('gives a range over a match across elements', () => {
		const root = el('<p>bo<strong>ld</strong></p>');
		const map = textMap(root);
		const [m] = findInText(map.text, 'bold');
		expect(matchRange(map, m)!.toString()).toBe('bold');
	});
});

describe('replacing', () => {
	it('replaces all matches, leaving markup and attributes alone', () => {
		const html = '<p class="cat" title="cat">A cat, <a href="/cat">a cat link</a>.</p>';
		const res = replaceInHtml(html, 'cat', 'dog');
		expect(res.count).toBe(2);
		expect(res.html).toBe('<p class="cat" title="cat">A dog, <a href="/cat">a dog link</a>.</p>');
	});

	it('replaces one match by its number', () => {
		expect(replaceInHtml('<p>a a a</p>', 'a', 'b', {}, 1).html).toBe('<p>a b a</p>');
		expect(replaceInHtml('<p>a</p>', 'a', 'b', {}, 3).count).toBe(0);
	});

	it('a match across elements takes the formatting where it starts', () => {
		expect(replaceInHtml('<p>bo<strong>ld</strong> x</p>', 'bold', 'strong').html).toBe('<p>strong x</p>');
		expect(replaceInHtml('<p><em>it</em>alic</p>', 'italic', 'slanted').html).toBe('<p><em>slanted</em></p>');
		expect(replaceInHtml('<p>a <strong>bc</strong>d e</p>', 'cd', 'X').html).toBe('<p>a <strong>bX</strong> e</p>');
	});

	it('replacing with nothing removes the text and formatting left empty', () => {
		expect(replaceInHtml('<p>keep <strong>drop</strong> keep</p>', 'drop', '').html).toBe('<p>keep  keep</p>');
	});

	it('a replacement holding the query is not replaced again', () => {
		expect(replaceInHtml('<p>cat cat</p>', 'cat', 'cats').html).toBe('<p>cats cats</p>');
	});

	it('BUG-20 the blocks a replacement changed are normalised as edited blocks; the others stay as written', () => {
		expect(replaceInHtml('<p><b>keep</b> cat</p><p><b>other</b> <i>dog</i></p>', 'cat', 'dog').html).toBe('<p><strong>keep</strong> dog</p><p><b>other</b> <i>dog</i></p>');
		expect(replaceInHtml('<ul><li><i>a</i> cat</li><li><b>b</b></li></ul>', 'cat', '').html).toBe('<ul><li><em>a</em> </li><li><b>b</b></li></ul>');
		expect(replaceInHtml('<p><b>x</b><b>cat</b></p>', 'cat', 'dog').html).toBe('<p><strong>xdog</strong></p>');
		// Text removed from the column itself: no block was edited
		expect(replaceInHtml('<p><b>x</b></p>cat', 'cat', '').html).toBe('<p><b>x</b></p>');
	});

	it('the replacement is text, never markup', () => {
		expect(replaceInHtml('<p>x</p>', 'x', '<b>y</b>').html).toBe('<p>&lt;b&gt;y&lt;/b&gt;</p>');
	});

	it('counts matches in HTML', () => {
		expect(countInHtml('<p>a</p><p>a <em>a</em></p>', 'a')).toBe(3);
	});
});

async function make(html: string): Promise<Editor> {
	const ta = document.createElement('textarea');
	ta.value = html;
	document.body.append(ta);
	const ed = create(ta, { converter: 'bootstrap5' });
	const f = ed.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	const proto = (f.contentWindow as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement.prototype;
	proto.scrollIntoView = () => {};
	f.dispatchEvent(new Event('load'));
	await ed.ready;
	return ed;
}

const PAGE =
	'<div class="row"><div class="col-md-6"><p>The cat sat.</p></div><div class="col-md-6"><!--bf:raw--><p>cat code</p><!--/bf:raw--></div></div>' +
	'<!--bf:raw--><div>cat raw row</div><!--/bf:raw-->' +
	'<div class="row"><div class="col-md-12"><p>A <strong>cat</strong> and a Cat.</p></div></div>';

describe('the find bar', () => {
	it('counts matches in text columns only, and replaces all as one undo step', async () => {
		const ed = await make(PAGE);
		const kinds = ed.doc.rows.map((r) => [r.kind, ...r.cols.map((c) => c.kind)].join(':'));
		expect(kinds).toEqual(['grid:rich:raw', 'raw', 'grid:rich']);
		ed.exec('find', 'cat');
		const bar = ed.root.querySelector<HTMLElement>('.bf-findbar')!;
		expect(bar.hidden).toBe(false);
		expect(bar.querySelector('.bf-find-count')!.textContent).toBe('1 of 3');
		expect(ed.commands.get('find')!.isActive!(ed)).toBe(true);

		const before = ed.getHTML();
		(bar.querySelector<HTMLInputElement>('[aria-label="Replace with"]')!).value = 'dog';
		Array.from(bar.querySelectorAll('button')).find((b) => b.textContent === 'Replace all')!.click();
		const after = ed.getHTML();
		expect(after).toContain('The dog sat.');
		expect(after).toContain('A <strong>dog</strong> and a dog.');
		// Code is left alone
		expect(after).toContain('cat code');
		expect(after).toContain('cat raw row');
		expect(bar.querySelector('.bf-find-count')!.textContent).toBe('No matches');
		expect(ed.history.undoLabel).toBe('Replace all');
		ed.undo();
		expect(ed.getHTML()).toBe(before);
		ed.destroy();
	});

	it('toggles from the toolbar command and closes', async () => {
		const ed = await make(PAGE);
		const bar = ed.root.querySelector<HTMLElement>('.bf-findbar')!;
		expect(bar.hidden).toBe(true);
		ed.exec('find');
		expect(bar.hidden).toBe(false);
		ed.exec('find');
		expect(bar.hidden).toBe(true);
		ed.destroy();
	});

	it('replaces the current match and moves to the next', async () => {
		const ed = await make(PAGE);
		ed.exec('find', 'cat');
		const bar = ed.root.querySelector<HTMLElement>('.bf-findbar')!;
		bar.querySelector<HTMLInputElement>('[aria-label="Replace with"]')!.value = 'cats';
		Array.from(bar.querySelectorAll('button')).find((b) => b.textContent === 'Replace')!.click();
		expect(ed.getHTML()).toContain('The cats sat.');
		expect(ed.getHTML()).toContain('A <strong>cat</strong>');
		// "cats" still matches; the current one is the next original match
		expect(bar.querySelector('.bf-find-count')!.textContent).toBe('2 of 3');
		ed.destroy();
	});
});
