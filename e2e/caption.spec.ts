import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

/** A caption is one block: Enter and pasted lines make line breaks in it, never a second caption. */

const PAGE = ROW('<table class="table"><caption>Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>after</p>');

async function savedTable(page: Page): Promise<string> {
	return /<table[\s\S]*<\/table>/.exec(await compact(page))?.[0] ?? '';
}

async function captionEnd(canvas: FrameLocator, page: Page) {
	await canvas.locator('caption').click();
	await page.keyboard.press('End');
}

async function paste(page: Page, data: Record<string, string>) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el, d) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		const clipboardData = { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] as File[] };
		Object.defineProperty(e, 'clipboardData', { value: clipboardData });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	}, data);
}

test('Enter and Shift+Enter in a caption start a new line in it', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await captionEnd(canvas, page);
	await page.keyboard.press('Enter');
	await page.keyboard.type('Second');
	await page.keyboard.press('Shift+Enter');
	await page.keyboard.type('Third');
	await expect.poll(() => savedTable(page)).toBe('<table class="table"><caption>Cap<br>Second<br>Third</caption><tbody><tr><td>a</td></tr></tbody></table>');
	await expect(canvas.locator('caption')).toHaveCount(1);
	// Each line break is one undo step
	await page.evaluate(() => (window as any).ed.undo());
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => savedTable(page)).toBe('<table class="table"><caption>Cap<br>Second</caption><tbody><tr><td>a</td></tr></tbody></table>');
});

test('Enter in the middle of a caption splits the line there', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('caption').click();
	await canvas.locator('caption').evaluate((cap) => {
		const r = cap.ownerDocument.createRange();
		r.setStart(cap.firstChild!, 1);
		cap.ownerDocument.getSelection()!.removeAllRanges();
		cap.ownerDocument.getSelection()!.addRange(r);
	});
	await page.keyboard.press('Enter');
	await expect.poll(() => savedTable(page)).toContain('<caption>C<br>ap</caption>');
});

test('Enter at the end of a caption shows a new empty line to type on', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await captionEnd(canvas, page);
	const one = (await canvas.locator('caption').boundingBox())!.height;
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await canvas.locator('caption').boundingBox())!.height).toBeGreaterThan(one * 1.5);
	await page.keyboard.type('Next');
	await expect.poll(() => savedTable(page)).toContain('<caption>Cap<br>Next</caption>');
});

test('pasting paragraphs into a caption keeps one caption, lines as line breaks', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await captionEnd(canvas, page);
	await paste(page, { 'text/html': '<p>One</p><p>Two</p>', 'text/plain': 'One\nTwo' });
	await expect.poll(() => savedTable(page)).toContain('<caption>CapOne<br>Two</caption>');
	await expect(canvas.locator('caption')).toHaveCount(1);
	// Every block a line of its own (a list item too: plan 2.9, insertFragment into a caption)
	await paste(page, { 'text/html': '<h2>Big</h2><ul><li>item</li></ul>' });
	await expect.poll(() => savedTable(page)).toContain('<caption>CapOne<br>TwoBig<br>item</caption>');
	await expect(canvas.locator('caption')).toHaveCount(1);
});

test('Headers › Caption turns a caption of several lines off and on again', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await captionEnd(canvas, page);
	await page.keyboard.press('Enter');
	await page.keyboard.type('Two');
	await expect.poll(() => savedTable(page)).toContain('<caption>Cap<br>Two</caption>');
	const bar = page.getByRole('toolbar', { name: 'Table' });
	const toggle = async () => {
		await bar.getByRole('button', { name: 'Headers', exact: true }).click();
		await page.getByRole('menuitemcheckbox', { name: 'Caption' }).click();
	};
	await expect(bar).toBeVisible();
	await toggle();
	await expect.poll(() => savedTable(page)).not.toContain('<caption');
	await canvas.locator('td').click();
	await toggle();
	await expect.poll(() => savedTable(page)).toContain('<caption>Caption</caption>');
	await page.evaluate(() => (window as any).ed.undo());
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => savedTable(page)).toContain('<caption>Cap<br>Two</caption>');
});
