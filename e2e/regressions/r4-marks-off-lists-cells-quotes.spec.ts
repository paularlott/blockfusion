/**
 * Round 4 (fixed in 3ec077a): bold and italic off while typing, the caret
 * after making a list (Chrome), alignment over tables and quotes (Firefox),
 * a <br> left by cutting cells, a quote in a cell without its <p>, quote off
 * taking off the whole quote.
 */
import { caretAt, colHtml, load, settle } from '../editing';
import { expect, test } from './fixture';

for (const [name, keys, want] of [
	['B on, "bold", B off, " after"', ['b', 'T:bold', 'b', 'T: after'], '<p>x<strong>bold</strong> after</p>'],
	['I on, "it", I off, "x"', ['i', 'T:it', 'i', 'T:x'], '<p>x<em>it</em>x</p>'],
	['"word ", B on, "b", B off, "z"', ['T:word ', 'b', 'T:b', 'b', 'T:z'], '<p>xword <strong>b</strong>z</p>'],
] as const) {
	test(`R4-1 style off while typing: ${name}`, async ({ page }) => {
		await load(page, '<p>x|</p>');
		for (const k of keys) {
			if (k.startsWith('T:')) await page.keyboard.type(k.slice(2));
			else await page.keyboard.press(`ControlOrMeta+${k}`);
			await settle(page, 30);
		}
		await settle(page);
		expect(await colHtml(page)).toBe(want);
	});
}

test('R4-1 toolbar Bold off while typing', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Toolbar clicks: the phone toolbar folds Bold away');
	await load(page, '<p>x|</p>');
	const B = page.locator('.bf-toolbar [data-id="bold"]');
	await B.click();
	await page.keyboard.type('bold');
	await settle(page);
	await expect(B).toHaveAttribute('aria-pressed', 'true');
	await B.click();
	await settle(page);
	await expect(B).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.type(' after');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x<strong>bold</strong> after</p>');
});

test('R4-2 a list keeps the caret where it was (Chrome put it at the start)', async ({ page }) => {
	await load(page, '<p>alp|ha</p>');
	await page.keyboard.press('ControlOrMeta+Shift+8');
	await settle(page);
	await page.keyboard.type('#');
	await settle(page);
	expect(await colHtml(page)).toBe('<ul><li>alp#ha</li></ul>');
});

test('R4-3 alignment over a heading, a list, a cell and a quote line', async ({ page }) => {
	await load(page, '<h2>Head</h2><ul><li>li a</li><li>li b</li></ul><table class="table"><tbody><tr><td>cell</td><td>c2</td></tr></tbody></table><blockquote><p>quoted</p></blockquote><p>para</p>');
	for (const t of ['Head', 'li a', 'cell', 'quoted']) {
		await caretAt(page, t, 1);
		await page.keyboard.press('ControlOrMeta+Shift+E');
		await settle(page, 30);
	}
	await caretAt(page, 'li a', 0, ['para', 2]);
	await page.keyboard.press('ControlOrMeta+Shift+R');
	await settle(page);
	const R = ' style="text-align: right;"';
	const C = ' style="text-align: center;"';
	expect(await colHtml(page)).toBe(`<h2${C}>Head</h2><ul><li${R}>li a</li><li${R}>li b</li></ul><table class="table"><tbody><tr><td${R}>cell</td><td${R}>c2</td></tr></tbody></table><blockquote><p${R}>quoted</p></blockquote><p${R}>para</p>`);
});

test('R4-4 cutting a row of table cells leaves no line break in the column', async ({ page }) => {
	await load(page, '<p>before</p><table class="table"><tbody><tr><td>[one</td><td>two]</td></tr><tr><td>three</td><td>four</td></tr></tbody></table><p>after</p>');
	await page.keyboard.press('ControlOrMeta+x');
	await settle(page, 150);
	expect(await colHtml(page)).toBe('<p>before</p><table class="table"><tbody><tr><td></td><td></td></tr><tr><td>three</td><td>four</td></tr></tbody></table><p>after</p>');
});

test('NEW-3 cutting every cell of a table clears the cells and keeps the table', async ({ page, browserName }) => {
	// Chrome and Edge delete the whole table; Firefox and Safari clear the cells (plan 2.9 deleteRange: clear, remove nothing structural)
	test.fail(browserName === 'chromium', 'NEW-3 (Chrome, Edge): the table is removed');
	await load(page, '<p>before</p><table class="table"><tbody><tr><td>[one</td><td>two]</td></tr></tbody></table><p>after</p>');
	await page.keyboard.press('ControlOrMeta+x');
	await settle(page, 150);
	expect(await colHtml(page)).toBe('<p>before</p><table class="table"><tbody><tr><td></td><td></td></tr></tbody></table><p>after</p>');
});

test('R4-5 quote in a table cell of text wraps it in a paragraph', async ({ page }) => {
	await load(page, '<table class="table"><tbody><tr><td>ce|ll</td></tr></tbody></table>');
	await page.keyboard.press('ControlOrMeta+Shift+9');
	await settle(page);
	expect(await colHtml(page)).toBe('<table class="table"><tbody><tr><td><blockquote><p>cell</p></blockquote></td></tr></tbody></table>');
	await page.keyboard.press('ControlOrMeta+Shift+9');
	await settle(page);
	expect(await colHtml(page)).toBe('<table class="table"><tbody><tr><td>cell</td></tr></tbody></table>');
});

test('R4-6 quote off on a middle line takes only that line out', async ({ page }) => {
	await load(page, '<blockquote><p>one</p><p>tw|o</p><p>three</p></blockquote>');
	await page.keyboard.press('ControlOrMeta+Shift+9');
	await settle(page);
	expect(await colHtml(page)).toBe('<blockquote><p>one</p></blockquote><p>two</p><blockquote><p>three</p></blockquote>');
});
