/**
 * Text history entries (CORE-PLAN P7): a keystroke records the column's
 * saved HTML before and after, never a copy of the document; typing runs
 * group by kind, column and caret, and end after a pause; undo and redo of
 * a text entry are exact; the history stays small on a long page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from '../../src/index';
import type { Editor } from '../../src/editor';
import { domFromPos, readSel, type Pos } from '../../src/edit/position';
import { deleteRange, insertText, splitBlock } from '../../src/edit/dom';
import { cachedBlock } from '../../src/edit/serialise';

let ed: Editor | null = null;

async function editor(cols: string[]): Promise<Editor> {
	document.body.replaceChildren();
	const ta = document.createElement('textarea');
	ta.value = cols.map((c) => `<div class="row"><div class="col-md-12">${c}</div></div>`).join('');
	document.body.append(ta);
	const e = create(ta, { converter: 'bootstrap5' });
	const f = e.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	f.dispatchEvent(new Event('load'));
	await e.ready;
	(d.defaultView as unknown as { Element: typeof Element }).Element.prototype.scrollIntoView ??= () => {};
	ed = e;
	return e;
}

afterEach(() => {
	vi.restoreAllMocks();
	ed?.destroy();
	ed = null;
});

const P = (block: number[], offset: number): Pos => ({ block, offset });
const colId = (e: Editor, i = 0) => e.doc.rows[i].cols[0].id;
const html = (e: Editor, i = 0) => e.doc.rows[i].cols[0].html;

function caret(e: Editor, col: string, at: Pos): void {
	const root = e.canvas.content(col)!;
	root.focus();
	const p = domFromPos(root, at)!;
	e.canvas.doc.getSelection()!.collapse(p.node, p.offset);
	e.canvas.saveSelection();
}

const type = (e: Editor, text: string) => e.edit('Typing', (tr) => void insertText(tr, text), { merge: 'typing' });
const backspace = (e: Editor) =>
	e.edit('Delete text', (tr) => {
		const f = tr.sel.focus;
		void deleteRange(tr, { block: f.block, offset: f.offset - 1 }, f);
	}, { merge: 'delete' });

/** Native typing as the browser does it (the legacy input route): beforeinput, the change, input. */
function nativeType(e: Editor, ch: string): void {
	const d = e.canvas.doc;
	const s = d.getSelection()!;
	const t = s.focusNode as Text;
	const at = s.focusOffset;
	const IE = (d.defaultView as unknown as { InputEvent: typeof InputEvent }).InputEvent;
	t.parentElement!.dispatchEvent(new IE('beforeinput', { inputType: 'insertText', data: ch, bubbles: true, cancelable: true }));
	t.insertData(at, ch);
	s.collapse(t, at + ch.length);
	t.parentElement!.dispatchEvent(new IE('input', { inputType: 'insertText', data: ch, bubbles: true }));
}

describe('text history entries', () => {
	it('record the column HTML before and after, with no copy of the document', async () => {
		const e = await editor(['<p>alpha</p>', '<p>beta</p>']);
		const col = colId(e);
		caret(e, col, P([0], 5));
		const stringify = vi.spyOn(JSON, 'stringify');
		type(e, 'X');
		nativeType(e, 'Y');
		// Nothing on the typing path serialised a Doc (clone is a JSON round trip)
		expect(stringify.mock.calls.filter(([v]) => !!v && typeof v === 'object' && 'rows' in (v as object))).toEqual([]);
		stringify.mockRestore();
		expect(html(e)).toBe('<p>alphaXY</p>');
		expect(e.history.size.undo).toBe(1);
		const top = e.history.undo()!;
		e.history.redo();
		expect(top.text).toEqual([{ col, before: '<p>alpha</p>', after: '<p>alphaXY</p>' }]);
		expect(top.before).toBeUndefined();
		expect(top.after).toBeUndefined();
	});

	it('undo and redo are exact, the other columns untouched', async () => {
		const e = await editor(['<p>alpha</p>', '<p>beta</p>']);
		const col = colId(e);
		const other = e.canvas.content(colId(e, 1))!;
		const otherP = other.firstElementChild;
		caret(e, col, P([0], 2));
		type(e, 'Z');
		expect(html(e)).toBe('<p>alZpha</p>');
		e.undo();
		expect(html(e)).toBe('<p>alpha</p>');
		expect(e.canvas.content(col)!.innerHTML).toBe('<p>alpha</p>');
		expect(readSel(e.canvas.doc)!.focus).toMatchObject(P([0], 2));
		e.redo();
		expect(html(e)).toBe('<p>alZpha</p>');
		expect(readSel(e.canvas.doc)!.focus).toMatchObject(P([0], 3));
		// The other column's DOM was never replaced
		expect(other.firstElementChild).toBe(otherP);
		expect(html(e, 1)).toBe('<p>beta</p>');
	});
});

describe('undo in a long column', () => {
	it('replaces only the blocks that changed', async () => {
		const e = await editor(['<p>one</p><p>two</p><p>three</p><div class="ratio ratio-16x9"><iframe src="https://example.com/v" title="V"></iframe></div><p>four</p>']);
		const col = colId(e);
		const root = e.canvas.content(col)!;
		const kids = Array.from(root.children);
		caret(e, col, P([1], 3));
		type(e, 'X');
		e.edit('New line', (tr) => void splitBlock(tr));
		e.undo();
		e.undo();
		expect(root.innerHTML).toContain('<p>two</p>');
		const now = Array.from(root.children);
		expect(now.length).toBe(kids.length);
		// The blocks before and after the one typed in are the same elements, the embed included
		for (const i of [0, 2, 3, 4]) expect(now[i], `block ${i}`).toBe(kids[i]);
		e.redo();
		e.redo();
		expect(Array.from(root.children)[0]).toBe(kids[0]);
		expect(root.lastElementChild).toBe(kids[4]);
	});
});

