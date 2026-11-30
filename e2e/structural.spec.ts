/**
 * Structural input made by the editor (src/edit/structural.ts, plan 2.10):
 * text dragged within and across columns is one undo step, a cut writes
 * the content as saved, and Enter, Backspace and paste give the same HTML in
 * every browser (the golden rows in e2e/matrix cover the rest).
 */
import type { Page } from '@playwright/test';
import { caretAt, colHtml, colHtmls, load, settle } from './editing';
import { expect, test } from './regressions/fixture';

/**
 * Drag the selection (from `from` text at an offset, to an end) and drop it
 * at the point `offset` characters into the text `to`, as the browser's own
 * drag of selected text does: dragstart in the canvas, then drop there.
 */
async function dragText(page: Page, sel: [string, number, string, number], to: [string, number], copy = false): Promise<void> {
	await caretAt(page, sel[0], sel[1], [sel[2], sel[3]]);
	await page.evaluate(
		([to, copy]) => {
			const d = (window as any).ed.canvas.doc as Document;
			const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
			let n: Node | null = null;
			for (let t = w.nextNode(); t; t = w.nextNode()) if (t.textContent!.includes(to[0] as string)) n = t;
			if (!n) throw new Error(`no text ${to[0]}`);
			const r = d.createRange();
			const at = n.textContent!.indexOf(to[0] as string) + (to[1] as number);
			r.setStart(n, at);
			r.setEnd(n, at);
			const box = r.getBoundingClientRect();
			const src = d.getSelection()!.anchorNode!.parentElement!;
			const dt = new DataTransfer();
			dt.setData('text/plain', d.getSelection()!.toString());
			src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
			const target = (n as Text).parentElement!;
			target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: box.left + 0.5, clientY: box.top + box.height / 2, ctrlKey: !!copy }));
			src.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
		},
		[to, copy] as const,
	);
	await settle(page, 100);
}

test('text dragged within a column moves, as one undo step', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Dragging text with a mouse');
	const { initial } = await load(page, '<p>alpha beta</p><p>gamma delta</p>');
	await dragText(page, ['alpha', 0, 'alpha', 6], ['delta', 0]);
	expect(await colHtml(page)).toBe('<p>beta</p><p>gamma alpha delta</p>');
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe(initial[0]);
	await page.evaluate(() => (window as any).ed.redo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>beta</p><p>gamma alpha delta</p>');
});

test('text dragged with Ctrl is copied', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Dragging text with a mouse');
	await load(page, '<p>alpha beta</p><p>gamma delta</p>');
	await dragText(page, ['alpha', 0, 'alpha', 6], ['delta', 0], true);
	expect(await colHtml(page)).toBe('<p>alpha beta</p><p>gamma alpha delta</p>');
});

test('text dragged to another column moves, as one undo step', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Dragging text with a mouse');
	const { initial } = await load(page, null, { cols: ['<p>left words</p>', '<p>right side</p>'] });
	await dragText(page, ['left', 0, 'left', 5], ['side', 0]);
	expect(await colHtmls(page)).toEqual(['<p>words</p>', '<p>right left side</p>']);
	expect(await page.evaluate(() => (window as any).ed.history.size.undo)).toBe(1);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtmls(page)).toEqual(initial);
	await page.evaluate(() => (window as any).ed.redo());
	await settle(page);
	expect(await colHtmls(page)).toEqual(['<p>words</p>', '<p>right left side</p>']);
});

test('cut writes the content as saved and deletes it as one undo step', async ({ page }) => {
	const { initial } = await load(page, '<p>one [two</p><h2>three] four</h2>');
	const copied = await page.evaluate(() => {
		const d = (window as any).ed.canvas.doc as Document;
		const e = new ClipboardEvent('cut', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
		d.getSelection()!.anchorNode!.parentElement!.dispatchEvent(e);
		return { html: e.clipboardData!.getData('text/html'), prevented: e.defaultPrevented };
	});
	await settle(page);
	expect(copied.prevented).toBe(true);
	expect(copied.html).toBe('<p>two</p><h2>three</h2><!--bf:copy-->');
	expect(await colHtml(page)).toBe('<p>one four</p>');
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe(initial[0]);
});

test('Enter and Shift+Enter: paragraphs and line breaks as every browser makes them', async ({ page, browserName }) => {
	test.skip(browserName === 'webkit', "Playwright's WebKit sends insertParagraph for Shift+Enter (Safari sends insertLineBreak)");
	await load(page, '<p>Intro|</p>');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Next');
	await page.keyboard.press('Shift+Enter');
	await page.keyboard.type('line');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>Intro</p><p>Next<br>line</p>');
});
