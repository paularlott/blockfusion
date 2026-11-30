import { expect, test, type Page } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

/**
 * Deleting across blocks joins them. Browsers keep the moved text's old look
 * with styled spans (Chrome: "font-size: 16px", "color: rgb(33, 37, 41)";
 * Safari: "font-family: var(--bs-body-font-family); ..."); the editor takes
 * those off, and keeps colours the author set.
 */

const saved = async (page: Page) => (await compact(page)).replace(/^<div class="row"><div class="col-md-12">|<\/div><\/div>$/g, '');

/** Select from character `ao` of the first text in `a` to character `bo` of the first text in `b`. */
async function select(page: Page, a: string, ao: number, b: string, bo: number) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate(
		(el, [a, ao, b, bo]) => {
			const d = el.ownerDocument;
			const text = (q: string) => d.createTreeWalker(el.querySelector(q)!, NodeFilter.SHOW_TEXT).nextNode()!;
			const r = d.createRange();
			r.setStart(text(a as string), ao as number);
			r.setEnd(text(b as string), bo as number);
			(el as HTMLElement).focus();
			d.getSelection()!.removeAllRanges();
			d.getSelection()!.addRange(r);
		},
		[a, ao, b, bo] as const,
	);
}

const CASES: Array<[string, string, string, RegExp]> = [
	['<table class="table"><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>after</p>', 'caption', 'p', /<caption>Cter<\/caption>|<caption>C<\/caption>.*<p>ter<\/p>/],
	['<table class="table"><tbody><tr><td>cell</td></tr></tbody></table><p>after</p>', 'td', 'p', /<td>c(ter)?<\/td>/],
	['<h2>Heading</h2><p>para</p>', 'h2', 'p', /^<h2>Hra<\/h2>$/],
	['<ul><li>item</li></ul><p>para</p>', 'li', 'p', /^<ul><li>ira<\/li><\/ul>$/],
	['<p>one</p><h2>Head</h2>', 'p', 'h2', /^<p>oad<\/p>$/],
];

test('Backspace over a block boundary leaves no computed-style spans', async ({ page }) => {
	for (const [html, a, b, expected] of CASES) {
		await setup(page, {}, ROW(html));
		await select(page, a, 1, b, 2);
		await page.keyboard.press('Backspace');
		await expect.poll(() => saved(page), html).toMatch(expected);
		expect(await saved(page), html).not.toContain('style=');
	}
});

test('Delete and typing over a selection across blocks are tidied too', async ({ page }) => {
	await setup(page, {}, ROW('<h2>Heading</h2><p>para</p>'));
	await select(page, 'h2', 1, 'p', 2);
	await page.keyboard.press('Delete');
	await expect.poll(() => saved(page)).toMatch(/^<h2>Hra<\/h2>$/);
	await setup(page, {}, ROW('<ul><li>item</li></ul><p>para</p>'));
	await select(page, 'li', 1, 'p', 2);
	await page.keyboard.type('X');
	await expect.poll(() => saved(page)).toMatch(/^<ul><li>iXra<\/li><\/ul>$/);
});

test('a colour or size the author set is kept when its text joins another block', async ({ page, browserName }) => {
	await setup(page, {}, ROW('<h2>Heading</h2><p>para <span style="color: red;">red</span> and <span style="font-size: 12px;">small</span></p>'));
	await select(page, 'h2', 1, 'p', 2);
	await page.keyboard.press('Backspace');
	await expect.poll(() => saved(page)).toMatch(/^<h2>Hra /);
	const out = await saved(page);
	// Firefox drops the author's span itself when joining (its own behaviour, not the editor's)
	if (browserName !== 'firefox') {
		expect(out).toContain('<span style="color: red;">red</span>');
		expect(out).toContain('<span style="font-size: 12px;">small</span>');
	}
	expect(out).not.toMatch(/font-size: 16px|font-family|rgb\(33, 37, 41\)/);
});

test('the joined text is one undo step and undo puts the blocks back', async ({ page }) => {
	await setup(page, {}, ROW('<h2>Heading</h2><p>para</p>'));
	await select(page, 'h2', 1, 'p', 2);
	await page.keyboard.press('Backspace');
	await expect.poll(() => saved(page)).toBe('<h2>Hra</h2>');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => saved(page)).toBe('<h2>Heading</h2><p>para</p>');
});

/** Put the caret `offset` characters into the first text holding `text`. */
async function caretAt(page: Page, text: string, offset: number) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate(
		(el, [text, offset]) => {
			const d = el.ownerDocument;
			const w = d.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			for (let n = w.nextNode(); n; n = w.nextNode()) {
				if (!n.textContent!.includes(text as string)) continue;
				const r = d.createRange();
				r.setStart(n, n.textContent!.indexOf(text as string) + (offset as number));
				(el as HTMLElement).focus();
				d.getSelection()!.removeAllRanges();
				d.getSelection()!.addRange(r);
				return;
			}
		},
		[text, offset] as const,
	);
}

test('Enter inside a span whose style matches what it inherits keeps the style on both halves', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Enter needs a keyboard');
	for (const style of ['font-size: 16px;', 'color: rgb(33, 37, 41);', 'color: rgb(200, 0, 0);']) {
		await setup(page, {}, ROW(`<p>abc <span style="${style}">sz text here</span> end</p>`));
		await caretAt(page, 'text', 0);
		await page.keyboard.press('Enter');
		await expect.poll(() => saved(page), style).toMatch(/^<p>abc <span[^>]*>sz(&nbsp;| )<\/span><\/p><p><span[^>]*>text here<\/span> end<\/p>$/);
		const out = await saved(page);
		expect(out.match(new RegExp(`<span style="${style.replace(/[()]/g, '\\$&')}">`, 'g'))?.length, `${style}: ${out}`).toBe(2);
	}
});

test('pasting HTML at the end of a paragraph leaves no copied computed styles (Safari), and keeps the column\'s own', async ({ page }) => {
	await setup(page, {}, ROW('<p>Start <span style="font-size: 12px;">sized</span></p>'));
	await caretAt(page, 'Start', 6);
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el) => {
		const d: Record<string, string> = { 'text/html': '<p>Pasted <b>bold</b> and <em>more</em></p>', 'text/plain': 'Pasted bold and more' };
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		el.dispatchEvent(e);
	});
	await expect.poll(() => saved(page)).toContain('Pasted');
	const out = await saved(page);
	expect(out).not.toMatch(/font-family|var\(--bs|-webkit-|rgb\(33, 37, 41\)/);
	expect(out).toMatch(/<strong>bold<\/strong> and <em>more<\/em>/);
	expect(out).toContain('<span style="font-size: 12px;">sized</span>');
});
