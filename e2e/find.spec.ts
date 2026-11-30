import { expect, test, type Page } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, compact, setup } from './helpers';

// Three matches of "cat" in text (one across <strong>), one in a code column, one in a code row
const PAGE =
	ROW('<h2>The cat</h2><p>A c<strong>at</strong> sat on the mat.</p>') +
	TWO_COLS('<p>Concatenate, CAT.</p>', '<!--bf:raw--><p>cat in code</p><!--/bf:raw-->') +
	'<!--bf:raw--><div>cat in a code row</div><!--/bf:raw-->';

const bar = (page: Page) => page.locator('.bf-findbar');
const findInput = (page: Page) => page.getByRole('textbox', { name: 'Find', exact: true });
const count = (page: Page) => page.locator('.bf-find-count');
const live = (page: Page) => page.locator('.bf-editor > [role="status"]');

/** The caret at the start of the first column, then Mod+F. */
async function openFind(page: Page): Promise<void> {
	await page.evaluate(() => {
		const ed = (window as any).ed;
		ed.canvas.focusCol(ed.doc.rows[0].cols[0].id, true);
	});
	await page.keyboard.press('ControlOrMeta+f');
	await expect(bar(page)).toBeVisible();
	await expect(findInput(page)).toBeFocused();
}

const replaceKeys = (page: Page) => page.evaluate(() => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'Meta+Alt+f' : 'Control+h'));

