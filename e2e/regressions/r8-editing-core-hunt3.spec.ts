/**
 * Round 8: editing bugs from the third hunt after the editing-core rewrite
 * (R3-6 to R3-9). Expected HTML is the column as saved, the same in every browser.
 */
import type { Page } from '@playwright/test';
import { colHtml, load, settle } from '../editing';
import { expect, test } from './fixture';

const IC = '<i class="fa fa-x"></i>';
const keys = async (page: Page, ...ks: string[]) => {
	for (const k of ks) {
		if (k.length === 1) await page.keyboard.type(k);
		else await page.keyboard.press(k);
		await settle(page, 30);
	}
	await settle(page, 80);
};
/** Text from an input method: a composition in Chrome (over CDP); Playwright's insertText composes in Firefox, types in WebKit. */
const ime = async (page: Page, browserName: string, text: string) => {
	if (browserName !== 'chromium') await page.keyboard.insertText(text);
	else {
		const cdp = await page.context().newCDPSession(page);
		for (const p of ['に', 'にほ', 'にほん']) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
		await cdp.send('Input.insertText', { text });
	}
	await settle(page, 100);
};
const wordBack = async (page: Page) => keys(page, (await page.evaluate(() => /Mac/.test(navigator.platform))) ? 'Alt+Backspace' : 'Control+Backspace');

test("R3-6 composing after an author's trailing no-break space keeps it", async ({ page, browserName }) => {
	await load(page, '<p>ab&nbsp;|</p>');
	await ime(page, browserName, '日本');
	expect(await colHtml(page)).toBe('<p>ab&nbsp;日本</p>');
});

test.describe('R3-7 typing or composing over the whole text of a link keeps the link', () => {
	test('typed', async ({ page }) => {
		await load(page, '<p><a href="#l">[link]</a> x</p>');
		await keys(page, 'X', 'Y');
		expect(await colHtml(page)).toBe('<p><a href="#l">XY</a> x</p>');
	});
	test('composed', async ({ page, browserName }) => {
		await load(page, '<p><a href="#l">[link]</a> x</p>');
		await ime(page, browserName, '日本');
		expect(await colHtml(page)).toBe('<p><a href="#l">日本</a> x</p>');
	});
	test('typed over a whole bold word', async ({ page }) => {
		await load(page, '<p>a <strong>[bold]</strong> x</p>');
		await keys(page, 'X');
		expect(await colHtml(page)).toBe('<p>a <strong>X</strong> x</p>');
	});
});

test.describe('R3-8 a word delete never reaches past an icon', () => {
	test('the space after an icon goes, the word before the icon stays', async ({ page }) => {
		await load(page, `<p>one ${IC} |two</p>`);
		await wordBack(page);
		expect(await colHtml(page)).toBe(`<p>one ${IC}two</p>`);
	});
	test('word by word up to the icon, then the icon', async ({ page }) => {
		await load(page, `<p>one ${IC}two three|</p>`);
		await wordBack(page);
		expect(await colHtml(page)).toBe(`<p>one ${IC}two </p>`);
		await wordBack(page);
		expect(await colHtml(page)).toBe(`<p>one ${IC}</p>`);
		await wordBack(page);
		expect(await colHtml(page)).toBe('<p>one </p>');
	});
});

test('R3-9 composing after a trailing <br> in a cell writes the text on the new line', async ({ page, browserName }) => {
	await load(page, '<table class="table"><tbody><tr><td>a<br>|</td></tr></tbody></table>');
	await ime(page, browserName, '日本');
	expect(await colHtml(page)).toBe('<table class="table"><tbody><tr><td>a<br>日本</td></tr></tbody></table>');
});
