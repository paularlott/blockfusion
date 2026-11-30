import { expect, test } from '@playwright/test';
import { ROW, TWO_COLS, setup } from './helpers';

const PAGE = ROW('<h1>Title</h1><p>Intro</p><h2>First</h2>') + TWO_COLS('<h2>Left</h2><p>text</p>', '<h4>Deep</h4>') + ROW('<p>' + 'filler '.repeat(400) + '</p><h2>Last</h2><p>End</p>');

test.describe('outline', () => {
	test.beforeEach(({ isMobile }) => test.skip(isMobile, 'See the phone test'));

	test('lists the headings in order, indented by level, with skipped levels marked', async ({ page }) => {
		await setup(page, {}, PAGE);
		const btn = page.locator('.bf-toolbar [data-id="outline"]');
		await expect(btn).toHaveAttribute('aria-pressed', 'false');
		await btn.click();
		await expect(btn).toHaveAttribute('aria-pressed', 'true');
		const items = page.locator('.bf-outline-item');
		await expect(items).toHaveCount(5);
		expect(await items.locator('.bf-outline-text').allTextContents()).toEqual(['Title', 'First', 'Left', 'Deep', 'Last']);
		expect(await items.evaluateAll((els) => els.map((e) => (e as HTMLElement).style.getPropertyValue('--bf-level')))).toEqual(['0', '1', '1', '3', '1']);
		await expect(items.nth(3)).toHaveClass(/bf-outline-skipped/);
		await expect(items.nth(3)).toContainText('skips a level');
		await expect(items.nth(1)).not.toHaveClass(/bf-outline-skipped/);
		await expect(page.getByRole('navigation', { name: 'Page outline' })).toBeVisible();
	});

	test('clicking a heading puts the caret in it and scrolls to it', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await page.locator('.bf-toolbar [data-id="outline"]').click();
		await page.locator('.bf-outline-item', { hasText: 'Last' }).click();
		await expect(canvas.locator('h2', { hasText: 'Last' })).toBeInViewport();
		await page.keyboard.type('!');
		await expect(canvas.locator('h2', { hasText: '!Last' })).toBeVisible();
	});

	test('Enter on a focused item navigates, arrows move, Escape returns to the text', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('ControlOrMeta+;');
		await page.keyboard.press('o');
		await expect(page.locator('.bf-outline-item').first()).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		await expect(page.locator('.bf-outline-item').nth(2)).toBeFocused();
		await page.keyboard.press('Enter');
		await page.keyboard.type('X');
		await expect(canvas.locator('h2', { hasText: 'LeftX' }).or(canvas.locator('h2', { hasText: 'XLeft' }))).toBeVisible();
		await page.locator('.bf-outline-item').first().focus();
		await page.keyboard.press('Escape');
		await expect(page.locator('.bf-panel')).toBeHidden();
		await expect(page.locator('iframe.bf-canvas')).toBeFocused();
	});

	test('follows the page as it changes, and shows an empty state', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>No heading here</p>'));
		await page.locator('.bf-toolbar [data-id="outline"]').click();
		await expect(page.locator('.bf-outline-empty')).toHaveText('No headings yet. Use Text style to add one.');
		await page.evaluate(() => (window as any).ed.setHTML('<div class="row"><div class="col-md-12"><h3>New one</h3></div></div>'));
		await expect(page.locator('.bf-outline-item')).toHaveCount(1);
		await canvas.locator('h3').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' more');
		await expect(page.locator('.bf-outline-text')).toHaveText('New one more');
	});
});

test('phone: the outline button is in More', async ({ page, isMobile }) => {
	test.skip(!isMobile, 'Phone only');
	await setup(page, {}, PAGE);
	await expect(page.locator('.bf-toolbar [data-id="outline"]')).toBeHidden();
	await page.locator('.bf-toolbar [data-id="bf-more"]').click();
	await page.locator('.bf-menu [role^="menuitem"]', { hasText: 'Outline' }).click();
	await expect(page.locator('.bf-outline-item')).toHaveCount(5);
});
