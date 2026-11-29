/**
 * Clicking outside the rows (or outside the editor) ends the current row:
 * no active row or column, no caret, as when the editor loads.
 */
import { describe, expect, it } from 'vitest';
import { create } from '../src/index';
import type { Editor } from '../src/editor';

async function make(html: string): Promise<Editor> {
	const ta = document.createElement('textarea');
	ta.value = html;
	document.body.append(ta);
	const ed = create(ta, {});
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

const PAGE = '<div class="row"><div class="span-s12"><p>One</p></div></div><div class="row"><div class="span-s12"><p>Two</p></div></div>';

function activate(ed: Editor): HTMLElement {
	const content = ed.canvas.doc.querySelector<HTMLElement>('[data-bf-content]')!;
	content.focus();
	ed.onCanvasFocus(content);
	return content;
}

describe('deselect', () => {
	it('clears the current row and column, and the caret', async () => {
		const ed = await make(PAGE);
		activate(ed);
		expect(ed.activeRow).not.toBeNull();
		expect(ed.canvas.doc.querySelector('.bf-active')).not.toBeNull();
		ed.deselect();
		expect([ed.activeRow, ed.activeCol]).toEqual([null, null]);
		expect(ed.canvas.doc.querySelector('.bf-active')).toBeNull();
		expect(ed.canvas.doc.activeElement).toBe(ed.canvas.doc.body);
		ed.destroy();
	});

	it('happens on a click outside the rows, and on the page outside the editor', async () => {
		const ed = await make(PAGE);
		const w = ed.canvas.doc.defaultView as unknown as typeof window;
		activate(ed);
		ed.canvas.doc.querySelector('.bf-root')!.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
		expect(ed.activeRow).toBeNull();
		activate(ed);
		const outside = document.createElement('button');
		document.body.append(outside);
		outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
		expect(ed.activeRow).toBeNull();
		// But not on the editor's own toolbar
		activate(ed);
		ed.toolbar.el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
		expect(ed.activeRow).not.toBeNull();
		ed.destroy();
	});
});

describe('Escape between a column and its handle', () => {
	it('goes from the text to the handle and back again', async () => {
		const ed = await make(PAGE);
		const w = ed.canvas.doc.defaultView as unknown as typeof window;
		const content = activate(ed);
		const colId = content.getAttribute('data-bf-content')!;
		content.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		const handle = ed.canvas.doc.activeElement as HTMLElement;
		expect(handle.getAttribute('data-bf-for-col')).toBe(colId);
		handle.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		expect(ed.canvas.doc.activeElement).toBe(ed.canvas.content(colId));
		ed.destroy();
	});

	it('the column menu has no Edit text item', async () => {
		const ed = await make(PAGE);
		const ids = ed.handleActions.filter((a) => a.kind === 'col').map((a) => a.id);
		expect(ids).not.toContain('col-edit-text');
		ed.destroy();
	});
});
