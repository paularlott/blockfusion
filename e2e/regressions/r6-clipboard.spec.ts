/**
 * Round 6, clipboard and paste after the editing-core rewrite: cut and drag
 * keep the marks around the text (BUG-2), a list pasted into a list item
 * (BUG-9), paragraphs pasted into a cell of text (BUG-10), plain text in a
 * code block (BUG-11), a cut image's spaces (BUG-16), relative links in a
 * copy (BUG-17), Replace all canonicalising what it edited (BUG-20).
 */
import type { Page } from '@playwright/test';
import { caretAt, colHtml, load, paste, settle } from '../editing';
import { expect, test } from './fixture';

const M = 'ControlOrMeta';

async function press(page: Page, ...keys: string[]): Promise<void> {
	for (const k of keys) {
		await page.keyboard.press(k);
		await settle(page, 30);
	}
	await settle(page, 80);
}

/** Drag the selection and drop it `offset` characters into the text `to`, as the browser's drag of selected text does. */
async function dragTo(page: Page, to: string, offset: number): Promise<void> {
	await page.evaluate(
		([to, offset]) => {
			const d = (window as any).ed.canvas.doc as Document;
			const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
			let n: Node | null = null;
			for (let t = w.nextNode(); t; t = w.nextNode()) if (t.textContent!.includes(to as string)) n = t;
			if (!n) throw new Error(`no text ${to}`);
			const r = d.createRange();
			const at = n.textContent!.indexOf(to as string) + (offset as number);
			r.setStart(n, at);
			r.setEnd(n, at);
			const box = r.getBoundingClientRect();
			const src = d.getSelection()!.anchorNode!.parentElement!;
			const dt = new DataTransfer();
			dt.setData('text/plain', d.getSelection()!.toString());
			src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
			(n as Text).parentElement!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.left + 0.5, clientY: box.top + box.height / 2 }));
			src.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
		},
		[to, offset] as const,
	);
	await settle(page, 100);
}

test('BUG-2 a bold word cut and pasted is still bold', async ({ page }) => {
	await load(page, '<p>x <strong>[bold]</strong> y</p><p>z</p>');
	await press(page, `${M}+x`);
	await caretAt(page, 'z', 1);
	await press(page, `${M}+v`);
	expect(await colHtml(page)).toBe('<p>x  y</p><p>z<strong>bold</strong></p>');
});

test('BUG-2 part of bold italic text cut and pasted keeps both', async ({ page }) => {
	await load(page, '<p>x <strong><em>bo[ld]</em></strong> y</p><p>z</p>');
	await press(page, `${M}+x`);
	await caretAt(page, 'z', 1);
	await press(page, `${M}+v`);
	expect(await colHtml(page)).toBe('<p>x <strong><em>bo</em></strong> y</p><p>z<strong><em>ld</em></strong></p>');
});

test('BUG-2 part of a link dragged elsewhere stays a link', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Dragging text with a mouse');
	await load(page, '<p>x <a href="#l">li[nk]</a> y</p><p>zed</p>');
	await dragTo(page, 'zed', 1);
	expect(await colHtml(page)).toBe('<p>x <a href="#l">li</a> y</p><p>z<a href="#l">nk</a>ed</p>');
});

test('BUG-9 a list pasted into a list item adds items to it', async ({ page }) => {
	await load(page, '<ul><li>ab|</li></ul>');
	await paste(page, { 'text/html': '<ul><li>X</li><li>Y</li></ul>' });
	expect(await colHtml(page)).toBe('<ul><li>abX</li><li>Y</li></ul>');
	await page.keyboard.type('!');
	await settle(page);
	expect(await colHtml(page)).toBe('<ul><li>abX</li><li>Y!</li></ul>');
});

