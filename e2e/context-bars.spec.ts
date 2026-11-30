import { expect, test, type Page } from '@playwright/test';
import { ROW, axe, compact, setup } from './helpers';

/**
 * The contextual bars (table, image, embed) together: an image or embed in a
 * table cell has its own bar, and the table bar steps aside for it; Tab and
 * Shift+Tab from any of them go back into the text, like Escape.
 */

const PLAYER = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
const EMBED = `<div class="ratio ratio-16x9"><iframe src="${PLAYER}" title="Tour"></iframe></div>`;
const IMG = '<img src="../demo/test-image.png" alt="Pic" width="60">';
const PAGE = ROW(
	`<p>Before</p><table class="table"><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead>` +
		`<tbody><tr><td>Apple ${IMG}</td><td>${EMBED}</td></tr><tr><td>Pear</td><td>5</td></tr></tbody></table><p>After</p>`,
);

const tableBar = (page: Page) => page.getByRole('toolbar', { name: 'Table' });
const imageBar = (page: Page) => page.getByRole('toolbar', { name: 'Image' });
const embedBar = (page: Page) => page.locator('.bf-embedbar');

/** No network: the player is a blank page. */
async function offline(page: Page) {
	await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player</title><p>Player</p>' }));
}

/** Where focus is: a bar button's name, or "canvas" and the element there. */
const focusAt = (page: Page) =>
	page.evaluate(() => {
		const a = document.activeElement as HTMLElement | null;
		if (a?.tagName === 'IFRAME') {
			const ed = (window as any).ed;
			const b = ed.canvas.doc.activeElement as HTMLElement | null;
			return 'canvas:' + (b?.hasAttribute('data-bf-content') ? 'text' : b?.tagName);
		}
		return a?.closest('[role="toolbar"]')?.getAttribute('aria-label') ?? a?.tagName ?? '';
	});

test.beforeEach(({ page }) => offline(page));

test('an image in a cell: its bar shows and the table bar steps aside; back in the text, the table bar returns', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('td', { hasText: 'Pear' }).click();
	await expect(tableBar(page)).toBeVisible();
	await canvas.locator('img').click();
	await expect(imageBar(page)).toBeVisible();
	await expect(tableBar(page)).toBeHidden();
	// Never both at once over the same spot
	await expect(page.locator('.bf-tablebar')).toHaveAttribute('hidden', '');
	await canvas.locator('td', { hasText: 'Pear' }).click();
	await expect(imageBar(page)).toBeHidden();
	await expect(tableBar(page)).toBeVisible();
});

test('an embed in a cell: its bar shows and the table bar steps aside', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('td', { hasText: 'Pear' }).click();
	await expect(tableBar(page)).toBeVisible();
	await canvas.locator('[data-bf-embed]').click();
	await expect(embedBar(page)).toBeVisible();
	await expect(tableBar(page)).toBeHidden();
	await canvas.locator('td', { hasText: 'Pear' }).click();
	await expect(embedBar(page)).toBeHidden();
	await expect(tableBar(page)).toBeVisible();
});

test('Alt+F10 with an image in a cell: the image bar, then the main toolbar', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('img').click();
	await expect(imageBar(page)).toBeVisible();
	await page.keyboard.press('Alt+F10');
	expect(await focusAt(page)).toBe('Image');
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
	await expect(tableBar(page)).toBeHidden();
});

for (const key of ['Tab', 'Shift+Tab']) {
	test(`${key} from the table bar goes back to the text, the caret where it was`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Keyboard');
		const canvas = await setup(page, {}, PAGE);
		await canvas.locator('td', { hasText: 'Pear' }).click();
		await page.keyboard.press('End');
		await page.keyboard.press('Alt+F10');
		await page.keyboard.press('ArrowRight');
		expect(await focusAt(page)).toBe('Table');
		await page.keyboard.press(key);
		expect(await focusAt(page)).toBe('canvas:text');
		await expect(tableBar(page)).toBeVisible();
		await page.keyboard.type('s');
		await expect.poll(() => compact(page)).toContain('<td>Pears</td>');
	});

	test(`${key} from the image bar goes back to the image`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Keyboard');
		const canvas = await setup(page, {}, PAGE);
		await canvas.locator('img').click();
		await page.keyboard.press('Alt+F10');
		expect(await focusAt(page)).toBe('Image');
		await page.keyboard.press(key);
		expect(await focusAt(page)).toBe('canvas:text');
		await expect(imageBar(page)).toBeVisible();
		// Still selected: Alt+F10 goes straight back into its bar
		await page.keyboard.press('Alt+F10');
		expect(await focusAt(page)).toBe('Image');
	});

	test(`${key} from the embed bar goes back to the embed`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Keyboard');
		const canvas = await setup(page, {}, PAGE);
		await canvas.locator('[data-bf-embed]').click();
		await page.keyboard.press('Alt+F10');
		await expect(embedBar(page).locator('button').first()).toBeFocused();
		await page.keyboard.press(key);
		expect(await focusAt(page)).toBe('canvas:text');
		await expect(embedBar(page)).toBeVisible();
		await page.keyboard.press('Alt+F10');
		await expect(embedBar(page).locator('button').first()).toBeFocused();
	});
}

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the image bar over a table`, async ({ page }) => {
		const canvas = await setup(page, { theme }, PAGE);
		await canvas.locator('img').click();
		await expect(imageBar(page)).toBeVisible();
		expect(await axe(page, '.bf-editor')).toEqual([]);
	});
}
