import { expect, test } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, setup } from './helpers';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');

test.describe('status bar', () => {
	test('shows words and reading time, and updates after typing', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>One two three</p>'));
		const bar = page.locator('.bf-statusbar');
		await expect(bar).toContainText('3 words');
		await expect(bar).toContainText('under a minute');
		await canvas.locator('[data-bf-content] p').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' four five');
		await expect(bar).toContainText('5 words');
		expect(await page.evaluate(() => (window as any).ed.wordCount())).toEqual({ words: 5, characters: 23, readingMinutes: 1 });
	});

	test('counts a long page in minutes and with thousands separators', async ({ page }) => {
		await setup(page, {}, ROW(`<p>${words(1234)}</p>`));
		await expect(page.locator('.bf-statusbar')).toContainText('1,234 words');
		await expect(page.locator('.bf-statusbar')).toContainText('7 min read');
	});

	test('does not count code rows', async ({ page }) => {
		await setup(page, {}, ROW('<p>Just three words</p>') + '<div class="row"><div class="col-md-12"><pre>a b c d e f</pre></div></div>');
		await expect(page.locator('.bf-statusbar')).toContainText('3 words');
	});

	test('shows the words selected', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>alpha beta gamma delta</p>'));
		await canvas.locator('[data-bf-content] p').click();
		// Select "alpha beta" (selection keys differ between browsers and systems)
		await (await canvasFrame(page)).evaluate(() => {
			const text = document.querySelector('[data-bf-content] p')!.firstChild!;
			const r = document.createRange();
			r.setStart(text, 0);
			r.setEnd(text, 10);
			const sel = getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
		});
		await expect(page.locator('.bf-statusbar')).toContainText('2 of 4 words selected');
		await page.keyboard.press('ArrowRight');
		await expect(page.locator('.bf-statusbar')).toContainText(/^4 words/);
	});

	test('counts a table caption apart from the first header cell, in the page and in a selection', async ({ page }) => {
		const table = '<table class="table"><caption>Cap</caption><thead><tr><th scope="col">Alpha</th><th scope="col">Beta</th></tr></thead><tbody><tr><td>one</td><td>two</td></tr></tbody></table>';
		const canvas = await setup(page, {}, ROW(`<p>Intro</p>${table}`));
		await expect(page.locator('.bf-statusbar')).toContainText('6 words');
		await canvas.locator('[data-bf-content] p').click();
		await (await canvasFrame(page)).evaluate(() => {
			const r = document.createRange();
			r.setStart(document.querySelector('caption')!.firstChild!, 0);
			r.setEnd(document.querySelector('th')!.firstChild!, 5);
			const sel = getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
		});
		await expect(page.locator('.bf-statusbar')).toContainText('2 of 6 words selected');
	});

	test('is not a live region and the Word count command announces', async ({ page, isMobile }) => {
		test.skip(isMobile, 'Keyboard chord');
		const canvas = await setup(page, {}, ROW('<p>One two three</p>'));
		const live = await page.locator('.bf-statusbar').evaluate((el) => !!el.closest('[aria-live], [role="status"], [role="alert"]') || el.hasAttribute('aria-live'));
		expect(live).toBe(false);
		await canvas.locator('[data-bf-content] p').click();
		await page.keyboard.press('ControlOrMeta+;');
		await page.keyboard.press('w');
		await expect(page.locator('.bf-editor [aria-live]').first()).toContainText('3 words, under a minute to read, 13 characters');
	});

	test('the statusbar option turns it off', async ({ page }) => {
		await setup(page, { statusbar: false }, ROW('<p>Text</p>'));
		await expect(page.locator('.bf-statusbar')).toHaveCount(0);
		expect(await page.evaluate(() => (window as any).ed.wordCount().words)).toBe(1);
	});

	test('full screen keeps the bar at the bottom of the window', async ({ page }) => {
		await setup(page, { fullscreen: true }, ROW(`<p>${words(40)}</p>`));
		await page.locator('.bf-toolbar [data-id="fullscreen"]').click();
		await expect(page.locator('.bf-editor')).toHaveClass(/bf-fullscreen/);
		const vp = page.viewportSize()!;
		const box = (await page.locator('.bf-statusbar').boundingBox())!;
		expect(Math.round(box.y + box.height)).toBe(vp.height);
		expect(box.height).toBeGreaterThan(14);
	});

	for (const theme of ['light', 'dark'] as const) {
		test(`axe, ${theme}, with the outline panel open`, async ({ page, isMobile }) => {
			test.skip(isMobile, 'The outline button is in More on a phone');
			const canvas = await setup(page, { theme }, ROW('<h1>Title</h1><p>Text</p>') + TWO_COLS('<h3>Skipped</h3>', '<p>Right</p>'));
			await canvas.locator('[data-bf-content] p').first().click();
			await page.locator('.bf-toolbar [data-id="outline"]').click();
			await expect(page.locator('.bf-outline-item')).toHaveCount(2);
			expect(await axe(page, '.bf-editor')).toEqual([]);
			expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
		});
	}
});
