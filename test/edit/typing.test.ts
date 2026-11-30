/**
 * Typing, spaces and input methods (src/edit/typing.ts, phase P6, flag
 * `typing`): the native fast-path predicate, the provisional-space rule (N7),
 * an author's no-break space kept through typing and undo, composition
 * recorded as one step without normalising while it runs, and the
 * non-cancelable (Android) fallback. jsdom has no native editing: a native
 * route is checked by the event not being cancelled.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { create } from '../../src/index';
import type { Editor } from '../../src/editor';
import { nativeDeleteOk, nativeTextOk } from '../../src/edit/typing';

let ed: Editor | null = null;

async function editor(html: string): Promise<{ ed: Editor; root: HTMLElement; d: Document; col: string }> {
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
	const col = e.doc.rows[0].cols[0].id;
	return { ed: e, root: e.canvas.content(col)!, d, col };
}

afterEach(() => {
	ed?.destroy();
	ed = null;
});

/** Put the caret `offset` characters into the first text node holding `text` (or select to `end`). */
function caret(root: HTMLElement, text: string, offset: number, end?: number): void {
	const d = root.ownerDocument;
	const w = d.createTreeWalker(root, 4);
	for (let n = w.nextNode(); n; n = w.nextNode()) {
		if (!n.textContent!.includes(text)) continue;
		root.focus();
		const i = n.textContent!.indexOf(text);
		d.getSelection()!.setBaseAndExtent(n, i + offset, n, i + (end ?? offset));
		return;
	}
	throw new Error(`no text ${text}`);
}

function fire(root: HTMLElement, type: 'beforeinput' | 'input', inputType: string, init: { data?: string; cancelable?: boolean } = {}): InputEvent {
	const win = root.ownerDocument.defaultView as unknown as typeof globalThis;
	const e = new win.InputEvent(type, { inputType, data: init.data ?? null, bubbles: true, cancelable: init.cancelable ?? type === 'beforeinput' });
	const at = root.ownerDocument.getSelection()!.focusNode ?? root;
	at.dispatchEvent(e);
	return e;
}

/**
 * Type text one character at a time: a beforeinput each, and where the
 * editor leaves it to the browser, the browser's part (jsdom has none) done
 * here: the character into the text node at the caret, then input. Returns
 * whether each went to the editor.
 */
function type(root: HTMLElement, text: string): boolean[] {
	const d = root.ownerDocument;
	return Array.from(text).map((ch) => {
		const e = fire(root, 'beforeinput', 'insertText', { data: ch });
		if (e.defaultPrevented) return true;
		const s = d.getSelection()!;
		const t = s.focusNode as Text;
		if (t.nodeType !== 3) throw new Error('native typing outside a text node');
		const at = s.focusOffset;
		t.insertData(at, ch);
		s.collapse(t, at + 1);
		fire(root, 'input', 'insertText', { data: ch });
		return false;
	});
}

const saved = (e: Editor) => e.doc.rows[0].cols[0].html;

