/**
 * Block commands on the editor's own transforms (src/edit/blocks.ts, flag
 * `blocks`): what the matrix rows don't cover. Tab and Shift+Tab in list
 * items, block commands sent as input events, the toolbar's block, list,
 * quote and alignment state, and undo/redo of list commands in a nested
 * list putting the selection back.
 */
import { expect, test, type Page } from '@playwright/test';
import { colHtml, exec, liveMarked, load, settle } from './editing';

const pressed = (page: Page, ids: string[]) =>
	page.evaluate((ids) => {
		const ed = (window as any).ed;
		return Object.fromEntries(ids.map((id) => [id, !!ed.commands.get(id)?.isActive?.(ed)]));
	}, ids);

test.describe('Tab in a list', () => {
	test('Tab nests an item under the one before; Shift+Tab takes it out again', async ({ page }) => {
		await load(page, '<ul><li>one</li><li>tw|o</li><li>three</li></ul>');
		await page.keyboard.press('Tab');
		await settle(page);
		expect(await colHtml(page)).toBe('<ul><li>one<ul><li>two</li></ul></li><li>three</li></ul>');
		await page.keyboard.press('Shift+Tab');
		await settle(page);
		expect(await colHtml(page)).toBe('<ul><li>one</li><li>two</li><li>three</li></ul>');
		// The caret stayed where it was
		await page.keyboard.type('#');
		await settle(page);
		expect(await colHtml(page)).toBe('<ul><li>one</li><li>tw#o</li><li>three</li></ul>');
	});

	test('Tab in the first item does nothing and keeps focus; Shift+Tab at the top level takes the item out of the list', async ({ page }) => {
		await load(page, '<ol><li>fi|rst</li><li>second</li></ol>');
		const before = await colHtml(page);
		const prevented = await page.evaluate(() => {
			const ed = (window as any).ed;
			const d = ed.canvas.doc as Document;
			const target = d.querySelector('[data-bf-content]')!;
			const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
			target.dispatchEvent(e);
			return e.defaultPrevented;
		});
		// (Escape still leaves the text for the column's handle: no focus trap)
		expect(prevented).toBe(true);
		expect(await colHtml(page)).toBe(before);
		await page.keyboard.press('Shift+Tab');
		await settle(page);
		expect(await colHtml(page)).toBe('<p>first</p><ol><li>second</li></ol>');
	});

	test('Tab over two items nests both, one undo step', async ({ page }) => {
		await load(page, '<ul><li>a</li><li>[b</li><li>c]</li></ul>');
		await page.keyboard.press('Tab');
		await settle(page);
		expect(await colHtml(page)).toBe('<ul><li>a<ul><li>b</li><li>c</li></ul></li></ul>');
		await page.keyboard.press('ControlOrMeta+z');
		await settle(page);
		expect(await colHtml(page)).toBe('<ul><li>a</li><li>b</li><li>c</li></ul>');
		expect(await liveMarked(page)).toBe('<ul><li>a</li><li>[b</li><li>c]</li></ul>');
	});
});

test.describe('block commands as input events', () => {
	for (const [type, want] of [
		['formatJustifyCenter', '<p style="text-align: center;">text</p>'],
		['formatJustifyRight', '<p style="text-align: right;">text</p>'],
		['formatIndent', '<p style="margin-left: 40px;">text</p>'],
		['insertUnorderedList', '<ul><li>text</li></ul>'],
		['insertOrderedList', '<ol><li>text</li></ol>'],
	] as const) {
		test(`${type} is the editor's command`, async ({ page }) => {
			await load(page, '<p>te|xt</p>');
			const prevented = await page.evaluate((type) => {
				const d = (window as any).ed.canvas.doc as Document;
				const e = new InputEvent('beforeinput', { inputType: type, bubbles: true, cancelable: true });
				d.querySelector('[data-bf-content]')!.dispatchEvent(e);
				return e.defaultPrevented;
			}, type);
			await settle(page);
			expect(prevented).toBe(true);
			expect(await colHtml(page)).toBe(want);
		});
	}
});

