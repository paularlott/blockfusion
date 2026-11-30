import { expect, test } from '@playwright/test';
import { ROW, compact, doc, output, setup } from './helpers';

test.describe('typing and formatting', () => {
	test('types into a column and saves it to the textarea', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Hello</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type(' world');
		await expect.poll(() => compact(page)).toContain('<p>Hello world</p>');
		// The form field follows
		await expect.poll(() => page.locator('#content').inputValue()).toContain('Hello world');
	});

	test('bold by shortcut, then undo and redo', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Make this bold</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		// Select the last word (double-click selects differently in each browser)
		await canvas.locator('[data-bf-content] p').first().evaluate((p) => {
			const t = p.firstChild!;
			const r = p.ownerDocument.createRange();
			r.setStart(t, 10);
			r.setEnd(t, 14);
			const sel = p.ownerDocument.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(r);
		});
		await expect.poll(() => canvas.locator('body').evaluate((b) => b.ownerDocument.getSelection()?.toString())).toBe('bold');
		await page.keyboard.press('ControlOrMeta+b');
		await expect.poll(() => compact(page)).toMatch(/<strong>\w+<\/strong>/);
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => compact(page)).not.toContain('<strong>');
		await page.keyboard.press('ControlOrMeta+Shift+z');
		await expect.poll(() => compact(page)).toContain('<strong>');
	});

	test('Enter starts a new paragraph, saved one block a line', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>First</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('Second');
		await expect.poll(() => output(page)).toMatch(/<p>First<\/p>\s*\n\s*<p>Second<\/p>/);
	});

	test('the bulleted list button makes a list', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>An item</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.locator('.bf-toolbar [data-id="ul"]').click();
		// Safari's list command wraps the text in a span copying the page's
		// styles: it must not reach the saved HTML
		await expect.poll(() => compact(page)).toContain('<ul><li>An item</li></ul>');
	});

	test('a list keeps a colour the author set', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Plain <span style="color: rgb(185, 28, 28);">red</span></p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.locator('.bf-toolbar [data-id="ul"]').click();
		await expect.poll(() => compact(page)).toContain('<ul><li>Plain <span style="color: rgb(185, 28, 28);">red</span></li></ul>');
	});
});

test.describe('empty page', () => {
	test('typing starts a one-column row', async ({ page }) => {
		const canvas = await setup(page, {}, '');
		await expect.poll(async () => (await doc(page)).rows.length).toBe(0);
		await canvas.locator('.bf-pending-row').click();
		await page.keyboard.type('Hello');
		await expect.poll(async () => (await doc(page)).rows.length).toBe(1);
		await expect.poll(() => compact(page)).toContain('Hello');
	});

	test('deleting every row leaves it truly empty', async ({ page }) => {
		const canvas = await setup(page, {}, ROW('<p>Only row</p>'));
		const handle = canvas.locator('.bf-row-handle').first();
		await canvas.locator('[data-bf-content] p').first().click();
		await handle.focus();
		await page.keyboard.press('Delete');
		// A confirmation may come first
		const confirm = page.locator('dialog .bf-btn-danger-solid');
		if (await confirm.isVisible().catch(() => false)) await confirm.click();
		await expect.poll(async () => (await doc(page)).rows.length).toBe(0);
		expect((await output(page)).trim()).toBe('');
	});
});

test('Enter after a list or a heading makes paragraphs, not divs (Firefox)', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Enter needs a keyboard');
	const canvas = await setup(page, {}, ROW('<ul><li>one</li></ul><h2>Head</h2>'));
	await canvas.locator('li').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('para');
	await canvas.locator('h2').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('after head');
	await expect.poll(() => compact(page)).toContain('<h2>Head</h2><p>after head</p>');
	const out = await compact(page);
	expect(out).toContain('</ul><p>para</p>');
	expect(out.replace(/^<div class="row"><div class="col-md-12">|<\/div><\/div>$/g, '')).not.toContain('<div');
});

