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

test('typing on a selected embed replaces it with a paragraph, never loose in the column, one undo step', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Typing needs a keyboard');
	const canvas = await setup(page, {}, ROW(`${T('x')}${EMBED}${T('y')}`));
	await canvas.locator('[data-bf-embed]').click();
	await page.keyboard.type('Q');
	// An atom selected as a node is replaced by what is typed, like a divider (plan 2.9)
	await expect.poll(() => saved(page)).toBe(`${T('x')}<p>Q</p>${T('y')}`);
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => saved(page)).toBe(`${T('x')}${EMBED.replace(/<iframe[^>]*><\/iframe>/, '<iframe/>')}${T('y')}`);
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

/** Paste through a paste event, the data attached as the browser presents it (Firefox ignores a constructed DataTransfer). */
async function paste(page: Page, data: Record<string, string>) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el, d) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		el.dispatchEvent(e);
	}, data);
}

/** Put the caret in the column before (or after) its child at `index`. */
async function caretBetween(page: Page, index: number) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el, i) => {
		const d = el.ownerDocument;
		const r = d.createRange();
		r.setStart(el, Array.prototype.indexOf.call(el.childNodes, el.children[i]));
		(el as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	}, index);
}

test('a paste with the caret before a table that starts the column goes in a paragraph before it', async ({ page }) => {
	await setup(page, {}, ROW(`${T('a')}${T('b')}<p>end</p>`));
	await caretBetween(page, 0);
	await paste(page, { 'text/plain': 'Pasted line', 'text/html': '<p>Pasted <b>line</b></p>' });
	await expect.poll(() => saved(page)).toBe(`<p>Pasted <strong>line</strong></p>${T('a')}${T('b')}<p>end</p>`);
});

test('a paste between two tables goes in a paragraph between them', async ({ page }) => {
	await setup(page, {}, ROW(`${T('a')}${T('b')}`));
	await caretBetween(page, 1);
	await paste(page, { 'text/plain': 'Middle' });
	await expect.poll(() => saved(page)).toBe(`${T('a')}<p>Middle</p>${T('b')}`);
});

test('a typing line typed in and emptied again is not saved', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>x</p>${T('a')}`));
	await canvas.locator('td').click();
	await page.keyboard.press('End');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.type('ab');
	await expect.poll(() => saved(page)).toBe(`<p>x</p>${T('a')}<p>ab</p>`);
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Backspace');
	await expect.poll(() => saved(page)).toBe(`<p>x</p>${T('a')}`);
});

for (const [name, end] of [
	['an embed', EMBED],
	['a divider', '<hr>'],
	['a table', T('a')],
	['a divider and an embed', `<hr>${EMBED}`],
] as const) {
	test(`ArrowDown from the last line goes past ${name} that ends the column`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Arrow keys need a keyboard');
		const canvas = await setup(page, {}, ROW(`<p>First line</p>${end}`));
		await canvas.locator('p').first().click();
		await page.keyboard.press('ArrowDown');
		// A table takes the caret into its cell first
		if (name === 'a table') await page.keyboard.press('ArrowDown');
		await page.keyboard.type('Z');
		await expect.poll(() => saved(page)).toBe(`<p>First line</p>${end}<p>Z</p>`.replace(/<iframe[^>]*><\/iframe>/g, '<iframe/>'));
	});
}

test('ArrowDown past an embed goes on to the text after it, never into the embed', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	const canvas = await setup(page, {}, ROW(`<p>First line</p>${EMBED}<p>tail</p>`));
	await canvas.locator('p').first().click();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.type('Z');
	await expect.poll(() => saved(page)).toMatch(/<p>First line<\/p><div class="ratio ratio-16x9"><iframe\/><\/div><p>(Ztail|tailZ)<\/p>$/);
});

test('a copy holding an embed or a typing line puts the content as saved on the clipboard', async ({ page }) => {
	await setup(page, {}, ROW(`<p>Intro</p>${EMBED}<p>End</p>`));
	const copied = await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el) => {
		el.append(el.ownerDocument.createElement('p'));
		el.lastElementChild!.setAttribute('data-bf-typing', '');
		el.lastElementChild!.setAttribute('data-bf-ui', 'data-bf-typing');
		el.lastElementChild!.innerHTML = '<br>';
		const d = el.ownerDocument;
		const r = d.createRange();
		r.selectNodeContents(el);
		(el as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
		const store: Record<string, string> = {};
		const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { setData: (t: string, v: string) => (store[t] = v), getData: (t: string) => store[t] ?? '' } });
		el.dispatchEvent(e);
		return { prevented: e.defaultPrevented, html: store['text/html'] ?? '' };
	});
	expect(copied.prevented).toBe(true);
	expect(copied.html).toContain('<p>Intro</p>');
	expect(copied.html).toContain('<iframe');
	expect(copied.html).not.toMatch(/data-bf|contenteditable|role="img"|aria-label|<p><br><\/p>/);
});
