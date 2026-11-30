import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

/**
 * Where the caret goes after undo and redo, and that it never stays between
 * blocks (after a table or a rule), where typing would land as bare text in
 * the column.
 */

const TABLE = '<table class="table"><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td>one</td></tr></tbody></table>';
const EMBED = '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Video" style="border: 0"></iframe></div>';

/** The column's saved content, without the row and column around it. */
const saved = async (page: Page) => (await compact(page)).replace(/^<div class="row"><div class="col-md-12">|<\/div><\/div>$/g, '');

// A phone's keyboard shortcuts depend on the platform it claims: use the commands there
const undo = (page: Page, isMobile: boolean) => (isMobile ? page.evaluate(() => (window as any).ed.undo()) : page.keyboard.press('ControlOrMeta+z'));
const redo = (page: Page, isMobile: boolean) => (isMobile ? page.evaluate(() => (window as any).ed.redo()) : page.keyboard.press('ControlOrMeta+Shift+z'));

async function typeAtEndOf(canvas: FrameLocator, page: Page, selector: string, text: string) {
	await canvas.locator(selector).first().click();
	await page.keyboard.press('End');
	await page.keyboard.type(text);
}

test('undo puts the caret back in the table cell it changed, not after the table', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, ROW(`<p>Intro</p>${TABLE}`));
	await typeAtEndOf(canvas, page, 'td', 'X');
	await expect.poll(() => saved(page)).toContain('<td>oneX</td>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toContain('<td>one</td>');
	await page.keyboard.type('Z');
	await expect.poll(() => saved(page)).toBe(`<p>Intro</p>${TABLE.replace('one', 'oneZ')}`);
	// Redo puts it back where the change ended
	await undo(page, isMobile);
	await redo(page, isMobile);
	await page.keyboard.type('Q');
	await expect.poll(() => saved(page)).toBe(`<p>Intro</p>${TABLE.replace('one', 'oneZQ')}`);
});

test('undo in a column that ends with a rule or an embed keeps typing in the paragraph', async ({ page, isMobile }) => {
	for (const end of ['<hr>', EMBED]) {
		const canvas = await setup(page, {}, ROW(`<p>Intro</p>${end}`));
		await typeAtEndOf(canvas, page, 'p', 'X');
		await expect.poll(() => saved(page)).toContain('<p>IntroX</p>');
		await undo(page, isMobile);
		await expect.poll(() => saved(page)).toContain('<p>Intro</p>');
		await page.keyboard.type('Z');
		await expect.poll(() => saved(page), end).toMatch(/^<p>IntroZ<\/p><(hr|div)/);
	}
});

