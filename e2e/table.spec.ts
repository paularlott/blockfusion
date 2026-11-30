import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { ROW, axe, canvasFrame, compact, output, setup } from './helpers';

const TABLE =
	'<table class="table"><thead><tr><th scope="col">Name</th><th scope="col">Qty</th></tr></thead>' +
	'<tbody><tr><td>Apple</td><td>3</td></tr><tr><td>Pear</td><td>5</td></tr></tbody></table><p>After</p>';
const PAGE = ROW(`<p>Before</p>${TABLE}`);

/** The saved table, without the row and column around it. */
async function savedTable(page: Page): Promise<string> {
	const html = await compact(page);
	return /<table[\s\S]*<\/table>/.exec(html)?.[0] ?? '';
}

/** A bar button by name; Row and Column menus by their item. */
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Table' });
async function barAction(page: Page, button: string, item?: string) {
	// The header row and column and the caption are on/off items in the Headers menu
	if (['Header row', 'Header column', 'Caption'].includes(button)) [button, item] = ['Headers', button];
	await bar(page).getByRole('button', { name: button, exact: true }).click();
	if (item) await page.getByRole('menu').getByRole('menuitem').or(page.getByRole('menuitemcheckbox')).filter({ hasText: item }).first().click();
	// Delete table asks first
	if (button === 'Delete table') await page.getByRole('alertdialog', { name: 'Delete this table?' }).getByRole('button', { name: 'Delete table' }).click();
}

/** Insert › Table… by its command, once the caret is known to be in a text column. */
async function openTableDialog(page: Page) {
	await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
	await page.evaluate(() => (window as any).ed.exec('table'));
}

async function clickCell(canvas: FrameLocator, text: string) {
	await canvas.locator('td, th', { hasText: text }).first().click();
}

test('Insert › Table… adds a table at the caret, with headers and a caption, as one undo step', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, ROW('<p>Hello world</p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await canvas.locator('[data-bf-content] p').first().press('End');
	if (isMobile) await openTableDialog(page);
	else {
		await page.locator('.bf-toolbar [data-id="insert"]').click();
		await page.getByRole('menuitem', { name: 'Table…' }).click();
	}
	const dialog = page.getByRole('dialog', { name: 'Insert table' });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel('Header row')).toBeChecked();
	await dialog.getByLabel('Columns').fill('2');
	await dialog.getByLabel('Rows').fill('1');
	await dialog.getByLabel('Caption (optional)').fill('Fruit');
	await dialog.getByRole('button', { name: 'Insert table' }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => savedTable(page)).toBe(
		'<table class="table"><caption>Fruit</caption><thead><tr><th scope="col"></th><th scope="col"></th></tr></thead><tbody><tr><td></td><td></td></tr></tbody></table>',
	);
	// The caret is in the first header cell, and the bar shows
	await page.keyboard.type('Name');
	await expect.poll(() => savedTable(page)).toContain('<th scope="col">Name</th>');
	await expect(bar(page)).toBeVisible();
	// Saved one row per line
	expect(await output(page)).toMatch(/\n\t*<tr><th scope="col">Name<\/th><th scope="col"><\/th><\/tr>\n/);
	// Undo: the typing, then the table
	await page.evaluate(() => (window as any).ed.undo());
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => compact(page)).toContain('<p>Hello world</p></div>');
	expect(await savedTable(page)).toBe('');
});

test('the dialog checks its numbers', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Text</p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await openTableDialog(page);
	const dialog = page.getByRole('dialog', { name: 'Insert table' });
	await dialog.getByLabel('Columns').fill('0');
	await dialog.getByRole('button', { name: 'Insert table' }).click();
	await expect(dialog.getByLabel('Columns')).toHaveAttribute('aria-invalid', 'true');
	await expect(dialog).toContainText('Enter a whole number of columns from 1 to 20.');
	await expect(dialog.getByLabel('Columns')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	expect(await savedTable(page)).toBe('');
});

test('Tab and Shift+Tab move between cells; Tab in the last cell adds a row', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Name');
	await page.keyboard.press('Tab');
	// The next cell's text is selected: typing replaces it
	await page.keyboard.type('Count');
	await page.keyboard.press('Tab');
	await page.keyboard.type('Plum');
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.type('Total');
	await expect.poll(() => savedTable(page)).toContain('<tr><th scope="col">Name</th><th scope="col">Total</th></tr></thead><tbody><tr><td>Plum</td>');
	// To the last cell, then on: a new row
	await clickCell(canvas, '5');
	await page.keyboard.press('Tab');
	await page.keyboard.type('New');
	await expect.poll(() => savedTable(page)).toContain('<tr><td>Pear</td><td>5</td></tr><tr><td>New</td><td></td></tr></tbody>');
	// Adding the row was its own undo step
	await page.evaluate(() => (window as any).ed.undo());
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => savedTable(page)).toContain('<tr><td>Pear</td><td>5</td></tr></tbody>');
});

