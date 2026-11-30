/**
 * Round 2 (fixed in 923c430 and 47c3993): empty paragraphs saved from clicks
 * and arrow keys, a style dropped from half a span on Enter, slow Enter on a
 * long page, typing over a selected divider, Firefox making <div>
 * paragraphs, one undo step over several blocks.
 */
import { caretAt, colHtml, load, redoAll, settle, undoAll } from '../editing';
import { T, expect, test } from './fixture';

test('R2-1 arrows between two tables, then typing elsewhere, saves no empty paragraph', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys');
	const start = `${T('a')}<hr>${T('b|')}<p>end</p>`;
	await load(page, start);
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	await settle(page);
	await caretAt(page, 'end', 3);
	await page.keyboard.type('!');
	await settle(page);
	expect(await colHtml(page)).toBe(`${T('a')}<hr>${T('b')}<p>end!</p>`);
});

test('R2-1 focus at the start of a column that starts with a divider saves no empty paragraph', async ({ page }) => {
	await load(page, '<hr><p>xyz</p>');
	await page.evaluate(() => (window as any).ed.focusCanvas());
	await settle(page);
	await caretAt(page, 'xyz', 3);
	await page.keyboard.type('!');
	await settle(page);
	expect(await colHtml(page)).toBe('<hr><p>xyz!</p>');
});

for (const [name, key, want] of [
	['Enter', 'Enter', '<p>abc <span style="color: rgb(200, 0, 0);">red </span></p><p><span style="color: rgb(200, 0, 0);">text here</span> end</p>'],
	['Shift+Enter', 'Shift+Enter', '<p>abc <span style="color: rgb(200, 0, 0);">red <br>text here</span> end</p>'],
] as const) {
	test(`R2-2 ${name} inside a coloured span keeps the colour on both halves`, async ({ page, browserName }) => {
		test.skip(key === 'Shift+Enter' && browserName === 'webkit', "Playwright's WebKit sends insertParagraph for Shift+Enter (Safari sends insertLineBreak)");
		await load(page, '<p>abc <span style="color: rgb(200, 0, 0);">red |text here</span> end</p>');
		await page.keyboard.press(key);
		await settle(page, 150);
		expect(await colHtml(page)).toBe(want);
	});
}

test('R2-2 Enter inside a span whose size matches the text keeps the span', async ({ page }) => {
	await load(page, '<p>abc <span style="font-size: 16px;">sz |text here</span> end</p>');
	await page.keyboard.press('Enter');
	await settle(page, 150);
	expect(await colHtml(page)).toBe('<p>abc <span style="font-size: 16px;">sz </span></p><p><span style="font-size: 16px;">text here</span> end</p>');
});

test('R2-3 Enter in a 1,500-paragraph column stays quick', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Desktop numbers');
	const paras = Array.from({ length: 1500 }, (_, i) => `<p>Para ${i} <span style="color: rgb(200, 0, ${i % 255});">coloured ${i}</span> and <strong>bold</strong> text.</p>`);
	paras[750] = paras[750].replace('Para 750', 'Para 750|');
	await load(page, paras.join(''));
	const t = Date.now();
	for (let i = 0; i < 10; i++) await page.keyboard.press('Enter');
	await settle(page, 0);
	const each = (Date.now() - t) / 10;
	console.log(`R2-3 Enter, 1500 paragraphs: ${each.toFixed(1)} ms a key`);
	// Before the fix Enter took a second paint per key and grew with the column
	expect(each).toBeLessThan(150);
});

test('R2-4 typing over a selected divider replaces it with a paragraph', async ({ page }) => {
	const canvas = await load(page, '<p>a</p><hr><p>b</p>').then(() => page.frameLocator('iframe.bf-canvas'));
	await canvas.locator('hr').click();
	await settle(page);
	await page.keyboard.type('Z');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>a</p><p>Z</p><p>b</p>');
});

test('R2-5 Enter makes paragraphs, not divs, in every browser', async ({ page }) => {
	await load(page, '<p>alpha|</p>');
	await page.keyboard.press('Enter');
	await page.keyboard.type('beta');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('gamma');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>alpha</p><p>beta</p><p><br></p><p>gamma</p>');
});

test('R2-6 typing in two paragraphs is two undo steps, and undo/redo are exact', async ({ page }) => {
	const { initial } = await load(page, '<p>one|</p><p>two</p>');
	await page.keyboard.type('A');
	await settle(page);
	await caretAt(page, 'two', 3);
	await page.keyboard.type('B');
	await settle(page);
	const after = await colHtml(page);
	expect(after).toBe('<p>oneA</p><p>twoB</p>');
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneA</p><p>two</p>');
	expect(await undoAll(page)).toBe(1);
	expect(await colHtml(page)).toBe(initial[0]);
	expect(await redoAll(page)).toBe(2);
	expect(await colHtml(page)).toBe(after);
});

test('R2-6 type, Enter, type: undo takes off the last line only', async ({ page }) => {
	test.fail(true, 'R2-6 (Enter): Enter does not end the typing run, so A, Enter, B is one undo step (plan 2.10: insertParagraph seals)');
	await load(page, '<p>one|</p>');
	await page.keyboard.type('A');
	await page.keyboard.press('Enter');
	await page.keyboard.type('B');
	await settle(page);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneA</p><p><br></p>');
});