describe('the fast-path predicate (nativeTextOk)', () => {
	const rows: Array<[string, string, number, string, boolean, string]> = [
		// html, text to find, offset, data, native?, why
		['<p>alpha beta</p>', 'alpha', 2, 'x', true, 'inside a word'],
		['<p>alpha beta</p>', 'alpha', 5, 'x', true, 'end of a word before a space'],
		['<p>alpha beta</p>', 'alpha', 6, 'x', true, 'after a space between words'],
		['<p>alpha beta</p>', 'alpha', 2, ' ', false, 'a space: the editor writes it'],
		['<p>alpha beta</p>', 'alpha', 2, 'a b', false, 'text with a space'],
		['<p>10 km</p>', '10', 3, 'x', false, "after an author's no-break space"],
		['<p>10 km</p>', '10', 2, 'x', false, "before an author's no-break space"],
		['<p>alpha </p>', 'alpha', 6, 'x', false, 'after a space that does not show (line end)'],
		['<p>alpha  beta</p>', 'alpha', 6, 'x', false, 'between two spaces'],
		['<p> alpha</p>', 'alpha', 0, 'x', false, 'after a leading space'],
		['<p> alpha</p>', ' alpha', 0, 'x', false, 'before a leading space that does not show (BUG-8: the browser drops it)'],
		['<p>alpha<br> beta</p>', ' beta', 0, 'x', false, 'before a space at the start of a line (BUG-8)'],
		['<p><strong>bold</strong>word</p>', 'word', 0, 'x', true, 'at an inline edge, no white space'],
		['<p>see <a href="#">link</a></p>', 'link', 0, 'x', true, 'after a space that shows, across a link edge'],
	];
	for (const [html, find, off, data, want, why] of rows) {
		it(`${why}: ${JSON.stringify(data)} in ${html} at ${off}`, async () => {
			const { root, d } = await editor(html);
			caret(root, find, off);
			expect(nativeTextOk(root, d, data)).toBe(want);
		});
	}

	it('never with stored marks, a range across nodes, or a caret between blocks', async () => {
		const { root, d } = await editor('<p>one <strong>two</strong></p><table><tbody><tr><td>c</td></tr></tbody></table>');
		caret(root, 'one', 1);
		expect(nativeTextOk(root, d, 'x', { storedMarks: true })).toBe(false);
		const t1 = root.querySelector('p')!.firstChild!;
		const t2 = root.querySelector('strong')!.firstChild!;
		d.getSelection()!.setBaseAndExtent(t1, 1, t2, 1);
		expect(nativeTextOk(root, d, 'x')).toBe(false);
		d.getSelection()!.collapse(root, 1);
		expect(nativeTextOk(root, d, 'x')).toBe(false);
	});

	it('types into an empty paragraph natively', async () => {
		const { root, d } = await editor('<p>a</p><p><br></p>');
		d.getSelection()!.collapse(root.children[1], 0);
		expect(nativeTextOk(root, d, 'x')).toBe(true);
	});

	it("not into an author's empty paragraph with no placeholder (BUG-18: some browsers type into a new line)", async () => {
		const { root, d } = await editor('<p>a</p><p></p>');
		d.getSelection()!.collapse(root.children[1], 0);
		expect(nativeTextOk(root, d, 'x')).toBe(false);
	});
});

describe('nativeDeleteOk', () => {
	it('letters away from white space only', async () => {
		const { root } = await editor('<p>alpha beta 10 km</p>');
		const t = root.querySelector('p')!.firstChild as Text;
		expect(nativeDeleteOk(root, t, 1, 2)).toBe(true);
		expect(nativeDeleteOk(root, t, 5, 6)).toBe(false); // the space itself
		expect(nativeDeleteOk(root, t, 6, 7)).toBe(false); // the letter after a space
		expect(nativeDeleteOk(root, t, 4, 5)).toBe(false); // the letter before a space
		expect(nativeDeleteOk(root, t, 12, 13)).toBe(false); // next to the author's no-break space
		expect(nativeDeleteOk(root, t, 0, t.length)).toBe(false); // the whole block
	});
});

