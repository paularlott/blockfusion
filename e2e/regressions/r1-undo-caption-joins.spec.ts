/**
 * Round 1 (fixed in 8599dae): the caret after undo beside a table, divider
 * or embed; Enter in a caption; computed-style spans left by joins; word
 * counts across caption and header cells.
 */
import { colHtml, load, settle } from '../editing';
import { YT, YT_SAVED, expect, test } from './fixture';

const TABLE_H = '<table class="table"><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td>one</td></tr></tbody></table>';

for (const [name, fixture, want] of [
	['a trailing table', `<p>Intro</p>${TABLE_H.replace('one', 'one|')}`, `<p>Intro</p>${TABLE_H.replace('one', 'oneZ')}`],
	['a trailing divider', '<p>Intro|</p><hr>', '<p>IntroZ</p><hr>'],
	['a trailing embed', `<p>Intro|</p>${YT}`, `<p>IntroZ</p>${YT_SAVED}`],
] as const) {
	test(`R1-1 type, undo, type again beside ${name}: the text goes back where it was`, async ({ page }) => {
		await load(page, fixture);
		await page.keyboard.type('X');
		await settle(page);
		await page.keyboard.press('ControlOrMeta+z');
		await settle(page);
		await page.keyboard.type('Z');
		await settle(page);
		expect(await colHtml(page)).toBe(want);
	});
}

test('R1-2 Enter in a table caption is a line break, not a second caption', async ({ page }) => {
	await load(page, '<table class="table"><caption>Cap|</caption><tbody><tr><td>a</td></tr></tbody></table><p>after</p>');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Second');
	await settle(page);
	expect(await colHtml(page)).toBe('<table class="table"><caption>Cap<br>Second</caption><tbody><tr><td>a</td></tr></tbody></table><p>after</p>');
});

for (const [name, fixture, want] of [
	['heading into paragraph', '<h2>H[eading</h2><p>pa]ra</p>', '<h2>Hra</h2>'],
	['list item into paragraph', '<ul><li>i[tem</li></ul><p>pa]ra</p>', '<ul><li>ira</li></ul>'],
	['quote into paragraph', '<blockquote><p>q[q</p></blockquote><p>pa]ra</p>', '<blockquote><p>qra</p></blockquote>'],
	['paragraph into heading', '<p>a[b</p><h2>He]ad</h2>', '<p>aad</p>'],
	['coloured paragraph into heading', '<h2>He[ad</h2><p><span style="color: rgb(200, 0, 0);">r]ed</span> tail</p>', '<h2>He<span style="color: rgb(200, 0, 0);">ed</span> tail</h2>'],
] as const) {
	test(`R1-3 delete across blocks (${name}) leaves no computed-style span`, async ({ page, browserName }) => {
		// Firefox's join moves the rest of the line into the author's span (" tail" turns red)
		test.fail(name.startsWith('coloured') && browserName === 'firefox', 'R1-3 (Firefox): joined text taken into a styled span');
		await load(page, fixture);
		await page.keyboard.press('Backspace');
		await settle(page, 150);
		expect(await colHtml(page)).toBe(want);
	});
}

test('R1-4 word count counts caption and header cells as separate words', async ({ page }) => {
	await load(page, '<table class="table"><caption>Cap</caption><thead><tr><th scope="col">Alpha</th><th scope="col">Beta</th></tr></thead><tbody><tr><td>one</td><td>two</td></tr></tbody></table>');
	expect(await page.evaluate(() => (window as any).ed.wordCount().words)).toBe(5);
});
