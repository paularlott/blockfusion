/**
 * Round 7, the clipboard's round trip: for any selection, copy and then
 * paste over the same selection changes nothing (R2-1 to R2-4, after the
 * editor began writing its own copies). And a cut pasted straight back
 * gives the original too.
 */
import type { Page } from '@playwright/test';
import { colHtml, load, paste, settle } from '../editing';
import { YT, YT_SAVED, expect, test } from './fixture';

const M = 'ControlOrMeta';
const T = (rows: string) => `<table class="table"><tbody>${rows}</tbody></table>`;

const FIXTURES: Array<[string, string]> = [
	// Lists
	['whole items', '<ul><li>[a</li><li>b]</li></ul><p>z</p>'],
	['parts of two items', '<ul><li>a[b</li><li>c]d</li></ul>'],
	['numbered list from 3', '<ol start="3"><li>a[b</li><li>c]d</li></ol>'],
	['an item into its nested list', '<ul><li>a[b<ul><li>c]d</li></ul></li></ul>'],
	['paragraph into a list', '<p>a[b</p><ul><li>c]d</li></ul>'],
	['list into a paragraph', '<ul><li>a[b</li></ul><p>c]d</p>'],
	['items holding paragraphs', '<ul><li><p>a[b</p></li><li><p>c]d</p></li></ul>'],
	// Tables
	['two whole cells', T('<tr><td>[a</td><td>b]</td></tr><tr><td>c</td><td>d</td></tr>')],
	['parts of two cells', T('<tr><td>a[b</td><td>c]d</td></tr>')],
	['across two rows', T('<tr><td>a[b</td><td>c</td></tr><tr><td>d]e</td><td>f</td></tr>')],
	['header cells', `<table class="table"><thead><tr><th scope="col">a[b</th><th scope="col">c]d</th></tr></thead><tbody><tr><td>e</td><td>f</td></tr></tbody></table>`],
	['paragraph into a table', `<p>a[b</p>${T('<tr><td>c]d</td><td>e</td></tr>')}`],
	['table into a paragraph', `${T('<tr><td>a</td><td>b[c</td></tr>')}<p>d]e</p>`],
	['text in one cell', T('<tr><td>a[bc]d</td></tr>')],
	// Headings and paragraphs
	['bold paragraph into a heading', '<p><strong>a[b</strong></p><h3><strong>c]d</strong></h3>'],
	['heading into a paragraph', '<h2>a[b</h2><p>c]d</p>'],
	['inside a heading', '<h2>a[bc]d</h2>'],
	['whole paragraphs', '<p>[ab</p><p>cd]</p>'],
	['quote', '<blockquote><p>a[b</p><p>c]d</p></blockquote>'],
	// Marks, links, spans
	['out of bold', '<p>a<strong>b[c</strong>d]e</p>'],
	['into italic', '<p>a[b<em>c]d</em>e</p>'],
	['bold into italic', '<p><strong>x[y</strong><em>z]w</em></p>'],
	['end of a link', '<p><a href="#l">li[nk]</a> y</p>'],
	['into a link', '<p>x[ <a href="#l">li]nk</a></p>'],
	['inside a link', '<p><a href="#l">l[in]k</a></p>'],
	['out of a styled span', '<p>x<span style="color: red;">r[e</span>d]</p>'],
	['a classed span', '<p>[x<span class="badge">b</span>]y</p>'],
	['styled span into a paragraph', '<p><span style="color: red;">a[b</span></p><p>c]d</p>'],
	// Embeds, images, dividers: moved by cut and paste, never lost
	['an embed between paragraphs', `<p>a[b</p>${YT}<p>c]d</p>`],
	['an image', '<p>a[b <img src="../demo/test-image.png" alt="A test"> c]d</p>'],
	['a divider', '<p>a[b</p><hr><p>c]d</p>'],
];

/**
 * Cut and pasted back where cells copied up to a cell would have to fill the
 * table after the caret: a paste at a caret never fills a table it wasn't
 * copied over (it may be any table), so the cells come back as a table of
 * their own before it. Nothing is lost.
 */
const CUT_ASIDE: Record<string, string> = {
	'paragraph into a table': `<p>ab</p>${T('<tr><td>c</td></tr>')}${T('<tr><td>d</td><td>e</td></tr>')}`,
};

const run = async (page: Page, html: string, keys: string[]) => {
	await load(page, html);
	for (const k of keys) {
		await page.keyboard.press(k);
		await settle(page, 60);
	}
	await settle(page, 100);
	return colHtml(page);
};

for (const [name, html] of FIXTURES) {
	const want = html.replace(/[[\]]/g, '').replace(YT, YT_SAVED);
	test(`copy then paste over the selection changes nothing: ${name}`, async ({ page }) => {
		expect(await run(page, html, [`${M}+c`, `${M}+v`])).toBe(want);
	});
	test(`cut then paste gives it back: ${name}`, async ({ page }) => {
		expect(await run(page, html, [`${M}+x`, `${M}+v`])).toBe(CUT_ASIDE[name] ?? want);
	});
}

test('a selected embed cut and pasted back is the same embed', async ({ page }) => {
	await load(page, `<p>ab</p>${YT}<p>cd</p>`);
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-embed]').click();
	await settle(page, 200);
	for (const k of [`${M}+x`, `${M}+v`]) {
		await page.keyboard.press(k);
		await settle(page, 100);
	}
	expect(await colHtml(page)).toBe(`<p>ab</p>${YT_SAVED}<p>cd</p>`);
});

test('cells copied up to a cell, pasted at a caret before another table: a table of their own, the other table untouched', async ({ page }) => {
	const other = T('<tr><td>x</td><td>y</td></tr>');
	await load(page, `<p>a[b</p>${T('<tr><td>c]d</td><td>e</td></tr>')}<p>z</p>${other}`);
	await page.keyboard.press(`${M}+c`);
	await settle(page);
	await page.evaluate(() => {
		const d = (window as any).ed.canvas.doc as Document;
		const z = Array.from(d.querySelectorAll('[data-bf-content] p')).find((p) => p.textContent === 'z')!;
		d.getSelection()!.collapse(z.firstChild!, 1);
	});
	await page.keyboard.press(`${M}+v`);
	await settle(page, 150);
	expect(await colHtml(page)).toBe(`<p>ab</p>${T('<tr><td>cd</td><td>e</td></tr>')}<p>zb</p>${T('<tr><td>c</td></tr>')}${other}`);
});

test('R2-16 a list pasted into an item of paragraphs adds items to its list', async ({ page }) => {
	await load(page, '<ul><li><p>ab|</p></li></ul>');
	await paste(page, { 'text/html': '<ul><li>X</li><li>Y</li></ul>' });
	expect(await colHtml(page)).toBe('<ul><li><p>abX</p></li><li>Y</li></ul>');
});
