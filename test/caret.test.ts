import { describe, expect, it } from 'vitest';
import { dropTypingLines, edgeCaret, endsWithoutText, typingLine } from '../src/ui/canvas';
import { domFromPos, posFromDom, resolveCaret, type Pos } from '../src/edit/position';
import { ensureCaretBlock } from '../src/edit/nav';
import { savedPos } from '../src/edit/transaction';

const LINE = '<p data-bf-typing="" data-bf-ui="data-bf-typing">';

const box = (html: string) => {
	const el = document.createElement('div');
	el.innerHTML = html;
	document.body.append(el);
	return el;
};
const text = (root: Element, q: string) => document.createTreeWalker(root.querySelector(q)!, NodeFilter.SHOW_TEXT).nextNode() as Text;
/** The HTML with a | where a collapsed range is. */
const mark = (root: Element, r: Range) => {
	r.insertNode(document.createTextNode('|'));
	return root.innerHTML;
};

/** A collapsed range at a position (resolved first, as undo does). */
const at = (root: Element, pos: Pos) => {
	const p = domFromPos(root, resolveCaret(root, pos))!;
	const r = document.createRange();
	r.setStart(p.node, p.offset);
	return r;
};

// Undo and redo keep selections as positions (src/edit/position.ts), replacing the
// old caretPosOf/rangeAtCaretPos text-block index and character count
describe('caret places', () => {
	it('keeps the block and the offset in it, and finds them again', () => {
		const el = box('<p>Intro</p><table><tbody><tr><td>A</td></tr><tr><td>one</td></tr></tbody></table>');
		const pos = posFromDom(el, text(el, 'tr + tr td'), 3)!;
		expect(pos).toEqual({ block: [1, 0, 1, 0], offset: 3 });
		expect(mark(el, at(el, pos))).toContain('<td>one|</td>');
	});
	it('puts a caret at the start of a block at its start, not the end of the one before', () => {
		const el = box('<p>ab</p><p>cd</p>');
		const pos = posFromDom(el, text(el, 'p + p'), 0)!;
		expect(mark(el, at(el, pos))).toBe('<p>ab</p><p>|cd</p>');
	});
	it('goes back into an empty block', () => {
		const el = box('<p>ab</p><p><br></p><p>cd</p>');
		const pos = posFromDom(el, el.children[1], 0)!;
		expect(mark(el, at(el, pos))).toBe('<p>ab</p><p>|<br></p><p>cd</p>');
	});
	it('falls back to the nearest place when the block is gone', () => {
		const el = box('<p>abc</p>');
		expect(mark(el, at(el, { block: [4], offset: 0 }))).toBe('<p>abc|</p>');
	});
	it('keeps the two sides of a line break apart', () => {
		const el = box('<p>one<br>two</p>');
		const end = posFromDom(el, text(el, 'p'), 3)!;
		const next = posFromDom(el, el.querySelector('p')!.lastChild!, 0)!;
		expect([end.offset, next.offset]).toEqual([3, 4]);
		expect(mark(el, at(el, next))).toBe('<p>one<br>|two</p>');
	});
	it('saves positions without empty typing lines, and a caret in one as the gap it fills', () => {
		const table = '<table><tbody><tr><td>a</td></tr></tbody></table>';
		const el = box(`${table}${LINE}<br></p><p>x</p>`);
		// After the typing line: one block earlier in the saved HTML
		expect(savedPos(el, { block: [2], offset: 1 })).toEqual({ block: [1], offset: 1 });
		// In it: the gap after the table
		expect(savedPos(el, { block: [1], offset: 0 })).toEqual({ block: [], offset: 1, gap: true });
		// A typed-in typing line is saved, so it counts
		const typed = box(`${table}${LINE}y</p><p>x</p>`);
		expect(savedPos(typed, { block: [2], offset: 1 })).toEqual({ block: [2], offset: 1 });
	});
	it('makes the typing line again for a caret after a table that ends the column (undo)', () => {
		const el = box('<p>Intro</p><table><tbody><tr><td>a</td></tr></tbody></table>');
		// Saved from a typing line after the table: a gap there
		const p = ensureCaretBlock(el, { block: [], offset: 2, gap: true });
		expect(p).toEqual({ block: [2], offset: 0 });
		expect(el.lastElementChild!.outerHTML).toBe(`${LINE}<br></p>`);
	});
});