test.describe('find and replace', () => {
	test('Mod+F opens the bar; the count, next and previous wrap round', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await openFind(page);
		await page.keyboard.type('cat');
		await expect(count(page)).toHaveText('1 of 4');
		// Announced once typing settles
		await expect(live(page)).toHaveText('1 of 4');
		await page.keyboard.press('Enter');
		await expect(count(page)).toHaveText('2 of 4');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await expect(count(page)).toHaveText('4 of 4');
		await page.keyboard.press('Enter');
		await expect(count(page)).toHaveText('1 of 4');
		await expect(live(page)).toHaveText('1 of 4, back to the first');
		await page.keyboard.press('Shift+Enter');
		await expect(count(page)).toHaveText('4 of 4');
		await page.getByRole('button', { name: 'Previous match' }).click();
		await expect(count(page)).toHaveText('3 of 4');
		await page.getByRole('button', { name: 'Next match' }).click();
		await expect(count(page)).toHaveText('4 of 4');
		// The current match has a ring drawn over the page, outside the content
		await expect(canvas.locator('body > .bf-find-ring')).toBeVisible();
		// Highlights where the browser has them, never marks in the content
		const marks = await (await canvasFrame(page)).evaluate(() => {
			const hl = (window as any).CSS?.highlights;
			return hl ? [hl.get('bf-find')?.size, hl.get('bf-find-current')?.size] : null;
		});
		if (marks) expect(marks).toEqual([3, 1]);
		expect(await compact(page)).not.toContain('bf-');
	});

	test('match case and whole words', async ({ page }) => {
		await setup(page, {}, PAGE);
		await openFind(page);
		await page.keyboard.type('cat');
		await expect(count(page)).toHaveText('1 of 4');
		await page.getByRole('button', { name: 'Match case' }).click();
		await expect(page.getByRole('button', { name: 'Match case' })).toHaveAttribute('aria-pressed', 'true');
		await expect(count(page)).toHaveText(/of 3$/);
		await page.getByRole('button', { name: 'Whole words' }).click();
		// "cat" twice ("Concatenate" is not a whole word)
		await expect(count(page)).toHaveText(/of 2$/);
		await page.getByRole('button', { name: 'Match case' }).click();
		// ... and "CAT"
		await expect(count(page)).toHaveText(/of 3$/);
		await findInput(page).fill('dog');
		await expect(count(page)).toHaveText('No matches');
		await expect(live(page)).toHaveText('No matches');
	});

	test('the selected text fills the bar', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await canvas.locator('[data-bf-content] p').first().evaluate((p) => {
			(p.closest('[data-bf-content]') as HTMLElement).focus();
			const t = p.lastChild!; // " sat on the mat."
			const r = p.ownerDocument.createRange();
			r.setStart(t, 12);
			r.setEnd(t, 15);
			const sel = p.ownerDocument.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
		});
		await expect.poll(() => canvas.locator('body').evaluate((b) => b.ownerDocument.getSelection()?.toString())).toBe('mat');
		await page.keyboard.press('ControlOrMeta+f');
		await expect(findInput(page)).toHaveValue('mat');
		await expect(count(page)).toHaveText('1 of 1');
	});

	test('replace one, then replace all as one undo step', async ({ page }) => {
		await setup(page, {}, PAGE);
		const before = await compact(page);
		await openFind(page);
		await page.keyboard.type('cat');
		await page.keyboard.press(await replaceKeys(page));
		const repl = page.getByRole('textbox', { name: 'Replace with' });
		await expect(repl).toBeFocused();
		await expect(page.getByRole('button', { name: 'Toggle replace' })).toHaveAttribute('aria-expanded', 'true');
		await page.keyboard.type('dog');
		await page.keyboard.press('Enter');
		await expect.poll(() => compact(page)).toContain('<h2>The dog</h2>');
		await expect(count(page)).toHaveText('1 of 3');
		await expect(live(page)).toHaveText('Replaced, 1 of 3');
		// Only text changes: the match across <strong> keeps the formatting where it starts
		await page.getByRole('button', { name: 'Replace all' }).click();
		await expect(live(page)).toHaveText('Replaced 3');
		await expect(count(page)).toHaveText('No matches');
		const after = await compact(page);
		expect(after).toContain('<p>A dog sat on the mat.</p>');
		expect(after).toContain('Condogenate, dog.');
		// Code is never searched or replaced
		expect(after).toContain('cat in code');
		expect(after).toContain('cat in a code row');
		// One undo step for all of them
		await page.getByRole('button', { name: 'Undo Replace all' }).click();
		await expect.poll(() => compact(page)).toContain('<p>A c<strong>at</strong> sat on the mat.</p>');
		await expect.poll(() => compact(page)).toContain('<h2>The dog</h2>');
		await expect(count(page)).toHaveText(/of 3$/);
		await page.getByRole('button', { name: 'Undo Replace' }).click();
		await expect.poll(() => compact(page)).toBe(before);
	});

	test('matches follow edits while the bar is open', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await openFind(page);
		await page.keyboard.type('cat');
		await expect(count(page)).toHaveText('1 of 4');
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type(' Another cat.');
		await expect(count(page)).toHaveText(/of 5$/);
	});

	test('Escape closes the bar and puts the caret on the current match', async ({ page }) => {
		const canvas = await setup(page, {}, PAGE);
		await openFind(page);
		await page.keyboard.type('mat');
		await expect(count(page)).toHaveText('1 of 1');
		await page.keyboard.press('Escape');
		await expect(bar(page)).toBeHidden();
		await expect(canvas.locator('[data-bf-content]').first()).toBeFocused();
		await expect.poll(() => canvas.locator('body').evaluate((b) => b.ownerDocument.getSelection()?.toString())).toBe('mat');
		await expect(canvas.locator('.bf-find-ring')).toHaveCount(0);
		// No match: back where it was
		await page.keyboard.press('ControlOrMeta+f');
		await findInput(page).fill('zebra');
		await expect(count(page)).toHaveText('No matches');
		await page.keyboard.press('Escape');
		await expect(canvas.locator('[data-bf-content]').first()).toBeFocused();
	});

	test('the toolbar button toggles the bar', async ({ page, isMobile }) => {
		await setup(page, {}, PAGE);
		const open = async () => {
			if (isMobile) {
				await page.locator('.bf-toolbar [data-id="bf-more"]').click();
				await page.getByRole('menuitemcheckbox', { name: /Find and replace/ }).click();
			} else await page.locator('.bf-toolbar [data-id="find"]').click();
		};
		await open();
		await expect(bar(page)).toBeVisible();
		if (!isMobile) await expect(page.locator('.bf-toolbar [data-id="find"]')).toHaveAttribute('aria-pressed', 'true');
		await open();
		await expect(bar(page)).toBeHidden();
		// The tooltip names the shortcut
		await expect(page.locator('.bf-toolbar [data-id="find"]')).toHaveAttribute('data-tip', /Find and replace \((⌘F|Ctrl\+F)\)/);
	});

	test('the API: exec("find", text)', async ({ page }) => {
		await setup(page, {}, PAGE);
		await page.evaluate(() => (window as any).ed.exec('find', 'the'));
		await expect(bar(page)).toBeVisible();
		await expect(findInput(page)).toHaveValue('the');
		await expect(count(page)).toHaveText(/of 2$/);
	});
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the find bar with its replace row`, async ({ page }) => {
		await setup(page, { theme }, PAGE);
		await openFind(page);
		await page.keyboard.type('cat');
		await page.getByRole('button', { name: 'Toggle replace' }).click();
		await page.getByRole('button', { name: 'Match case' }).click();
		await expect(count(page)).toHaveText(/of 3$/);
		expect(await axe(page, '.bf-editor')).toEqual([]);
		expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
		// And with no matches
		await findInput(page).fill('zebra');
		await expect(count(page)).toHaveText('No matches');
		expect(await axe(page, '.bf-editor')).toEqual([]);
	});
}
