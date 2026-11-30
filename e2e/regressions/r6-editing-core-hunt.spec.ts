/**
 * Round 6: editing bugs found by the hunt after the editing-core rewrite
 * (BUG-n). Expected HTML is the column as saved, the same in every browser.
 */
import type { Page } from '@playwright/test';
import { colHtml, liveMarked, load, settle } from '../editing';
import { expect, test } from './fixture';

const keys = async (page: Page, ...ks: string[]) => {
	for (const k of ks) {
		if (k.length === 1) await page.keyboard.type(k);
		else await page.keyboard.press(k);
		await settle(page, 30);
	}
	await settle(page, 80);
};

test.describe('BUG-1 a join keeps the joined text out of the first block\'s last mark, link or span', () => {
	for (const [n, h, k, exp] of [
		['Backspace, strong', '<p><strong>ab</strong></p><p>|cd</p>', 'Backspace', '<p><strong>ab</strong>cd</p>'],
		['Delete, strong', '<p><strong>ab|</strong></p><p>cd</p>', 'Delete', '<p><strong>ab</strong>cd</p>'],
		['Backspace, link', '<p><a href="#x">ab</a></p><p>|cd</p>', 'Backspace', '<p><a href="#x">ab</a>cd</p>'],
		['Delete, link', '<p><a href="#x">ab|</a></p><p>cd</p>', 'Delete', '<p><a href="#x">ab</a>cd</p>'],
		['Backspace, colour span', '<p><span style="color: red;">ab</span></p><p>|cd</p>', 'Backspace', '<p><span style="color: red;">ab</span>cd</p>'],
		['Backspace, list items', '<ul><li><strong>ab</strong></li><li>|cd</li></ul>', 'Backspace', '<ul><li><strong>ab</strong>cd</li></ul>'],
	] as const)
		test(n, async ({ page }) => {
			await load(page, h);
			await keys(page, k);
			expect(await colHtml(page)).toBe(exp);
			expect(await liveMarked(page)).toMatch(/ab\|<\/(strong|a|span)>cd/);
		});
	test('Enter then Backspace at the end of bold', async ({ page }) => {
		await load(page, '<p><strong>ab|</strong>cd</p>');
		await keys(page, 'Enter', 'Backspace');
		expect(await colHtml(page)).toBe('<p><strong>ab</strong>cd</p>');
	});
});

test.describe('BUG-3 Backspace and Delete take an icon (an empty element with a class) as one unit', () => {
	for (const [n, h, k, exp] of [
		['Backspace after an icon before a space', '<p>xy<i class="fa fa-x"></i>| a</p>', 'Backspace', '<p>xy a</p>'],
		['Backspace after an icon after a space', '<p>xy <i class="fa fa-x"></i>|a</p>', 'Backspace', '<p>xy a</p>'],
		['Delete before an icon', '<p>xy|<i class="fa fa-x"></i> a</p>', 'Delete', '<p>xy a</p>'],
		['Backspace after a span icon', '<p>xy<span class="ic"></span>|ab</p>', 'Backspace', '<p>xyab</p>'],
	] as const)
		test(n, async ({ page }) => {
			await load(page, h);
			await keys(page, k);
			expect(await colHtml(page)).toBe(exp);
		});
});

test.describe('BUG-4/5 a divider is selected before it is deleted', () => {
	test('Backspace in an empty paragraph after a divider selects the divider and keeps the paragraph; a second press deletes the divider (R2-10)', async ({ page }) => {
		await load(page, '<p>ab</p><hr><p>|<br></p><p>z</p>');
		await keys(page, 'Backspace');
		expect(await colHtml(page)).toBe('<p>ab</p><hr><p><br></p><p>z</p>');
		expect(await liveMarked(page)).toBe('<p>ab</p>[<hr class="bf-selected">]<p><br></p><p>z</p>');
		await keys(page, 'Backspace', 'X');
		expect(await colHtml(page)).toBe('<p>ab</p><p>X</p><p>z</p>');
	});
	test('Backspace after a divider selects it, a second press deletes it', async ({ page }) => {
		await load(page, '<p>ab</p><hr><p>|cd</p>');
		await keys(page, 'Backspace');
		expect(await colHtml(page)).toBe('<p>ab</p><hr><p>cd</p>');
		await keys(page, 'Backspace');
		expect(await colHtml(page)).toBe('<p>ab</p><p>cd</p>');
	});
	test('Delete before a divider selects it, a second press deletes it', async ({ page }) => {
		await load(page, '<p>ab|</p><hr><p>cd</p>');
		await keys(page, 'Delete');
		expect(await colHtml(page)).toBe('<p>ab</p><hr><p>cd</p>');
		await keys(page, 'Delete');
		expect(await colHtml(page)).toBe('<p>ab</p><p>cd</p>');
	});
});

test.describe('BUG-6 the arrow keys pass a divider in two steps', () => {
	test('ArrowRight selects it, then goes past it', async ({ page }) => {
		await load(page, '<p>ab|</p><hr><p>cd</p>');
		await keys(page, 'ArrowRight');
		expect(await liveMarked(page)).toBe('<p>ab</p>[<hr class="bf-selected">]<p>cd</p>');
		await keys(page, 'ArrowRight', 'X');
		expect(await colHtml(page)).toBe('<p>ab</p><hr><p>Xcd</p>');
	});
	test('ArrowLeft selects it, then goes past it', async ({ page }) => {
		await load(page, '<p>ab</p><hr><p>|cd</p>');
		await keys(page, 'ArrowLeft', 'ArrowLeft', 'X');
		expect(await colHtml(page)).toBe('<p>abX</p><hr><p>cd</p>');
	});
	test('ArrowRight past a divider that ends the column gives a line to type in', async ({ page }) => {
		await load(page, '<p>ab|</p><hr>');
		await keys(page, 'ArrowRight', 'ArrowRight', 'X');
		expect(await colHtml(page)).toBe('<p>ab</p><hr><p>X</p>');
	});
});

