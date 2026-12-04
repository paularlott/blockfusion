/**
 * The order a row's columns stack in on narrow screens: chosen in Row
 * settings, written in the framework's classes, shown in the canvas.
 */
import { expect, test, type Page } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, doc, output, setup } from './helpers';

async function rowSettings(page: Page, row = 0) {
	const canvas = page.frameLocator('iframe.bf-canvas');
	const el = canvas.locator('[data-bf-row]').nth(row);
	await el.locator('[data-bf-content]').first().click();
	await el.locator('.bf-row-handle').click();
	await page.locator('.bf-menu [role="menuitem"]', { hasText: 'Row settings' }).click();
	await expect(page.locator('dialog[open]')).toBeVisible();
}

const save = (page: Page) => page.locator('dialog[open]').getByRole('button', { name: 'Save settings' }).click();

test('Row settings choose which column goes on top when they stack', async ({ page }) => {
	await setup(page, {}, TWO_COLS('<p>One</p>', '<p>Two</p>'));
	await rowSettings(page);
	const group = page.getByRole('group', { name: 'When the columns stack' });
	await expect(group.getByLabel('First column on top')).toBeChecked();
	await expect(group).toContainText('narrower than medium');
	await group.getByLabel('Last column on top').check();
	await save(page);
	expect(await output(page)).toContain('<div class="row flex-column-reverse flex-md-row">');
	expect((await doc(page)).rows[0].reverse).toBe(true);

	await rowSettings(page);
	await expect(page.getByLabel('Last column on top')).toBeChecked();
	await page.getByLabel('First column on top').check();
	await save(page);
	expect(await output(page)).toContain('<div class="row">');
	expect((await doc(page)).rows[0].reverse).toBeUndefined();
});

test('the choice is undone with the rest of the settings', async ({ page }) => {
	await setup(page, {}, TWO_COLS('<p>One</p>', '<p>Two</p>'));
	await rowSettings(page);
	await page.getByLabel('Last column on top').check();
	await save(page);
	await page.evaluate(() => (window as any).ed.undo());
	expect(await output(page)).not.toContain('flex-column-reverse');
});

test('a row of one column has no choice, and a row that never stacks says so', async ({ page }) => {
	await setup(page, {}, ROW('<p>Only</p>') + '<div class="row"><div class="col-6"><p>A</p></div><div class="col-6"><p>B</p></div></div>');
	await rowSettings(page, 0);
	await expect(page.getByRole('group', { name: 'When the columns stack' })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await rowSettings(page, 1);
	await expect(page.getByRole('group', { name: 'When the columns stack' })).toContainText('don’t stack');
});

test('the canvas shows the stacked order on a narrow screen', async ({ page }) => {
	await setup(page, {}, '<div class="row flex-column-reverse flex-md-row"><div class="col-md-6"><p>One</p></div><div class="col-md-6"><p>Two</p></div></div>');
	expect((await doc(page)).rows[0].reverse).toBe(true);
	await page.setViewportSize({ width: 420, height: 800 });
	const frame = await canvasFrame(page);
	const top = (text: string) => frame.locator('p', { hasText: text }).evaluate((p) => p.getBoundingClientRect().top);
	await expect.poll(async () => (await top('Two')) < (await top('One'))).toBe(true);
});

test('a float grid writes the columns last first and shows them so in the canvas', async ({ page }) => {
	await setup(page, { converter: 'bootstrap3', stylesheets: ['../demo/vendor/bootstrap3.min.css'], bodyClass: 'container' }, TWO_COLS('<p>One</p>', '<p>Two</p>'));
	await rowSettings(page);
	await page.getByLabel('Last column on top').check();
	await save(page);
	const html = await output(page);
	expect(html.indexOf('Two')).toBeLessThan(html.indexOf('One'));
	expect(html).toContain('col-md-push-6');
	const frame = await canvasFrame(page);
	await expect(frame.locator('[data-bf-row][data-bf-reverse="md"]')).toHaveCount(1);
	await page.setViewportSize({ width: 420, height: 800 });
	const top = (text: string) => frame.locator('p', { hasText: text }).evaluate((p) => p.getBoundingClientRect().top);
	await expect.poll(async () => (await top('Two')) < (await top('One'))).toBe(true);
});

for (const theme of ['light', 'dark'] as const) {
	test(`the row settings dialog with the choice has no accessibility problems (${theme})`, async ({ page }) => {
		await setup(page, { theme }, TWO_COLS('<p>One</p>', '<p>Two</p>'));
		await rowSettings(page);
		await expect(page.getByRole('group', { name: 'When the columns stack' })).toBeVisible();
		expect(await axe(page, 'dialog[open]')).toEqual([]);
	});
}
