import { expect, test } from '@playwright/test';
import { ROW, compact, doc, output, setup } from './helpers';

test.describe('typing and formatting', () => {
	test('types into a column and saves it to the textarea', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Hello</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type(' world');
		await expect.poll(() => compact(page)).toContain('<p>Hello world</p>');
		// The form field follows
		await expect.poll(() => page.locator('#content').inputValue()).toContain('Hello world');
	});

	test('bold by shortcut, then undo and redo', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Make this bold</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		// Select the last word (double-click selects differently in each browser)
		await canvas.locator('[data-bf-content] p').first().evaluate((p) => {
			const t = p.firstChild!;
			const r = p.ownerDocument.createRange();
			r.setStart(t, 10);
			r.setEnd(t, 14);
			const sel = p.ownerDocument.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
		});
		await expect.poll(() => canvas.locator('body').evaluate((b) => b.ownerDocument.getSelection()?.toString())).toBe('bold');
		await page.keyboard.press('ControlOrMeta+b');
		await expect.poll(() => compact(page)).toMatch(/<strong>\w+<\/strong>/);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => compact(page)).not.toContain('<strong>');
		await page.keyboard.press('ControlOrMeta+Shift+z');
		await expect.poll(() => compact(page)).toContain('<strong>');
	});

	test('Enter starts a new paragraph, saved one block a line', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>First</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('Second');
		await expect.poll(() => output(page)).toMatch(/<p>First<\/p>\s*\n\s*<p>Second<\/p>/);
	});

	test('the bulleted list button makes a list', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>An item</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.locator('.bf-toolbar [data-id="ul"]').click();
		// Safari's list command wraps the text in a span copying the page's
		// styles: it must not reach the saved HTML
		await expect.poll(() => compact(page)).toContain('<ul><li>An item</li></ul>');
	});

	test('a list keeps a colour the author set', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Plain <span style="color: rgb(185, 28, 28);">red</span></p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.locator('.bf-toolbar [data-id="ul"]').click();
		await expect.poll(() => compact(page)).toContain('<ul><li>Plain <span style="color: rgb(185, 28, 28);">red</span></li></ul>');
	});
});

test.describe('empty page', () => {
	test('typing starts a one-column row', async ({ page }) => {
		const canvas = await setup(page, {}, '');
		await expect.poll(async () => (await doc(page)).rows.length).toBe(0);
		await canvas.locator('.bf-pending-row').click();
		await page.keyboard.type('Hello');
		await expect.poll(async () => (await doc(page)).rows.length).toBe(1);
		await expect.poll(() => compact(page)).toContain('Hello');
	});

	test('deleting every row leaves it truly empty', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Only row</p>'));
		const handle = canvas.locator('.bf-row-handle').first();
		await canvas.locator('[data-bf-content] p').first().click();
		await handle.focus();
		await page.keyboard.press('Delete');
		// A confirmation may come first
		const confirm = page.locator('dialog .bf-btn-danger-solid');
		if (await confirm.isVisible().catch(() => false)) await confirm.click();
		await expect.poll(async () => (await doc(page)).rows.length).toBe(0);
		expect((await output(page)).trim()).toBe('');
	});
});

test('Enter after a list or a heading makes paragraphs, not divs (Firefox)', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Enter needs a keyboard');
	const canvas = await setup(page, {}, ROW('<ul><li>one</li></ul><h2>Head</h2>'));
	await canvas.locator('li').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('para');
	await canvas.locator('h2').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('after head');
	await expect.poll(() => compact(page)).toContain('<h2>Head</h2><p>after head</p>');
	const out = await compact(page);
	expect(out).toContain('</ul><p>para</p>');
	expect(out.replace(/^<div class="row"><div class="col-md-12">|<\/div><\/div>$/g, '')).not.toContain('<div');
});
