import { expect, test, type Locator, type Page } from '@playwright/test';
import { ROW, axe, compact, setup } from './helpers';

/** Run a command once the caret is known to be in a column (the selection is read after the key press). */
const open = async (page: Page, cmd: string) => {
	await page.waitForFunction(() => !!(window as any).ed.canvas.selectionCol);
	await page.evaluate((c) => (window as any).ed.exec(c), cmd);
};
/** The caret at an offset in an element's text (Home and the like move the page, not the caret, in some browsers). */
const at = (el: Locator, offset: number) =>
	el.evaluate((p, n) => {
		const d = p.ownerDocument;
		const r = d.createRange();
		r.setStart(p.firstChild!, n);
		r.collapse(true);
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	}, offset);
const dialog = (page: Page) => page.locator('dialog[open]');
const caretInText = (canvas: ReturnType<Page['frameLocator']>) => canvas.locator('body').evaluate((b) => !!b.ownerDocument.activeElement?.hasAttribute('data-bf-content'));

test.describe('special characters', () => {
	test('insert by keyboard, one undo step, focus back in the text', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Price</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await open(page, 'specialChar');
		await expect(dialog(page)).toBeVisible();
		await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused();
		await page.keyboard.type('euro');
		await expect(page.getByRole('button', { name: 'Euro' })).toBeVisible();
		await expect(page.locator('.bf-char')).toHaveCount(1);
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('button', { name: 'Euro' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(dialog(page)).toHaveCount(0);
		await expect.poll(() => compact(page)).toContain('<p>Price€</p>');
		expect(await caretInText(canvas)).toBe(true);
		// More typing goes after it
		await page.keyboard.type('5');
		await expect.poll(() => compact(page)).toContain('<p>Price€5</p>');
		await page.keyboard.press('ControlOrMeta+z');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => compact(page)).toContain('<p>Price</p>');
	});

	test('the arrow keys move in two dimensions, Escape closes and returns to the text', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>x</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await open(page, 'specialChar');
		await page.keyboard.press('ArrowDown');
		const first = page.locator('.bf-char').first();
		await expect(first).toBeFocused();
		const at = () => page.evaluate(() => ({ name: document.activeElement!.getAttribute('aria-label'), top: (document.activeElement as HTMLElement).getBoundingClientRect().top }));
		await page.keyboard.press('ArrowRight');
		expect((await at()).name).not.toBe('En dash');
		await page.keyboard.press('ArrowLeft');
		await expect(first).toBeFocused();
		// Up and Down move between rows, keeping to the same column
		await page.keyboard.press('End');
		const last = await at();
		await page.keyboard.press('ArrowUp');
		const above = await at();
		expect(above.top).toBeLessThan(last.top - 20);
		await page.keyboard.press('ArrowDown');
		expect(await at()).toEqual(last);
		await page.keyboard.press('Home');
		await page.keyboard.press('ArrowUp');
		await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toHaveCount(0);
		expect(await caretInText(canvas)).toBe(true);
	});

	test('Enter in the search box inserts the first match; the non-breaking space is saved as one', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>10</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await open(page, 'specialChar');
		await page.keyboard.type('non-breaking');
		await page.keyboard.press('Enter');
		await page.keyboard.type('km');
		await expect.poll(() => compact(page)).toContain('<p>10&nbsp;km</p>');
	});

	test('recently used first, and the host can add characters', async ({ page }) => {
		const canvas = await setup(page, { specialChars: [{ name: 'Snowman', value: '☃' }] }, ROW('<p>x</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await open(page, 'specialChar');
		await page.keyboard.type('snow');
		await page.getByRole('button', { name: 'Snowman' }).click();
		await expect.poll(() => compact(page)).toContain('<p>x☃</p>');
		await open(page, 'specialChar');
		await expect(page.locator('.bf-chars-title').first()).toHaveText('Recently used');
		await expect(page.locator('.bf-chars-grid').first().locator('.bf-char').first()).toHaveAttribute('aria-label', 'Snowman');
		await page.keyboard.press('Escape');
	});

	test('from the Insert menu', async ({ page, isMobile }) => {
		test.skip(isMobile, 'In the More menu on a phone');
		const canvas = await setup(page, {}, ROW('<p>x</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.locator('.bf-toolbar [data-id="insert"]').click();
		await page.getByRole('menuitem', { name: 'Divider' }).waitFor();
		await page.getByRole('menuitem', { name: 'Special character…' }).click();
		await expect(dialog(page)).toBeVisible();
	});
});

test.describe('divider', () => {
	test('splits the paragraph, leaves the caret after it, one undo step', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Above below</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await at(canvas.locator('[data-bf-content] p').first(), 6);
		await open(page, 'divider');
		await expect.poll(() => compact(page)).toContain('<p>Above </p><hr><p>below</p>');
		await page.keyboard.type('X');
		await expect.poll(() => compact(page)).toContain('<hr><p>Xbelow</p>');
		await page.keyboard.press('ControlOrMeta+z');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => compact(page)).toContain('<p>Above below</p>');
		await page.keyboard.press('ControlOrMeta+Shift+z');
		await expect.poll(() => compact(page)).toContain('<hr>');
	});

	test('at the end of a paragraph, with a new paragraph after it, and it reloads', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Only</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await open(page, 'divider');
		await page.keyboard.type('After');
		await expect.poll(() => compact(page)).toContain('<p>Only</p><hr><p>After</p>');
		const html = await page.evaluate(() => (window as any).ed.getHTML());
		expect(html).not.toMatch(/bf-|contenteditable/);
		const again = await setup(page, {}, html);
		await expect(again.locator('[data-bf-content] hr')).toHaveCount(1);
		expect(await compact(page)).toContain('<p>Only</p><hr><p>After</p>');
	});

	test('Backspace at the start of the paragraph after it selects it, and a second Backspace removes it', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>One</p><hr><p>Two</p>'));
		await canvas.locator('[data-bf-content] p').nth(1).click();
		await at(canvas.locator('[data-bf-content] p').nth(1), 0);
		await page.keyboard.press('Backspace');
		await expect(canvas.locator('hr.bf-selected')).toHaveCount(1);
		expect(await compact(page)).toContain('<p>One</p><hr><p>Two</p>');
		await page.keyboard.press('Backspace');
		await expect.poll(() => compact(page)).toContain('<p>One</p><p>Two</p>');
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => compact(page)).toContain('<hr>');
	});

	test('a click selects it, and Delete removes it', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>One</p><hr><p>Two</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await canvas.locator('[data-bf-content] hr').click();
		await expect(canvas.locator('hr.bf-selected')).toHaveCount(1);
		expect(await compact(page)).not.toContain('bf-selected');
		await page.keyboard.press('Delete');
		await expect(canvas.locator('[data-bf-content] hr')).toHaveCount(0);
		await expect.poll(() => compact(page)).toContain('<p>One</p><p>Two</p>');
	});
});

