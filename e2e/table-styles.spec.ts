import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { ROW, axe, canvasFrame, compact, output, setup } from './helpers';

const TABLE =
	'<table class="table"><thead><tr><th scope="col">Name</th><th scope="col">Qty</th></tr></thead>' +
	'<tbody><tr><td>Apple</td><td>3</td></tr><tr><td>Pear</td><td>5</td></tr></tbody></table><p>After</p>';
const PAGE = ROW(`<p>Before</p>${TABLE}`);

async function savedTable(page: Page): Promise<string> {
	const html = await compact(page);
	return /<table[\s\S]*<\/table>/.exec(html)?.[0] ?? '';
}

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Table' });
const undo = (page: Page) => page.evaluate(() => (window as any).ed.undo());

async function clickCell(canvas: FrameLocator, text: string) {
	await canvas.locator('td, th', { hasText: text }).first().click();
}

async function openTableProps(page: Page) {
	await bar(page).getByRole('button', { name: 'Properties', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Table properties…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Table properties' });
	await expect(dialog).toBeVisible();
	return dialog;
}

async function openCellProps(page: Page) {
	await bar(page).getByRole('button', { name: 'Properties', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Cell properties…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Cell properties' });
	await expect(dialog).toBeVisible();
	return dialog;
}

/** A swatch in a colour group of the dialog. */
const swatch = (dialog: ReturnType<Page['getByRole']>, group: string, name: string) => dialog.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });

test('Table properties: framework styles toggle as classes, each apply one undo step', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	let dialog = await openTableProps(page);
	const styles = dialog.getByRole('group', { name: 'Style' });
	await expect(styles.getByRole('checkbox')).toHaveCount(5);
	await dialog.getByLabel('Striped rows').check();
	await dialog.getByLabel('Highlight the row under the pointer').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table table-striped table-hover">/);
	await expect(page.locator('.bf-editor [role="status"].bf-sr-only')).toContainText('Table properties saved');
	// Reopened: the choices read back; untick one
	await clickCell(canvas, 'Apple');
	dialog = await openTableProps(page);
	await expect(dialog.getByLabel('Striped rows')).toBeChecked();
	await expect(dialog.getByLabel('Compact rows')).not.toBeChecked();
	await dialog.getByLabel('Striped rows').uncheck();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table table-hover">/);
	await undo(page);
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table table-striped table-hover">/);
	await undo(page);
	await expect.poll(() => savedTable(page)).toBe(TABLE.replace('<p>After</p>', ''));
});

test('Table properties: borders, background, width, padding and alignment, written tidily and read back', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	let dialog = await openTableProps(page);
	const borders = dialog.getByRole('group', { name: 'Borders' });
	await expect(borders.getByLabel('Site default')).toBeChecked();
	// Colour and width show only with lines
	await expect(dialog.getByLabel('Border width')).toBeHidden();
	await borders.getByLabel('All cells').check();
	await swatch(dialog, 'Border colour', 'Dark blue').click();
	await dialog.getByLabel('Border width').selectOption('2');
	await swatch(dialog, 'Background colour', 'Light yellow').click();
	await expect(dialog.locator('.bf-contrast')).toContainText(/Lowest text contrast [\d.]+:1: passes AA/);
	await dialog.getByRole('group', { name: 'Width' }).getByLabel('Full width').check();
	await dialog.getByRole('group', { name: 'Cell padding' }).getByLabel('Compact').check();
	await dialog.getByRole('group', { name: 'Text alignment' }).getByLabel('Centre').check();
	await dialog.getByRole('group', { name: 'Vertical alignment' }).getByLabel('Top').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect(dialog).toBeHidden();
	const cell = 'border: 2px solid #1f4f8f; background-color: #fbefb7; padding: 0.25rem 0.5rem; text-align: center; vertical-align: top';
	await expect.poll(() => savedTable(page)).toBe(
		`<table class="table" style="border-collapse: collapse; width: 100%"><thead><tr><th scope="col" style="${cell}">Name</th><th scope="col" style="${cell}">Qty</th></tr></thead>` +
			`<tbody><tr><td style="${cell}">Apple</td><td style="${cell}">3</td></tr><tr><td style="${cell}">Pear</td><td style="${cell}">5</td></tr></tbody></table>`,
	);

	// Saved and loaded again: the same HTML, and the dialog reads it back
	const html = await output(page);
	await page.evaluate((h) => (window as any).ed.setHTML(h), html);
	expect(await output(page)).toBe(html);
	await clickCell(canvas, 'Pear');
	dialog = await openTableProps(page);
	await expect(dialog.getByRole('group', { name: 'Borders' }).getByLabel('All cells')).toBeChecked();
	await expect(swatch(dialog, 'Border colour', 'Dark blue')).toHaveAttribute('aria-checked', 'true');
	await expect(dialog.getByLabel('Border width')).toHaveValue('2');
	await expect(swatch(dialog, 'Background colour', 'Light yellow')).toHaveAttribute('aria-checked', 'true');
	await expect(dialog.getByRole('group', { name: 'Width' }).getByLabel('Full width')).toBeChecked();
	await expect(dialog.getByRole('group', { name: 'Cell padding' }).getByLabel('Compact')).toBeChecked();
	await expect(dialog.getByRole('group', { name: 'Text alignment' }).getByLabel('Centre')).toBeChecked();
	await expect(dialog.getByRole('group', { name: 'Vertical alignment' }).getByLabel('Top')).toBeChecked();

	// Outside only, then horizontal lines: the cells' borders follow
	await dialog.getByRole('group', { name: 'Borders' }).getByLabel('Outside only').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table" style="border: 2px solid #1f4f8f; border-collapse: collapse; width: 100%">/);
	expect(await savedTable(page)).not.toMatch(/<td style="[^"]*border/);
	await clickCell(canvas, 'Pear');
	dialog = await openTableProps(page);
	await expect(dialog.getByRole('group', { name: 'Borders' }).getByLabel('Outside only')).toBeChecked();
	await dialog.getByRole('group', { name: 'Borders' }).getByLabel('Horizontal lines only').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toContain('<td style="background-color: #fbefb7; padding: 0.25rem 0.5rem; text-align: center; vertical-align: top; border-top: 2px solid #1f4f8f; border-bottom: 2px solid #1f4f8f">Apple</td>');
	expect(await savedTable(page)).toMatch(/^<table class="table" style="border-collapse: collapse; width: 100%">/);

	// Back to the site's defaults: no style left
	await clickCell(canvas, 'Pear');
	dialog = await openTableProps(page);
	await dialog.getByRole('group', { name: 'Borders' }).getByLabel('Site default').check();
	await swatch(dialog, 'Background colour', 'No background').click();
	await dialog.getByRole('group', { name: 'Width' }).getByLabel('Fit the content').check();
	for (const g of ['Cell padding', 'Text alignment', 'Vertical alignment']) await dialog.getByRole('group', { name: g }).getByLabel('Site default').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toBe(TABLE.replace('<p>After</p>', ''));
	expect(await output(page)).not.toContain('data-bf');
});

