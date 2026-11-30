import { expect, test, type Page } from '@playwright/test';
import { ROW, TWO_COLS, axe, canvasFrame, setup } from './helpers';

const PAGE = ROW('<h2>Heading</h2><p>Some <strong>text</strong> and a <a href="#x">link</a>.</p>') + TWO_COLS('<p>Left</p>', '<p><img src="../demo/test-image.png" alt="A test"></p>');
const TABLE = ROW('<table class="table"><thead><tr><th scope="col">Dish</th><th scope="col">Price</th></tr></thead><tbody><tr><td>Soup</td><td>6</td></tr></tbody></table>');
const SKINS = ['default', 'glass', 'compact', 'contrast'] as const;

/** Open a column's handle menu. */
async function openMenu(page: Page) {
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content]').first().click();
	await canvas.locator('.bf-col-handle').first().click();
	await expect(page.locator('.bf-menu[role="menu"]')).toBeVisible();
}

/** Open the row settings dialog. */
async function openDialog(page: Page) {
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content]').first().click();
	await canvas.locator('.bf-row-handle').first().click();
	await page.locator('.bf-menu [role="menuitem"]', { hasText: 'Row settings' }).click();
	await expect(page.locator('dialog[open]')).toBeVisible();
}

for (const skin of SKINS) {
	for (const theme of ['light', 'dark'] as const) {
		test.describe(`skin ${skin}, ${theme}`, () => {
			test('axe: the chrome and the canvas, with a menu open', async ({ page }) => {
				await setup(page, { skin, theme }, PAGE);
				await expect(page.locator('.bf-editor')).toHaveAttribute('data-bf-skin', skin);
				await openMenu(page);
				expect(await axe(page, '.bf-editor')).toEqual([]);
				expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
			});

			test('axe: a dialog', async ({ page }) => {
				await setup(page, { skin, theme }, PAGE);
				await openDialog(page);
				expect(await axe(page, 'dialog[open]')).toEqual([]);
			});

			test('axe: the table bar, and the table and cell properties dialogs', async ({ page }) => {
				const canvas = await setup(page, { skin, theme }, TABLE);
				await canvas.locator('td').first().click();
				const bar = page.locator('.bf-tablebar');
				await expect(bar).toBeVisible();
				expect(await axe(page, '.bf-editor')).toEqual([]);
				expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
				for (const name of ['Table properties…', 'Cell properties…']) {
					await canvas.locator('td').first().click();
					// Both are in the bar's Properties menu; check the open menu with axe too
					await bar.getByRole('button', { name: 'Properties', exact: true }).click();
					await expect(page.getByRole('menu', { name: 'Properties' })).toBeVisible();
					expect(await axe(page, '.bf-editor'), 'Properties menu').toEqual([]);
					await page.getByRole('menuitem', { name }).click();
					await expect(page.locator('dialog[open]')).toBeVisible();
					expect(await axe(page, 'dialog[open]'), name).toEqual([]);
					await page.keyboard.press('Escape');
					await expect(page.locator('dialog[open]')).toHaveCount(0);
				}
			});
		});
	}
}

/** Computed styles of the chrome, for comparing one skin with another. */
async function looks(page: Page) {
	return page.evaluate(() => {
		const props = ['color', 'background-color', 'border-top-width', 'border-top-color', 'border-radius', 'padding-top', 'padding-left', 'min-height', 'font-size', 'box-shadow', 'backdrop-filter', 'outline-width', 'width', 'height'];
		const out: Record<string, string> = {};
		// Rendered elements only: WebKit can keep a stale computed style for a display: none one
		const els = Array.from(document.querySelectorAll('.bf-editor, .bf-editor *')).filter((e) => !e.closest('svg') && e.getClientRects().length > 0).slice(0, 400);
		els.forEach((el, i) => {
			const cs = getComputedStyle(el);
			for (const p of props) out[`${i}:${el.className}:${p}`] = cs.getPropertyValue(p);
		});
		return out;
	});
}

test('the default skin looks exactly as before: nothing keys off it, and switching back restores it', async ({ page }) => {
	await setup(page, {}, PAGE);
	await expect(page.locator('.bf-editor')).toHaveAttribute('data-bf-skin', 'default');
	await openMenu(page);
	const before = await looks(page);
	// As an editor without skins: no attribute at all
	await page.evaluate(() => document.querySelector('.bf-editor')!.removeAttribute('data-bf-skin'));
	expect(await looks(page)).toEqual(before);
	await page.evaluate(() => document.querySelector('.bf-editor')!.setAttribute('data-bf-skin', 'default'));
	for (const skin of ['glass', 'compact', 'contrast']) {
		await page.evaluate((s) => (window as any).ed.setSkin(s), skin);
		expect(await looks(page), skin).not.toEqual(before);
	}
	await page.evaluate(() => (window as any).ed.setSkin('default'));
	expect(await looks(page)).toEqual(before);
	expect(await page.evaluate(() => (window as any).ed.canvas.root.className)).not.toMatch(/bf-skin-/);
});

