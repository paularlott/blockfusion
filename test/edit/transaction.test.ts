/**
 * The transaction (Editor.edit, CORE-PLAN 2.2) and the runText wrapper:
 * normalise only touched blocks, one history step with the selection before
 * and after, undo and redo putting the whole selection back, aborting, and
 * the stored selection (Canvas.sel) that selectionchange only reads.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from '../../src/index';
import type { Editor } from '../../src/editor';
import { domFromPos, posFromDom, readSel, type Pos, type Sel } from '../../src/edit/position';
import { savedSel, touchedByMutations, topBlocksOf } from '../../src/edit/transaction';
import { InputRouter, plannedRoute } from '../../src/edit/input';
import { flags } from '../../src/edit/flags';

let ed: Editor | null = null;

async function editor(html: string, opts: Record<string, unknown> = {}): Promise<{ ed: Editor; root: HTMLElement; col: string; d: Document }> {
	document.body.replaceChildren();
	const ta = document.createElement('textarea');
	ta.value = `<div class="row"><div class="col-md-12">${html}</div></div>`;
	document.body.append(ta);
	const e = create(ta, { converter: 'bootstrap5', ...opts });
	const f = e.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	f.dispatchEvent(new Event('load'));
	await e.ready;
	// jsdom has no layout
	(d.defaultView as unknown as { Element: typeof Element }).Element.prototype.scrollIntoView ??= () => {};
	ed = e;
	const col = e.doc.rows[0].cols[0].id;
	return { ed: e, root: e.canvas.content(col)!, col, d };
}

afterEach(() => {
	ed?.destroy();
	ed = null;
});

const P = (block: number[], offset: number): Pos => ({ block, offset });

/** Put a selection in the canvas and make it the stored one. */
function select(e: Editor, col: string, anchor: Pos, focus = anchor): void {
	e.canvas.content(col)!.focus();
	const root = e.canvas.content(col)!;
	const a = domFromPos(root, anchor)!;
	const f = domFromPos(root, focus)!;
	e.canvas.doc.getSelection()!.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
	e.canvas.saveSelection();
}

const strip = (s: Sel | undefined) => s && { anchor: { block: s.anchor.block, offset: s.anchor.offset }, focus: { block: s.focus.block, offset: s.focus.offset } };