test.describe('link styles', () => {
	const link = (page: Page) => open(page, 'link');

	test('applied to a new link, saved, and shown again when editing', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Go</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await link(page);
		await dialog(page).getByLabel('Address (URL)').fill('/start');
		await dialog(page).getByLabel('Link text').fill('Start');
		await expect(dialog(page).getByLabel('Style')).toHaveValue('');
		await dialog(page).getByLabel('Style').selectOption({ label: 'Secondary button' });
		await page.keyboard.press('Enter');
		await expect.poll(() => compact(page)).toContain('<a href="/start" class="btn btn-secondary">Start</a>');
		// Reload and edit: the style is shown, and changing it keeps other classes
		const html = (await compact(page)).replace('class="btn btn-secondary"', 'class="mine btn btn-secondary"');
		const again = await setup(page, {}, html);
		await again.locator('[data-bf-content] a').click();
		await link(page);
		await expect(dialog(page).getByLabel('Style')).toHaveValue('1');
		await dialog(page).getByLabel('Style').selectOption({ label: 'Primary button' });
		await page.keyboard.press('Enter');
		await expect.poll(() => compact(page)).toMatch(/<a [^>]*class="mine btn btn-primary"/);
		// Back to a plain link
		await again.locator('[data-bf-content] a').click();
		await link(page);
		await dialog(page).getByLabel('Style').selectOption({ label: 'Link (plain)' });
		await page.keyboard.press('Enter');
		await expect.poll(() => compact(page)).toMatch(/<a [^>]*class="mine"/);
		expect(await compact(page)).not.toContain('btn');
	});

	test('no choice for frameworks without button styles, or with linkStyles: []', async ({ page }) => {
		for (const o of [{ converter: 'tailwind', stylesheets: [] }, { linkStyles: [] }]) {
			const canvas = await setup(page, o, '<div class="row"><div class="col-md-12"><p>Go</p></div></div>');
			await canvas.locator('[data-bf-content] p').first().click();
			await link(page);
			await expect(dialog(page)).toBeVisible();
			await expect(dialog(page).getByLabel('Style')).toHaveCount(0);
			await page.keyboard.press('Escape');
		}
	});

	test('the host can replace the list', async ({ page }) => {
		const canvas = await setup(page, { linkStyles: [{ name: 'Call to action', value: 'cta big' }] }, ROW('<p>Go</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await link(page);
		await dialog(page).getByLabel('Address (URL)').fill('/x');
		await dialog(page).getByLabel('Link text').fill('X');
		await expect(dialog(page).getByLabel('Style').locator('option')).toHaveText(['Link (plain)', 'Call to action']);
		await dialog(page).getByLabel('Style').selectOption({ label: 'Call to action' });
		await page.keyboard.press('Enter');
		await expect.poll(() => compact(page)).toContain('class="cta big"');
	});
});

for (const theme of ['light', 'dark'] as const) {
	test.describe(`axe, ${theme}`, () => {
		test('the special character picker', async ({ page }) => {
			const canvas = await setup(page, { theme }, ROW('<p>x</p>'));
			await canvas.locator('[data-bf-content] p').first().click();
			await open(page, 'specialChar');
			await expect(dialog(page)).toBeVisible();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
			// With a search and no results
			await page.keyboard.type('zzzz');
			await expect(page.getByText('No characters match.')).toBeVisible();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
		});

		test('the link dialog with a style choice', async ({ page }) => {
			const canvas = await setup(page, { theme }, ROW('<p>x</p>'));
			await canvas.locator('[data-bf-content] p').first().click();
			await open(page, 'link');
			await expect(dialog(page).getByLabel('Style')).toBeVisible();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
		});
	});
}
