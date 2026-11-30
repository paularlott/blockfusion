/**
 * Structural input through the editor (src/edit/structural.ts): beforeinput
 * events for Enter, line breaks and deletes at block edges are cancelled and
 * made as transactions, one undo step each.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { create } from '../../src/index';
import type { Editor } from '../../src/editor';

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
	it('Enter, Shift+Enter and Backspace at a block start are the editor’s, one undo step each', async () => {
		const { ed, root } = await editor('<p>one</p><p>two words</p>');
		caret(root, 'words', 0);
		expect(input(root, 'insertParagraph').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one</p><p>two </p><p>words</p>');
		expect(input(root, 'insertLineBreak').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>one</p><p>two </p><p><br>words</p>');
		caret(root, 'two', 0);
		expect(input(root, 'deleteContentBackward').defaultPrevented).toBe(true);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>onetwo </p><p><br>words</p>');
		expect(ed.history.size.undo).toBe(3);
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

/** Select from `offset` characters into the first text holding `text` to `end` characters into it. */
function select(root: HTMLElement, text: string, from: number, to: number): void {
	const d = root.ownerDocument;
	const w = d.createTreeWalker(root, 4);
	for (let n = w.nextNode(); n; n = w.nextNode()) {
		if (!n.textContent!.includes(text)) continue;
		root.focus();
		const at = n.textContent!.indexOf(text);
		d.getSelection()!.setBaseAndExtent(n, at + from, n, at + to);
		return;
	}
	throw new Error(`no text ${text}`);
}

/** A clipboard event (copy, cut, paste) at the selection, with a clipboard that keeps what is written to it. */
function clip(root: HTMLElement, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}): { event: Event; data: Record<string, string> } {
	const d = root.ownerDocument;
	const win = d.defaultView as unknown as typeof globalThis;
	const event = new win.Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: { getData: (t: string) => data[t] ?? '', setData: (t: string, v: string) => void (data[t] = v), types: Object.keys(data), files: [], items: [] },
	});
	const n = d.getSelection()!.focusNode!;
	(n.nodeType === 1 ? (n as Element) : n.parentElement!).dispatchEvent(event);
	return { event, data };
}

describe('clipboard', () => {
	it('BUG-17 copy writes the content as saved: links as the author wrote them, the marks around the selection kept', async () => {
		const { root } = await editor('<p><strong><a href="#l">link</a></strong> y</p>');
		select(root, 'link', 2, 4);
		const { event, data } = clip(root, 'copy');
		expect(event.defaultPrevented).toBe(true);
		expect(data['text/html']).toBe('<strong><a href="#l">nk</a></strong><!--bf:copy-->');
		expect(data['text/plain']).toBe('nk');
	});

	it('BUG-2 cut of text inside marks carries them', async () => {
		const { ed, root } = await editor('<p>x <strong><em>bold</em></strong> y</p>');
		select(root, 'bold', 0, 4);
		const { data } = clip(root, 'cut');
		expect(data['text/html']).toBe('<strong><em>bold</em></strong><!--bf:copy-->');
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>x  y</p>');
		clip(root, 'paste', data);
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>x <strong><em>bold</em></strong> y</p>');
	});

	it('R2-1/R3-4 a copy of list items or cells stands on its own: items in their list, cells in rectangular rows in their table', async () => {
		const { root } = await editor('<ol start="3" type="a"><li>a</li><li>b</li></ol><table class="table"><tbody><tr><td>c</td><td>d</td></tr><tr><td>e</td><td>f</td></tr></tbody></table>');
		const d = root.ownerDocument;
		const li = root.querySelectorAll('li');
		d.getSelection()!.setBaseAndExtent(li[0].firstChild!, 0, li[1].firstChild!, 1);
		expect(clip(root, 'copy').data['text/html']).toBe('<ol start="3" type="a"><li>a</li><li>b</li></ol><!--bf:copy-->');
		const td = root.querySelectorAll('td');
		d.getSelection()!.setBaseAndExtent(td[1].firstChild!, 0, td[2].firstChild!, 1);
		expect(clip(root, 'copy').data['text/html']).toBe('<table class="table"><tbody><tr><td></td><td>d</td></tr><tr><td>e</td><td></td></tr></tbody></table><!--bf:copy--><!--bf:cells-start--><!--bf:lead:1--><!--bf:cells-end-->');
	});

	it('R2-2 a copy from an item into its nested list carries the item', async () => {
		const { root } = await editor('<ul><li>ab<ul><li>cd</li></ul></li></ul>');
		const d = root.ownerDocument;
		d.getSelection()!.setBaseAndExtent(root.querySelector('li')!.firstChild!, 1, root.querySelector('li li')!.firstChild!, 1);
		expect(clip(root, 'copy').data['text/html']).toBe('<ul><li>b<ul><li>c</li></ul></li></ul><!--bf:copy-->');
	});

	it('R2-1 own copies paste as they were copied (styles, classes, an id the page lacks kept), made safe', async () => {
		const { ed, root } = await editor('<p>z</p>');
		caret(root, 'z', 1);
		clip(root, 'paste', { 'text/html': '<span class="badge" style="color: red;" onclick="x()" id="i">b</span><img src="x" onerror="y()"><script>z()</script><!--bf:copy-->' });
		expect(ed.doc.rows[0].cols[0].html).toBe('<p>z<span class="badge" style="color: red;" id="i">b</span><img src="x"></p>');
	});

	it('BUG-11 plain text pasted into a code block goes in as lines, the HTML of the copy ignored', async () => {
		const { ed, root } = await editor('<pre>ab</pre><pre>cd</pre>');
		caret(root, 'ab', 2);
		clip(root, 'paste', { 'text/plain': 'x\n  y' });
		expect(ed.doc.rows[0].cols[0].html).toBe('<pre>abx\n  y</pre><pre>cd</pre>');
		caret(root, 'cd', 2);
		clip(root, 'paste', { 'text/html': '<p>x</p><p>y</p>', 'text/plain': 'x\ny' });
		expect(ed.doc.rows[0].cols[0].html).toBe('<pre>abx\n  y</pre><pre>cdx\ny</pre>');
	});
});
