import { expect, test, type Page } from '@playwright/test';
import { ROW, axe, canvasFrame, compact, output, setup } from './helpers';

const ID = 'dQw4w9WgXcQ';
const PLAYER = `https://www.youtube-nocookie.com/embed/${ID}`;
const EMBED = `<div class="ratio ratio-16x9"><iframe src="${PLAYER}" title="Product tour"></iframe></div>`;
const PAGE = ROW(`<p>Before</p>${EMBED}<p>After</p>`);

/** No network: the players are a blank page. */
async function offline(page: Page) {
	await page.route(/youtube-nocookie\.com|player\.vimeo\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player</title><p>Player</p>' }));
}

/** The editor's last announcement. */
const said = (page: Page) => page.locator('.bf-editor [aria-live="polite"]');

/** Open the embed dialog from the Insert menu (the command on a phone, where Insert may sit in More). */
async function openInsert(page: Page, isMobile: boolean) {
	if (isMobile) {
		// Once the tap has put the caret in the text
		await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
		await page.evaluate(() => (window as any).ed.exec('embed'));
	} else {
		await page.locator('.bf-toolbar [data-id="insert"]').click();
		await page.locator('.bf-menu [role="menuitem"]', { hasText: 'Video or embed…' }).click();
	}
	await expect(page.locator('dialog[open]')).toBeVisible();
}

async function paste(page: Page, data: Record<string, string>) {
	await page.frameLocator('iframe.bf-canvas').locator('[data-bf-content]').first().evaluate((el, d) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] } });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	}, data);
}

test.beforeEach(async ({ page }) => offline(page));

test('Insert › Video or embed… adds a YouTube video with its title, start time and shape', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, ROW('<p>Intro</p><p><br></p>'));
	await canvas.locator('[data-bf-content] p').last().click();
	await openInsert(page, isMobile);
	const dialog = page.locator('dialog[open]');
	await dialog.getByLabel('Address (URL)').fill(`https://youtu.be/${ID}?t=1m30s`);
	await expect(dialog.locator('[role="status"]')).toHaveText('YouTube video.');
	await dialog.getByLabel('Title').fill('Product tour');
	await dialog.getByLabel('Aspect ratio').selectOption('4x3');
	await dialog.getByRole('button', { name: 'Add' }).click();
	await expect(dialog).toBeHidden();
	const html = await compact(page);
	expect(html).toContain(`<p>Intro</p><div class="ratio ratio-4x3"><iframe src="${PLAYER}?start=90" title="Product tour" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"`);
	expect(html).toContain('sandbox="allow-scripts allow-same-origin');
	// The empty line became the video, and nothing of the editor's is saved
	expect(html).not.toMatch(/<p><br><\/p>|data-bf|inert|contenteditable|bf-selected|aria-label/);
	// It is selected, with its bar
	await expect(page.locator('.bf-embedbar')).toBeVisible();
	await expect(canvas.locator('[data-bf-embed].bf-selected')).toHaveCount(1);
	await expect(said(page)).toContainText('YouTube video added: Product tour');
});

test('an address from a site that is not allowed is refused, with a clear message', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, ROW('<p>Text</p>'));
	await canvas.locator('[data-bf-content] p').click();
	await openInsert(page, isMobile);
	const dialog = page.locator('dialog[open]');
	await dialog.getByLabel('Address (URL)').fill('https://example.com/video.mp4');
	await dialog.getByLabel('Title').fill('A video');
	await dialog.getByRole('button', { name: 'Add' }).click();
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('.bf-error')).toContainText('This address can’t be embedded. Use a link from YouTube or Vimeo.');
	await expect(dialog.getByLabel('Address (URL)')).toHaveAttribute('aria-invalid', 'true');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	expect(await output(page)).not.toContain('iframe');
});