test('Table properties: a custom width is checked, and new rows and columns copy their neighbour', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	const dialog = await openTableProps(page);
	await dialog.getByRole('group', { name: 'Width' }).getByLabel('Custom').check();
	await dialog.getByLabel('Width in %').fill('150');
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect(dialog.getByLabel('Width in %')).toHaveAttribute('aria-invalid', 'true');
	await dialog.getByLabel('Width in %').fill('60');
	await swatch(dialog, 'Background colour', 'Light green').click();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table" style="width: 60%">/);
	await clickCell(canvas, 'Pear');
	await bar(page).getByRole('button', { name: 'Row', exact: true }).click();
	await page.getByRole('menuitem', { name: 'Insert row below' }).click();
	await expect.poll(() => savedTable(page)).toContain('<tr><td style="background-color: #c8ecd3"></td><td style="background-color: #c8ecd3"></td></tr></tbody>');
});

test('Cell properties: colours with contrast, alignment and borders, for a cell, a row or a selection', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	let dialog = await openCellProps(page);
	await expect(dialog.getByRole('group', { name: 'Apply to' }).getByLabel('This cell')).toBeChecked();
	await swatch(dialog, 'Background colour', 'Dark blue').click();
	// Dark text on dark blue: too low, said in words
	await expect(dialog.locator('.bf-contrast')).toContainText(/Text contrast [\d.]+:1: too low for AA \(normal text needs 4.5:1\)/);
	await expect(dialog.locator('.bf-contrast')).toHaveAttribute('data-state', 'bad');
	await swatch(dialog, 'Text colour', 'White').click();
	await expect(dialog.locator('.bf-contrast')).toContainText(/passes AA/);
	await dialog.getByRole('group', { name: 'Text alignment' }).getByLabel('Right').check();
	await dialog.getByRole('group', { name: 'Borders' }).getByLabel('All sides').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect(dialog).toBeHidden();
	await expect.poll(() => savedTable(page)).toContain(
		'<td style="background-color: #1f4f8f; color: #ffffff; text-align: right; border: 1px solid #8a94a3">Apple</td><td>3</td>',
	);
	await expect(page.locator('.bf-editor [role="status"].bf-sr-only')).toContainText('Cell properties saved');
	// Read back
	await clickCell(canvas, 'Apple');
	dialog = await openCellProps(page);
	await expect(swatch(dialog, 'Text colour', 'White')).toHaveAttribute('aria-checked', 'true');
	await expect(dialog.getByRole('group', { name: 'Borders' }).getByLabel('All sides')).toBeChecked();
	// The whole row
	await dialog.getByRole('group', { name: 'Apply to' }).getByLabel('The whole row').check();
	await swatch(dialog, 'Background colour', 'Light red').click();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toContain('<td style="background-color: #f6c9c3; color: #ffffff; text-align: right; border: 1px solid #8a94a3">Apple</td><td style="background-color: #f6c9c3">3</td>');
	await undo(page);
	await expect.poll(() => savedTable(page)).toContain('#1f4f8f; color: #ffffff; text-align: right; border: 1px solid #8a94a3">Apple</td><td>3</td>');
	await undo(page);
	await expect.poll(() => savedTable(page)).toBe(TABLE.replace('<p>After</p>', ''));

	// A selection across cells: those cells
	await clickCell(canvas, 'Apple');
	const frame = await canvasFrame(page);
	await frame.evaluate(() => {
		const cells = Array.from(document.querySelectorAll('td'));
		const r = document.createRange();
		r.setStart(cells[0].firstChild!, 1);
		r.setEnd(cells[2].firstChild!, 2);
		const sel = document.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
	});
	await expect.poll(() => page.evaluate(() => (window as any).ed.canvas.range?.toString())).toBe('pple3Pe');
	dialog = await openCellProps(page);
	await expect(dialog.getByRole('group', { name: 'Apply to' }).getByLabel('The 3 selected cells')).toBeChecked();
	await dialog.getByRole('group', { name: 'Vertical alignment' }).getByLabel('Bottom').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toContain(
		'<tr><td style="vertical-align: bottom">Apple</td><td style="vertical-align: bottom">3</td></tr><tr><td style="vertical-align: bottom">Pear</td><td>5</td></tr>',
	);
	await expect(page.locator('.bf-editor [role="status"].bf-sr-only')).toContainText('Cell properties saved for 3 cells');
});

