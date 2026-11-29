/**
 * The empty page's typing area, in a real editor (jsdom): typing makes a
 * row in one undo step, undo goes back to the empty page, redo carries on
 * at the end of the text.
 */
import { describe, expect, it, vi } from 'vitest';
import { create } from '../src/index';
import type { Editor } from '../src/editor';
import { textOffsetOf } from '../src/ui/canvas';

async function make(): Promise<Editor> {
	const ta = document.createElement('textarea');
	document.body.append(ta);
	const ed = create(ta, {});
	// jsdom doesn't load srcdoc: write it in and fire load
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

const pending = (ed: Editor) => ed.canvas.doc.querySelector<HTMLElement>('[data-bf-content="bf-pending"]');

/** Put text in an editable element with the caret after `at` characters, as typing would, and fire input. */
function type(ed: Editor, el: HTMLElement, text0: string, at: number, init: InputEventInit = { inputType: 'insertText' }): void {
	const d = ed.canvas.doc;
	el.focus();
	el.innerHTML = `<p>${text0}</p>`;
	const text = el.querySelector('p')!.firstChild!;
	const sel = d.getSelection()!;
	const r = d.createRange();
	r.setStart(text, at);
	r.collapse(true);
	sel.removeAllRanges();
	sel.addRange(r);
	el.dispatchEvent(new (d.defaultView as unknown as typeof window).InputEvent('input', { bubbles: true, ...init }));
}

function caret(ed: Editor): { label: string | null; offset: number } {
	const d = ed.canvas.doc;
	const el = d.activeElement as HTMLElement;
	const sel = d.getSelection()!;
	return { label: el.getAttribute('aria-label'), offset: textOffsetOf(el, sel.focusNode!, sel.focusOffset) };
}

describe('empty page typing area', () => {
	it('is a labelled textbox before the add buttons, and focusing it adds nothing', async () => {
		const ed = await make();
		const el = pending(ed)!;
		expect(el.getAttribute('aria-label')).toBe('Page text');
		const order = Array.from(ed.canvas.doc.querySelectorAll('[contenteditable="true"], button')).map((e) => e.getAttribute('aria-label') ?? e.textContent?.trim());
		expect(order[0]).toBe('Page text');
		expect(order).toContain('Add row');
		ed.focus();
		expect(ed.canvas.doc.activeElement).toBe(el);
		expect(ed.history.size.undo).toBe(0);
		expect(ed.getHTML()).toBe('');
	});

	it('typing makes a full-width row in one undo step, caret kept, nothing announced mid-word', async () => {
		const ed = await make();
		const said = vi.spyOn(ed, 'announce');
		type(ed, pending(ed)!, 'Hello', 3);
		expect(ed.doc.rows).toHaveLength(1);
		expect(ed.doc.rows[0].cols[0].span).toEqual({ base: 12 });
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>Hello</p>');
		expect(ed.history.size.undo).toBe(1);
		expect(ed.history.undoLabel).toBe('Add row');
		expect(caret(ed)).toEqual({ label: 'Row 1, column 1 of 1', offset: 3 });
		expect(pending(ed)).toBeNull();
		expect(said).not.toHaveBeenCalledWith('Row added');

		// More typing joins the same step
		const content = ed.canvas.content(ed.doc.rows[0].cols[0].id)!;
		type(ed, content, 'Hello there', 11);
		expect(ed.history.size.undo).toBe(1);

		ed.undo();
		expect(ed.doc.rows).toHaveLength(0);
		expect(ed.canvas.doc.activeElement).toBe(pending(ed));

		ed.redo();
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>Hello there</p>');
		expect(caret(ed)).toEqual({ label: 'Row 1, column 1 of 1', offset: 11 });
	});

	it('waits for composed text (input methods)', async () => {
		const ed = await make();
		const el = pending(ed)!;
		type(ed, el, 'にほ', 2, { inputType: 'insertCompositionText', isComposing: true });
		expect(ed.doc.rows).toHaveLength(0);
		el.dispatchEvent(new (ed.canvas.doc.defaultView as unknown as typeof window).CompositionEvent('compositionend', { bubbles: true }));
		expect(ed.doc.rows).toHaveLength(1);
	});

	it('empty paragraphs are not content', async () => {
		const ed = await make();
		type(ed, pending(ed)!, ' ', 0);
		expect(ed.doc.rows).toHaveLength(0);
		expect(ed.history.size.undo).toBe(0);
	});
});