describe('Editor.edit', () => {
	it('runs fn with the resolved selection, records one step with the selection before and after', async () => {
		const { ed, root, col } = await editor('<p>alpha</p><p>beta</p>');
		select(ed, col, P([0], 1), P([0], 3));
		const ok = ed.edit('Change', (tr) => {
			expect(tr.col).toBe(col);
			expect(strip(tr.sel)).toEqual({ anchor: P([0], 1), focus: P([0], 3) });
			root.children[1].textContent = 'gamma';
			tr.touch(root.children[1]);
			tr.setSel({ col, anchor: P([1], 0), focus: P([1], 5) });
		});
		expect(ok).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>alpha</p><p>gamma</p>');
		expect(ed.history.size.undo).toBe(1);
		const top = ed.history.undo()!;
		ed.history.redo();
		expect(top.label).toBe('Change');
		expect(strip(top.caret?.before)).toEqual({ anchor: P([0], 1), focus: P([0], 3) });
		expect(strip(top.caret?.after)).toEqual({ anchor: P([1], 0), focus: P([1], 5) });
		// The selection was written once, from tr.sel, and kept as the stored one
		expect(strip(readSel(ed.canvas.doc)!)).toEqual({ anchor: P([1], 0), focus: P([1], 5) });
		expect(strip(ed.canvas.sel!)).toEqual({ anchor: P([1], 0), focus: P([1], 5) });
	});

	it('undo and redo put the whole selection back, direction included', async () => {
		const { ed, root, col } = await editor('<p>one two three</p>');
		// Backwards: the focus before the anchor
		select(ed, col, P([0], 7), P([0], 4));
		ed.edit('Upper', (tr) => {
			const t = root.querySelector('p')!.firstChild as Text;
			t.data = t.data.slice(0, 4) + 'TWO' + t.data.slice(7);
			tr.touch(t);
			tr.setSel({ col, anchor: P([0], 0), focus: P([0], 13) });
		});
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one TWO three</p>');
		ed.undo();
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one two three</p>');
		const s = readSel(ed.canvas.doc)!;
		expect(strip(s)).toEqual({ anchor: P([0], 7), focus: P([0], 4) });
		ed.redo();
		expect(strip(readSel(ed.canvas.doc)!)).toEqual({ anchor: P([0], 0), focus: P([0], 13) });
	});

	it('keeps the caret on the right side of a line break and an image through undo', async () => {
		const { ed, root, col } = await editor('<p>one<br>two <img src="x.png" alt="">end</p>');
		for (const offset of [3, 4, 8, 9]) {
			select(ed, col, P([0], offset));
			ed.edit('Mark', (tr) => {
				root.querySelector('p')!.append('!');
				tr.touch(root.querySelector('p')!);
			});
			ed.undo();
			expect(readSel(ed.canvas.doc)!.focus.offset, `offset ${offset}`).toBe(offset);
		}
	});

	it('normalises only the touched blocks', async () => {
		const { ed, root, col } = await editor('<p><b>author</b></p><p>x</p><p></p>');
		select(ed, col, P([1], 1));
		ed.edit('Bold', (tr) => {
			const p = root.children[1];
			p.innerHTML = '<b>x</b>';
			tr.touch(p);
			tr.setSel({ col, anchor: P([1], 1), focus: P([1], 1) });
		});
		// The edited block canonicalised; the author's <b> and empty paragraph left as they are
		expect(root.innerHTML).toBe('<p><b>author</b></p><p><strong>x</strong></p><p></p>');
	});

	it('picks up changes fn made without touch', async () => {
		const { ed, root, col } = await editor('<p><b>a</b></p><p>x</p>');
		select(ed, col, P([1], 1));
		ed.edit('Bold', () => {
			root.children[1].innerHTML = '<b>x</b>';
		});
		expect(root.innerHTML).toBe('<p><b>a</b></p><p><strong>x</strong></p>');
	});

	it('records nothing when fn aborts', async () => {
		const { ed, col } = await editor('<p>a</p>');
		select(ed, col, P([0], 0));
		expect(ed.edit('Nothing', () => false)).toBe(false);
		expect(ed.history.size.undo).toBe(0);
	});

	it('needs a selection in a text column', async () => {
		const { ed } = await editor('<p>a</p>');
		ed.canvas.clearSavedSelection();
		ed.canvas.doc.getSelection()!.removeAllRanges();
		const say = vi.spyOn(ed, 'announce');
		expect(ed.edit('X', () => {})).toBe(false);
		expect(say).toHaveBeenCalledWith('Place the cursor in a text column first');
	});

	it('with inserting, a caret after a table that ends the column gets a typing line', async () => {
		const { ed, root, col } = await editor('<p>a</p><table><tbody><tr><td>b</td></tr></tbody></table>');
		ed.canvas.content(col)!.focus();
		ed.canvas.sel = { col, anchor: { block: [], offset: 2, gap: true }, focus: { block: [], offset: 2, gap: true } };
		ed.canvas.doc.getSelection()!.removeAllRanges();
		(ed.canvas.doc.activeElement as HTMLElement | null)?.blur();
		ed.edit(
			'Type',
			(tr) => {
				expect(tr.sel.anchor).toEqual({ block: [2], offset: 0 });
				const line = root.children[2];
				line.textContent = 'c';
				tr.touch(line);
				tr.setSel({ col, anchor: P([2], 1), focus: P([2], 1) });
			},
			{ inserting: true },
		);
		expect(ed.doc.rows[0].cols[0].html).toContain('</table><p>c</p>');
	});

	it('logs schema violations of the touched blocks with debugEditing', async () => {
		const { ed, root, col } = await editor('<p>a</p>', { debugEditing: true });
		select(ed, col, P([0], 1));
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		// A zero-width character is a violation normalise does not remove
		ed.edit('Zero width', (tr) => {
			(root.querySelector('p')!.firstChild as Text).appendData('​');
			tr.touch(root.querySelector('p')!);
		});
		expect(err.mock.calls.some((c) => /zero-width|Zero-width/.test(String(c[0])))).toBe(true);
		err.mockRestore();
	});

	it('merges typing steps in the same block', async () => {
		const { ed, root, col } = await editor('<p>a</p>');
		select(ed, col, P([0], 1));
		for (const ch of ['b', 'c']) {
			ed.edit(
				'Typing',
				(tr) => {
					(root.querySelector('p')!.firstChild as Text).appendData(ch);
					tr.touch(root.querySelector('p')!);
					const o = tr.sel.focus.offset + 1;
					tr.setSel({ col, anchor: P([0], o), focus: P([0], o) });
				},
				{ merge: 'typing' },
			);
		}
		expect(ed.history.size.undo).toBe(1);
		ed.undo();
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>a</p>');
	});
});

describe('runText (the compatibility wrapper)', () => {
	it('gives the old-style fn the document, the content and the column, the selection restored', async () => {
		const { ed, root, col, d } = await editor('<p>alpha</p>');
		select(ed, col, P([0], 2), P([0], 4));
		ed.canvas.doc.getSelection()!.removeAllRanges();
		ed.runText('Old', (doc, content, colId) => {
			expect([doc, content, colId]).toEqual([d, root, col]);
			const s = doc.getSelection()!;
			expect(s.toString()).toBe('ph');
			const r = s.getRangeAt(0);
			r.deleteContents();
		});
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>ala</p>');
		// The selection after is read back from the DOM
		ed.undo();
		expect(strip(readSel(ed.canvas.doc)!)).toEqual({ anchor: P([0], 2), focus: P([0], 4) });
	});
});

