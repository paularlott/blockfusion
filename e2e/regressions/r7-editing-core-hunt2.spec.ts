/**
 * Round 7: editing bugs from the second hunt after the editing-core rewrite
 * (R2-n). Expected HTML is the column as saved, the same in every browser.
 */
import type { Page } from '@playwright/test';
import { colHtml, liveMarked, load, settle } from '../editing';
import { expect, test } from './fixture';

const IC = '<i class="fa fa-x"></i>';
const T = (rows: string, cap = '') => `<table class="table">${cap}<tbody>${rows}</tbody></table>`;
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

test.describe('R2-5 the arrow keys step over an icon as one unit', () => {
	test('ArrowLeft from after an icon', async ({ page }) => {
		await load(page, `<p>a${IC}|b</p>`);
		await keys(page, 'ArrowLeft', 'X');
		expect(await colHtml(page)).toBe(`<p>aX${IC}b</p>`);
	});
	test('ArrowRight from before an icon', async ({ page }) => {
		await load(page, `<p>a|${IC}b</p>`);
		await keys(page, 'ArrowRight', 'X');
		expect(await colHtml(page)).toBe(`<p>a${IC}Xb</p>`);
	});
	test('Shift+ArrowLeft takes the icon alone; typing replaces it', async ({ page }) => {
		await load(page, `<p>a${IC}|b</p>`);
		await keys(page, 'Shift+ArrowLeft', 'X');
		expect(await colHtml(page)).toBe('<p>aXb</p>');
	});
});

test.describe('R2-9 a word delete and an icon', () => {
	test('Alt/Ctrl+Backspace right after an icon deletes the icon', async ({ page }) => {
		await load(page, `<p>one two${IC}|</p>`);
		const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
		await keys(page, mac ? 'Alt+Backspace' : 'Control+Backspace');
		expect(await colHtml(page)).toBe('<p>one two</p>');
	});
	test('a word delete stops at an icon', async ({ page }) => {
		await load(page, `<p>one${IC}two|</p>`);
		const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
		await keys(page, mac ? 'Alt+Backspace' : 'Control+Backspace');
		expect(await colHtml(page)).toBe(`<p>one${IC}</p>`);
	});
});

test('R2-6 Shift+Enter at the end of an item before its nested list keeps the line break', async ({ page, browserName }) => {
	test.skip(browserName === 'webkit', "Playwright's WebKit sends insertParagraph for Shift+Enter");
	await load(page, '<ul><li>ab|<ul><li>n</li></ul></li></ul>');
	await keys(page, 'Shift+Enter', 'X');
	expect(await colHtml(page)).toBe('<ul><li>ab<br>X<ul><li>n</li></ul></li></ul>');
});

test.describe('R2-7 text from an input method lands where typing would', () => {
	test('over a selected divider: it replaces the divider', async ({ page, browserName }) => {
		await load(page, '<p>ab</p><hr><p>|cd</p>');
		await keys(page, 'Backspace');
		await ime(page, browserName, '日本');
		expect(await colHtml(page)).toBe('<p>ab</p><p>日本</p><p>cd</p>');
	});
	test('before a space at the start of a line: the space stays', async ({ page, browserName }) => {
		await load(page, '<p>ab| cd</p>');
		await keys(page, 'Enter');
		await ime(page, browserName, '日本');
		expect(await colHtml(page)).toBe('<p>ab</p><p>日本 cd</p>');
	});
	test('right after an icon: after the icon', async ({ page, browserName }) => {
		await load(page, `<p>a${IC}|b</p>`);
		await ime(page, browserName, '日本');
		expect(await colHtml(page)).toBe(`<p>a${IC}日本b</p>`);
	});
	test('over a selected image: the spaces either side stay', async ({ page, browserName }) => {
		await load(page, '<p>ab <img src="../demo/test-image.png" alt="A"> cd</p>');
		await page.frameLocator('iframe.bf-canvas').locator('img').click();
		await settle(page, 150);
		await ime(page, browserName, '日本');
		expect(await colHtml(page)).toBe('<p>ab 日本 cd</p>');
	});
});

