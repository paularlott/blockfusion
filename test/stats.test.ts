import { describe, expect, it } from 'vitest';
import { countText, docOutline, docWordCount, readingLabel, readingMinutes, textOf } from '../src/model/stats';
import type { Doc } from '../src/model/types';

const doc = (...cols: Array<[string, 'rich' | 'raw']>): Doc =>
	({
		rows: cols.map(([html, kind], i) => ({ id: `r${i}`, kind: kind === 'raw' ? 'raw' : 'grid', cols: [{ id: `c${i}`, kind, span: { base: 12 }, html }] })),
	}) as unknown as Doc;

describe('countText', () => {
	it('counts plain words', () => {
		expect(countText('The quick brown fox').words).toBe(4);
		expect(countText('').words).toBe(0);
		expect(countText('   \n ').words).toBe(0);
	});
	it('ignores punctuation on its own', () => {
		expect(countText('Hello, world! - & ... ?').words).toBe(2);
		expect(countText('"Quoted," she said.').words).toBe(3);
	});
	it('counts numbers and keeps their separators', () => {
		expect(countText('In 2024 we sold 1,234.50 units').words).toBe(6);
	});
	it('counts a hyphenated word once, and splits on dashes used as punctuation', () => {
		expect(countText('a well-known state-of-the-art tool').words).toBe(4);
		expect(countText('one—two and 10–20').words).toBe(5);
	});
	it('counts each Chinese or Japanese character as a word', () => {
		expect(countText('你好世界').words).toBe(4);
		expect(countText('Hello 世界 again').words).toBe(4);
		expect(countText('ひらがなカタカナ').words).toBe(8);
	});
	it('counts characters, spaces included, and emoji once', () => {
		expect(countText('ab  cd').characters).toBe(5);
		expect(countText('hi 😀').characters).toBe(4);
	});
	it('ignores soft hyphens and zero width spaces', () => {
		expect(countText('co­op​s').words).toBe(1);
	});
});

describe('reading time', () => {
	it('rounds up at 200 words a minute', () => {
		expect(readingMinutes(0)).toBe(0);
		expect(readingMinutes(1)).toBe(1);
		expect(readingMinutes(200)).toBe(1);
		expect(readingMinutes(201)).toBe(2);
		expect(readingMinutes(1234)).toBe(7);
	});
	it('words it for the bar', () => {
		expect(readingLabel(0)).toBe('');
		expect(readingLabel(150)).toBe('under a minute');
		expect(readingLabel(200)).toBe('1 min read');
		expect(readingLabel(1100)).toBe('6 min read');
	});
});

describe('textOf', () => {
	it('separates blocks and leaves out code blocks', () => {
		expect(countText(textOf('<p>one</p><p>two</p>')).words).toBe(2);
		expect(countText(textOf('<p>a<br>b</p><ul><li>c</li><li>d</li></ul>')).words).toBe(4);
		expect(countText(textOf('<p>hello</p><pre><code>x y z</code></pre>')).words).toBe(1);
	});
	it('separates a table caption, header cells and other blocks', () => {
		const table = '<table><caption>Cap</caption><thead><tr><th>Alpha</th><th>Beta</th></tr></thead><tbody><tr><td>one</td><td>two</td></tr></tbody></table>';
		expect(countText(textOf(table)).words).toBe(5);
		expect(countText(textOf('<details><summary>Sum</summary>Body</details>')).words).toBe(2);
		expect(countText(textOf('<figure><img src="x.png">Pic<figcaption>Cap</figcaption></figure>')).words).toBe(2);
		expect(countText(textOf('<dl><dt>Term</dt><dd>Def</dd></dl><header>Head</header><footer>Foot</footer>')).words).toBe(4);
		expect(countText(textOf('<p>a<span>b</span><em>c</em><a href="#">d</a><code>e</code>f</p>')).words).toBe(1);
	});
	it('treats an element it does not know as a boundary', () => {
		expect(countText(textOf('<p>one<x-widget>two</x-widget></p>')).words).toBe(2);
	});
	it('counts a selection that starts in a caption', () => {
		const frag = document.createElement('div');
		frag.innerHTML = '<table><caption>Cap</caption><thead><tr><th>Alpha</th></tr></thead></table>';
		expect(countText(textOf(frag)).words).toBe(2);
		expect(countText(textOf(frag)).characters).toBe(9);
	});
	it('does not split a word across inline markup', () => {
		expect(countText(textOf('<p>un<strong>believ</strong>able</p>')).words).toBe(1);
	});
	it('reads a selection fragment (any element)', () => {
		const frag = document.createElement('div');
		frag.innerHTML = '<p>six words in this one paragraph</p>';
		expect(countText(textOf(frag)).words).toBe(6);
	});
});

describe('docWordCount', () => {
	it('counts rich columns only', () => {
		const d = doc(['<h1>Title</h1><p>Some body text here.</p>', 'rich'], ['<script>var a = 1 + 2;</script>', 'raw'], ['<p>More</p>', 'rich']);
		expect(docWordCount(d)).toEqual({ words: 6, characters: 30, readingMinutes: 1 });
	});
	it('is zero for an empty page', () => {
		expect(docWordCount({ rows: [] } as unknown as Doc)).toEqual({ words: 0, characters: 0, readingMinutes: 0 });
	});
});

describe('docOutline', () => {
	it('lists headings in order across rows and columns with levels', () => {
		const d = {
			rows: [
				{ id: 'r1', kind: 'grid', cols: [{ id: 'a', kind: 'rich', span: { base: 6 }, html: '<h1>Top</h1><p>x</p><h2>One</h2>' }, { id: 'b', kind: 'rich', span: { base: 6 }, html: '<h2>Two <em>b</em></h2>' }] },
				{ id: 'r2', kind: 'raw', cols: [{ id: 'c', kind: 'raw', span: { base: 12 }, html: '<h1>Code</h1>' }] },
				{ id: 'r3', kind: 'grid', cols: [{ id: 'd', kind: 'rich', span: { base: 12 }, html: '<h3>Three</h3>' }] },
			],
		} as unknown as Doc;
		const o = docOutline(d);
		expect(o.map((i) => [i.level, i.text, i.colId, i.index])).toEqual([
			[1, 'Top', 'a', 0],
			[2, 'One', 'a', 1],
			[2, 'Two b', 'b', 0],
			[3, 'Three', 'd', 0],
		]);
		expect(o.some((i) => i.skipped)).toBe(false);
	});
	it('marks skipped levels, but not a first heading below h1', () => {
		const o = docOutline(doc(['<h3>Start</h3><h2>Back</h2><h4>Skip</h4><h5>Fine</h5>', 'rich']));
		expect(o.map((i) => i.skipped)).toEqual([false, false, true, false]);
	});
	it('keeps empty headings', () => {
		const o = docOutline(doc(['<h2> </h2><h2>Real</h2>', 'rich']));
		expect(o.map((i) => i.text)).toEqual(['', 'Real']);
	});
	it('is empty without headings', () => {
		expect(docOutline(doc(['<p>Nothing</p>', 'rich']))).toEqual([]);
	});
});