test('BUG-7 Enter at the end of an item holding a nested list starts a new item before the list', async ({ page }) => {
	await load(page, '<ul><li>ab|<ul><li>n</li></ul></li></ul>');
	await keys(page, 'Enter', 'X');
	expect(await colHtml(page)).toBe('<ul><li>ab</li><li>X<ul><li>n</li></ul></li></ul>');
});

test.describe('BUG-8 typing before a space at the start of a line keeps the space', () => {
	for (const [n, h, ks, exp] of [
		['at the start of a paragraph', '<p>| ab</p>', ['X'], '<p>X ab</p>'],
		['after Enter before a space', '<p>ab| cd</p>', ['Enter', 'X'], '<p>ab</p><p>X cd</p>'],
		['after Enter at the end of a link', '<p><a href="#x">link|</a> after</p>', ['Enter', 'X'], '<p><a href="#x">link</a></p><p>X after</p>'],
	] as const)
		test(n, async ({ page }) => {
			await load(page, h);
			await keys(page, ...ks);
			expect(await colHtml(page)).toBe(exp);
		});
});

test('BUG-12 Enter at the end of pre, then typing, saves no trailing newline', async ({ page }) => {
	await load(page, '<pre>ab|</pre>');
	await keys(page, 'Enter', 'X');
	expect(await colHtml(page)).toBe('<pre>ab\nX</pre>');
});

test.describe('BUG-13 Tab and Shift+Tab in lists', () => {
	test('Shift+Tab on a top-level item takes it out of the list', async ({ page }) => {
		await load(page, '<ul><li>a</li><li>|b</li></ul>');
		await keys(page, 'Shift+Tab');
		expect(await colHtml(page)).toBe('<ul><li>a</li></ul><p>b</p>');
	});
	test('Tab in the first item keeps focus in the text and the next key is typed there', async ({ page }) => {
		await load(page, '<ul><li>|a</li><li>b</li></ul>');
		await keys(page, 'Tab', 'X');
		expect(await colHtml(page)).toBe('<ul><li>Xa</li><li>b</li></ul>');
	});
});

test('BUG-14 Backspace at the start of a quote of bare text lifts it out', async ({ page }) => {
	await load(page, '<blockquote>|a</blockquote>');
	await keys(page, 'Backspace');
	expect(await colHtml(page)).toBe('<p>a</p>');
});

test('BUG-15 Enter on a selected inline image moves the caret after it and changes nothing', async ({ page }) => {
	await load(page, '<p>ab <img src="../demo/test-image.png" alt="A test"> cd</p>');
	await page.frameLocator('iframe.bf-canvas').locator('img').click();
	await settle(page, 200);
	await keys(page, 'Enter');
	expect(await colHtml(page)).toBe('<p>ab <img src="../demo/test-image.png" alt="A test"> cd</p>');
});

test('BUG-18 typing in an author\'s empty paragraph types into it', async ({ page }) => {
	await load(page, '<p>|</p>');
	await keys(page, 'h', 'i');
	expect(await colHtml(page)).toBe('<p>hi</p>');
});

test.describe('BUG-19 ArrowDown and ArrowUp in a table go by column', () => {
	const T = (a: string, b: string, c: string, d: string) => `<table class="table"><tbody><tr><td>${a}</td><td>${b}</td></tr><tr><td>${c}</td><td>${d}</td></tr></tbody></table>`;
	test('ArrowDown goes to the cell below', async ({ page }) => {
		await load(page, T('a|', 'b', 'c', 'd'));
		await keys(page, 'ArrowDown', 'X');
		expect(await colHtml(page)).toBe(T('a', 'b', 'cX', 'd'));
	});
	test('ArrowUp goes to the cell above', async ({ page }) => {
		await load(page, T('a', 'b', 'c', 'd|'));
		await keys(page, 'ArrowUp', 'X');
		expect(await colHtml(page)).toBe(T('a', 'bX', 'c', 'd'));
	});
	test('ArrowDown from the last row and ArrowUp from the first leave the table', async ({ page }) => {
		await load(page, `<p>before</p>${T('a', 'b', 'c', 'd|')}<p>after</p>`);
		await keys(page, 'ArrowDown', 'X');
		expect(await colHtml(page)).toBe(`<p>before</p>${T('a', 'b', 'c', 'd')}<p>Xafter</p>`);
		await load(page, `<p>before</p>${T('a', 'b|', 'c', 'd')}<p>after</p>`);
		await keys(page, 'ArrowUp', 'Y');
		expect(await colHtml(page)).toBe(`<p>beforeY</p>${T('a', 'b', 'c', 'd')}<p>after</p>`);
	});
	test('a cell of two lines: ArrowDown on the first line stays in the cell', async ({ page }) => {
		await load(page, T('a|<br>b', 'x', 'c', 'd'));
		await keys(page, 'ArrowDown', 'X');
		expect(await colHtml(page)).toBe(T('a<br>bX', 'x', 'c', 'd'));
	});
});