describe('spaces (provisional no-break spaces, N7)', () => {
	it('a space at the end shows as a no-break space and is saved as a space', async () => {
		const { ed, root } = await editor('<p>Hello</p>');
		caret(root, 'Hello', 5);
		expect(type(root, ' ')).toEqual([true]);
		expect(root.innerHTML).toBe('<p>Hello&nbsp;</p>');
		expect(saved(ed)).toBe('<p>Hello </p>');
		// The next letter goes to the editor (after a no-break space) and makes it an ordinary space
		expect(type(root, 'w')).toEqual([true]);
		expect(root.innerHTML).toBe('<p>Hello w</p>');
		expect(saved(ed)).toBe('<p>Hello w</p>');
	});

	it('a space between words is an ordinary space straight away', async () => {
		const { ed, root } = await editor('<p>Helloworld</p>');
		caret(root, 'Hello', 5);
		type(root, ' ');
		expect(root.innerHTML).toBe('<p>Hello world</p>');
		expect(saved(ed)).toBe('<p>Hello world</p>');
	});

	it('two spaces at the end read "word &nbsp;", then a word', async () => {
		const { ed, root } = await editor('<p>word</p>');
		caret(root, 'word', 4);
		type(root, '  ');
		expect(root.innerHTML).toBe('<p>word &nbsp;</p>');
		expect(saved(ed)).toBe('<p>word &nbsp;</p>');
		type(root, 'x');
		expect(saved(ed)).toBe('<p>word &nbsp;x</p>');
	});

	it('a space at the start of a block stays a no-break space', async () => {
		const { ed, root } = await editor('<p>word</p>');
		caret(root, 'word', 0);
		type(root, ' ');
		expect(saved(ed)).toBe('<p>&nbsp;word</p>');
	});

	it('a space before an inline element is an ordinary space', async () => {
		const { ed, root } = await editor('<p>see<a href="#x">link</a> end</p>');
		caret(root, 'see', 3);
		type(root, ' ');
		expect(saved(ed)).toBe('<p>see <a href="#x">link</a> end</p>');
	});

	it('the whole run is one undo step back to the original', async () => {
		const { ed, root } = await editor('<p>Hello</p>');
		caret(root, 'Hello', 5);
		type(root, ' w');
		ed.undo();
		expect(saved(ed)).toBe('<p>Hello</p>');
		ed.redo();
		expect(saved(ed)).toBe('<p>Hello w</p>');
	});

	it("an author's no-break space is never changed, by typing or after undo", async () => {
		const { ed, root } = await editor('<p>10 </p>');
		caret(root, '10', 3);
		type(root, 'km');
		expect(saved(ed)).toBe('<p>10&nbsp;km</p>');
		ed.undo();
		expect(saved(ed)).toBe('<p>10&nbsp;</p>');
		caret(root, '10', 3);
		type(root, 'k');
		expect(saved(ed)).toBe('<p>10&nbsp;k</p>');
	});

	it('a no-break space from the special-character picker is kept, after undo and redo too', async () => {
		const { ed, root } = await editor('<p>10</p>');
		caret(root, '10', 2);
		expect(ed.insertText(' ', 'Insert character')).toBe(true);
		expect(saved(ed)).toBe('<p>10&nbsp;</p>');
		type(root, 'km');
		expect(saved(ed)).toBe('<p>10&nbsp;km</p>');
		ed.undo();
		ed.undo();
		ed.redo();
		expect(saved(ed)).toBe('<p>10&nbsp;</p>');
		caret(root, '10', 3);
		type(root, 'x');
		expect(saved(ed)).toBe('<p>10&nbsp;x</p>');
	});

	it("an author's trailing no-break space in another block is left alone (no whole-column pass)", async () => {
		const { ed, root } = await editor('<p>keep </p><p>edit</p>');
		caret(root, 'edit', 4);
		type(root, ' x');
		expect(saved(ed)).toBe('<p>keep&nbsp;</p><p>edit x</p>');
	});

	it('Backspace after a space keeps the space showing (provisional), saved as a space', async () => {
		const { ed, root } = await editor('<p>a b</p>');
		caret(root, 'a b', 3);
		expect(fire(root, 'beforeinput', 'deleteContentBackward').defaultPrevented).toBe(true);
		expect(root.innerHTML).toBe('<p>a&nbsp;</p>');
		expect(saved(ed)).toBe('<p>a </p>');
		type(root, 'c');
		expect(saved(ed)).toBe('<p>a c</p>');
	});
});