test.describe('toolbar state', () => {
	const IDS = ['block-p', 'block-h2', 'ul', 'ol', 'quote', 'alignLeft', 'alignCenter', 'alignRight', 'alignJustify'];

	test('follows the block at the caret', async ({ page }) => {
		await load(page, '<h2 style="text-align: center;">he|ad</h2><blockquote><ol><li>item</li></ol></blockquote><p dir="rtl">שלום</p>');
		expect(await pressed(page, IDS)).toMatchObject({ 'block-h2': true, 'block-p': false, alignCenter: true, alignLeft: false, ul: false, quote: false });
		await page.evaluate(() => {
			const ed = (window as any).ed;
			const d = ed.canvas.doc as Document;
			const t = d.querySelector('li')!.firstChild!;
			d.getSelection()!.collapse(t, 2);
		});
		await settle(page);
		expect(await pressed(page, IDS)).toMatchObject({ 'block-p': true, ol: true, ul: false, quote: true, alignLeft: true });
		// A right-to-left paragraph without an alignment shows right
		await page.evaluate(() => {
			const d = (window as any).ed.canvas.doc as Document;
			d.getSelection()!.collapse(d.querySelector('p[dir]')!.firstChild!, 1);
		});
		await settle(page);
		expect(await pressed(page, IDS)).toMatchObject({ alignRight: true, alignLeft: false, quote: false, ol: false });
	});

	test('aria-pressed and the Text style and Align menus show it', async ({ page, isMobile }) => {
		test.skip(isMobile, 'The phone toolbar folds these into its More menu');
		await load(page, '<ul><li>it|em</li></ul>');
		await expect(page.locator('.bf-toolbar [data-id="ul"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('.bf-toolbar [data-id="ol"]')).toHaveAttribute('aria-pressed', 'false');
		await page.keyboard.press('ControlOrMeta+Shift+R');
		await page.keyboard.press('ControlOrMeta+Shift+7');
		await settle(page);
		expect(await colHtml(page)).toBe('<ol><li style="text-align: right;">item</li></ol>');
		await expect(page.locator('.bf-toolbar [data-id="ol"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('.bf-toolbar [data-id="ul"]')).toHaveAttribute('aria-pressed', 'false');
		await exec(page, 'block-h3');
		await expect(page.locator('.bf-toolbar [data-id="block"]')).toContainText('Heading 3');
	});
});

test.describe('undo and redo of list commands put the selection back', () => {
	for (const op of ['ul', 'outdent'] as const) {
		test(`${op} in a nested item`, async ({ page }) => {
			await load(page, '<ul><li>outer<ul><li>inner| one</li><li>inner two</li></ul></li></ul>');
			if (op === 'ul') await page.keyboard.press('ControlOrMeta+Shift+8');
			else await exec(page, 'outdent');
			await settle(page);
			const after = await liveMarked(page);
			await page.keyboard.press('ControlOrMeta+z');
			await settle(page);
			expect(await liveMarked(page)).toBe('<ul><li>outer<ul><li>inner| one</li><li>inner two</li></ul></li></ul>');
			await page.keyboard.press('ControlOrMeta+Shift+z');
			await settle(page);
			expect(await liveMarked(page)).toBe(after);
		});
	}
});

test('a block command records nothing when it changes nothing', async ({ page }) => {
	await load(page, '<ul><li>fi|rst</li></ul>');
	await exec(page, 'indent');
	expect(await page.evaluate(() => (window as any).ed.history.canUndo)).toBe(false);
});

test('no browser block command or block state query is reached', async ({ page }) => {
	await load(page, '<p>al|pha</p><ul><li>one</li><li>two</li></ul><blockquote><p>quoted</p></blockquote>');
	await page.evaluate(() => {
		const d = (window as any).ed.canvas.doc as Document;
		const calls: string[] = ((window as any).__bfCalls = []);
		const BLOCK = /^(formatBlock|insertUnorderedList|insertOrderedList|indent|outdent|justify(Left|Center|Right|Full))$/i;
		const exec = d.execCommand.bind(d);
		const state = d.queryCommandState.bind(d);
		d.execCommand = (cmd: string, ui?: boolean, value?: string) => {
			if (BLOCK.test(cmd)) calls.push(`exec ${cmd}`);
			return exec(cmd, ui, value);
		};
		d.queryCommandState = (cmd: string) => {
			if (BLOCK.test(cmd)) calls.push(`state ${cmd}`);
			return state(cmd);
		};
	});
	for (const id of ['block-h2', 'block-pre', 'block-p', 'ul', 'ol', 'ol', 'indent', 'outdent', 'quote', 'quote', 'alignCenter', 'alignRight', 'alignJustify', 'alignLeft']) await exec(page, id);
	await page.evaluate(() => {
		const d = (window as any).ed.canvas.doc as Document;
		d.getSelection()!.collapse(d.querySelectorAll('li')[1].firstChild!, 1);
	});
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await settle(page);
	expect(await page.evaluate(() => (window as any).__bfCalls)).toEqual([]);
});
