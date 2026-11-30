import { expect, test } from '@playwright/test';
import { ROW, output, setup } from './helpers';

const WITH_CODE = ROW('<p>Text</p>') + '<script>window.x = 1</script>';

test('codeBlocks: false keeps code in the page but offers no way to add or edit it', async ({ page }) => {
	const canvas = await setup(page, { codeBlocks: false }, WITH_CODE);
	await expect(canvas.locator('.bf-raw-box')).toBeVisible();
	await expect(canvas.locator('[data-bf-raw-edit]')).toHaveCount(0);
	expect(await output(page)).toContain('window.x = 1');
	await page.locator('.bf-toolbar [data-id="insert"]').click().catch(() => {});
	const insert = page.locator('.bf-menu[role="menu"]');
	if (await insert.isVisible()) await expect(insert).not.toContainText('HTML or JavaScript');
});

test('htmlSource: false has no source button', async ({ page }) => {
	await setup(page, { htmlSource: false }, ROW('<p>Text</p>'));
	await expect(page.locator('.bf-toolbar [data-id="source"]')).toHaveCount(0);
});