test('the table bar: rows, columns, headers, caption and delete, each one undo step', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	await expect(bar(page)).toBeVisible();
	const steps: Array<[string, string | undefined, RegExp]> = [
		['Row', 'Insert row above', /<tbody><tr><td><\/td><td><\/td><\/tr><tr><td>Apple<\/td>/],
		['Row', 'Insert row below', /<tr><td>Apple<\/td><td>3<\/td><\/tr><tr><td><\/td><td><\/td><\/tr><tr><td>Pear/],
		['Column', 'Insert column left', /<tr><td><\/td><td>Apple<\/td><td>3<\/td><\/tr>/],
		['Column', 'Insert column right', /<tr><td>Apple<\/td><td><\/td><td>3<\/td><\/tr>/],
		['Row', 'Delete row', /<tbody><tr><td>Pear<\/td><td>5<\/td><\/tr><\/tbody>/],
		['Column', 'Delete column', /<thead><tr><th scope="col">Qty<\/th><\/tr><\/thead><tbody><tr><td>3<\/td><\/tr>/],
		['Header row', undefined, /^<table class="table"><tbody><tr><td>Name<\/td><td>Qty<\/td><\/tr><tr><td>Apple/],
		['Header column', undefined, /<tr><th scope="row">Apple<\/th><td>3<\/td><\/tr><tr><th scope="row">Pear<\/th><td>5<\/td><\/tr>/],
		['Caption', undefined, /^<table class="table"><caption>Caption<\/caption><thead>/],
	];
	for (const [button, item, expected] of steps) {
		const before = await savedTable(page);
		await clickCell(canvas, 'Apple');
		await barAction(page, button, item);
		await expect.poll(() => savedTable(page), `${button} ${item ?? ''}`).toMatch(expected);
		await page.evaluate(() => (window as any).ed.undo());
		await expect.poll(() => savedTable(page), `undo ${button} ${item ?? ''}`).toBe(before);
	}
	// The pressed state follows the table
	await clickCell(canvas, 'Apple');
	await bar(page).getByRole('button', { name: 'Headers', exact: true }).click();
	await expect(page.getByRole('menuitemcheckbox', { name: 'Header row' })).toHaveAttribute('aria-checked', 'true');
	await expect(page.getByRole('menuitemcheckbox', { name: 'Header column' })).toHaveAttribute('aria-checked', 'false');
	await page.keyboard.press('Escape');
	// Delete table asks first: Cancel keeps it
	await clickCell(canvas, 'Apple');
	await bar(page).getByRole('button', { name: 'Delete table' }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Delete this table?' });
	await expect(confirm).toBeVisible();
	await confirm.getByRole('button', { name: 'Cancel' }).click();
	expect(await savedTable(page)).not.toBe('');
	await clickCell(canvas, 'Apple');
	await barAction(page, 'Delete table');
	await expect.poll(() => savedTable(page)).toBe('');
	await expect(bar(page)).toBeHidden();
	expect(await compact(page)).toContain('<p>Before</p><p>After</p>');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => savedTable(page)).toBe(TABLE.replace('<p>After</p>', ''));
});

test('a new caption is selected to type over', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	await barAction(page, 'Caption');
	await page.keyboard.type('Fruit prices');
	await expect.poll(() => savedTable(page)).toContain('<caption>Fruit prices</caption>');
});

test('keyboard: Alt+F10 into the bar, arrows, a menu, Escape back to the cell', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Pear');
	await page.keyboard.press('Alt+F10');
	const row = bar(page).getByRole('button', { name: 'Row', exact: true });
	await expect(row).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(bar(page).getByRole('button', { name: 'Column', exact: true })).toBeFocused();
	await page.keyboard.press('End');
	await expect(bar(page).getByRole('button', { name: 'Delete table' })).toBeFocused();
	await page.keyboard.press('Home');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('menu', { name: 'Row' })).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect.poll(() => savedTable(page)).toContain('<tr><td>Pear</td><td>5</td></tr><tr><td></td><td></td></tr>');
	// Focus stays on the bar, and the change was announced
	await expect(row).toBeFocused();
	await expect(page.locator('.bf-editor [role="status"].bf-sr-only')).toContainText('Row added below');
	// Escape: back into the text, the caret in the new row
	await page.keyboard.press('Escape');
	await page.keyboard.type('Fig');
	await expect.poll(() => savedTable(page)).toContain('<tr><td>Fig</td><td></td></tr>');
	// Alt+F10 again from the bar goes on to the main toolbar
	await page.keyboard.press('Alt+F10');
	await expect(row).toBeFocused();
	await page.keyboard.press('Alt+F10');
	await expect(page.locator('.bf-toolbar [tabindex="0"]').first()).toBeFocused();
});