/** Put the caret `offset` characters into the first text of an element. */
async function caretAt(page: import('@playwright/test').Page, selector: string, offset: number) {
	await page.frameLocator('iframe.bf-canvas').locator(selector).first().evaluate((el, offset) => {
		const d = el.ownerDocument;
		const r = d.createRange();
		r.setStart(d.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!, offset);
		(el.closest('[data-bf-content]') as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	}, offset);
}

/** The saved column, without the row and column around it. */
const inner = async (page: import('@playwright/test').Page) => (await compact(page)).replace(/^<div class="row"><div class="col-md-12">|<\/div><\/div>$/g, '');

for (const [cmd, tag] of [['ul', 'ul'], ['ol', 'ol']] as const) {
	for (const middle of [false, true]) {
		test(`a new line made a list (${tag}${middle ? ', between paragraphs' : ''}) keeps its typing in the list`, async ({ page, isMobile }) => {
			test.skip(isMobile, 'Needs a keyboard');
			const canvas = await setup(page, {}, ROW(middle ? '<p>Intro text.</p><p>Last.</p>' : '<p>Intro text.</p>'));
			await canvas.locator('p').first().click();
			await page.keyboard.press('End');
			await page.keyboard.press('Enter');
			await page.evaluate((c) => (window as any).ed.exec(c), cmd);
			await page.keyboard.type('One');
			await page.keyboard.press('Enter');
			await page.keyboard.type('Two');
			await page.keyboard.press('Enter');
			await page.keyboard.press('Enter');
			await page.keyboard.type('After');
			await expect.poll(() => inner(page)).toBe(`<p>Intro text.</p><${tag}><li>One</li><li>Two</li></${tag}><p>After</p>${middle ? '<p>Last.</p>' : ''}`);
		});
	}
}

test('the author\'s own div lines are saved as they are when the column is edited', async ({ page }) => {
	const html = '<div>Plain div line</div><div><a class="btn btn-primary" href="#">Button row</a></div><blockquote><div>Quoted div</div></blockquote><div><strong>Bold</strong> div</div><p>edit me</p>';
	const canvas = await setup(page, {}, ROW(html));
	await canvas.locator('p').click();
	await page.keyboard.press('End');
	await page.keyboard.type('!');
	await expect.poll(() => inner(page)).toBe(html.replace('edit me', 'edit me!'));
});

test('a quote keeps its lines in one quote, and Enter on an empty line leaves it', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Needs a keyboard');
	const canvas = await setup(page, {}, ROW('<p>Intro text.</p>'));
	await canvas.locator('p').click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Quoted words');
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('more quote');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('After');
	await expect.poll(() => inner(page)).toBe('<p>Intro text.</p><blockquote><p>Quoted words</p><p>more quote</p></blockquote><p>After</p>');
	// Taking the quote off the first line leaves the second quoted
	await canvas.locator('blockquote p').first().click();
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await expect.poll(() => inner(page)).toBe('<p>Intro text.</p><p>Quoted words</p><blockquote><p>more quote</p></blockquote><p>After</p>');
});

test('Enter on an empty line in the middle of a quote splits it there', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Needs a keyboard');
	const canvas = await setup(page, {}, ROW('<blockquote><p>one</p><p>two</p></blockquote>'));
	await canvas.locator('p', { hasText: 'one' }).click();
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('between');
	await expect.poll(() => inner(page)).toBe('<blockquote><p>one</p></blockquote><p>between</p><blockquote><p>two</p></blockquote>');
});

test('alignment is saved as text-align in every browser', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Centre me</p>'));
	await canvas.locator('p').click();
	await page.evaluate(() => (window as any).ed.exec('alignCenter'));
	await expect.poll(() => inner(page)).toBe('<p style="text-align: center;">Centre me</p>');
	// Other commands still write elements, not styles
	await caretAt(page, 'p', 9);
	await page.evaluate(() => (window as any).ed.exec('bold'));
	await page.keyboard.type('X');
	await expect.poll(() => inner(page)).toBe('<p style="text-align: center;">Centre me<strong>X</strong></p>');
});