describe('the block cache and provisional spaces (P6 with P7)', () => {
	it('a provisional space ending its block is saved as a space, read after read, and never cached as the live form', async () => {
		const e = await editor(['<p>abc</p><p>next</p>']);
		const col = colId(e);
		const root = e.canvas.content(col)!;
		caret(e, col, P([0], 3));
		type(e, ' ');
		// Live: a no-break space so the caret shows after it; saved: an ordinary space
		expect(root.firstElementChild!.textContent).toBe('abc\u00a0');
		expect(html(e)).toBe('<p>abc </p><p>next</p>');
		expect(e.readCol(col)).toBe('<p>abc </p><p>next</p>');
		expect(e.readCol(col)).toBe('<p>abc </p><p>next</p>');
		// The swap back to U+00A0 invalidated the block: what is cached is never stale
		const hit = cachedBlock(root.firstElementChild!);
		expect(hit === undefined || hit === '<p>abc </p>').toBe(true);
		expect(cachedBlock(root.lastElementChild!)).toBe('<p>next</p>');
		type(e, 'd');
		expect(html(e)).toBe('<p>abc d</p><p>next</p>');
		expect(root.firstElementChild!.textContent).toBe('abc d');
		e.undo();
		expect(html(e)).toBe('<p>abc</p><p>next</p>');
	});
});

describe('typing runs', () => {
	it('type, type: one step; a pause of more than a second: two', async () => {
		const e = await editor(['<p>a</p>']);
		let now = 1000;
		vi.spyOn(Date, 'now').mockImplementation(() => now);
		caret(e, colId(e), P([0], 1));
		type(e, 'b');
		now += 500;
		type(e, 'c');
		expect(e.history.size.undo).toBe(1);
		now += 1500;
		type(e, 'd');
		expect(e.history.size.undo).toBe(2);
		e.undo();
		expect(html(e)).toBe('<p>abc</p>');
		e.undo();
		expect(html(e)).toBe('<p>a</p>');
	});

	it('type, Enter, type: three steps (R2-6)', async () => {
		const e = await editor(['<p>abc</p>']);
		caret(e, colId(e), P([0], 3));
		type(e, 'd');
		e.edit('New line', (tr) => void splitBlock(tr));
		type(e, 'e');
		type(e, 'f');
		expect(html(e)).toBe('<p>abcd</p><p>ef</p>');
		expect(e.history.size.undo).toBe(3);
		e.undo();
		expect(html(e)).toBe('<p>abcd</p><p><br></p>');
	});

	it('type, then delete: two steps (the kind changed)', async () => {
		const e = await editor(['<p>abc</p>']);
		caret(e, colId(e), P([0], 3));
		type(e, 'd');
		type(e, 'e');
		backspace(e);
		backspace(e);
		expect(html(e)).toBe('<p>abc</p>');
		expect(e.history.size.undo).toBe(2);
		e.undo();
		expect(html(e)).toBe('<p>abcde</p>');
		e.undo();
		expect(html(e)).toBe('<p>abc</p>');
	});

	it('a caret moved, even in the same block, or another column: a new step', async () => {
		const e = await editor(['<p>abc</p>', '<p>xyz</p>']);
		caret(e, colId(e), P([0], 3));
		type(e, '1');
		caret(e, colId(e), P([0], 0));
		type(e, '2');
		expect(e.history.size.undo).toBe(2);
		caret(e, colId(e, 1), P([0], 3));
		type(e, '3');
		expect(e.history.size.undo).toBe(3);
		expect([html(e), html(e, 1)]).toEqual(['<p>2abc1</p>', '<p>xyz3</p>']);
		e.undo();
		e.undo();
		expect([html(e), html(e, 1)]).toEqual(['<p>abc1</p>', '<p>xyz</p>']);
	});

	it('native typing joins the run the editor started, and its own', async () => {
		const e = await editor(['<p>abc</p>']);
		caret(e, colId(e), P([0], 3));
		type(e, 'd');
		nativeType(e, 'e');
		nativeType(e, 'f');
		expect(html(e)).toBe('<p>abcdef</p>');
		expect(e.history.size.undo).toBe(1);
		e.undo();
		expect(html(e)).toBe('<p>abc</p>');
	});
});

describe('history size', () => {
	it('200 typing steps on a 1000-row page hold little more than the columns typed in', async () => {
		const e = await editor(Array.from({ length: 1000 }, (_, i) => `<h2>Section ${i}</h2><p>Paragraph ${i} with <strong>some</strong> text.</p>`));
		// Each step in a different row, so none merge
		for (let i = 0; i < 200; i++) {
			caret(e, colId(e, i * 5), P([1], 4));
			type(e, 'x');
		}
		expect(e.history.size.undo).toBe(200);
		// About 2 x 70 characters a step; a document snapshot alone is about 150,000
		expect(e.history.weight).toBeLessThan(40_000);
	}, 60_000);
});
