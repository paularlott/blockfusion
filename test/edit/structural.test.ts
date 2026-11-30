/**
 * Structural input through the editor (src/edit/structural.ts): beforeinput
 * events for Enter, line breaks and deletes at block edges are cancelled and
 * made as transactions, one undo step each, and with the `input` flag on the
 * legacy clean-ups (snapshotSpans, tidySpans, looseBreaks, normaliseContent)
 * are never called.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { create } from '../../src/index';
import type { Editor } from '../../src/editor';
import { legacyCalls } from '../../src/commands/normalise-legacy';
import { flags } from '../../src/edit/flags';

let ed: Editor | null = null;

async function editor(html: string): Promise<{ ed: Editor; root: HTMLElement; d: Document }> {
	document.body.replaceChildren();
	const ta = document.createElement('textarea');
	ta.value = `<div class="row"><div class="col-md-12">${html}</div></div>`;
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
	return { ed: e, root: e.canvas.content(e.doc.rows[0].cols[0].id)!, d };
}

afterEach(() => {
	ed?.destroy();
	ed = null;
});

/** The caret `offset` characters into the first text holding `text`. */
function caret(root: HTMLElement, text: string, offset: number): void {
	const d = root.ownerDocument;
	const w = d.createTreeWalker(root, 4);
	for (let n = w.nextNode(); n; n = w.nextNode()) {
		if (!n.textContent!.includes(text)) continue;
		root.focus();
		d.getSelection()!.collapse(n, n.textContent!.indexOf(text) + offset);
		return;
	}
	throw new Error(`no text ${text}`);
}

function input(root: HTMLElement, inputType: string): InputEvent {
	const win = root.ownerDocument.defaultView as unknown as typeof globalThis;
	const e = new win.InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true });
	(root.ownerDocument.getSelection()!.focusNode as Node).dispatchEvent(e);
	return e;
}

describe('structural input', () => {
	it('is on (phase P5)', () => {
		expect(flags.input).toBe(true);
	});

	it('Enter, Shift+Enter and Backspace at a block start are the editor’s, one undo step each, with no legacy clean-up', async () => {
		const { ed, root } = await editor('<p>one</p><p>two words</p>');
		for (const k of Object.keys(legacyCalls) as Array<keyof typeof legacyCalls>) legacyCalls[k] = 0;
		caret(root, 'words', 0);
		expect(input(root, 'insertParagraph').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one</p><p>two </p><p>words</p>');
		expect(input(root, 'insertLineBreak').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one</p><p>two </p><p><br>words</p>');
		caret(root, 'two', 0);
		expect(input(root, 'deleteContentBackward').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>onetwo </p><p><br>words</p>');
		expect(ed.history.size.undo).toBe(3);
		expect(legacyCalls).toEqual({ snapshotSpans: 0, tidySpans: 0, looseBreaks: 0, normaliseContent: 0 });
	});

	it('Enter on an empty quote line leaves the quote; in a caption it is a line break', async () => {
		const { ed, root } = await editor('<blockquote><p>q</p><p><br></p></blockquote><table class="table"><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table>');
		const d = root.ownerDocument;
		root.focus();
		d.getSelection()!.collapse(root.querySelectorAll('blockquote p')[1], 0);
		input(root, 'insertParagraph');
		expect(ed.doc.rows[0].cols[0].html).toMatch(/^<blockquote><p>q<\/p><\/blockquote><p><br><\/p><table/);
		caret(root, 'Cap', 3);
		input(root, 'insertParagraph');
		expect(root.querySelector('caption')!.innerHTML).toBe('Cap<br><br>');
		expect(root.querySelectorAll('caption').length).toBe(1);
	});

	it('typing inside a text node is left to the browser', async () => {
		const { root } = await editor('<p>one</p>');
		caret(root, 'one', 1);
		const win = root.ownerDocument.defaultView as unknown as typeof globalThis;
		const e = new win.InputEvent('beforeinput', { inputType: 'insertText', data: 'x', bubbles: true, cancelable: true });
		root.querySelector('p')!.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(false);
	});
});
