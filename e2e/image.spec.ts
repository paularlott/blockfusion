import { expect, test } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

const IMG = ROW('<p><img src="../demo/test-image.png" alt="A test"></p>');

test('the image bar sizes an image as a share of its column', async ({ page }) => {
	const canvas = await setup(page, {}, IMG);
	await canvas.locator('img').click();
	const bar = page.locator('.bf-imagebar');
	await expect(bar).toBeVisible();
	await bar.locator('button', { hasText: 'Size' }).click();
	await page.locator('.bf-menu [role="menuitemradio"], .bf-menu [role="menuitem"]', { hasText: '50%' }).first().click();
	await expect.poll(() => compact(page)).toMatch(/width:\s*50%/);
});

test('dragging a corner handle resizes the image', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Pointer drags are checked on desktop');
	const canvas = await setup(page, {}, IMG);
	await canvas.locator('img').click();
	const corner = page.locator('.bf-imghandles > *').last();
	await expect(corner).toBeVisible();
	const b = (await corner.boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + b.width / 2 - i * 8, b.y + b.height / 2);
	await page.mouse.up();
	await expect.poll(() => compact(page)).toMatch(/width:\s*\d+(\.\d+)?%/);
});

test('Alt+F10 from an image reaches the image bar', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, IMG);
	await canvas.locator('img').click();
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-imagebar button').first()).toBeFocused();
	await page.keyboard.press('Escape');
});
