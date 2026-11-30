/**
 * Undo grouping (CORE-PLAN P7): a typing run is one undo step while the kind
 * (typing or deleting), the column and the caret carry on and no more than a
 * second passes between keys. Step counts are exact, and undo all and redo
 * all give back the exact HTML. History entries for typing hold the column's
 * HTML, not a copy of the document.
 */
import { caretAt, colHtml, load, redoAll, settle, undoAll } from './editing';
import { expect, test } from './regressions/fixture';

const steps = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).ed.history.size.undo as number);

test('type, pause, type: two steps', async ({ page }) => {
	const { initial } = await load(page, '<p>one|</p>');
	await page.keyboard.type('ab');
	await settle(page);
	await page.waitForTimeout(1200);
	await page.keyboard.type('cd');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneabcd</p>');
	expect(await steps(page)).toBe(2);
	expect(await undoAll(page)).toBe(2);
	expect(await colHtml(page)).toBe(initial[0]);
	expect(await redoAll(page)).toBe(2);
	expect(await colHtml(page)).toBe('<p>oneabcd</p>');
});

test('type, Enter, type: three steps', async ({ page }) => {
	await load(page, '<p>one|</p>');
	await page.keyboard.type('ab');
	await page.keyboard.press('Enter');
	await page.keyboard.type('cd');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneab</p><p>cd</p>');
	expect(await steps(page)).toBe(3);
});

test('type in one paragraph, then another: two steps', async ({ page }) => {
	await load(page, '<p>one|</p><p>two</p>');
	await page.keyboard.type('ab');
	await settle(page);
	await caretAt(page, 'two', 3);
	await page.keyboard.type('cd');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneab</p><p>twocd</p>');
	expect(await steps(page)).toBe(2);
});

test('type, move the caret in the same paragraph, type: two steps', async ({ page }) => {
	await load(page, '<p>one|</p>');
	await page.keyboard.type('ab');
	await settle(page);
	await caretAt(page, 'oneab', 0);
	await page.keyboard.type('cd');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>cdoneab</p>');
	expect(await steps(page)).toBe(2);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneab</p>');
});

test('type, then delete: two steps', async ({ page }) => {
	const { initial } = await load(page, '<p>one|</p>');
	await page.keyboard.type('abc');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Backspace');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>onea</p>');
	expect(await steps(page)).toBe(2);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>oneabc</p>');
	expect(await undoAll(page)).toBe(1);
	expect(await colHtml(page)).toBe(initial[0]);
});

test('a composition is one step, and one more after it is another (Chrome)', async ({ page, browserName, isMobile }) => {
	test.skip(browserName !== 'chromium' || isMobile, 'Composition through the Chrome DevTools Protocol');
	const cdp = await page.context().newCDPSession(page);
	await load(page, '<p>x|</p>');
	for (const p of ['に', 'にほ', 'にほん']) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
	await cdp.send('Input.insertText', { text: '日本' });
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x日本</p>');
	expect(await steps(page)).toBe(1);
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await settle(page);
	for (const p of ['ご', 'ごご']) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
	await cdp.send('Input.insertText', { text: '午後' });
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x午後日本</p>');
	expect(await steps(page)).toBe(2);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x日本</p>');
});

test('typing on a long page records the column, not the document', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Desktop');
	const paras = Array.from({ length: 300 }, (_, i) => `<p>Para ${i}</p>`);
	paras[150] = '<p>Para 150|</p>';
	await load(page, paras.join(''));
	await page.keyboard.type('abc');
	await settle(page);
	const top = await page.evaluate(() => {
		const h = (window as any).ed.history;
		const e = h.undo();
		h.redo();
		return { text: e.text?.length ?? 0, doc: !!e.before, weight: h.weight as number };
	});
	expect(top).toEqual({ text: 1, doc: false, weight: expect.any(Number) });
	// The column's HTML before and after, about 4,600 characters each
	expect(top.weight).toBeLessThan(12_000);
});