test.describe('R2-15 inserted text with white space', () => {
	test('a newline is a space in a paragraph', async ({ page }) => {
		await load(page, '<p>ab|</p>');
		await page.keyboard.insertText('x\ny');
		await settle(page, 100);
		expect(await colHtml(page)).toBe('<p>abx y</p>');
	});
	test('a trailing space then a letter saves an ordinary space', async ({ page }) => {
		await load(page, '<p>ab|</p>');
		await page.keyboard.insertText('x ');
		await settle(page, 60);
		await keys(page, 'y');
		expect(await colHtml(page)).toBe('<p>abx y</p>');
	});
});

test('R2-8 Enter in an item that holds only a nested list makes an empty item before it', async ({ page }) => {
	await load(page, '<ul><li>z</li><li>|<ul><li>n</li></ul></li></ul>');
	await keys(page, 'Enter', 'X');
	expect(await colHtml(page)).toBe('<ul><li>z</li><li>X</li><li><ul><li>n</li></ul></li></ul>');
});

test.describe('R2-11 Up and Down in tables', () => {
	test('ArrowUp from the first row of a captioned table goes into the caption', async ({ page }) => {
		await load(page, T('<tr><td>a|</td><td>b</td></tr>', '<caption>caption</caption>'));
		await keys(page, 'ArrowUp', 'X');
		expect(await colHtml(page)).toMatch(/<caption>[a-z]*X[a-z]*<\/caption>/);
	});
	test('ArrowDown from the caption goes into the first row', async ({ page }) => {
		await load(page, T('<tr><td>a</td><td>b</td></tr>', '<caption>ca|p</caption>'));
		await keys(page, 'ArrowDown', 'X');
		expect(await colHtml(page)).toContain('<caption>cap</caption>');
		expect(await colHtml(page)).toMatch(/<td>[ab]?X[ab]?<\/td>/);
	});
	test('ArrowUp from the start of the paragraph after a table goes to the last row, under the caret', async ({ page }) => {
		await load(page, `${T('<tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>')}<p>|z</p>`);
		await keys(page, 'ArrowUp', 'X');
		expect(await colHtml(page)).toContain('<td>Xc</td>');
	});
	test('ArrowDown from a cell spanning the last two rows leaves the table', async ({ page }) => {
		await load(page, `${T('<tr><td rowspan="2">a|</td><td>b</td></tr><tr><td>d</td></tr>')}<p>z</p>`);
		await keys(page, 'ArrowDown', 'X');
		expect(await colHtml(page)).toContain('<p>Xz</p>');
	});
});

test.describe('R2-12/13 dividers side by side, and Shift+Arrow over one', () => {
	test('ArrowRight goes from one divider straight to the next', async ({ page }) => {
		await load(page, '<p>a|</p><hr><hr><p>b</p>');
		await keys(page, 'ArrowRight', 'ArrowRight');
		expect(await liveMarked(page)).toBe('<p>a</p><hr>[<hr class="bf-selected">]<p>b</p>');
		await keys(page, 'ArrowRight', 'X');
		expect(await colHtml(page)).toBe('<p>a</p><hr><hr><p>Xb</p>');
	});
	test('Shift+ArrowRight twice takes in the divider, then reaches the text after it', async ({ page }) => {
		await load(page, '<p>ab|</p><hr><p>cd</p>');
		await keys(page, 'Shift+ArrowRight', 'Shift+ArrowRight', 'X');
		expect(await colHtml(page)).toBe('<p>abXcd</p>');
	});
});

test('R2-14 joining into a paragraph that ends in a blank line puts the text on that line', async ({ page }) => {
	await load(page, '<p>ab<br><br></p><p>|cd</p>');
	await keys(page, 'Backspace');
	expect(await colHtml(page)).toBe('<p>ab<br>cd</p>');
});
