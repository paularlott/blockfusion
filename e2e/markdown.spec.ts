import { expect, test, type Page } from '@playwright/test';
import { TWO_COLS, axe, canvasFrame, doc, output, setup } from './helpers';

const MD_COL = '<!--bf:md--><h2>Title</h2><p>Some <b>bold</b> and <span class="text-danger">red</span> text</p>';
const PAGE = TWO_COLS(MD_COL, '<p>Right</p>');
const md = (page: Page) => page.frameLocator('iframe.bf-canvas').locator('textarea.bf-md-input');

async function colMenu(page: Page, i: number, item: string) {
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content]').nth(i).click();
	await canvas.locator('.bf-col-handle').nth(i).click();
	await page.locator('.bf-menu [role="menuitem"]', { hasText: item }).click();
}

test('tag a column as Markdown from its menu, and back; the HTML is unchanged', async ({ page }) => {
	await setup(page, { markdown: true }, TWO_COLS('<p>Left <b>x</b></p>', '<p>Right</p>'));
	const before = await output(page);
	await colMenu(page, 1, 'Edit as Markdown');
	expect((await doc(page)).rows[0].cols[1].markdown).toBe(true);
	const tagged = await output(page);
	expect(tagged).toContain('<!--bf:md-->');
	expect(tagged.replace(/\s*<!--bf:md-->/, '')).toBe(before);
	// One undo step
	await page.evaluate(() => (window as any).ed.undo());
	expect(await output(page)).toBe(before);
	await page.evaluate(() => (window as any).ed.redo());
	await colMenu(page, 1, 'Edit as rich text');
	expect(await output(page)).toBe(before);
});

test('focus shows the Markdown, leaving renders it; unchanged Markdown keeps the HTML exactly', async ({ page }) => {
	const canvas = await setup(page, { markdown: true }, PAGE);
	const before = await output(page);
	await canvas.locator('[data-bf-content]').first().click();
	await expect(md(page)).toBeFocused();
	await expect(md(page)).toHaveValue('## Title\n\nSome **bold** and <span class="text-danger">red</span> text');
	await expect(canvas.locator('[data-bf-content]').first()).toBeHidden();
	await canvas.locator('[data-bf-content]').nth(1).click();
	await expect(md(page)).toHaveCount(0);
	await expect(canvas.locator('[data-bf-content]').first()).toBeVisible();
	expect(await output(page)).toBe(before);
	expect(await page.evaluate(() => (window as any).ed.history.undoStack.length)).toBe(0);
});

test('an edit is one undo step: saved as HTML, undo puts the HTML back exactly', async ({ page }) => {
	const canvas = await setup(page, { markdown: true }, PAGE);
	const before = await output(page);
	await canvas.locator('[data-bf-content]').first().click();
	await md(page).fill('## Title\n\nNew *text* with a [link](https://example.com)\n\n- one\n- two');
	// While it is open, the saved HTML already has it
	expect(await output(page)).toContain('<em>text</em>');
	await canvas.locator('[data-bf-content]').nth(1).click();
	const after = await output(page);
	expect(after).toContain('<!--bf:md-->');
	expect(after).toContain('<p>New <em>text</em> with a <a href="https://example.com">link</a></p>');
	expect(after).toContain('<li>one</li>');
	await page.evaluate(() => (window as any).ed.undo());
	expect(await output(page)).toBe(before);
	await page.evaluate(() => (window as any).ed.redo());
	expect(await output(page)).toBe(after);
	await expect(canvas.locator('[data-bf-content] em').first()).toHaveText('text');
});

test('a Markdown table gets the classes Insert › Table gives', async ({ page }) => {
	const canvas = await setup(page, { markdown: true }, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	await md(page).fill('| A | B |\n| --- | --- |\n| 1 | 2 |');
	await canvas.locator('[data-bf-content]').nth(1).click();
	expect(await output(page)).toMatch(/<table class="table">\s*<thead>/);
});

test('toolbar in a Markdown column: Bold, Heading 2 and Link act on the text; others are unavailable', async ({ page, isMobile }) => {
	test.skip(isMobile, 'The narrow toolbar keeps these in More');
	const canvas = await setup(page, { markdown: true }, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	await md(page).fill('word');
	await md(page).selectText();
	await page.getByRole('button', { name: 'Bold', exact: true }).click();
	await expect(md(page)).toHaveValue('**word**');
	await page.getByRole('button', { name: /^Text style/ }).click();
	await page.getByRole('menuitemradio', { name: 'Heading 2' }).click();
	await expect(md(page)).toHaveValue('## **word**');
	const underline = page.getByRole('button', { name: 'Underline', exact: true });
	await expect(underline).toHaveAttribute('aria-disabled', 'true');
	await expect(underline).toHaveAttribute('aria-description', 'Not available in a Markdown column');
	await md(page).press('ArrowRight');
	await page.getByRole('button', { name: 'Link', exact: true }).click();
	const dialog = page.locator('dialog[open]');
	await dialog.getByLabel('Address (URL)').fill('https://example.com');
	await dialog.getByLabel('Link text').fill('site');
	await dialog.getByRole('button', { name: 'Add link' }).click();
	await expect(md(page)).toBeFocused();
	await expect(md(page)).toHaveValue('## **word**[site](https://example.com)');
	await canvas.locator('[data-bf-content]').nth(1).click();
	expect(await output(page)).toContain('<h2><strong>word</strong><a href="https://example.com">site</a></h2>');
	await expect(underline).toHaveAttribute('aria-disabled', 'false');
});

test('keyboard only: Tab into the column, type, Escape to its handle', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, { markdown: true }, PAGE);
	await canvas.locator('.bf-col-handle').first().focus();
	await page.keyboard.press('Tab');
	await expect(md(page)).toBeFocused();
	await page.keyboard.type('More');
	await page.keyboard.press('Escape');
	await expect(canvas.locator('.bf-col-handle').first()).toBeFocused();
	expect(await output(page)).toContain('More');
	// Undo from the keyboard
	await page.keyboard.press('ControlOrMeta+z');
	expect(await output(page)).not.toContain('More');
});

