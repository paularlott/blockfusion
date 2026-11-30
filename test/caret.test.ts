import { describe, expect, it } from 'vitest';
import { captionAt, insertCaptionText } from '../src/commands/table';
import { snapshotSpans, tidySpans, trailingBreaks } from '../src/commands/normalise-legacy';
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
	it('keeps a style the author set even where it matches what the text inherits (a split span)', () => {
		const el = box('<p>abc <span style="font-size: 16px;">sz text</span></p>');
		getSelection()!.removeAllRanges();
		const snap = snapshotSpans(el);
		// Enter in the span: the browser splits it in two
		el.innerHTML = '<p>abc <span style="font-size: 16px;">sz </span></p><p><span style="font-size: 16px; color: rgb(33, 37, 41);">text</span></p>';
		tidySpans(el, snap);
		expect(el.innerHTML).toBe('<p>abc <span style="font-size: 16px;">sz </span></p><p><span style="font-size: 16px;">text</span></p>');
	});
	it('looks only at the blocks around the selection', () => {
		const el = box(Array.from({ length: 300 }, (_, i) => `<p>p${i} <span style="color: rgb(${i}, 0, 0);">c</span></p>`).join(''));
		const r = document.createRange();
		r.setStart(text(el, 'p:nth-child(150)'), 1);
		getSelection()!.removeAllRanges();
		getSelection()!.addRange(r);
		const snap = snapshotSpans(el);
		expect(snap.had.size).toBe(3);
		expect(snap.authored.has('color:rgb(149, 0, 0)')).toBe(true);
		expect(snap.authored.has('color:rgb(10, 0, 0)')).toBe(false);
		// A span far from the selection is not touched
		el.querySelector<HTMLElement>('p:nth-child(10) span')!.style.fontFamily = 'serif';
		el.querySelector<HTMLElement>('p:nth-child(150) span')!.style.fontFamily = 'serif';
		tidySpans(el, snap);
		expect(el.querySelector<HTMLElement>('p:nth-child(10) span')!.style.fontFamily).toBe('serif');
		expect(el.querySelector<HTMLElement>('p:nth-child(150) span')!.style.fontFamily).toBe('');
		getSelection()!.removeAllRanges();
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

describe('spaces around inline elements', () => {
	it('makes a typed non-breaking space between a word and a link an ordinary space, keeping the caret', async () => {
		const { tidyEdgeSpaces } = await import('../src/commands/normalise-legacy');
		const el = box('<p>a <a href="#">link</a> and</p>');
		const t = el.querySelector('p')!.firstChild as Text;
		const r = document.createRange();
		r.setStart(t, 2);
		getSelection()!.removeAllRanges();
		getSelection()!.addRange(r);
		tidyEdgeSpaces([el.querySelector('p')!]);
		expect(el.innerHTML).toBe('<p>a <a href="#">link</a> and</p>');
		expect(getSelection()!.anchorNode).toBe(t);
		expect(getSelection()!.anchorOffset).toBe(2);
		getSelection()!.removeAllRanges();
	});
	it('keeps double spaces, spaces in pre, and a non-breaking space the author inserted', async () => {
		const { authorSpaces, tidyEdgeSpaces } = await import('../src/commands/normalise-legacy');
		const el = box('<p>a  <a href="#">x</a></p><pre>b <b>y</b></pre><p>Fig.<a href="#">3</a></p>');
		const mine = document.createTextNode(' ');
		authorSpaces.add(mine);
		el.querySelectorAll('p')[1].firstChild!.after(mine);
		tidyEdgeSpaces(Array.from(el.children));
		expect(el.innerHTML).toBe('<p>a  <a href="#">x</a></p><pre>b <b>y</b></pre><p>Fig. <a href="#">3</a></p>'.replace(/ /g, '&nbsp;'));
	});
	it('saves a space typed at the end of a block as an ordinary one', async () => {
		const { trailingSpaces } = await import('../src/commands/normalise-legacy');
		const el = box('<h3>Right column </h3><p>two  </p><p> </p>');
		trailingSpaces(el);
		expect(el.innerHTML).toBe('<h3>Right column </h3><p>two&nbsp;&nbsp;</p><p>&nbsp;</p>');
	});
});

describe('tidySpans on pasted formatting', () => {
	it('takes copied styles off a pasted <strong> without unwrapping it', () => {
		const el = box('<p>Start</p>');
		const snap = snapshotSpans(el, true);
		el.querySelector('p')!.innerHTML = 'Start <strong style="font-family: var(--x);">bold</strong>';
		tidySpans(el, snap, { whole: true });
		expect(el.innerHTML).toBe('<p>Start <strong>bold</strong></p>');
	});
});