test('setSkin switches without recreating the editor, and the canvas follows', async ({ page }) => {
	await setup(page, { skin: 'glass' }, PAGE);
	await page.evaluate(() => ((window as any).root0 = document.querySelector('.bf-editor')));
	await page.evaluate(() => (window as any).ed.setSkin('contrast'));
	expect(await page.evaluate(() => (window as any).root0 === document.querySelector('.bf-editor'))).toBe(true);
	await expect(page.locator('.bf-editor')).toHaveAttribute('data-bf-skin', 'contrast');
	await expect(page.frameLocator('iframe.bf-canvas').locator('.bf-root')).toHaveClass(/\bbf-skin-contrast\b/);
	await page.evaluate(() => (window as any).ed.setSkin('glass'));
	await expect(page.frameLocator('iframe.bf-canvas').locator('.bf-root')).not.toHaveClass(/bf-skin-contrast/);
});

for (const [from, to] of [
	['compact', 'contrast'],
	['default', 'compact'],
	['default', 'glass'],
] as const) {
	test(`setSkin ${from} to ${to} with a menu open: the menu stays by its button`, async ({ page }) => {
		const canvas = await setup(page, { skin: from }, ROW('<p>a</p><p>b</p><p>c</p>') + TABLE);
		await canvas.locator('td', { hasText: 'Soup' }).click();
		const row = page.locator('.bf-tablebar').getByRole('button', { name: 'Row', exact: true });
		await row.click();
		const menu = page.getByRole('menu', { name: 'Row' });
		await expect(menu).toBeVisible();
		await page.evaluate((s) => (window as any).ed.setSkin(s), to);
		// Below its button (or above, when there is no room), lined up with it
		await expect
			.poll(async () => {
				const b = (await row.boundingBox())!;
				const m = (await menu.boundingBox())!;
				const below = Math.abs(m.y - (b.y + b.height + 4)) <= 1;
				const above = Math.abs(m.y + m.height - (b.y - 4)) <= 1;
				return (below || above) && Math.abs(m.x - b.x) <= 1;
			})
			.toBe(true);
		// Still a working menu: Escape closes it, back on the button
		await expect(menu.getByRole('menuitem').first()).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(menu).toBeHidden();
		await expect(row).toBeFocused();
	});
}

test('compact: every target at least 24 by 24px and no text under 12px', async ({ page }) => {
	await setup(page, { skin: 'compact' }, PAGE);
	await openMenu(page);
	const res = await page.evaluate(() => {
		const small: string[] = [];
		for (const el of Array.from(document.querySelectorAll<HTMLElement>('.bf-editor button, .bf-editor [role="menuitem"], .bf-editor input, .bf-editor select'))) {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || el.closest('.bf-sr-only')) continue;
			if (r.width < 24 || r.height < 24) small.push(`${el.className || el.tagName} ${r.width}x${r.height}`);
		}
		const tiny: string[] = [];
		for (const el of Array.from(document.querySelectorAll<HTMLElement>('.bf-editor *'))) {
			if (!el.closest('svg') && el.childNodes.length && Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim())) {
				const fs = parseFloat(getComputedStyle(el).fontSize);
				if (fs < 12 && !el.closest('.bf-sr-only')) tiny.push(`${el.className} ${fs}`);
			}
		}
		const tb = document.querySelector('.bf-toolbar .bf-tbtn')!.getBoundingClientRect();
		return { small, tiny, tbtn: tb.height };
	});
	expect(res.small).toEqual([]);
	expect(res.tiny).toEqual([]);
	// Denser than the default's 32px
	expect(res.tbtn).toBeLessThan(32);
});

test('high contrast: 3px focus rings, 2px clear, and two-tone canvas handles', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard');
	const canvas = await setup(page, { skin: 'contrast' }, PAGE);
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('Alt+F10');
	const ring = await page.evaluate(() => {
		const cs = getComputedStyle(document.activeElement!);
		return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset];
	});
	expect(ring).toEqual(['solid', '3px', '2px']);
	await canvas.locator('[data-bf-content]').first().click();
	const handle = await (await canvasFrame(page)).evaluate(() => {
		const cs = getComputedStyle(document.querySelector('.bf-row-handle')!);
		return [cs.backgroundColor, cs.color, cs.boxShadow];
	});
	expect(handle[0]).toBe('rgb(0, 0, 0)');
	expect(handle[1]).toBe('rgb(255, 255, 255)');
	expect(handle[2]).toContain('rgb(255, 255, 255)');
});

