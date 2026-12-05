import { expect, test } from '@playwright/test';
import { ROW, axe, canvasFrame, compact, doc, setup } from './helpers';

const heightOf = async (page: import('@playwright/test').Page) => (await doc(page)).rows.map((r: any) => r.cols[0].html);

test.describe('spacer rows', () => {
	test('add a spacer from the add row dialog and change its height with the buttons', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Above</p>'));
		await canvas.locator('[data-bf-content]').first().click();
		await page.evaluate(() => (window as any).ed.exec('addRow'));
		const dialog = page.locator('.bf-dialog');
		await dialog.getByLabel('Spacer').check();
		await dialog.getByRole('button', { name: 'Add row' }).click();
		await expect.poll(() => heightOf(page)).toEqual(['<p>Above</p>', '<div class="spacer" style="height:40px"></div>']);
		// Focus lands on its plus button, so it can be pressed straight away
		const plus = canvas.locator('[data-bf-spacer-step="up"]');
		await expect(plus).toBeFocused();
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await expect.poll(() => heightOf(page)).toEqual(['<p>Above</p>', '<div class="spacer" style="height:80px"></div>']);
		await expect(plus).toBeFocused();
		await expect(canvas.locator('.bf-spacer-size')).toHaveText('80px');
		await canvas.locator('[data-bf-spacer-step="down"]').click();
		await expect.poll(() => heightOf(page)).toEqual(['<p>Above</p>', '<div class="spacer" style="height:60px"></div>']);
		// Shown at its height in the editor
		const box = (await canvas.locator('.bf-spacer-content .spacer').boundingBox())!;
		expect(Math.round(box.height)).toBe(60);
		// Saved with no editor markup
		expect(await compact(page)).toContain('<div class="spacer" style="height:60px"></div>');
		expect(await compact(page)).not.toContain('bf-spacer');
		// Each step is one undo step
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => heightOf(page)).toEqual(['<p>Above</p>', '<div class="spacer" style="height:80px"></div>']);
	});

	test('stops at the shortest, moving focus to the plus button', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<div class="spacer" style="height:40px"></div>'));
		const minus = canvas.locator('[data-bf-spacer-step="down"]');
		await minus.click();
		await expect.poll(() => heightOf(page)).toEqual(['<div class="spacer" style="height:20px"></div>']);
		await expect(minus).toBeDisabled();
		await expect(canvas.locator('[data-bf-spacer-step="up"]')).toBeFocused();
	});

	test('an old content builder spacer steps through its classes', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<div class="spacer height-80"></div>'));
		await canvas.locator('[data-bf-spacer-step="up"]').click();
		await expect.poll(() => heightOf(page)).toEqual(['<div class="spacer height-100"></div>']);
	});

	test('the row menu makes it taller and shorter too', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Text</p>') + ROW('<div class="spacer" style="height:40px"></div>'));
		// Clicking the spacer makes its row the current one, showing its handle
		await canvas.locator('.bf-spacer-content').click({ position: { x: 10, y: 5 } });
		const handle = canvas.locator('.bf-row-handle').nth(1);
		await handle.click();
		const menu = page.locator('.bf-menu[role="menu"]');
		await menu.getByRole('menuitem', { name: 'Make spacer taller' }).click();
		await expect.poll(() => heightOf(page)).toEqual(['<p>Text</p>', '<div class="spacer" style="height:60px"></div>']);
		// Not offered for a text row
		await page.keyboard.press('Escape');
		await canvas.locator('[data-bf-content] p').first().click({ position: { x: 4, y: 4 } });
		await canvas.locator('.bf-row-handle').first().click();
		await expect(menu.getByRole('menuitem', { name: 'Make spacer taller' })).toHaveCount(0);
	});

	test('no accessibility violations', async ({ page }) => {
		await setup(page, {}, ROW('<p>Text</p>') + ROW('<div class="spacer" style="height:40px"></div>'));
		expect(await axe(await canvasFrame(page), '.bf-spacer-bar')).toEqual([]);
	});
});