test('copying styled cells and pasting them in the editor keeps the styling', async ({ page }) => {
	const styled = TABLE.replace('<table class="table">', '<table class="table table-striped" style="border-collapse: collapse">').replace(/<td>/g, '<td style="border: 1px solid #1f4f8f">');
	const canvas = await setup(page, {}, ROW(`<p id="to">Here</p>${styled}`));
	await clickCell(canvas, 'Apple');
	const frame = await canvasFrame(page);
	const copied = await frame.evaluate(() => {
		const cells = Array.from(document.querySelectorAll('td'));
		const r = document.createRange();
		r.setStart(cells[0].firstChild!, 0);
		r.setEnd(cells[1].firstChild!, 1);
		const sel = document.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		const d: Record<string, string> = {};
		const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { setData: (t: string, v: string) => (d[t] = v), getData: (t: string) => d[t] ?? '' } });
		cells[0].dispatchEvent(e);
		return { html: d['text/html'] ?? '', text: d['text/plain'] ?? '', prevented: e.defaultPrevented };
	});
	expect(copied.prevented).toBe(true);
	expect(copied.text).toBe('Apple\t3');
	expect(copied.html).toContain('<table class="table table-striped" style="border-collapse: collapse"><tbody><tr><td style="border: 1px solid #1f4f8f">Apple</td>');
	// The caret at the end of "Here" (the table bar may cover it, so not by a click)
	await frame.evaluate(() => {
		const to = document.getElementById('to')!;
		(to.closest('[data-bf-content]') as HTMLElement).focus();
		const r = document.createRange();
		r.selectNodeContents(to);
		r.collapse(false);
		const sel = document.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
	});
	await expect
		.poll(() =>
			page.evaluate(() => {
				const n = (window as any).ed.canvas.range?.startContainer;
				return (n?.nodeType === 1 ? n : n?.parentElement)?.id;
			}),
		)
		.toBe('to');
	await canvas.locator('[data-bf-content]').first().evaluate((el, html) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		const d: Record<string, string> = { 'text/html': html };
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	}, copied.html);
	await expect.poll(async () => (await compact(page)).match(/<table/g)?.length).toBe(2);
	const html = await compact(page);
	expect(html).toContain('<table class="table table-striped" style="border-collapse: collapse"><tbody><tr><td style="border: 1px solid #1f4f8f">Apple</td><td style="border: 1px solid #1f4f8f">3</td></tr></tbody></table>');
	expect(html).not.toContain('bf:table-copy');
});