test('merged cells are kept: rows and columns are refused with a message', async ({ page }) => {
	const merged = '<table><tbody><tr><td colspan="2">Wide</td></tr><tr><td>a</td><td>b</td></tr></tbody></table>';
	const canvas = await setup(page, {}, ROW(merged));
	await clickCell(canvas, 'Wide');
	await barAction(page, 'Row', 'Insert row below');
	await expect(page.locator('.bf-toast')).toContainText('merged cells');
	expect(await savedTable(page)).toBe(merged);
	// Header row still works (no cell spans rows)
	await barAction(page, 'Header row');
	await expect.poll(() => savedTable(page)).toContain('<thead><tr><th colspan="2" scope="col">Wide</th></tr></thead>');
});

test('a pasted table gets a header row and the framework class', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p><br></p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await canvas.locator('[data-bf-content]').first().evaluate((el) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		const d: Record<string, string> = { 'text/html': '<table border=1><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>' };
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	});
	await expect.poll(() => savedTable(page)).toBe(
		'<table class="table"><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
	);
	expect(await output(page)).not.toContain('data-bf');
});

test('the saved table loads back as it was', async ({ page }) => {
	await setup(page, {}, PAGE);
	const first = await output(page);
	await page.evaluate((html) => (window as any).ed.setHTML(html), first);
	expect(await output(page)).toBe(first);
	expect(first).toContain('\t\t\t\t<tr><td>Apple</td><td>3</td></tr>\n');
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the table bar, its menu and the dialog`, async ({ page }) => {
		const canvas = await setup(page, { theme }, PAGE);
		await clickCell(canvas, 'Apple');
		await expect(bar(page)).toBeVisible();
		expect(await axe(page, '.bf-editor')).toEqual([]);
		expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
		await bar(page).getByRole('button', { name: 'Column', exact: true }).click();
		await expect(page.getByRole('menu', { name: 'Column' })).toBeVisible();
		expect(await axe(page, '.bf-editor')).toEqual([]);
		await page.keyboard.press('Escape');
		await openTableDialog(page);
		await expect(page.locator('dialog[open]')).toBeVisible();
		expect(await axe(page, 'dialog[open]')).toEqual([]);
	});
}

test('a table pasted into a cell is nested, with the same header row and class as any pasted table', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Pear');
	await page.keyboard.press('End');
	await canvas.locator('[data-bf-content]').first().evaluate((el) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		const d: Record<string, string> = { 'text/html': '<table border=1><tr><th>X</th><th>Y</th></tr><tr><td>1</td><td>2</td></tr></table>' };
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	});
	await expect
		.poll(() => savedTable(page))
		.toContain('<td>Pear<table class="table"><thead><tr><th scope="col">X</th><th scope="col">Y</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></td>');
	expect(await output(page)).not.toContain('data-bf');
});

test('a table made in fusionCSS gets the table class and its styles when switched to Bootstrap', async ({ page }) => {
	const canvas = await setup(page, { converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'] }, '<div class="row"><div class="span-m12"><p>Hi</p></div></div>');
	await canvas.locator('[data-bf-content] p').click();
	await openTableDialog(page);
	await page.getByRole('dialog', { name: 'Insert table' }).getByRole('button', { name: 'Insert table' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table>/);
	// Striped, the fusionCSS way (as Table properties would, one undo step)
	await page.evaluate(() => (window as any).ed.runText('Stripes', (_d: Document, content: HTMLElement) => content.querySelector('table')!.classList.add('striped')));
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="striped">/);
	await page.evaluate(() => (window as any).ed.setConverter('bootstrap5', { stylesheets: ['../demo/vendor/bootstrap5.min.css'] }));
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table table-striped">/);
	await page.evaluate(() => (window as any).ed.setConverter('fusioncss', { stylesheets: ['../demo/vendor/fusioncss.min.css'] }));
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="striped">/);
});