test('Ctrl+Z in the text area with nothing typed is the editor undo', async ({ page }) => {
	const canvas = await setup(page, { markdown: true }, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	await md(page).fill('Changed');
	await canvas.locator('[data-bf-content]').nth(1).click();
	await canvas.locator('[data-bf-content]').first().click();
	await expect(md(page)).toHaveValue('Changed');
	await md(page).press('ControlOrMeta+z');
	await expect(md(page)).toHaveValue(/^## Title/);
	expect(await output(page)).toContain('<b>bold</b>');
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: a Markdown column being edited`, async ({ page }) => {
		const canvas = await setup(page, { markdown: true, theme, colorMode: theme }, PAGE);
		await canvas.locator('[data-bf-content]').first().click();
		await expect(md(page)).toBeFocused();
		expect(await axe(page, '.bf-editor')).toEqual([]);
		expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
	});
}

test('markdownColumns: new rows and columns start as Markdown', async ({ page }) => {
	const canvas = await setup(page, { markdown: true, markdownColumns: true }, TWO_COLS('<p>Left</p>', '<p>Right</p>'));
	await colMenu(page, 1, 'Add column after');
	const cols = (await doc(page)).rows[0].cols;
	expect(cols.map((c: { markdown?: boolean }) => !!c.markdown)).toEqual([false, false, true]);
	await expect(md(page)).toBeFocused();
	await md(page).fill('**New**');
	await canvas.locator('[data-bf-content]').first().click();
	expect(await output(page)).toMatch(/<!--bf:md-->\s*<p><strong>New<\/strong><\/p>/);
});

test('off by default: no menu item, and a tagged column edits as rich text and keeps its tag', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-content]').nth(1).click();
	await canvas.locator('.bf-col-handle').nth(1).click();
	await expect(page.locator('.bf-menu [role="menuitem"]', { hasText: 'Column settings' })).toBeVisible();
	await expect(page.locator('.bf-menu [role="menuitem"]', { hasText: 'Markdown' })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await canvas.locator('[data-bf-content] h2').first().click();
	await expect(md(page)).toHaveCount(0);
	await page.keyboard.type('!');
	expect(await output(page)).toContain('<!--bf:md-->');
});

test('find and replace and the word count work on a Markdown column’s HTML', async ({ page }) => {
	await setup(page, { markdown: true }, PAGE);
	expect(await page.evaluate(() => (window as any).ed.wordCount().words)).toBe(7);
	await page.evaluate(() => {
		const ed = (window as any).ed;
		ed.canvas.focusCol(ed.doc.rows[0].cols[1].id, true);
	});
	await page.keyboard.press('ControlOrMeta+f');
	await page.getByRole('textbox', { name: 'Find', exact: true }).fill('bold');
	await page.getByRole('button', { name: 'Toggle replace' }).click();
	await page.getByRole('textbox', { name: 'Replace with' }).fill('big');
	await page.getByRole('button', { name: 'Replace all' }).click();
	await expect.poll(() => output(page)).toMatch(/<(b|strong)>big<\//);
	expect(await output(page)).toContain('<!--bf:md-->');
	await expect(md(page)).toHaveCount(0);
});

test('keyboard: Alt+F10 to the toolbar keeps the text area open, Escape comes back to it', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, { markdown: true }, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	await md(page).fill('word');
	await md(page).selectText();
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
	await expect(md(page)).toHaveCount(1);
	// Bold from the toolbar by keyboard acts on the text area's selection
	await page.locator('.bf-toolbar [data-id="bold"]').focus();
	await page.keyboard.press('Enter');
	await expect(md(page)).toHaveValue('**word**');
	// As in rich text, the command puts focus back in the text, the word still selected
	await expect(md(page)).toBeFocused();
	await page.keyboard.press('ControlOrMeta+b');
	await expect(md(page)).toHaveValue('word');
	// Escape from the toolbar comes back to the text area
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
	await page.keyboard.press('Escape');
	if (!(await md(page).evaluate((t) => t === t.ownerDocument.activeElement))) await page.keyboard.press('Escape');
	await expect(md(page)).toBeFocused();
});

test('the column menu groups Edit as Markdown with the other ways to edit, then a divider', async ({ page }) => {
	const canvas = await setup(page, { markdown: true }, TWO_COLS('<p>Left</p>', '<p>Right</p>'));
	await canvas.locator('[data-bf-content]').first().click();
	await canvas.locator('.bf-col-handle').first().click();
	const menu = page.locator('.bf-menu[role="menu"]');
	await expect(menu).toBeVisible();
	const parts = await menu.evaluate((m) => Array.from(m.children).map((c) => (c.getAttribute('role') === 'separator' ? '--' : c.querySelector('.bf-menu-label')?.textContent)));
	const at = parts.indexOf('Edit as Markdown');
	expect(at).toBeGreaterThan(0);
	expect(parts.slice(at, at + 3)).toEqual(['Edit as Markdown', '--', 'Column settings…']);
});