test('Check page measures text on coloured cells', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	const contrast = () => page.evaluate(() => (window as any).ed.checkPage().filter((i: any) => i.rule === 'contrast').map((i: any) => i.message));
	expect(await contrast()).toEqual([]);
	await clickCell(canvas, 'Pear');
	let dialog = await openCellProps(page);
	await swatch(dialog, 'Background colour', 'Dark grey').click();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(contrast).toEqual([expect.stringMatching(/^“Pear” has a contrast of [\d.]+:1, needs 4.5:1$/)]);
	await clickCell(canvas, 'Pear');
	dialog = await openCellProps(page);
	await swatch(dialog, 'Text colour', 'White').click();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(contrast).toEqual([]);
	// Striped rows (an inset shadow over the cell) count too
	await clickCell(canvas, 'Pear');
	dialog = await openTableProps(page);
	await dialog.getByLabel('Striped rows').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(contrast).toEqual([]);
});

test('Tailwind: no framework styles, inline styles only', async ({ page }) => {
	const canvas = await setup(page, { converter: 'tailwind', stylesheets: ['../demo/vendor/tailwind.min.css'] }, ROW(TABLE.replace(' class="table"', '')).replace('class="row"', 'class="grid grid-cols-12"').replace('class="col-md-12"', 'class="col-span-12"'));
	await clickCell(canvas, 'Apple');
	const dialog = await openTableProps(page);
	await expect(dialog.getByRole('group', { name: 'Style' })).toHaveCount(0);
	await dialog.getByRole('group', { name: 'Borders' }).getByLabel('Outside only').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table style="border: 1px solid #8a94a3; border-collapse: collapse"><thead><tr><th scope="col">Name<\/th>/);
});