test('spaces typed next to a link or at the end of a heading are saved as ordinary spaces', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Needs a keyboard');
	await setup(page, {}, ROW('<p>See<a href="#">link</a>.</p><h3>Title</h3>'));
	await caretAt(page, 'p', 3);
	await page.keyboard.type(' ');
	await caretAt(page, 'h3', 5);
	await page.keyboard.type(' ');
	await expect.poll(() => inner(page)).toBe('<p>See <a href="#">link</a>.</p><h3>Title </h3>');
	expect(await inner(page)).not.toContain('&nbsp;');
});

test('a non-breaking space inserted as a special character is kept', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Fig.<a href="#">3</a></p>'));
	await canvas.locator('p').evaluate((p) => {
		const d = p.ownerDocument;
		const r = d.createRange();
		r.setStart(p.firstChild!, 4);
		(p.closest('[data-bf-content]') as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	});
	await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
	await page.evaluate(() => (window as any).ed.exec('specialChar'));
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).first().fill('non-breaking');
	await page.keyboard.press('Enter');
	await expect.poll(() => inner(page)).toBe('<p>Fig.&nbsp;<a href="#">3</a></p>');
	// Typing elsewhere in the paragraph leaves it alone
	await caretAt(page, 'a', 1);
	await page.keyboard.type('b');
	// (the browser puts a letter typed at the end of a link inside it or after it)
	await expect.poll(() => inner(page)).toMatch(/^<p>Fig\.&nbsp;<a href="#">3(b<\/a>|<\/a>b)<\/p>$/);
});

for (const [id, open, close] of [
	['bold', '<strong>', '</strong>'],
	['italic', '<em>', '</em>'],
	['underline', '<span style="text-decoration-line: underline;">', '</span>'],
	['strike', '<s>', '</s>'],
	['subscript', '<sub>', '</sub>'],
	['superscript', '<sup>', '</sup>'],
] as const) {
	test(`${id} turns off while typing, and on and off again; the button follows`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Needs a keyboard');
		await setup(page, {}, ROW('<p>x</p>'));
		await caretAt(page, 'p', 1);
		const ed = (c: string) => page.evaluate((c) => (window as any).ed.exec(c), c);
		const pressed = () => page.evaluate((c) => !!(window as any).ed.commands.get(c)?.isActive?.((window as any).ed), id);
		await ed(id);
		await page.keyboard.type('on');
		await expect.poll(pressed).toBe(true);
		await ed(id);
		await expect.poll(pressed).toBe(false);
		await page.keyboard.type(' off ');
		await ed(id);
		await page.keyboard.type('again');
		await ed(id);
		await page.keyboard.type('.');
		await expect.poll(() => inner(page)).toBe(`<p>x${open}on${close} off ${open}again${close}.</p>`);
		expect(await inner(page)).not.toContain('​');
	});
}

test('bold toggled off at the end of bold text that was loaded', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Needs a keyboard');
	await setup(page, {}, ROW('<p>a <strong>bold</strong></p>'));
	await caretAt(page, 'strong', 4);
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type(' plain');
	await expect.poll(() => inner(page)).toBe('<p>a <strong>bold</strong> plain</p>');
});

for (const cmd of ['ul', 'ol']) {
	test(`making a paragraph a list (${cmd}) keeps the caret where it was`, async ({ page, isMobile }) => {
		test.skip(isMobile, 'Needs a keyboard');
		await setup(page, {}, ROW('<p>First</p><p>Third line</p><p>Last</p>'));
		await caretAt(page, 'p:nth-child(2)', 10);
		await page.evaluate((c) => (window as any).ed.exec(c), cmd);
		await page.keyboard.type(' more');
		await expect.poll(() => inner(page)).toBe(`<p>First</p><${cmd}><li>Third line more</li></${cmd}><p>Last</p>`);
	});
}

