/**
 * Marks and stored marks (CORE-PLAN 2.6, phase P3) beyond the matrix rows:
 * what clears stored marks, the toolbar's menus following them, the browser's
 * own formatting input types, and an input method composing with bold on.
 */
import { expect, test } from '@playwright/test';
import { colHtml, exec, load, pressedMarks, settle } from './editing';

const stored = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).ed.storedMarks);

test('a caret toggle makes no undo step; undo clears stored marks', async ({ page }) => {
	await load(page, '<p>one two|</p>');
	await page.keyboard.type('x');
	await settle(page);
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	expect(await stored(page)).not.toBeNull();
	expect((await pressedMarks(page)).bold).toBe(true);
	await page.keyboard.press('ControlOrMeta+z');
	await settle(page);
	expect(await stored(page)).toBeNull();
	expect(await colHtml(page)).toBe('<p>one two</p>');
	expect((await pressedMarks(page)).bold).toBe(false);
});

test('stored marks go when the caret moves to another column', async ({ page }) => {
	await load(page, null, { cols: ['<p>left|</p>', '<p>right</p>'] });
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	expect(await stored(page)).not.toBeNull();
	await page.evaluate(() => {
		const ed = (window as any).ed;
		const el = ed.canvas.content(ed.getDoc().rows[0].cols[1].id) as HTMLElement;
		el.focus();
		el.ownerDocument.getSelection()!.collapse(el.querySelector('p')!.firstChild!, 2);
	});
	await settle(page);
	expect(await stored(page)).toBeNull();
	await page.keyboard.type('Z');
	await settle(page);
	expect(await colHtml(page, 1)).toBe('<p>riZght</p>');
});


test('a font chosen over a selection, and "Default" taking it off again', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Menus fold away on the phone toolbar');
	await load(page, '<p>one [two] three</p>');
	await page.locator('.bf-toolbar [data-id="font"]').click();
	await page.getByRole('menuitemradio').or(page.getByRole('menuitem')).nth(1).click();
	await settle(page);
	const html = await colHtml(page);
	expect(html).toMatch(/^<p>one <span style="font-family: [^"]+;">two<\/span> three<\/p>$/);
	await expect(page.locator('.bf-toolbar [data-id="font"]')).not.toContainText('Default font');
	await page.locator('.bf-toolbar [data-id="font"]').click();
	await page.getByRole('menuitemradio').or(page.getByRole('menuitem')).first().click();
	await settle(page);
	expect(await colHtml(page)).toBe('<p>one two three</p>');
});

test('the browser\'s formatBold input goes to the editor\'s Bold', async ({ page }) => {
	await load(page, '<p>one [two] three</p>');
	await page.evaluate(() => {
		const ed = (window as any).ed;
		const root = ed.canvas.content(ed.getDoc().rows[0].cols[0].id) as HTMLElement;
		const e = new InputEvent('beforeinput', { inputType: 'formatBold', bubbles: true, cancelable: true });
		root.dispatchEvent(e);
	});
	await settle(page);
	expect(await colHtml(page)).toBe('<p>one <strong>two</strong> three</p>');
});

test('an input method composes inside the stored marks (Chromium)', async ({ page, browserName, isMobile }) => {
	test.skip(browserName !== 'chromium' || isMobile, 'CDP Input.imeSetComposition');
	await load(page, '<p>ab|</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 });
	await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
	await cdp.send('Input.insertText', { text: 'かな' });
	await settle(page);
	expect(await colHtml(page)).toBe('<p>ab<strong>かな</strong></p>');
	// One undo step back to where it was
	await page.keyboard.press('ControlOrMeta+z');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>ab</p>');
});