test('the tableStyles option replaces the list', async ({ page }) => {
	const canvas = await setup(page, { tableStyles: [{ name: 'Price list', value: 'prices boxed' }] }, PAGE);
	await clickCell(canvas, 'Apple');
	const dialog = await openTableProps(page);
	await expect(dialog.getByRole('group', { name: 'Style' }).getByRole('checkbox')).toHaveCount(1);
	await dialog.getByLabel('Price list').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table prices boxed">/);
});

test('keyboard: the palette is a radio group, Escape closes the dialog and returns to the bar', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await clickCell(canvas, 'Apple');
	await page.keyboard.press('Alt+F10');
	await page.keyboard.press('End');
	await page.keyboard.press('ArrowLeft');
	const propsBtn = bar(page).getByRole('button', { name: 'Properties', exact: true });
	await expect(propsBtn).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Cell properties' });
	await expect(dialog).toBeVisible();
	// Into the background palette: one tab stop, the checked choice (none)
	const none = swatch(dialog, 'Background colour', 'No background');
	await none.focus();
	await expect(none).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('ArrowRight');
	await expect(swatch(dialog, 'Background colour', 'Light green')).toBeFocused();
	await expect(swatch(dialog, 'Background colour', 'Light green')).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('ArrowDown');
	await expect(swatch(dialog, 'Background colour', 'Green')).toBeFocused();
	await expect(dialog.getByRole('radiogroup', { name: 'Background colour' }).locator('[tabindex="0"]')).toHaveCount(1);
	await expect(dialog.getByRole('group', { name: 'Background colour' }).getByLabel('Colour value')).toHaveValue('#2f9e57');
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(propsBtn).toBeFocused();
	expect(await savedTable(page)).toBe(TABLE.replace('<p>After</p>', ''));
});

for (const theme of ['light', 'dark'] as const) {
	for (const skin of ['default', 'glass', 'contrast'] as const) {
		test(`axe, ${skin} ${theme}: Table properties and Cell properties`, async ({ page }) => {
			const canvas = await setup(page, { theme, skin }, PAGE);
			await clickCell(canvas, 'Apple');
			let dialog = await openTableProps(page);
			await dialog.getByRole('group', { name: 'Borders' }).getByLabel('All cells').check();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
			await page.keyboard.press('Escape');
			await expect(dialog).toBeHidden();
			dialog = await openCellProps(page);
			await dialog.getByRole('group', { name: 'Borders' }).getByLabel('All sides').check();
			await swatch(dialog, 'Background colour', 'Dark blue').click();
			expect(await axe(page, 'dialog[open]')).toEqual([]);
			await page.keyboard.press('Escape');
			expect(await axe(page, '.bf-editor')).toEqual([]);
		});
	}
}

/*
 * Within one framework a table is loaded and saved exactly as it was, and
 * styling it with Table properties and Cell properties round-trips: saved,
 * loaded again, saved again, the same markup.
 */
const FRAMEWORKS: Array<{ id: string; row: string; col: string; table: string }> = [
	{ id: 'bootstrap3', row: 'row', col: 'col-xs-12', table: 'table' },
	{ id: 'bootstrap5', row: 'row', col: 'col-12', table: 'table' },
	{ id: 'bootstrap6', row: 'row', col: 'col-12', table: 'table' },
	{ id: 'fusioncss', row: 'row', col: 'span-t12', table: '' },
	{ id: 'foundation5', row: 'row', col: 'small-12 columns', table: '' },
	{ id: 'foundation6', row: 'grid-x grid-padding-x', col: 'cell small-12', table: '' },
	{ id: 'tailwind', row: 'grid grid-cols-12 gap-6', col: 'col-span-12', table: '' },
];
const RICH =
	'<caption>Prices</caption><thead><tr><th scope="col">Name</th><th scope="col" colspan="2">Qty</th></tr></thead>' +
	'<tbody><tr><th scope="row">Apple</th><td style="background-color: #fbefb7">3</td><td>x</td></tr><tr><th scope="row">Pear</th><td colspan="2">5</td></tr></tbody>';