test('a video link pasted on an empty line becomes the video; undo gives the link back', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Intro</p><p><br></p>'));
	await canvas.locator('[data-bf-content] p').last().click();
	await paste(page, { 'text/plain': `https://vimeo.com/76979871` });
	await expect.poll(() => compact(page)).toContain('<p>Intro</p><div class="ratio ratio-16x9"><iframe src="https://player.vimeo.com/video/76979871?dnt=1" title="Vimeo video"');
	await expect(said(page)).toContainText('The pasted link is now a Vimeo video. Undo to keep the link.');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => compact(page)).toContain('<p>Intro</p><p>https://vimeo.com/76979871</p>');
	expect(await output(page)).not.toContain('iframe');
	// The same link in a line of text stays a link
	await page.evaluate(() => (window as any).ed.setHTML('<div class="row"><div class="col-12"><p>See </p></div></div>'));
	await canvas.locator('[data-bf-content] p').click();
	await page.keyboard.press('End');
	await paste(page, { 'text/plain': `https://vimeo.com/76979871` });
	await expect.poll(() => compact(page)).toContain('76979871');
	await page.waitForTimeout(100);
	expect(await output(page)).not.toContain('iframe');
});

test('an embed is one unit: a click selects it and Delete removes it as one undo step', async ({ page }) => {
	const canvas = await setup(page, {}, PAGE);
	const unit = canvas.locator('[data-bf-embed]');
	await expect(unit).toHaveAttribute('contenteditable', 'false');
	await expect(unit.locator('iframe')).toHaveAttribute('inert', '');
	await unit.click();
	await expect(unit).toHaveClass(/bf-selected/);
	await expect(page.locator('.bf-embedbar')).toBeVisible();
	await expect(said(page)).toContainText('YouTube video: Product tour, selected');
	await page.keyboard.press('Delete');
	await expect.poll(() => compact(page)).toContain('<p>Before</p><p>After</p>');
	await expect(page.locator('.bf-embedbar')).toBeHidden();
	await expect(said(page)).toContainText('Removed YouTube video: Product tour');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => compact(page)).toContain(EMBED);
});

test('keyboard: Backspace beside an embed selects it, a second Backspace removes it; arrows leave it', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-content] p', { hasText: 'After' }).click();
	// The caret at the start of "After" (Home doesn't move it on a Mac)
	await (await canvasFrame(page)).evaluate(() => {
		const t = Array.from(document.querySelectorAll('p')).find((p) => p.textContent === 'After')!.firstChild!;
		document.getSelection()!.collapse(t, 0);
	});
	await page.keyboard.press('Backspace');
	const unit = canvas.locator('[data-bf-embed]');
	await expect(unit).toHaveClass(/bf-selected/);
	expect(await compact(page)).toContain('<p>After</p>');
	// Arrow right goes back to the text after it
	await page.keyboard.press('ArrowRight');
	await expect(unit).not.toHaveClass(/bf-selected/);
	await page.keyboard.press('Backspace');
	await expect(unit).toHaveClass(/bf-selected/);
	await page.keyboard.press('Backspace');
	await expect.poll(() => compact(page)).toContain('<p>Before</p><p>After</p>');
	// Typing carries on in the text where it was
	await page.keyboard.type('X');
	await expect.poll(() => compact(page)).toContain('<p>XAfter</p>');
});

test('a caret after an embed at the end of a column types into a new paragraph', async ({ page }) => {
	const canvas = await setup(page, {}, ROW(`<p>Before</p>${EMBED}`));
	await canvas.locator('[data-bf-content] p').click();
	// Where a click in the empty space below the column's last embed puts it
	await (await canvasFrame(page)).evaluate(() => {
		const c = document.querySelector('[data-bf-content]') as HTMLElement;
		c.focus();
		document.getSelection()!.collapse(c, c.childNodes.length);
		// as the press ends
		document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
	});
	await expect(canvas.locator('[data-bf-content] > p')).toHaveCount(2);
	await page.keyboard.type('Z');
	await expect.poll(() => compact(page)).toContain(`${EMBED}<p>Z</p>`);
});

