import { describe, expect, it } from 'vitest';
import { captionAt, insertCaptionText } from '../src/commands/table';
import { snapshotSpans, tidySpans, trailingBreaks } from '../src/commands/text';
import { caretPosOf, edgeCaret, endsWithoutText, rangeAtCaretPos } from '../src/ui/canvas';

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

describe('caret places', () => {
	it('keeps the block and the offset in it, and finds them again', () => {
		const el = box('<p>Intro</p><table><tbody><tr><td>A</td></tr><tr><td>one</td></tr></tbody></table>');
		const pos = caretPosOf(el, text(el, 'tr + tr td'), 3);
		expect(pos).toEqual({ block: 2, offset: 3, text: 9 });
		expect(mark(el, rangeAtCaretPos(el, pos))).toContain('<td>one|</td>');
	});
	it('puts a caret at the start of a block at its start, not the end of the one before', () => {
		const el = box('<p>ab</p><p>cd</p>');
		const pos = caretPosOf(el, text(el, 'p + p'), 0);
		expect(mark(el, rangeAtCaretPos(el, pos))).toBe('<p>ab</p><p>|cd</p>');
	});
	it('goes back into an empty block', () => {
		const el = box('<p>ab</p><p><br></p><p>cd</p>');
		const pos = caretPosOf(el, el.children[1], 0);
		expect(mark(el, rangeAtCaretPos(el, pos))).toBe('<p>ab</p><p>|<br></p><p>cd</p>');
	});
	it('falls back to the offset in the whole text when the block is gone', () => {
		const el = box('<p>abc</p>');
		expect(mark(el, rangeAtCaretPos(el, { block: 4, offset: 0, text: 2 }))).toBe('<p>ab|c</p>');
	});
});

describe('edgeCaret', () => {
	it('ends in the last text', () => {
		const el = box('<p>Intro</p><ul><li>one</li><li>two</li></ul>');
		expect(mark(el, edgeCaret(el, false))).toBe('<p>Intro</p><ul><li>one</li><li>two|</li></ul>');
		const start = box('<h2>Title</h2><p>x</p>');
		expect(mark(start, edgeCaret(start, true))).toBe('<h2>|Title</h2><p>x</p>');
	});
	it('makes a paragraph after a table, rule or embed that ends the column', () => {
		for (const end of ['<table><tbody><tr><td>a</td></tr></tbody></table>', '<hr>', '<div data-bf-embed=""><iframe></iframe></div>']) {
			const el = box(`<p>Intro</p>${end}`);
			expect(endsWithoutText(el)).not.toBeNull();
			expect(mark(el, edgeCaret(el, false))).toBe(`<p>Intro</p>${end}<p>|<br></p>`);
		}
	});
	it('starts in the first cell of a table that starts the column, and before a rule', () => {
		const el = box('<table><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>x</p>');
		expect(mark(el, edgeCaret(el, true))).toContain('<caption>|Cap</caption>');
		const hr = box('<hr><p>x</p>');
		expect(mark(hr, edgeCaret(hr, true))).toBe('<p>|<br></p><hr><p>x</p>');
	});
	it('goes inside an empty last block, and after an image ending one', () => {
		const el = box('<p>a</p><p></p>');
		expect(mark(el, edgeCaret(el, false))).toBe('<p>a</p><p>|</p>');
		const img = box('<p>a <img src="x.png"></p>');
		expect(mark(img, edgeCaret(img, false))).toBe('<p>a <img src="x.png">|</p>');
		expect(endsWithoutText(img)).toBeNull();
	});
});

