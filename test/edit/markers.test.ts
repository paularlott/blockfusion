import { describe, expect, it } from 'vitest';
import { applySelection, formatStoredMarks, parseMarked, printMarked, printSelection, resolvePath, splitStoredMarks } from './markers';

const roundTrip = (marked: string) => {
	const m = parseMarked(marked, document);
	const root = document.createElement('div');
	root.innerHTML = m.html;
	document.body.replaceChildren(root);
	if (m.anchor && m.focus) expect(applySelection(root, m.anchor, m.focus)).toBe(true);
	return { m, printed: m.anchor ? printSelection(root) + formatStoredMarks(m.marks) : root.innerHTML + formatStoredMarks(m.marks) };
};

describe('selection markers', () => {
	it.each([
		'<p>alp|ha</p>',
		'<p>|alpha</p>',
		'<p>alpha|</p>',
		'<p>[alpha] beta</p>',
		'<p>]alpha[ beta</p>',
		'<p>a[b<strong>c]d</strong></p>',
		'<p>a</p>|<table><tbody><tr><td>x</td></tr></tbody></table>',
		'<table><tbody><tr><td>x</td></tr></tbody></table>|',
		'<p>|</p>',
		'<p>[a</p><p>b]</p>',
		'<p>one<br>|two</p>',
		'<p dir="rtl">של|ום</p>',
		'<ul><li>outer<ul><li>in|ner</li></ul></li></ul>',
	])('%s prints back as it was written', (marked) => {
		expect(roundTrip(marked).printed).toBe(marked);
	});

	it('gives the clean HTML and paths', () => {
		const m = parseMarked('<p>a<strong>b[c</strong>d]</p>', document);
		expect(m.html).toBe('<p>a<strong>bc</strong>d</p>');
		expect(m.anchor).toEqual({ path: [0, 1, 0], offset: 1 });
		expect(m.focus).toEqual({ path: [0, 2], offset: 1 });
	});

	it('a point between blocks is an element offset', () => {
		const m = parseMarked('<p>a</p>|<hr><p>b</p>', document);
		expect(m.html).toBe('<p>a</p><hr><p>b</p>');
		expect(m.anchor).toEqual({ path: [], offset: 1 });
	});

	it('a marker in an attribute is not a marker; escaped ones are text', () => {
		const m = parseMarked('<p title="a|b">x\\|y|</p>', document);
		expect(m.html).toBe('<p title="a|b">x|y</p>');
		expect(m.anchor).toEqual({ path: [0, 0], offset: 3 });
	});

	it('keeps table parts at the top (a fixture for one cell)', () => {
		expect(parseMarked('<td>a|b</td>', document).html).toBe('<td>ab</td>');
	});

	it('stored marks after the HTML', () => {
		expect(splitStoredMarks('<p>x|</p> {+bold -italic +style:color}')).toEqual({ html: '<p>x|</p>', marks: { add: ['bold', 'style:color'], remove: ['italic'] } });
		expect(roundTrip('<p>x|</p> {+bold -italic}').printed).toBe('<p>x|</p> {+bold -italic}');
		expect(splitStoredMarks('<p>{not marks}</p>').marks).toBeNull();
	});

	it('rejects half a range and mixed markers', () => {
		expect(() => parseMarked('<p>[ab</p>', document)).toThrow();
		expect(() => parseMarked('<p>[a|b]</p>', document)).toThrow();
	});

	it('a path that does not fit does not resolve', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p>ab</p>';
		expect(resolvePath(root, { path: [0, 0], offset: 3 })).toBeNull();
		expect(resolvePath(root, { path: [1], offset: 0 })).toBeNull();
	});

	it('prints two points in one text node in either order', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p>abcdef</p>';
		const t = root.firstChild!.firstChild!;
		expect(printMarked(root, { node: t, offset: 4 }, { node: t, offset: 1 })).toBe('<p>a]bcd[ef</p>');
	});
});

describe('sentinel expectations', () => {
	it.each([
		['<p>alp|ha</p>', '<p>alp#ha</p>'],
		['<p>|<br></p>', '<p>#</p>'],
		['<p>one<br>|<br></p>', '<p>one<br>#</p>'],
		['<p>a</p><hr>|', '<p>a</p><hr><p>#</p>'],
		['<ul><li>|<br></li></ul>', '<ul><li>#</li></ul>'],
		['<p>[a]</p>', '<p>a</p>'],
	])('%s → %s', async (marked, want) => {
		const { withSentinel } = await import('./markers');
		expect(withSentinel(marked, document)).toBe(want);
	});
});