test('Alt+F10 reaches the bar; Edit… changes the title and Ratio the shape, each one undo step', async ({ page, isMobile }) => {
	const canvas = await setup(page, {}, PAGE);
	await canvas.locator('[data-bf-embed]').click();
	const bar = page.locator('.bf-embedbar');
	if (!isMobile) {
		await page.keyboard.press('Alt+F10');
		await expect(bar.getByRole('button', { name: 'Edit…' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(canvas.locator('[data-bf-embed]')).toHaveClass(/bf-selected/);
	}
	await bar.getByRole('button', { name: 'Edit…' }).click();
	const dialog = page.locator('dialog[open]');
	await expect(dialog.getByLabel('Address (URL)')).toHaveValue(PLAYER);
	await expect(dialog.getByLabel('Title')).toHaveValue('Product tour');
	await dialog.getByLabel('Title').fill('Product tour, 2 minutes');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect.poll(() => compact(page)).toContain(`<div class="ratio ratio-16x9"><iframe src="${PLAYER}" title="Product tour, 2 minutes"></iframe></div>`);
	await expect(bar).toBeVisible();
	await bar.getByRole('button', { name: /Ratio/ }).click();
	await page.locator('.bf-menu [role="menuitemradio"]', { hasText: '9:16 portrait' }).click();
	await expect.poll(() => compact(page)).toContain('<div class="ratio" style="--bs-aspect-ratio: 177.78%"><iframe');
	await expect(bar.getByRole('button', { name: /Ratio/ })).toContainText('Ratio: 9:16');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => compact(page)).toContain('<div class="ratio ratio-16x9"><iframe');
	await page.evaluate(() => (window as any).ed.undo());
	await expect.poll(() => compact(page)).toContain('title="Product tour"');
});

test('a host adds a provider; other frameworks get their own wrapper', async ({ page, isMobile }) => {
	const canvas = await setup(page, {
		converter: 'foundation6',
		stylesheets: ['../demo/vendor/foundation6.min.css'],
		embeds: { providers: [{ name: 'Local maps', kind: 'map', pattern: /^https:\/\/maps\.example\.com\/(\w+)$/, embed: 'https://maps.example.com/embed/$1', ratio: '1x1' }] },
	}, '<div class="grid-x grid-padding-x"><div class="cell small-12"><p><br></p></div></div>');
	await page.route('https://maps.example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>Map</p>' }));
	await canvas.locator('[data-bf-content] p').click();
	await openInsert(page, isMobile);
	const dialog = page.locator('dialog[open]');
	await dialog.getByLabel('Address (URL)').fill('https://maps.example.com/harbour');
	await expect(dialog.getByLabel('Aspect ratio')).toHaveValue('1x1');
	await dialog.getByLabel('Title').fill('Map of the harbour');
	await dialog.getByRole('button', { name: 'Add' }).click();
	await expect.poll(() => compact(page)).toContain('<div class="responsive-embed" style="padding-bottom: 100%"><iframe src="https://maps.example.com/embed/harbour" title="Map of the harbour"');
	await expect(page.locator('.bf-embedbar')).toHaveAttribute('aria-label', 'Map');
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the embed dialog, the bar and the canvas`, async ({ page, isMobile }) => {
		const canvas = await setup(page, { theme }, PAGE);
		await canvas.locator('[data-bf-embed]').click();
		await expect(page.locator('.bf-embedbar')).toBeVisible();
		expect(await axe(page, '.bf-editor')).toEqual([]);
		expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
		const edit = page.locator('.bf-embedbar').getByRole('button', { name: 'Edit…' });
		// From the keyboard, so focus comes back to the button
		if (isMobile) await edit.click();
		else {
			await page.keyboard.press('Alt+F10');
			await expect(edit).toBeFocused();
			await page.keyboard.press('Enter');
		}
		await expect(page.locator('dialog[open]')).toBeVisible();
		// The error message too
		await page.locator('dialog[open]').getByLabel('Address (URL)').fill('https://example.com/');
		await page.locator('dialog[open]').getByRole('button', { name: 'Save' }).click();
		await expect(page.locator('dialog[open] .bf-error')).toBeVisible();
		expect(await axe(page, 'dialog[open]')).toEqual([]);
		// Escape closes it, focus back on Edit…
		await page.keyboard.press('Escape');
		await expect(page.locator('dialog[open]')).toBeHidden();
		if (!isMobile) await expect(edit).toBeFocused();
	});
}

test('an embed logs no sandbox warning (WebKit rejected allow-presentation)', async ({ page }) => {
	const warnings: string[] = [];
	page.on('console', (m) => /sandbox/i.test(m.text()) && warnings.push(m.text()));
	await offline(page);
	await setup(page, {}, PAGE);
	await page.evaluate(() => (window as any).ed.setHTML((window as any).ed.getHTML()));
	await page.waitForTimeout(300);
	expect(await output(page)).not.toContain('allow-presentation');
	expect(warnings).toEqual([]);
});
