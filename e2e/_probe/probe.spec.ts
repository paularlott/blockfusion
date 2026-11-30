import { test } from '@playwright/test';
import { ROW, compact, setup, canvasFrame } from '../helpers';

test('probe paste', async ({ page }) => {
	page.on('console', (m) => console.log('console:', m.type(), m.text()));
	page.on('pageerror', (e) => console.log('pageerror:', e.message));
	const canvas = await setup(page, {}, ROW('<p>Start</p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	const f = await canvasFrame(page);
	const r = await f.evaluate(() => {
		const el = document.querySelector('[data-bf-content]')!;
		const dt = new DataTransfer();
		dt.setData('text/plain', 'One');
		const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
		const hasData = !!e.clipboardData && e.clipboardData.getData('text/plain');
		el.dispatchEvent(e);
		return { hasData, html: el.innerHTML, prevented: e.defaultPrevented };
	});
	console.log('synthetic', JSON.stringify(r));
	// Real copy and paste through the browser's clipboard
	await page.evaluate(() => {
		const d = document.createElement('div');
		d.id = 'src';
		d.innerHTML = '<p>Copied <b>bold</b></p><p>Second</p>';
		document.body.prepend(d);
		const range = document.createRange();
		range.selectNodeContents(d);
		getSelection()!.removeAllRanges();
		getSelection()!.addRange(range);
	});
	await page.keyboard.press('ControlOrMeta+c');
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	await page.keyboard.press('ControlOrMeta+v');
	await page.waitForTimeout(300);
	console.log('real', await compact(page));
});
