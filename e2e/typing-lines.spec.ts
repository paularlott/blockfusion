import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

/**
 * Typing lines: where a caret has no block to type in (beside a table, rule
 * or embed), the editor gives it a line, but a click, an arrow key or focus
 * never changes the content: a line is only saved once it is typed in.
 */

const T = (t: string) => `<table class="table"><tbody><tr><td>${t}</td></tr></tbody></table>`;
const EMBED = '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Video" style="border: 0"></iframe></div>';

/** The saved columns, joined by | and without the iframe's attributes. */
const saved = async (page: Page) =>
	(await compact(page)).replace(/<div class="row"><div class="col-md-\d+">|<\/div><\/div>/g, '|').replace(/<iframe[^>]*><\/iframe>/g, '<iframe/>').replace(/^\||\|$/g, '');

/** Type in a paragraph by its text (a click, then End). */
async function typeIn(canvas: FrameLocator, page: Page, text: string, keys: string) {
	await canvas.locator('p', { hasText: text }).click();
	await page.keyboard.press('End');
	await page.keyboard.type(keys);
}

test('clicking a divider between tables does not move it, and typing over it makes a paragraph', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>a</p>${T('x')}<hr>${T('y')}<p>b</p>`));
	const before = (await canvas.locator('hr').boundingBox())!;
	await canvas.locator('hr').click();
	await expect(canvas.locator('hr.bf-selected')).toHaveCount(1);
	const after = (await canvas.locator('hr').boundingBox())!;
	expect(Math.abs(after.y - before.y)).toBeLessThan(1);
	await expect(canvas.locator('[data-bf-content] > p')).toHaveCount(2);
	await page.keyboard.type('Z');
	await expect.poll(() => saved(page)).toBe(`<p>a</p>${T('x')}<p>Z</p>${T('y')}<p>b</p>`);
	// One undo step brings the divider back
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => saved(page)).toBe(`<p>a</p>${T('x')}<hr>${T('y')}<p>b</p>`);
});

test('typing over a divider between paragraphs replaces it with a paragraph', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW('<p>a</p><hr><p>b</p>'));
	await canvas.locator('hr').click();
	await expect(canvas.locator('hr.bf-selected')).toHaveCount(1);
	await page.keyboard.type('Zz');
	await expect.poll(() => saved(page)).toBe('<p>a</p><p>Zz</p><p>b</p>');
});

test('Enter on a selected divider goes on to the text after it; a paste over it replaces it', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW('<p>a</p><hr><p>b</p>'));
	await canvas.locator('hr').click();
	await page.keyboard.press('Enter');
	await page.keyboard.type('!');
	await expect.poll(() => saved(page)).toBe('<p>a</p><hr><p>!b</p>');
	await canvas.locator('hr').click();
	await expect(canvas.locator('hr.bf-selected')).toHaveCount(1);
	await canvas.locator('[data-bf-content]').evaluate((el) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? 'Pasted' : ''), types: ['text/plain'], files: [] } });
		el.dispatchEvent(e);
	});
	await expect.poll(() => saved(page)).toBe('<p>a</p><p>Pasted</p><p>!b</p>');
});

test('typing on a selected embed goes into a line after it, never loose in the column', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW(`${T('x')}${EMBED}${T('y')}`));
	await canvas.locator('[data-bf-embed]').click();
	await page.keyboard.type('Q');
	await expect.poll(() => saved(page)).toBe(`${T('x')}${EMBED.replace(/<iframe[^>]*><\/iframe>/, '<iframe/>')}<p>Q</p>${T('y')}`);
});

test('arrow keys past a leading divider or embed and back change nothing', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	for (const first of ['<hr>', EMBED]) {
		const canvas = await setup(page, {}, ROW(`${first}<p>xyz</p>`));
		await canvas.locator('p').click();
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		await typeIn(canvas, page, 'xyz', '!');
		await expect.poll(() => saved(page), first).toBe(`${first}<p>xyz!</p>`.replace(/<iframe[^>]*><\/iframe>/, '<iframe/>'));
	}
});

test('arrow keys between a table and a divider change nothing; typing there makes a paragraph', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	const canvas = await setup(page, {}, ROW(`${T('a')}<hr>${T('b')}<p>end</p>`));
	await canvas.locator('td', { hasText: 'b' }).click();
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	await typeIn(canvas, page, 'end', '!');
	await expect.poll(() => saved(page)).toBe(`${T('a')}<hr>${T('b')}<p>end!</p>`);
});

test('a line made after a final table is saved only once typed in', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>Intro</p>${T('one')}`));
	await canvas.locator('td').click();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	// The line is there to type on, but not saved: typing elsewhere saves without it
	await expect(canvas.locator('[data-bf-content] > p')).toHaveCount(2);
	await typeIn(canvas, page, 'Intro', '!');
	await expect.poll(() => saved(page)).toBe(`<p>Intro!</p>${T('one')}`);
	await canvas.locator('[data-bf-content] > p').last().click();
	await page.keyboard.type('After');
	await expect.poll(() => saved(page)).toBe(`<p>Intro!</p>${T('one')}<p>After</p>`);
	expect(await compact(page)).not.toContain('data-bf');
});

test('focusing a column that starts with an embed or divider puts the caret in its text, adding nothing', async ({ page }) => {
	for (const first of ['<hr>', EMBED]) {
		await setup(page, {}, ROW(`${first}<h2>Title</h2><p>text</p>`));
		const colId = await page.evaluate(() => (window as any).ed.getDoc().rows[0].cols[0].id);
		await page.evaluate((id) => (window as any).ed.canvas.focusCol(id, true), colId);
		await page.keyboard.type('!');
		await expect.poll(() => saved(page), first).toBe(`${first}<h2>!Title</h2><p>text</p>`.replace(/<iframe[^>]*><\/iframe>/, '<iframe/>'));
	}
});

test('Outline, then Escape, in a column starting with an embed adds nothing', async ({ page, isMobile }) => {
	test.skip(isMobile, 'The outline button is in More on a phone');
	const canvas = await setup(page, {}, ROW(`${EMBED}<h2>Title</h2><p>text</p>`));
	await page.evaluate(() => (window as any).ed.exec('outline'));
	await page.locator('.bf-outline-item').first().focus();
	await page.keyboard.press('Escape');
	await typeIn(canvas, page, 'text', '!');
	await expect.poll(() => saved(page)).toBe(`${EMBED}<h2>Title</h2><p>text!</p>`.replace(/<iframe[^>]*><\/iframe>/, '<iframe/>'));
});

test('typing with the caret between two tables makes a paragraph there', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW(`${T('a')}${T('b')}`));
	await canvas.locator('[data-bf-content]').evaluate((el) => {
		const d = el.ownerDocument;
		const r = d.createRange();
		r.setStartAfter(el.querySelector('table')!);
		(el as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	});
	await expect(canvas.locator('[data-bf-content] > p')).toHaveCount(0);
	await page.keyboard.type('M');
	await expect.poll(() => saved(page)).toBe(`${T('a')}<p>M</p>${T('b')}`);
});
