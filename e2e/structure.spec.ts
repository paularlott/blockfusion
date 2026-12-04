import { expect, test, type Page } from '@playwright/test';
import { ROW, TWO_COLS, canvasFrame, doc, setup } from './helpers';

const THREE = ROW('<p>Row one</p>') + ROW('<p>Row two</p>') + ROW('<p>Row three</p>');
const texts = async (page: Page) => (await doc(page)).rows.map((r: any) => r.cols[0].html.replace(/<[^>]+>/g, '').trim());

/** Drag from one point to another in small steps, as a hand does. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
	await page.mouse.up();
}

test.describe('rows and columns', () => {
	test.skip(({ isMobile }) => isMobile, 'Pointer drags are checked on desktop');

	test('drag a row by its handle to below another', async ({ page }) => {
		const canvas = await setup(page, {}, THREE);
		await canvas.locator('[data-bf-content]').first().click();
		const handle = canvas.locator('.bf-row-handle').first();
		await expect(handle).toBeVisible();
		const hb = (await handle.boundingBox())!;
		const target = (await canvas.locator('[data-bf-row]').nth(2).boundingBox())!;
		await drag(page, { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, { x: hb.x + hb.width / 2, y: target.y + target.height - 4 });
		await expect.poll(() => texts(page)).toEqual(['Row two', 'Row three', 'Row one']);
		// One undo step puts it back
		await page.keyboard.press('ControlOrMeta+z');
		await expect.poll(() => texts(page)).toEqual(['Row one', 'Row two', 'Row three']);
	});

	test('a plain click on a handle opens its menu; Escape closes it and returns focus', async ({ page }) => {
		const canvas = await setup(page, {}, THREE);
		await canvas.locator('[data-bf-content]').first().click();
		const handle = canvas.locator('.bf-row-handle').first();
		await handle.click();
		const menu = page.locator('.bf-menu[role="menu"]');
		await expect(menu).toBeVisible();
		await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(menu).toBeHidden();
		await expect(handle).toBeFocused();
	});

	test('resize two columns with the grip between them', async ({ page }) => {
		const canvas = await setup(page, {}, TWO_COLS('<p>Left</p>', '<p>Right</p>'));
		await canvas.locator('[data-bf-content]').first().click();
		const grip = canvas.locator('.bf-col-grip').first();
		const gb = (await grip.boundingBox())!;
		const row = (await canvas.locator('[data-bf-row]').first().boundingBox())!;
		// Three twelfths of the row to the right
		await drag(page, { x: gb.x + gb.width / 2, y: gb.y + 20 }, { x: gb.x + gb.width / 2 + row.width / 4, y: gb.y + 20 });
		await expect.poll(async () => (await doc(page)).rows[0].cols.map((c: any) => c.span.md)).toEqual([9, 3]);
	});

	test('keyboard: Escape in text goes to the column handle, Alt+Right moves the column', async ({ page }) => {
		const canvas = await setup(page, {}, TWO_COLS('<p>Left</p>', '<p>Right</p>'));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('Escape');
		const colHandle = canvas.locator('.bf-col-handle').first();
		await expect(colHandle).toBeFocused();
		await page.keyboard.press('Alt+ArrowRight');
		await expect.poll(async () => (await doc(page)).rows[0].cols.map((c: any) => c.html.replace(/<[^>]+>/g, ''))).toEqual(['Right', 'Left']);
		// Escape on the handle goes back to its text
		await page.keyboard.press('Escape');
		await expect(canvas.locator('[data-bf-content]').nth(1)).toBeFocused();
	});
});

test('the "+" below a row adds a row there', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Only</p>'));
	await canvas.locator('[data-bf-content]').first().click();
	await canvas.locator('.bf-gap-bottom').first().click();
	await page.locator('.bf-menu [role="menuitem"]', { hasText: 'Add row here' }).click();
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toBeVisible();
	await dialog.locator('.bf-layout').nth(1).dblclick();
	await expect.poll(async () => (await doc(page)).rows.map((r: any) => r.cols.length)).toEqual([1, 2]);
});

test('a long column menu keeps its dividers between groups', async ({ page }) => {
	// Short window: the menu is capped and scrolls
	await page.setViewportSize({ width: 1280, height: 600 });
	const canvas = await setup(page, {}, TWO_COLS('<p>Left</p>', '<p>Right</p>'));
	await canvas.locator('[data-bf-content]').first().click();
	await canvas.locator('.bf-col-handle').nth(1).click();
	const menu = page.locator('.bf-menu[role="menu"]');
	await expect(menu).toBeVisible();
	const parts = await menu.evaluate((m) =>
		Array.from(m.children).map((c) => (c.getAttribute('role') === 'separator' ? `--${Math.round(c.getBoundingClientRect().height)}` : c.querySelector('.bf-menu-label')?.textContent)),
	);
	expect(parts).toEqual([
		'Move column left', 'Move column right', 'Move to row above', 'Move to row below', '--1',
		'Make wider', 'Make narrower', '--1',
		'Add column before', 'Add column after', 'Duplicate column', '--1',
		'Edit HTML…', 'Convert to HTML code', 'Column settings…', '--1',
		'Delete column',
	]);
});

test("a host page's fieldset and legend styles don't break the Add row dialog", async ({ page }) => {
	await setup(page, {}, ROW('<p>Only</p>'));
	await page.addStyleTag({ content: 'fieldset { display: flex; gap: 8px; } legend { float: left; }' });
	await page.evaluate(() => (window as any).ed.exec('addRow', { at: 'end' }));
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toBeVisible();
	expect(await dialog.locator('.bf-fieldset').evaluate((el) => getComputedStyle(el).display)).toBe('block');
	// The layouts are a grid of several columns, with the legend above them
	const cols = await dialog.locator('.bf-layouts').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
	expect(cols).toBeGreaterThan(1);
	const legend = (await dialog.locator('.bf-fieldset > legend').boundingBox())!;
	const first = (await dialog.locator('.bf-layout').first().boundingBox())!;
	expect(legend.y + legend.height).toBeLessThanOrEqual(first.y + 1);
});

test("a column keeps the space below its text that it has above it, empty or not, and its outline stays inside the row", async ({ page }) => {
	// A site whose paragraphs have margins top and bottom and line-height: normal (shorter than the typing line)
	const html = '<div class="bf-grid"><div class="bf-col-6"><p><br></p></div><div class="bf-col-6"><p>Some text</p></div></div>';
	await setup(page, { converter: 'cssgrid', stylesheets: [], canvasCss: 'p { margin: 16px 0; line-height: normal; }' }, html);
	const frame = await canvasFrame(page);
	const gaps = await frame.evaluate(() => {
		const row = document.querySelector('[data-bf-row]')!.getBoundingClientRect();
		return Array.from(document.querySelectorAll('[data-bf-col] > .bf-col-content')).map((x) => {
			const r = x.getBoundingClientRect();
			const cs = getComputedStyle(x);
			const ring = parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth);
			return { empty: x.classList.contains('bf-is-empty'), top: Math.round(r.top - row.top), bottom: Math.round(row.bottom - r.bottom), inside: r.top - ring >= row.top - 0.5 && r.bottom + ring <= row.bottom + 0.5 };
		});
	});
	expect(gaps).toEqual([
		{ empty: true, top: 16, bottom: 16, inside: true },
		{ empty: false, top: 16, bottom: 16, inside: true },
	]);
});

test("an empty column's typing line has the same space above and below it, in the editor only", async ({ page }) => {
	// A framework whose paragraphs have no top margin (fusionCSS: margin 0 0 1rem)
	const html = '<div class="row"><div class="span-t12"><p><br></p></div></div>';
	await setup(page, { converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'], bodyClass: '' }, html);
	const frame = await canvasFrame(page);
	const gaps = () =>
		frame.evaluate(() => {
			const x = document.querySelector<HTMLElement>('[data-bf-col] > .bf-col-content')!;
			const col = x.parentElement!.getBoundingClientRect();
			const r = x.getBoundingClientRect();
			return { empty: x.classList.contains('bf-is-empty'), top: Math.round(r.top - col.top), bottom: Math.round(col.bottom - r.bottom) };
		});
	expect(await gaps()).toEqual({ empty: true, top: 16, bottom: 16 });
	// Typed into, it takes the framework's own spacing
	await frame.locator('[data-bf-col] > .bf-col-content').first().click();
	await page.keyboard.type('Hello');
	await expect.poll(gaps).toEqual({ empty: false, top: 0, bottom: 16 });
	// Nothing of it is saved
	const out = await page.evaluate(() => (window as any).ed.getHTML() as string);
	expect(out).not.toContain('--bf-empty-gap');
	expect(out).toContain('Hello');
});

test("an empty column of nested wrappers keeps its typing line, with a paragraph's space around it", async ({ page }) => {
	// An imported fusionCSS page: a row holding only empty nested rows, above a row of text
	const html = '<div class="row"><div class="span-t12"><div class="row"><div class="row"><div class="span-t12">\n\n</div></div></div></div></div>' + '<div class="row"><div class="span-t12"><p>Some text</p></div></div>';
	await setup(page, { converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'], bodyClass: '' }, html);
	const frame = await canvasFrame(page);
	const boxes = await frame.evaluate(() => {
		const [x, next] = Array.from(document.querySelectorAll<HTMLElement>('[data-bf-col] > .bf-col-content'));
		const col = x.parentElement!.getBoundingClientRect();
		const r = x.getBoundingClientRect();
		const line = parseFloat(getComputedStyle(x, '::before').lineHeight) || 21;
		return { empty: x.classList.contains('bf-is-empty'), tall: r.height >= line - 1, top: Math.round(r.top - col.top), bottom: Math.round(col.bottom - r.bottom), clear: r.bottom <= next.getBoundingClientRect().top };
	});
	expect(boxes).toEqual({ empty: true, tall: true, top: 16, bottom: 16, clear: true });
	// Nothing of it is saved
	const out = await page.evaluate(() => (window as any).ed.getHTML() as string);
	expect(out).not.toContain('--bf-empty-gap');
	expect(out).not.toContain('aria-hidden');
});

test("a column holding only a spacer is content: outlined and shaded, at least a pointer target high, no prompt or empty spacing", async ({ page }) => {
	// An old content builder spacer, sized by the site's stylesheet
	const html = '<div class="row"><div class="span-t12"><div class="spacer height-20"></div></div></div>' + '<div class="row"><div class="span-t12"><p>Some text</p></div></div>';
	await setup(page, { converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'], bodyClass: '', canvasCss: '.spacer { width: 100%; } .height-20 { height: 20px; }' }, html);
	const frame = await canvasFrame(page);
	const box = () =>
		frame.evaluate(() => {
			const x = document.querySelector<HTMLElement>('[data-bf-col] > .bf-col-content')!;
			const cs = getComputedStyle(x);
			return { empty: x.classList.contains('bf-is-empty'), height: Math.round(x.getBoundingClientRect().height), gap: x.style.getPropertyValue('--bf-empty-gap'), prompt: getComputedStyle(x, '::before').content, outline: cs.outlineStyle, shaded: cs.backgroundImage.includes('gradient') };
		});
	// Shorter than a pointer target: 24px high in the editor, outlined and shaded so the row can be seen
	await expect.poll(box).toEqual({ empty: false, height: 24, gap: '', prompt: 'none', outline: 'dashed', shaded: true });
	// Saved as it was
	const out = await page.evaluate(() => (window as any).ed.getHTML() as string);
	expect(out).toContain('<div class="spacer height-20"></div>');
});

test("a row with no text shorter than a pointer target is 24px high in the editor and can be clicked into, whatever it holds", async ({ page }) => {
	// A rule, a tall spacer and a line of small text, with no class names the editor knows
	const html =
		'<div class="row"><div class="span-t12"><hr style="margin:0;border:0;border-top:2px solid #888"></div></div>' +
		'<div class="row"><div class="span-t12"><div style="height:40px"></div></div></div>' +
		'<div class="row"><div class="span-t12"><p style="font-size:12px;line-height:1.2;margin:0">Small print</p></div></div>';
	await setup(page, { converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'], bodyClass: '' }, html);
	const frame = await canvasFrame(page);
	const cols = () =>
		frame.evaluate(() =>
			Array.from(document.querySelectorAll<HTMLElement>('[data-bf-col] > .bf-col-content')).map((x) => ({
				thin: x.classList.contains('bf-is-thin'),
				height: Math.round(x.getBoundingClientRect().height),
				outline: getComputedStyle(x).outlineStyle,
			})),
		);
	await expect.poll(cols).toEqual([
		{ thin: true, height: 24, outline: 'dashed' },
		{ thin: false, height: 40, outline: 'dashed' },
		{ thin: false, height: 14, outline: 'dotted' },
	]);
	// The rule's row takes a click below the rule
	const rule = frame.locator('[data-bf-col] > .bf-col-content').first();
	const b = (await rule.boundingBox())!;
	await page.mouse.click(b.x + b.width / 2, b.y + b.height - 4);
	await expect.poll(() => frame.evaluate(() => document.activeElement === document.querySelector('[data-bf-col] > .bf-col-content'))).toBe(true);
	// Nothing of it is saved
	const out = await page.evaluate(() => (window as any).ed.getHTML() as string);
	expect(out).not.toContain('bf-is-thin');
	expect(out).toContain('<div style="height:40px"></div>');
});
