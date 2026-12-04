/**
 * Block previews in the block menu: each block drawn as it will be inserted,
 * in the canvas's stylesheets, in a sandbox without scripts, loaded as cards
 * come into view, and kept while the list is filtered.
 */
import { expect, test, type Page } from '@playwright/test';
import { ROW, axe, setup } from './helpers';

const BLOCKS = [
	{ id: 'one', name: 'Two columns', category: 'Text', rows: [{ cols: [{ span: 6, html: '<h2>Left</h2><p><a class="button accent" href="#">Go</a></p>' }, { span: 6, html: '<p>Right</p>' }] }] },
	{ id: 'two', name: 'Heading', category: 'Headers', rows: [{ cols: [{ span: 12, html: '<h2>A heading</h2>' }] }] },
	{ id: 'code', name: 'With a script', category: 'Code', rows: [{ raw: '<p id="ran">no</p><script>document.getElementById("ran").textContent = "yes"</script>' }] },
	{ id: 'pic', name: 'Own thumbnail', thumbnail: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', rows: [{ cols: [{ span: 12, html: '<p>x</p>' }] }] },
];

async function openMenu(page: Page) {
	await page.evaluate(() => (window as any).ed.exec('blocks'));
	await expect(page.locator('.bf-blockpop .bf-block').first()).toBeVisible();
}

const card = (page: Page, name: string) => page.locator('.bf-block', { hasText: name });

test('a block is shown as it will be inserted, in the current framework', async ({ page }) => {
	await setup(page, { blocks: BLOCKS }, ROW('<p>Text</p>'));
	await openMenu(page);
	const box = card(page, 'Two columns').locator('.bf-block-live');
	await expect(box).toHaveClass(/bf-live-ready/);
	const frame = box.locator('iframe');
	await expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
	await expect(frame).toHaveAttribute('tabindex', '-1');
	await expect(box).toHaveAttribute('aria-hidden', 'true');
	const inside = box.frameLocator('iframe');
	// Bootstrap 5's markup and stylesheet: the button is a real Bootstrap button
	await expect(inside.locator('.row > .col-md-6')).toHaveCount(2);
	const bg = await inside.locator('a.btn.btn-primary').evaluate((a) => getComputedStyle(a).backgroundColor);
	expect(bg).not.toBe('rgba(0, 0, 0, 0)');
	// Scaled into the card
	const scale = await frame.evaluate((f) => (f as HTMLElement).style.transform);
	expect(scale).toMatch(/scale\(0\.\d+\)/);
	// The editor's own canvas styles are not in it
	expect(await inside.locator('#bf-canvas-css').count()).toBe(0);
});

test('code in a block preview does not run, and a block with a thumbnail keeps it', async ({ page }) => {
	await setup(page, { blocks: BLOCKS }, ROW('<p>Text</p>'));
	await openMenu(page);
	const box = card(page, 'With a script').locator('.bf-block-live');
	await expect(box).toHaveClass(/bf-live-ready/);
	await expect(box.frameLocator('iframe').locator('#ran')).toHaveText('no');
	await expect(card(page, 'Own thumbnail').locator('img.bf-block-thumb')).toHaveCount(1);
	await expect(card(page, 'Own thumbnail').locator('iframe')).toHaveCount(0);
});

test('filtering hides cards and keeps the loaded previews; arrows skip hidden cards', async ({ page }) => {
	await setup(page, { blocks: BLOCKS }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(card(page, 'Heading').locator('.bf-block-live')).toHaveClass(/bf-live-ready/);
	const before = await card(page, 'Heading').locator('iframe').elementHandle();
	await page.locator('.bf-blockpop input[type="search"]').fill('heading');
	await expect(page.locator('.bf-blockpop .bf-block:visible')).toHaveCount(1);
	await expect(page.locator('.bf-blockpop-count')).toHaveText('1 block');
	expect(await before!.evaluate((f) => f.isConnected)).toBe(true);
	await page.locator('.bf-blockpop input[type="search"]').fill('nothing like it');
	await expect(page.locator('.bf-blockpop .bf-hint', { hasText: 'No blocks match.' })).toBeVisible();
	await page.locator('.bf-blockpop input[type="search"]').fill('');
	await page.locator('.bf-blockpop-cat').selectOption('Headers');
	await page.locator('.bf-blockpop input[type="search"]').press('ArrowDown');
	await expect(page.locator('.bf-block:focus')).toContainText('Heading');
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('.bf-block:focus')).toContainText('Heading');
	await page.keyboard.press('Enter');
	await expect(page.locator('.bf-blockpop')).toBeHidden();
	expect(await page.evaluate(() => (window as any).ed.getHTML())).toContain('A heading');
});

test('previews follow a change of framework', async ({ page }) => {
	await setup(page, { blocks: BLOCKS }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(card(page, 'Two columns').locator('.bf-block-live')).toHaveClass(/bf-live-ready/);
	await page.keyboard.press('Escape');
	await page.evaluate(() => (window as any).ed.setConverter('foundation6', { stylesheets: ['../demo/vendor/foundation6.min.css'], bodyClass: 'grid-container' }));
	await openMenu(page);
	const inside = card(page, 'Two columns').locator('.bf-block-live').frameLocator('iframe');
	await expect(inside.locator('.grid-x > .cell.large-6')).toHaveCount(2);
});

test('blockPreviews: false draws the columns instead', async ({ page }) => {
	await setup(page, { blocks: BLOCKS, blockPreviews: false }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(page.locator('.bf-blockpop iframe')).toHaveCount(0);
	await expect(card(page, 'Two columns').locator('.bf-block-schema')).toHaveCount(1);
});

test('the block menu with previews has no accessibility problems', async ({ page }) => {
	await setup(page, { blocks: BLOCKS }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(card(page, 'Two columns').locator('.bf-block-live')).toHaveClass(/bf-live-ready/);
	expect(await axe(page, '.bf-blockpop')).toEqual([]);
});

const sideBySide = (page: Page, name: string) =>
	card(page, name)
		.locator('.bf-block-live iframe')
		.evaluate((f) => {
			const row = (f as HTMLIFrameElement).contentDocument!.querySelector('body > [data-bf-preview-row]')!.firstElementChild!;
			const [a, b] = Array.from(row.children);
			return Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) <= 2;
		});

test('columns sit side by side in a framework that starts them at 992px (fusionCSS)', async ({ page }) => {
	await setup(page, { blocks: BLOCKS, converter: 'fusioncss', stylesheets: ['../demo/vendor/fusioncss.min.css'], bodyClass: '' }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(card(page, 'Two columns').locator('.bf-block-live')).toHaveClass(/bf-live-ready/);
	expect(await sideBySide(page, 'Two columns')).toBe(true);
});

test('a block whose columns start at a wider breakpoint is laid out wider', async ({ page }) => {
	const wide = { id: 'wide', name: 'Wide columns', rows: [{ cols: [{ span: { base: 12, xl: 6 }, html: '<p>A</p>' }, { span: { base: 12, xl: 6 }, html: '<p>B</p>' }] }] };
	await setup(page, { blocks: [wide] }, ROW('<p>Text</p>'));
	await openMenu(page);
	await expect(card(page, 'Wide columns').locator('.bf-block-live')).toHaveClass(/bf-live-ready/);
	expect(await sideBySide(page, 'Wide columns')).toBe(true);
	await expect(card(page, 'Wide columns').locator('iframe')).toHaveAttribute('style', /width: 1300px/);
});