describe('composition', () => {
	it('records nothing and never normalises until it ends, then one step', async () => {
		const { ed, root, d } = await editor('<p>ab</p>');
		caret(root, 'ab', 2);
		const g = globalThis as { __bfNormaliseCalls?: number };
		const steps = ed.history.size.undo;
		root.dispatchEvent(new (d.defaultView as unknown as typeof globalThis).CompositionEvent('compositionstart', { bubbles: true }));
		expect(ed.composing).toBe(true);
		const before = g.__bfNormaliseCalls ?? 0;
		// What the input method does: text in the node, then input events marked as composing
		const t = root.querySelector('p')!.firstChild as Text;
		for (const s of ['か', 'かな']) {
			fire(root, 'beforeinput', 'insertCompositionText', { data: s, cancelable: false });
			t.data = 'ab' + s;
			d.getSelection()!.collapse(t, t.length);
			const win = d.defaultView as unknown as typeof globalThis;
			root.dispatchEvent(new win.InputEvent('input', { inputType: 'insertCompositionText', data: s, bubbles: true, isComposing: true } as InputEventInit));
		}
		expect(g.__bfNormaliseCalls ?? 0).toBe(before);
		expect(ed.history.size.undo).toBe(steps);
		expect(saved(ed)).toBe('<p>ab</p>');
		root.dispatchEvent(new (d.defaultView as unknown as typeof globalThis).CompositionEvent('compositionend', { bubbles: true, data: 'かな' }));
		expect(ed.composing).toBe(false);
		expect(saved(ed)).toBe('<p>abかな</p>');
		expect(ed.history.size.undo).toBe(steps + 1);
		ed.undo();
		expect(saved(ed)).toBe('<p>ab</p>');
	});
});

describe('non-cancelable structural input (Android)', () => {
	it("Enter the browser made its own way is undone and made by the editor", async () => {
		const { ed, root, d } = await editor('<p>abcd</p>');
		caret(root, 'abcd', 2);
		expect(fire(root, 'beforeinput', 'insertParagraph', { cancelable: false }).defaultPrevented).toBe(false);
		// The browser's own split, with a <div> as some do
		const p = root.querySelector('p')!;
		p.innerHTML = 'ab';
		const div = d.createElement('div');
		div.textContent = 'cd';
		p.after(div);
		d.getSelection()!.collapse(div.firstChild!, 0);
		fire(root, 'input', 'insertParagraph');
		expect(saved(ed)).toBe('<p>ab</p><p>cd</p>');
		ed.undo();
		expect(saved(ed)).toBe('<p>abcd</p>');
	});

	it('Backspace at a block start joins as the editor does', async () => {
		const { ed, root, d } = await editor('<p>one</p><p>two</p>');
		caret(root, 'two', 0);
		fire(root, 'beforeinput', 'deleteContentBackward', { cancelable: false });
		// The browser's join, with a styled span as Chrome makes
		const [a, b] = Array.from(root.querySelectorAll('p'));
		a.innerHTML = 'one<span style="font-size: 16px;">two</span>';
		b.remove();
		d.getSelection()!.collapse(a.firstChild!, 3);
		fire(root, 'input', 'deleteContentBackward');
		expect(saved(ed)).toBe('<p>onetwo</p>');
	});
});

describe('inserts for plugins', () => {
	it('insertText: one line as text, several as paragraphs', async () => {
		const { ed, root } = await editor('<p>ab</p>');
		caret(root, 'ab', 1);
		ed.insertText('X Y');
		expect(saved(ed)).toBe('<p>aX Yb</p>');
		ed.undo();
		caret(root, 'ab', 2);
		ed.insertText('one\n\ntwo');
		expect(saved(ed)).toBe('<p>abone</p><p>two</p>');
	});

	it('insertContent replaces the selection with HTML', async () => {
		const { ed, root } = await editor('<p>one two three</p>');
		caret(root, 'two', 0, 3);
		ed.insertContent('<em>2</em>', 'Replace');
		expect(saved(ed)).toBe('<p>one <em>2</em> three</p>');
	});
});