test('aligning a selection over a table and a quote aligns their text, the same in every browser', async ({ page }) => {
	await setup(page, {}, ROW('<p>one</p><table class="table"><tbody><tr><td>cell</td></tr></tbody></table><blockquote><p>quoted</p></blockquote><ul><li>item</li></ul><p>two</p>'));
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').evaluate((el) => {
		const d = el.ownerDocument;
		const r = d.createRange();
		r.setStart(el.querySelector('p')!.firstChild!, 1);
		r.setEnd(el.querySelector(':scope > p:last-child')!.firstChild!, 2);
		(el as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
	});
	await page.evaluate(() => (window as any).ed.exec('alignRight'));
	const R = ' style="text-align: right;"';
	await expect.poll(() => inner(page)).toBe(`<p${R}>one</p><table class="table"><tbody><tr><td${R}>cell</td></tr></tbody></table><blockquote><p${R}>quoted</p></blockquote><ul><li${R}>item</li></ul><p${R}>two</p>`);
	await page.evaluate(() => (window as any).ed.exec('alignLeft'));
	await expect.poll(() => inner(page)).toBe('<p>one</p><table class="table"><tbody><tr><td>cell</td></tr></tbody></table><blockquote><p>quoted</p></blockquote><ul><li>item</li></ul><p>two</p>');
});

test('cutting a selection of table cells leaves no loose line break in the column', async ({ page }) => {
	await setup(page, {}, ROW('<p>Alpha</p><table class="table"><caption>Cap</caption><thead><tr><th scope="col">H</th></tr></thead><tbody><tr><td style="background-color: #fff3cd">cell</td></tr></tbody></table><hr><p>Tail</p>'));
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').evaluate((el) => {
		const d = el.ownerDocument;
		const r = d.createRange();
		r.selectNodeContents(el.querySelector('th')!);
		r.setEnd(el.querySelector('td')!, 1);
		(el as HTMLElement).focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
		const store: Record<string, string> = {};
		const e = new ClipboardEvent('cut', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { setData: (t: string, v: string) => (store[t] = v), getData: (t: string) => store[t] ?? '' } });
		el.dispatchEvent(e);
	});
	await expect.poll(() => inner(page)).not.toContain('cell');
	expect(await inner(page)).toMatch(/^<p>Alpha<\/p><table[^>]*>.*<\/table><hr><p>Tail<\/p>$/);
});

test('a quote in a table cell has a paragraph like any other, and comes off as the cell\'s text', async ({ page }) => {
	await setup(page, {}, ROW('<table class="table"><tbody><tr><td>cell text</td></tr></tbody></table>'));
	await caretAt(page, 'td', 2);
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await expect.poll(() => inner(page)).toBe('<table class="table"><tbody><tr><td><blockquote><p>cell text</p></blockquote></td></tr></tbody></table>');
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await expect.poll(() => inner(page)).toBe('<table class="table"><tbody><tr><td>cell text</td></tr></tbody></table>');
});

test('taking the quote off one line keeps the lines around it quoted', async ({ page }) => {
	await setup(page, {}, ROW('<blockquote><p>q1</p><p>q2</p><p>q3</p></blockquote>'));
	await caretAt(page, 'p:nth-child(2)', 1);
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await expect.poll(() => inner(page)).toBe('<blockquote><p>q1</p></blockquote><p>q2</p><blockquote><p>q3</p></blockquote>');
	await caretAt(page, 'blockquote p', 1);
	await page.evaluate(() => (window as any).ed.exec('quote'));
	await expect.poll(() => inner(page)).toBe('<p>q1</p><p>q2</p><blockquote><p>q3</p></blockquote>');
});