test('BUG-9 a list with sub-lists pasted mid-item keeps its nesting; the rest of the item follows', async ({ page }) => {
	await load(page, '<ol><li>ab|cd</li><li>e</li></ol>');
	await paste(page, { 'text/html': '<ul><li>X<ul><li>n</li></ul></li><li>Y</li></ul>' });
	expect(await colHtml(page)).toBe('<ol><li>abX<ul><li>n</li></ul></li><li>Ycd</li><li>e</li></ol>');
});

test('BUG-10 paragraphs pasted into a cell of text become its lines', async ({ page }) => {
	await load(page, '<table class="table"><tbody><tr><td>ab|cd</td></tr></tbody></table>');
	await paste(page, { 'text/html': '<p>X</p><p>Y</p>' });
	expect(await colHtml(page)).toBe('<table class="table"><tbody><tr><td>abX<br>Ycd</td></tr></tbody></table>');
});

test('BUG-10 paragraphs pasted into a list item become its lines', async ({ page }) => {
	await load(page, '<ul><li>ab|cd</li></ul>');
	await paste(page, { 'text/html': '<p>X</p><p>Y</p>' });
	expect(await colHtml(page)).toBe('<ul><li>abX<br>Ycd</li></ul>');
});

test('BUG-11 several lines of plain text pasted into a code block are new lines', async ({ page }) => {
	await load(page, '<pre>ab|</pre>');
	await paste(page, { 'text/plain': 'x\ny' });
	expect(await colHtml(page)).toBe('<pre>abx\ny</pre>');
});

test('BUG-11 a copy with HTML pasted into a code block goes in as its text', async ({ page }) => {
	await load(page, '<pre>ab|</pre>');
	await paste(page, { 'text/html': '<div><span style="color:red">x</span></div><div>  y</div>', 'text/plain': 'x\n  y' });
	expect(await colHtml(page)).toBe('<pre>abx\n  y</pre>');
});

test('BUG-16 a selected image cut and pasted back keeps the spaces either side', async ({ page }) => {
	await load(page, '<p>ab <img src="../demo/test-image.png" alt="A test"> cd</p>');
	await page.frameLocator('iframe.bf-canvas').locator('img').click();
	await settle(page, 200);
	await press(page, `${M}+x`, `${M}+v`);
	expect(await colHtml(page)).toBe('<p>ab <img src="../demo/test-image.png" alt="A test"> cd</p>');
});

test('BUG-17 a copy keeps links and image sources as written', async ({ page }) => {
	await load(page, '<p><a href="#l">li[nk]</a> y</p><p>z</p>');
	await press(page, `${M}+c`);
	await caretAt(page, 'z', 1);
	await press(page, `${M}+v`);
	expect(await colHtml(page)).toBe('<p><a href="#l">link</a> y</p><p>z<a href="#l">nk</a></p>');
	await load(page, '<p>[a <img src="../demo/test-image.png" alt="A test"> <a href="other.html">b</a>]</p><p>z</p>');
	await press(page, `${M}+c`);
	await caretAt(page, 'z', 1);
	await press(page, `${M}+v`);
	expect(await colHtml(page)).toBe('<p>a <img src="../demo/test-image.png" alt="A test"> <a href="other.html">b</a></p><p>za <img src="../demo/test-image.png" alt="A test"> <a href="other.html">b</a></p>');
});

test('BUG-20 Replace all gives the blocks it changed canonical tags, and only those', async ({ page }) => {
	await load(page, '<p><b>keep</b> cat|</p><p><b>other</b></p>');
	const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
	await page.keyboard.press(mac ? 'Meta+Alt+f' : 'Control+h');
	await page.getByRole('textbox', { name: 'Find', exact: true }).fill('cat');
	await page.getByRole('textbox', { name: 'Replace with' }).fill('dog');
	await settle(page, 300);
	await page.getByRole('button', { name: 'Replace all' }).click();
	await settle(page, 200);
	expect(await colHtml(page)).toBe('<p><strong>keep</strong> dog</p><p><b>other</b></p>');
});