test('glass: translucent and blurred, solid in forced colours', async ({ page, browserName }) => {
	await setup(page, { skin: 'glass' }, PAGE);
	await openMenu(page);
	const menu = () =>
		page.evaluate(() => {
			const cs = getComputedStyle(document.querySelector('.bf-menu')!);
			return { bg: cs.backgroundColor, filter: cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter') };
		});
	const glass = await menu();
	expect(glass.bg).toMatch(/rgba\(255, 255, 255, 0\.65\)|color\(srgb 1 1 1 \/ 0\.65\)/);
	expect(glass.filter).toContain('blur(32px)');
	// The docked toolbar stays more opaque than the floating menu
	const header = await page.evaluate(() => getComputedStyle(document.querySelector('.bf-header')!).backgroundColor);
	expect(header).toMatch(/rgba\(255, 255, 255, 0\.8\)|color\(srgb 1 1 1 \/ 0\.8\)/);
	test.skip(browserName !== 'chromium', 'Forced colours are emulated in Chromium');
	await page.emulateMedia({ forcedColors: 'active' });
	const solid = await menu();
	expect(solid.filter).toBe('none');
	expect(solid.bg).not.toMatch(/0\.65\)/);
});

test('glass: solid surfaces when the user asks for less transparency', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'Emulated through the Chrome DevTools Protocol');
	await setup(page, { skin: 'glass' }, PAGE);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
	expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
	const header = await page.evaluate(() => {
		const cs = getComputedStyle(document.querySelector('.bf-header')!);
		return { bg: cs.backgroundColor, filter: cs.backdropFilter };
	});
	expect(header).toEqual({ bg: 'rgb(255, 255, 255)', filter: 'none' });
	await openMenu(page);
	expect(await page.evaluate(() => getComputedStyle(document.querySelector('.bf-menu')!).backgroundColor)).toBe('rgb(255, 255, 255)');
});

for (const theme of ['light', 'dark'] as const) {
	test(`the skins demo page, ${theme}: every skin switches, and the page and editor meet AA`, async ({ page }) => {
		await page.goto(`demo/skins.html?skin=default&theme=${theme}`);
		await page.evaluate(() => (window as any).editor.ready);
		for (const skin of ['Glass', 'Compact', 'High contrast', 'Default']) {
			await page.getByLabel(skin, { exact: true }).check();
			const id = { Glass: 'glass', Compact: 'compact', 'High contrast': 'contrast', Default: 'default' }[skin];
			await expect(page.locator('.bf-editor')).toHaveAttribute('data-bf-skin', id!);
			expect(await axe(page), skin).toEqual([]);
		}
	});
}

/** The computed look of the first row handle and "+" button in the canvas. */
const chips = async (page: Page) =>
	(await canvasFrame(page)).evaluate(() => {
		const look = (sel: string) => {
			const cs = getComputedStyle(document.querySelector(sel)!);
			return { bg: cs.backgroundColor, color: cs.color, filter: cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter'), radius: cs.borderTopLeftRadius };
		};
		return { handle: look('.bf-row-handle'), add: look('.bf-gap-add') };
	});

test('glass on the canvas: frosted handle chips that turn into the accent chip, two-tone in a dark preview', async ({ page, isMobile }) => {
	const canvas = await setup(page, { skin: 'glass' }, PAGE);
	await expect(canvas.locator('.bf-root')).toHaveClass(/\bbf-skin-glass\b/);
	await canvas.locator('[data-bf-content]').first().click();
	const a = await chips(page);
	expect(a.handle.bg).toMatch(/rgba\(255, 255, 255, 0\.72\)|color\(srgb 1 1 1 \/ 0\.72\)/);
	expect(a.handle.filter).toContain('blur(10px)');
	expect(a.add.radius).toBe('50%');
	await expect(canvas.locator('.bf-row-handle').first()).toBeVisible();
	if (!isMobile) {
		await canvas.locator('.bf-row-handle').first().hover();
		await expect.poll(async () => (await chips(page)).handle.bg).toBe('rgb(47, 107, 211)');
	}
	await page.evaluate(() => (window as any).ed.setColorMode('dark'));
	await expect.poll(async () => (await chips(page)).add.bg).toMatch(/rgba\(15, 23, 42, 0\.66\)|color\(srgb/);
	expect(await axe(await canvasFrame(page), '.bf-root')).toEqual([]);
});

test('glass on the canvas: solid chips with less transparency, system colours in forced colours', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'Emulated in Chromium');
	const canvas = await setup(page, { skin: 'glass' }, PAGE);
	await canvas.locator('[data-bf-content]').first().click();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
	await expect.poll(async () => (await chips(page)).add).toMatchObject({ bg: 'rgb(255, 255, 255)', filter: 'none' });
	await cdp.send('Emulation.setEmulatedMedia', { features: [] });
	await page.emulateMedia({ forcedColors: 'active' });
	await expect.poll(async () => (await chips(page)).add.filter).toBe('none');
	expect((await chips(page)).add.bg).not.toMatch(/0\.72\)/);
});
