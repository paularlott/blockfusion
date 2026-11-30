import { expect, test, type Page } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, compact, setup } from './helpers';

const PAGE =
	ROW('<h2>About</h2><p>We make chairs. <a href="/more">Read more</a></p><h4>Contact</h4>') +
	TWO_COLS('<p><img src="../demo/test-image.png"></p>', '<table><tbody><tr><td>Day</td><td>Hours</td></tr><tr><td>Monday</td><td>9 to 5</td></tr></tbody></table>');

const panel = (page: Page) => page.locator('[data-panel="check"]');
const summary = (page: Page) => panel(page).locator('.bf-check-summary');

/** Open Check page from the Help menu (from the command on a phone, where Help is in the More menu). */
async function openCheck(page: Page, isMobile: boolean) {
	if (isMobile) await page.evaluate(() => (window as any).ed.exec('check'));
	else {
		await page.locator('.bf-toolbar').getByRole('button', { name: 'Help' }).click();
		await page.getByRole('menuitem', { name: /Check page/ }).click();
	}
	await expect(panel(page)).toBeVisible();
	await expect(summary(page)).not.toHaveText(/Checking/);
}

test('opens from the Help menu, groups the problems and announces them', async ({ page, isMobile }) => {
	await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Check page');
	await expect(summary(page)).toHaveText('4 problems found.');
	await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(['Images (1)', 'Headings (1)', 'Links (1)', 'Tables (1)']);
	await expect(page.locator('.bf-live, [aria-live]').filter({ hasText: '4 problems found' }).first()).toBeAttached();
	// Focus starts on Check again, at the top of the panel
	await expect(panel(page).getByRole('button', { name: 'Check again' })).toBeFocused();
	await expect(panel(page).getByRole('button', { name: 'Go to image 1' })).toBeVisible();
	// The saved HTML is untouched
	expect(await compact(page)).not.toMatch(/bf-|data-bf/);
});

test('Go to selects the element in the canvas', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await panel(page).getByRole('button', { name: 'Go to heading 2' }).click();
	const frame = await canvasFrame(page);
	await expect.poll(() => frame.evaluate(() => document.getSelection()?.toString())).toBe('Contact');
	await expect(canvas.locator('.bf-flash')).toBeAttached();
	// A narrow editor closes the panel, which covers the canvas there
	if (isMobile) await expect(panel(page)).toBeHidden();
	else await expect(panel(page)).toBeVisible();
});

test('Go to an image selects it', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await panel(page).getByRole('button', { name: 'Go to image 1' }).click();
	await expect(canvas.locator('img.bf-selected')).toBeAttached();
});

test('quick fix: describe an image, then the list updates', async ({ page, isMobile }) => {
	await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await panel(page).getByRole('button', { name: 'Add a description…' }).click();
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toBeVisible();
	await dialog.getByLabel('Alternative text').fill('A test card');
	await dialog.getByRole('button', { name: 'Save image' }).click();
	await expect(dialog).toBeHidden();
	await expect(summary(page)).toHaveText('3 problems found.');
	await expect(panel(page).getByRole('heading', { name: /Images/ })).toHaveCount(0);
	expect(await compact(page)).toContain('alt="A test card"');
	// Focus comes back to the list, on the issue now in that place
	await expect(panel(page).getByRole('button', { name: 'Go to heading 2' })).toBeFocused();
});

test('quick fixes: heading level and table headers, each one undo step', async ({ page, isMobile }) => {
	await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await panel(page).getByRole('button', { name: 'Make it heading 3' }).click();
	await expect(summary(page)).toHaveText('3 problems found.');
	expect(await compact(page)).toContain('<h3>Contact</h3>');
	await panel(page).getByRole('button', { name: 'Make the first row headers' }).click();
	await expect(summary(page)).toHaveText('2 problems found.');
	expect(await compact(page)).toContain('<thead><tr><th scope="col">Day</th><th scope="col">Hours</th></tr></thead>');
	await page.evaluate(() => (window as any).ed.undo());
	expect(await compact(page)).not.toContain('<thead>');
	expect(await compact(page)).toContain('<h3>Contact</h3>');
});

test('Check again after the page changes', async ({ page, isMobile }) => {
	await setup(page, {}, PAGE);
	await openCheck(page, isMobile);
	await page.evaluate(() => (window as any).ed.setHTML('<div class="row"><div class="col-md-12"><h2>Fine</h2><p>All good.</p></div></div>'));
	await expect(panel(page).getByText('The page has changed since this check.')).toBeVisible();
	await panel(page).getByRole('button', { name: 'Check again' }).click();
	await expect(summary(page)).toHaveText('No problems found.');
	await expect(panel(page).getByText('The page has changed since this check.')).toBeHidden();
	await expect(panel(page).getByRole('heading', { level: 3 })).toHaveCount(0);
});

test('keyboard: Escape closes the panel and returns focus', async ({ page, isMobile, browserName }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('Alt+F10');
	const help = page.locator('.bf-toolbar').getByRole('button', { name: 'Help' });
	await help.focus();
	await page.keyboard.press('Enter');
	await page.getByRole('menuitem', { name: /Check page/ }).press('Enter');
	await expect(summary(page)).toHaveText('4 problems found.');
	await expect(panel(page).getByRole('button', { name: 'Check again' })).toBeFocused();
	// Safari's Tab skips buttons unless the user turns that on
	if (browserName === 'webkit') await panel(page).getByRole('button', { name: 'Go to image 1' }).focus();
	else await page.keyboard.press('Tab');
	await expect(panel(page).getByRole('button', { name: 'Go to image 1' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(panel(page)).toBeHidden();
	await expect(help).toBeFocused();
});

test('editor.checkPage() returns the issues as data', async ({ page }) => {
	await setup(page, {}, PAGE);
	const rules = await page.evaluate(() => (window as any).ed.checkPage().map((i: any) => `${i.level}:${i.rule}:${i.target}`));
	expect(rules).toEqual(['problem:heading-skipped:heading 2', 'problem:link-vague:link 1', 'problem:img-alt-missing:image 1', 'problem:table-no-header:table 1']);
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the panel open`, async ({ page, isMobile }) => {
		await setup(page, { theme }, PAGE);
		await openCheck(page, isMobile);
		await expect(summary(page)).toHaveText('4 problems found.');
		expect(await axe(page, '.bf-editor')).toEqual([]);
	});
}