test('Tab in the last cell adds a row; undo and redo leave the caret in the table', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Tab needs a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>Intro</p>${TABLE}`));
	await canvas.locator('td').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Tab');
	await expect.poll(() => saved(page)).toContain('<tr><td>one</td></tr><tr><td></td></tr>');
	// Undo: back in the cell where Tab was pressed
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).not.toContain('<tr><td></td></tr>');
	await page.keyboard.type('U');
	await expect.poll(() => saved(page)).toBe(`<p>Intro</p>${TABLE.replace('one', 'oneU')}`);
	// Redo of the added row: in the new row
	await page.keyboard.press('Tab');
	await expect.poll(() => saved(page)).toContain('<tr><td>oneU</td></tr><tr><td></td></tr>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).not.toContain('<tr><td></td></tr>');
	await redo(page, isMobile);
	await page.keyboard.type('R');
	await expect.poll(() => saved(page)).toBe(`<p>Intro</p>${TABLE.replace('<tr><td>one</td></tr>', '<tr><td>oneU</td></tr><tr><td>R</td></tr>')}`);
});

test('focusing a column that ends with a table or rule puts the caret in a paragraph after it', async ({ page }) => {
	for (const end of [TABLE, '<hr>']) {
		await setup(page, {}, ROW(`<p>Intro</p>${end}`));
		const colId = await page.evaluate(() => (window as any).ed.getDoc().rows[0].cols[0].id);
		await page.evaluate((id) => (window as any).ed.canvas.focusCol(id), colId);
		await page.keyboard.type('W');
		await expect.poll(() => saved(page), end).toBe(`<p>Intro</p>${end}<p>W</p>`);
	}
});

test('a click below a table or rule that ends a column gives a paragraph to type in', async ({ page }) => {
	for (const end of [TABLE, '<hr>']) {
		const canvas = await setup(page, {}, ROW(`<p>Intro</p>${end}`));
		const col = (await canvas.locator('[data-bf-col]').first().boundingBox())!;
		const last = (await canvas.locator('[data-bf-content] > :last-child').boundingBox())!;
		expect(col.y + col.height - 3, 'space below the last block').toBeGreaterThan(last.y + last.height);
		await page.mouse.click(col.x + 60, col.y + col.height - 3);
		await page.keyboard.type('W');
		await expect.poll(() => saved(page), end).toBe(`<p>Intro</p>${end}<p>W</p>`);
	}
});

test('a click just above a rule types in the paragraph before it, not between them', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Intro</p><hr><p>Outro</p>'));
	const hr = (await canvas.locator('hr').boundingBox())!;
	await page.mouse.click(hr.x + 60, hr.y - 1);
	await page.keyboard.type('W');
	await expect.poll(() => saved(page)).toBe('<p>IntroW</p><hr><p>Outro</p>');
});

test('the down arrow out of a table that ends a column gives a paragraph', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>Intro</p>${TABLE}`));
	await canvas.locator('td').click();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.type('D');
	await expect.poll(() => saved(page)).toBe(`<p>Intro</p>${TABLE}<p>D</p>`);
});

test('typing in another cell starts a new undo step', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, ROW('<table class="table"><caption>Cap</caption><tbody><tr><td>one</td><td>two</td></tr></tbody></table>'));
	await typeAtEndOf(canvas, page, 'td >> nth=0', 'X');
	await typeAtEndOf(canvas, page, 'td >> nth=1', 'Y');
	await typeAtEndOf(canvas, page, 'caption', 'Z');
	await expect.poll(() => saved(page)).toContain('<caption>CapZ</caption><tbody><tr><td>oneX</td><td>twoY</td></tr>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toContain('<caption>Cap</caption><tbody><tr><td>oneX</td><td>twoY</td></tr>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toContain('<tr><td>oneX</td><td>two</td></tr>');
	// Enter ends the typing run (R2-6): undo takes off the new line's typing, then the new line
	await setup(page, {}, ROW('<p>abc</p>'));
	await typeAtEndOf(page.frameLocator('iframe.bf-canvas'), page, 'p', 'd');
	await page.keyboard.press('Enter');
	await page.keyboard.type('ef');
	await expect.poll(() => saved(page)).toBe('<p>abcd</p><p>ef</p>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toBe('<p>abcd</p><p><br></p>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toBe('<p>abcd</p>');
});

test('an IME composition in one cell and then another are separate undo steps (Chrome)', async ({ page, browserName, isMobile }) => {
	test.skip(browserName !== 'chromium' || isMobile, 'Composition through the Chrome DevTools Protocol');
	const cdp = await page.context().newCDPSession(page);
	const compose = async (parts: string[], final: string) => {
		for (const p of parts) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
		await cdp.send('Input.insertText', { text: final });
	};
	const canvas = await setup(page, {}, ROW('<p>x</p><table class="table"><caption>Cap</caption><tbody><tr><td>cell</td></tr></tbody></table>'));
	await canvas.locator('td').click();
	await page.keyboard.press('End');
	await compose(['に', 'にほ'], '日本');
	await expect.poll(() => saved(page)).toContain('<td>cell日本</td>');
	await canvas.locator('caption').click();
	await page.keyboard.press('End');
	await compose(['か'], '漢');
	await expect.poll(() => saved(page)).toContain('<caption>Cap漢</caption>');
	await undo(page, isMobile);
	await expect.poll(() => saved(page)).toContain('<caption>Cap</caption>');
	expect(await saved(page)).toContain('<td>cell日本</td>');
});
