import { describe, expect, it } from 'vitest';
import { changedBlocks, checkArtefacts, checkExact, checkLocality, checkNewStyles, checkPressed, checkValidate, marksAt, topBlocks } from './invariants';

describe('invariant checker', () => {
	it('splits a column into top-level blocks (white space between them is not one)', () => {
		expect(topBlocks('<p>a</p>\n<p>b</p>bare<hr>', document)).toEqual(['<p>a</p>', '<p>b</p>', 'bare', '<hr>']);
	});

	it('finds the changed blocks', () => {
		expect(changedBlocks(['a', 'b', 'c'], ['a', 'B', 'x', 'c'])).toEqual({ from: 1, toBefore: 2, toAfter: 3 });
		expect(changedBlocks(['a'], ['a'])).toBeNull();
	});

	it('locality: an untouched block that changed is a violation', () => {
		const before = '<p>one</p><p></p><p>two</p>';
		expect(checkLocality(before, '<p>one</p><p></p><p>twoX</p>', { from: 2, to: 2 }, document)).toEqual([]);
		// The author's empty paragraph removed by an edit of another block
		const v = checkLocality(before, '<p>one</p><p>twoX</p>', { from: 2, to: 2 }, document);
		expect(v.map((x) => x.block)).toEqual([1]);
		// A split adds a block inside the touched range: fine
		expect(checkLocality('<p>ab</p><p>c</p>', '<p>a</p><p>b</p><p>c</p>', { from: 0, to: 0 }, document)).toEqual([]);
	});

	it('artefacts: editor markers, empty inline elements, zero-width characters', () => {
		const v = checkArtefacts('<p data-bf-typing="">x</p><p class="bf-selected"><strong></strong>a​b<span style="">c</span><i class="fa fa-star"></i></p>', document);
		expect(v.map((x) => x.message)).toEqual(['data-bf-typing on <p>', 'class bf-selected on <p>', 'empty <strong>', 'empty style="" on <span>', 'zero-width character']);
	});

	it('artefacts: legacy tags only in touched blocks', () => {
		const html = '<p><b>author</b></p><p><b>edited</b> <i class="fa"></i></p>';
		expect(checkArtefacts(html, document)).toEqual([]);
		expect(checkArtefacts(html, document, { touched: { from: 1, to: 1 } }).map((x) => x.message)).toEqual(['<b> in a touched block']);
	});

	it('styles: a property nobody set is invented', () => {
		const before = '<p><span style="color: rgb(200, 0, 0);">red</span></p><h2>h</h2>';
		expect(checkNewStyles(before, '<h2>h<span style="color: rgb(200, 0, 0);">red</span></h2>', document)).toEqual([]);
		expect(checkNewStyles(before, '<h2>h<span style="font-size: 16px;">red</span></h2>', document).map((x) => x.message)).toEqual(['style not in the fixture or set by the command: font-size: 16px']);
		expect(checkNewStyles('<p>a</p>', '<p style="text-align: center;">a</p>', document, ['text-align'])).toEqual([]);
	});

	it('marks at a point and the toolbar', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p><strong>a<em>b</em></strong><span style="text-decoration-line: underline;">c</span><i class="fa"></i></p>';
		const b = root.querySelector('em')!.firstChild!;
		expect([...marksAt(b, root)].sort()).toEqual(['bold', 'italic']);
		expect([...marksAt(root.querySelector('span')!.firstChild!, root)]).toEqual(['underline']);
		expect([...marksAt(root.querySelector('i')!, root)]).toEqual([]);
		expect(checkPressed({ bold: true, italic: false }, ['bold', 'italic']).map((x) => x.message)).toEqual(['italic button is not pressed, expected pressed']);
	});

	it('validate is the schema check, on the touched blocks only', () => {
		const root = document.createElement('div');
		root.setAttribute('data-bf-content', 'c');
		root.innerHTML = '<p><b>author</b></p><p><b>edited</b></p>';
		// Untouched: the author's <b> is left alone (owner decision 1)
		expect(checkValidate(root, [])).toEqual([]);
		const v = checkValidate(root, [root.children[1]]);
		expect(v.map((x) => x.oracle)).toEqual(['validate']);
		expect(v[0].message).toMatch(/^N5 /);
	});

	it('exact comparison says where', () => {
		expect(checkExact('html', '<p>ab</p>', '<p>ab</p>')).toEqual([]);
		expect(checkExact('html', '<p>ab</p>', '<p>aX</p>')[0].message).toContain('differs at 4');
	});
});