for (const fw of FRAMEWORKS) {
	test(`${fw.id}: a table loads and saves unchanged, and its styling round-trips`, async ({ page }) => {
		const open = (cls: string) => (cls ? `<table class="${cls}">` : '<table>');
		const html = `<div class="${fw.row}"><div class="${fw.col}"><p>Before</p>${open(fw.table)}${RICH}</table><p>After</p></div></div>`;
		const canvas = await setup(page, { converter: fw.id, stylesheets: [`../demo/vendor/${fw.id}.min.css`] }, html);
		const first = await savedTable(page);
		expect(first).toBe(`${open(fw.table)}${RICH}</table>`);
		// Saved and loaded again: the same
		const again = async () => {
			const saved = await output(page);
			await page.evaluate((h) => (window as any).ed.setHTML(h), saved);
			expect(await output(page)).toBe(saved);
		};
		await again();
		// Every framework style on, then a cell coloured
		await clickCell(canvas, 'Pear');
		const dialog = await openTableProps(page);
		const boxes = dialog.getByRole('group', { name: 'Style' }).getByRole('checkbox');
		const n = await boxes.count();
		for (let i = 0; i < n; i++) await boxes.nth(i).check();
		await dialog.getByRole('button', { name: 'Apply' }).click();
		await expect(dialog).toBeHidden();
		const styled = await page.evaluate(() => (window as any).ed.converter.tableStyles?.map((s: { value: string }) => s.value) ?? []);
		const tag = /^<table[^>]*>/.exec(await savedTable(page))![0];
		for (const v of styled as string[]) expect(tag, `${fw.id}: ${v}`).toContain(v);
		await clickCell(canvas, 'Pear');
		const cells = await openCellProps(page);
		await swatch(cells, 'Background colour', 'Light blue').click();
		await cells.getByRole('button', { name: 'Apply' }).click();
		await expect(cells).toBeHidden();
		await expect.poll(() => savedTable(page)).toMatch(/<th scope="row" style="[^"]*background-color/);
		await again();
		// And every style off again: back to the table as it was, bar the cell colour
		await clickCell(canvas, 'Apple');
		const off = await openTableProps(page);
		const offBoxes = off.getByRole('group', { name: 'Style' }).getByRole('checkbox');
		for (let i = 0; i < n; i++) await offBoxes.nth(i).uncheck();
		await off.getByRole('button', { name: 'Apply' }).click();
		await expect.poll(async () => /^<table[^>]*>/.exec(await savedTable(page))![0]).toBe(open(fw.table));
		await again();
	});
}

test('a bare Bootstrap table stays bare when edited and saved, and with a style added', async ({ page }) => {
	const canvas = await setup(page, {}, ROW(`<table>${RICH}</table><p>After</p>`));
	expect(await savedTable(page)).toBe(`<table>${RICH}</table>`);
	await clickCell(canvas, 'Pear');
	// The caret at the end of the cell's text (End scrolls the page on macOS in Firefox and WebKit)
	await canvas.locator('th', { hasText: 'Pear' }).evaluate((th) => {
		const sel = th.ownerDocument.getSelection()!;
		sel.collapse(th.firstChild, 4);
	});
	await page.keyboard.type('s');
	await expect.poll(() => savedTable(page)).toBe(`<table>${RICH.replace('Pear', 'Pears')}</table>`);
	const dialog = await openTableProps(page);
	await dialog.getByLabel('Striped rows').check();
	await dialog.getByRole('button', { name: 'Apply' }).click();
	await expect.poll(() => savedTable(page)).toMatch(/^<table class="table-striped">/);
	const saved = await output(page);
	await page.evaluate((h) => (window as any).ed.setHTML(h), saved);
	expect(await output(page)).toBe(saved);
});