describe('caption text', () => {
	it('finds the caption holding a range', () => {
		const el = box('<table><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table>');
		const r = document.createRange();
		r.setStart(text(el, 'caption'), 1);
		expect(captionAt(r)).toBe(el.querySelector('caption'));
		r.setEnd(text(el, 'td'), 1);
		expect(captionAt(r)).toBeNull();
	});
	it('puts lines in as line breaks, with a second break when the last line is empty', () => {
		const el = box('<table><caption>Cap</caption></table>');
		const r = document.createRange();
		r.setStart(text(el, 'caption'), 3);
		const after = insertCaptionText(r, '\n');
		expect(el.querySelector('caption')!.innerHTML).toBe('Cap<br><br>');
		expect(after.startContainer).toBe(el.querySelector('caption'));
		expect(after.startOffset).toBe(2);
		const mid = box('<table><caption>Cap</caption></table>');
		const m = document.createRange();
		m.setStart(text(mid, 'caption'), 1);
		insertCaptionText(m, 'One\r\nTwo');
		expect(mid.querySelector('caption')!.innerHTML).toBe('COne<br>Twoap');
	});
	it('replaces the selected text', () => {
		const el = box('<table><caption>Caption</caption></table>');
		const r = document.createRange();
		r.setStart(text(el, 'caption'), 1);
		r.setEnd(text(el, 'caption'), 4);
		insertCaptionText(r, '\n');
		expect(el.querySelector('caption')!.innerHTML).toBe('C<br>ion');
	});
	it('saves a caption without the break that only holds an empty last line open', () => {
		const el = box('<table><caption>Cap<br>Next<br></caption></table><table><caption>Cap<br><br></caption></table>');
		trailingBreaks(el);
		expect(el.innerHTML).toBe('<table><caption>Cap<br>Next</caption></table><table><caption>Cap<br><br></caption></table>');
	});
});

describe('tidySpans', () => {
	it('takes off styles a browser edit added, and keeps the author\'s', () => {
		const el = box('<p>a <span style="color: red;">red</span></p><h2>H</h2>');
		const snap = snapshotSpans(el);
		// What a browser leaves after joining the paragraph to the heading
		el.querySelector('h2')!.innerHTML = 'H<span style="font-size: 16px;">a </span><span style="font-size: 16px; color: red;">red</span>';
		el.querySelector('p')!.remove();
		tidySpans(el, snap);
		expect(el.innerHTML).toBe('<h2>Ha <span style="color: red;">red</span></h2>');
	});
	it('leaves spans that were there alone, unless the edit added to them', () => {
		const el = box('<p><span style="font-size: 12px;">small</span> <span style="color: blue;">blue</span></p>');
		const snap = snapshotSpans(el);
		el.querySelector<HTMLElement>('span:last-child')!.style.fontFamily = 'serif';
		tidySpans(el, snap);
		expect(el.innerHTML).toBe('<p><span style="font-size: 12px;">small</span> <span style="color: blue;">blue</span></p>');
	});
	it('keeps the caret in text that leaves an unwrapped span', () => {
		const el = box('<p>x</p>');
		const snap = snapshotSpans(el);
		el.querySelector('p')!.innerHTML = 'x<span style="color: rgb(33, 37, 41);">ter</span>';
		const t = el.querySelector('span')!.firstChild!;
		const r = document.createRange();
		r.setStart(t, 1);
		getSelection()!.removeAllRanges();
		getSelection()!.addRange(r);
		tidySpans(el, snap);
		expect(el.innerHTML).toBe('<p>xter</p>');
		expect(getSelection()!.anchorNode).toBe(t);
		expect(getSelection()!.anchorOffset).toBe(1);
	});
});

describe('the typing line after a final table, divider or embed', () => {
	it('is not saved while empty, and is saved once typed in', async () => {
		const { create } = await import('../src/index');
		document.body.replaceChildren();
		const ta = document.createElement('textarea');
		ta.value = '<div class="row"><div class="col-md-12"><p>Intro</p><table class="table"><tbody><tr><td>a</td></tr></tbody></table></div></div>';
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
		content.insertAdjacentHTML('beforeend', '<p><br></p>');
		expect(ed.readCol(colId)).not.toMatch(/<p>\s*(<br>)?\s*<\/p>\s*$/);
		content.lastElementChild!.textContent = 'After';
		expect(ed.readCol(colId)).toMatch(/<p>After<\/p>$/);
		ed.destroy();
	});
});
