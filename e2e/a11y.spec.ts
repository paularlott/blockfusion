import { expect, test } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, setup } from './helpers';

const PAGE = ROW('<h2>Heading</h2><p>Some <strong>text</strong> and a <a href="#x">link</a>.</p>') + TWO_COLS('<p>Left</p>', '<p><img src="../demo/test-image.png" alt="A test"></p>');

for (const theme of ['light', 'dark'] as const) {
	test.describe(`axe, ${theme}`, () => {
		test('the editor chrome and the canvas', async ({ page }) => {
			const canvas = await setup(page, { theme, fullscreen: true }, PAGE);
			await canvas.locator('[data-bf-content]').first().click();
			expect(await axe(page, '.bf-editor')).toEqual([]);
			expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
		});

		test('a handle menu', async ({ page }) => {
			const canvas = await setup(page, { theme }, PAGE);
			await canvas.locator('[data-bf-content]').first().click();
			await canvas.locator('.bf-col-handle').first().click();
			await expect(page.locator('.bf-menu[role="menu"]')).toBeVisible();
			expect(await axe(page, '.bf-editor')).toEqual([]);
		});

		test('the row settings dialog', async ({ page }) => {
			const canvas = await setup(page, { theme }, PAGE);
			await canvas.locator('[data-bf-content]').first().click();
			await canvas.locator('.bf-row-handle').first().click();
			await page.locator('.bf-menu [role="menuitem"]', { hasText: 'Row settings' }).click();
			await expect(page.locator('dialog[open]')).toBeVisible();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
		});

		test('the text colour palette', async ({ page, isMobile }) => {
			test.skip(isMobile, 'In the More menu on a phone');
			const canvas = await setup(page, { theme }, PAGE);
			await canvas.locator('[data-bf-content] p').first().click();
			await page.getByRole('button', { name: 'Text colour choices' }).click();
			await expect(page.locator('.bf-colorgrid')).toBeVisible();
			expect(await axe(page, '.bf-editor')).toEqual([]);
		});
	});
}

test('narrow toolbar: the More menu', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'Phone only');
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	const more = page.locator('.bf-toolbar [data-id="bf-more"]');
	await expect(more).toBeVisible();
	await more.click();
	await expect(page.locator('.bf-menu[role="menu"]')).toBeVisible();
	expect(await axe(page, '.bf-editor')).toEqual([]);
});

test('keyboard: Alt+F10 reaches the toolbar, Escape hides the tip, then goes back to the text', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
	// The tooltip shown on keyboard focus is dismissed first (WCAG 1.4.13)
	await expect(page.locator('.bf-tip')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.locator('.bf-tip')).toBeHidden();
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(canvas.locator('[data-bf-content]').first()).toBeFocused();
});