describe('the stored selection', () => {
	it('is only read on selectionchange: nothing in the column changes', async () => {
		const { ed, root, col, d } = await editor('<p>a</p><table><tbody><tr><td>b</td></tr></tbody></table>');
		root.focus();
		const seen: MutationRecord[] = [];
		const mo = new MutationObserver((l) => seen.push(...l));
		mo.observe(root, { childList: true, subtree: true, characterData: true });
		// A caret after the table, where typing would land as bare text
		d.getSelection()!.setBaseAndExtent(root, 2, root, 2);
		d.dispatchEvent(new Event('selectionchange'));
		await new Promise((r) => setTimeout(r, 0));
		seen.push(...mo.takeRecords());
		mo.disconnect();
		expect(seen).toEqual([]);
		expect(ed.canvas.sel).toEqual({ col, anchor: { block: [], offset: 2, gap: true }, focus: { block: [], offset: 2, gap: true } });
	});

	it('selectionCol and range read without storing anything', async () => {
		const { ed, col } = await editor('<p>abc</p>');
		select(ed, col, P([0], 1), P([0], 2));
		const before = ed.canvas.sel;
		expect(ed.canvas.selectionCol).toBe(col);
		expect(ed.canvas.range?.toString()).toBe('b');
		expect(ed.canvas.sel).toBe(before);
	});
});

describe('transaction helpers', () => {
	it('savedSel leaves empty typing lines out', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p data-bf-typing="" data-bf-ui="data-bf-typing"><br></p><p>x</p>';
		const s: Sel = { col: 'c', anchor: P([1], 0), focus: P([1], 1) };
		expect(savedSel(root, s)).toEqual({ col: 'c', anchor: P([0], 0), focus: P([0], 1) });
	});

	it('touchedByMutations gives what changed, not the column', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p>a</p><p>b</p>';
		document.body.append(root);
		const mo = new MutationObserver(() => {});
		mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
		const added = document.createElement('p');
		root.append(added);
		(root.firstElementChild!.firstChild as Text).data = 'z';
		const t = touchedByMutations(root, mo.takeRecords());
		mo.disconnect();
		expect(t).toContain(added);
		expect(t).toContain(root.firstElementChild!.firstChild);
		expect(t).not.toContain(root);
		expect(topBlocksOf(root, t)).toEqual([root.children[0], added]);
		root.remove();
	});

	it('posFromDom and domFromPos agree for the history positions used here', () => {
		const root = document.createElement('div');
		root.innerHTML = '<p>one<br>two</p>';
		const p = posFromDom(root, root.querySelector('p')!.lastChild!, 0)!;
		expect(p).toEqual({ block: [0], offset: 4 });
	});
});

describe('InputRouter', () => {
	const ev = (inputType: string) => ({ inputType, preventDefault() {} }) as unknown as InputEvent;

	it('hands everything to the legacy handlers until a phase registers for it', () => {
		const legacy = { beforeInput: vi.fn(), input: vi.fn() };
		const r = new InputRouter(legacy);
		r.beforeInput(ev('insertParagraph'));
		r.input(ev('insertText'));
		expect(legacy.beforeInput).toHaveBeenCalledTimes(1);
		expect(legacy.input).toHaveBeenCalledTimes(1);
	});

	it('runs a handler only while its phase flag is on', () => {
		const legacy = { beforeInput: vi.fn(), input: vi.fn() };
		const r = new InputRouter(legacy);
		const h = vi.fn(() => true);
		const was = flags.input;
		flags.input = false;
		const off = r.onBeforeInput(['insertParagraph'], h, 'input');
		r.beforeInput(ev('insertParagraph'));
		expect(h).not.toHaveBeenCalled();
		expect(legacy.beforeInput).toHaveBeenCalledTimes(1);
		flags.input = true;
		try {
			expect(r.handles('insertParagraph')).toBe(true);
			r.beforeInput(ev('insertParagraph'));
			expect(h).toHaveBeenCalledTimes(1);
			expect(legacy.beforeInput).toHaveBeenCalledTimes(1);
		} finally {
			flags.input = was;
		}
		off();
		expect(r.handles('insertParagraph')).toBe(false);
	});

	it('knows the planned route of each input type', () => {
		expect(plannedRoute('insertText')).toBe('native');
		expect(plannedRoute('insertParagraph')).toBe('editor');
		expect(plannedRoute('deleteContentBackward')).toBe('editor');
		expect(plannedRoute('formatBold')).toBe('editor');
		expect(plannedRoute('insertTranspose')).toBe('cancel');
	});

	it('the editor routes undo and redo itself', async () => {
		const { ed } = await editor('<p>a</p>');
		const undo = vi.spyOn(ed, 'undo');
		const e = new (ed.canvas.win as unknown as typeof globalThis).InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true });
		ed.onCanvasBeforeInput(e);
		expect(undo).toHaveBeenCalled();
		expect(e.defaultPrevented).toBe(true);
	});
});
