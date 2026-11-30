import { expect, test } from '@playwright/test';
import { ROW, setup } from './helpers';

test('full screen fills the window over the sticky header, and goes back', async ({ page }) => {
	await setup(page, { fullscreen: true }, ROW('<p>Text</p>'));
	const btn = page.locator('.bf-toolbar [data-id="fullscreen"]');
	await btn.click();
	await expect(page.locator('.bf-editor')).toHaveClass(/bf-fullscreen/);
	const vp = page.viewportSize()!;
	const box = (await page.locator('.bf-editor').boundingBox())!;
	expect(Math.round(box.x)).toBe(0);
	expect(Math.round(box.y)).toBe(0);
	expect(Math.round(box.width)).toBe(vp.width);
	expect(Math.round(box.height)).toBe(vp.height);
	// The editor's toolbar is on top, not the page's sticky header
	const top = await page.evaluate(() => document.elementFromPoint(20, 10)?.closest('.bf-editor') !== null);
	expect(top).toBe(true);
	await expect(page.locator('header:not(.bf-panel-header)')).toHaveAttribute('inert', '');
	await btn.click();
	await expect(page.locator('.bf-editor')).not.toHaveClass(/bf-fullscreen/);
	await expect(page.locator('header:not(.bf-panel-header)')).not.toHaveAttribute('inert', '');
});