describe('edgeCaret', () => {
	it('ends in the last text', () => {
		const el = box('<p>Intro</p><ul><li>one</li><li>two</li></ul>');
		expect(mark(el, edgeCaret(el, false))).toBe('<p>Intro</p><ul><li>one</li><li>two|</li></ul>');
		const start = box('<h2>Title</h2><p>x</p>');
		expect(mark(start, edgeCaret(start, true))).toBe('<h2>|Title</h2><p>x</p>');
	});
	it('makes a typing line after a table, rule or embed that ends the column', () => {
		for (const end of ['<table><tbody><tr><td>a</td></tr></tbody></table>', '<hr>', '<div data-bf-embed=""><iframe></iframe></div>']) {
			const el = box(`<p>Intro</p>${end}`);
			expect(endsWithoutText(el)).not.toBeNull();
			expect(mark(el, edgeCaret(el, false))).toBe(`<p>Intro</p>${end}${LINE}|<br></p>`);
		}
	});
	it('starts in the first cell of a table that starts the column, and past a rule or embed, adding nothing', () => {
		const el = box('<table><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>x</p>');
		expect(mark(el, edgeCaret(el, true))).toContain('<caption>|Cap</caption>');
		const hr = box('<hr><div data-bf-embed=""><iframe></iframe></div><h2>x</h2>');
		expect(mark(hr, edgeCaret(hr, true))).toBe('<hr><div data-bf-embed=""><iframe></iframe></div><h2>|x</h2>');
		// Nothing to type in at all: a typing line at the end
		const only = box('<hr>');
		expect(mark(only, edgeCaret(only, true))).toBe(`<hr>${LINE}|<br></p>`);
	});
	it('goes inside an empty last block, and after an image ending one', () => {
		const el = box('<p>a</p><p></p>');
		expect(mark(el, edgeCaret(el, false))).toBe('<p>a</p><p>|</p>');
		const img = box('<p>a <img src="x.png"></p>');
		expect(mark(img, edgeCaret(img, false))).toBe('<p>a <img src="x.png">|</p>');
		expect(endsWithoutText(img)).toBeNull();
	});
});

describe('typing lines', () => {
	it('are dropped while empty, wherever they are, and kept once typed in', () => {
		const el = box('<hr><table><tbody><tr><td>a</td></tr></tbody></table><hr>');
		el.prepend(typingLine(document));
		el.querySelector('table')!.after(typingLine(document));
		el.append(typingLine(document));
		expect(el.querySelectorAll('[data-bf-typing]').length).toBe(3);
		const copy = el.cloneNode(true) as HTMLElement;
		dropTypingLines(copy);
		expect(copy.innerHTML).toBe('<hr><table><tbody><tr><td>a</td></tr></tbody></table><hr>');
		// Typed in it is kept; emptied again it goes again
		el.lastElementChild!.textContent = 'After';
		const kept = el.cloneNode(true) as HTMLElement;
		dropTypingLines(kept);
		expect(kept.lastElementChild!.textContent).toBe('After');
		el.lastElementChild!.innerHTML = '<br>';
		const again = el.cloneNode(true) as HTMLElement;
		dropTypingLines(again);
		expect(again.innerHTML).toBe('<hr><table><tbody><tr><td>a</td></tr></tbody></table><hr>');
	});

	it('are not saved by the editor until typed in, and an author\'s empty paragraph is', async () => {
		const { create } = await import('../src/index');
		document.body.replaceChildren();
		const ta = document.createElement('textarea');
		ta.value = '<div class="row"><div class="col-md-12"><hr><p>Intro</p><table class="table"><tbody><tr><td>a</td></tr></tbody></table></div></div>';
		document.body.append(ta);
		const ed = create(ta, { converter: 'bootstrap5' });
		const f = ed.canvas.iframe;
		const d = f.contentDocument!;
		d.open();
		d.write(f.srcdoc);
		d.close();
		f.dispatchEvent(new Event('load'));
		await ed.ready;
		const colId = ed.doc.rows[0].cols[0].id;
		const content = ed.canvas.content(colId)!;
		content.prepend(typingLine(d));
		content.append(typingLine(d));
		expect(ed.readCol(colId)).not.toMatch(/<p>\s*(<br>)?\s*<\/p>/);
		expect(ed.readCol(colId)).not.toContain('data-bf');
		content.lastElementChild!.textContent = 'After';
		expect(ed.readCol(colId)).toMatch(/<p>After<\/p>$/);
		expect(ed.readCol(colId)).not.toContain('data-bf');
		content.insertAdjacentHTML('beforeend', '<p><br></p>');
		expect(ed.readCol(colId)).toMatch(/<p>After<\/p>\s*<p>(<br>)?<\/p>$/);
		ed.destroy();
	});
});
