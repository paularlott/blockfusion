/**
 * The documentation's screenshots (docs/images/*.png), taken from the built
 * editor in Chrome on scripts/screenshots.html, so they can be made again
 * after the editor changes:
 *
 *   npm run build && npm run screenshots
 *   npm run screenshots -- table find      only the shots named
 *
 * Every shot uses the same viewport and scale, Bootstrap 5 and the same
 * restaurant page. The assistant is shown with a stand-in provider, so no
 * model is needed. Uses Playwright (a dev dependency) and Chrome, falling
 * back to Playwright's Chromium.
 */
import { createServer } from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const OUT = join(ROOT, 'docs/images');
const VIEWPORT = { width: 1400, height: 960 };
const SCALE = 2;
const SKINS = ['default', 'glass', 'compact', 'contrast'];
const SKIN_NAMES = { default: 'Default', glass: 'Glass', compact: 'Compact', contrast: 'High contrast' };
const THEMES = ['light', 'dark'];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** A static server for the repository, on a free port. */
function serve() {
	const server = createServer(async (req, res) => {
		const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
		const file = join(ROOT, path);
		if (!file.startsWith(ROOT)) return res.writeHead(403).end();
		try {
			if (!(await stat(file)).isFile()) throw new Error();
			res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
			res.end(await readFile(file));
		} catch {
			res.writeHead(404).end();
		}
	});
	return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

async function launch() {
	try {
		return await chromium.launch({ channel: 'chrome' });
	} catch {
		return chromium.launch();
	}
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/** A page with the editor on it, ready, with the caret in `click` if given. */
async function open(browser, base, { theme = 'light', skin = 'default', art = false, assistant = false, height, viewport = VIEWPORT, scale = SCALE } = {}) {
	const context = await browser.newContext({ viewport, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce' });
	const page = await context.newPage();
	const q = new URLSearchParams({ theme, skin });
	if (art) q.set('art', '1');
	if (assistant) q.set('assistant', '1');
	if (height) q.set('height', height);
	await page.goto(`${base}/scripts/screenshots.html?${q}`);
	await page.evaluate(() => window.editor.ready);
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('img').first().waitFor();
	await page.evaluate(() => document.fonts.ready);
	return { page, canvas, close: () => context.close() };
}

/** Let layout, popups and tooltips settle, and move the pointer out of the way. */
async function settle(page) {
	await page.mouse.move(2, 2);
	await page.evaluate(() => window.scrollTo(0, 0));
	await page.waitForTimeout(400);
}

/** The union of element boxes (page coordinates; canvas elements offset by the iframe), padded and kept in the viewport. */
async function region(page, boxes, pad = 24) {
	const rects = [];
	for (const b of boxes) {
		const r = await b.boundingBox();
		if (r) rects.push(r);
	}
	const vp = page.viewportSize();
	const x = Math.max(0, Math.min(...rects.map((r) => r.x)) - pad);
	const y = Math.max(0, Math.min(...rects.map((r) => r.y)) - pad);
	const right = Math.min(vp.width, Math.max(...rects.map((r) => r.x + r.width)) + pad);
	const bottom = Math.min(vp.height, Math.max(...rects.map((r) => r.y + r.height)) + pad);
	return { x, y, width: right - x, height: bottom - y };
}

async function shot(page, name, clip) {
	await settle(page);
	const path = join(OUT, `${name}.png`);
	await page.screenshot({ path, clip, animations: 'disabled', caret: 'hide' });
	console.log(`  ${name}.png`);
	return path;
}

/** Put the caret at the end of the text of a canvas element. */
async function caretIn(canvas, selector, text) {
	const el = canvas.locator(selector, text ? { hasText: text } : {}).first();
	await el.click();
	await el.press('End');
}

const shots = {
	/** The editor, light and dark: the README's picture. */
	async editor(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await caretIn(canvas, 'h3', 'prices');
			const box = await page.locator('.bf-editor').boundingBox();
			await shot(page, `editor-${theme}`, { x: 0, y: 0, width: VIEWPORT.width, height: Math.min(VIEWPORT.height, box.y + box.height + 16) });
			await close();
		}
	},

	/** Each skin with the Insert menu open, four to a picture, one picture a theme, over a colourful page. */
	async skins(browser, base) {
		const tile = { width: 1000, height: 620 };
		for (const theme of THEMES) {
			const tiles = [];
			for (const skin of SKINS) {
				const { page, canvas, close } = await open(browser, base, { theme, skin, art: true, height: '430px', viewport: tile, scale: 1 });
				await caretIn(canvas, 'h2');
				await page.waitForTimeout(600); // the canvas scrolls the active row into view
				await page.locator('iframe.bf-canvas').evaluate((f) => f.contentWindow.scrollTo(0, 0));
				await page.getByRole('button', { name: 'Insert', exact: true }).click();
				await page.getByRole('menu').waitFor();
				await settle(page);
				// The editor only: the page's colours show through the glass skin, not around every tile
				const box = await page.locator('.bf-editor').boundingBox();
				const clip = { x: box.x, y: box.y, width: box.width, height: Math.min(tile.height - box.y, box.height) };
				tiles.push({ skin, size: clip, png: (await page.screenshot({ clip, animations: 'disabled', caret: 'hide' })).toString('base64') });
				await close();
			}
			await composite(browser, theme, tiles, tile, `skins-${theme}`);
		}
	},

	/** The table bar with its Properties menu open. */
	async table(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await canvas.locator('td').first().click();
			const bar = page.locator('.bf-tablebar');
			await bar.waitFor();
			await bar.getByRole('button', { name: 'Properties', exact: true }).click();
			const menu = page.getByRole('menu', { name: 'Properties' });
			await menu.waitFor();
			const iframe = page.locator('iframe.bf-canvas');
			const table = await canvas.locator('table').boundingBox();
			const frame = await iframe.boundingBox();
			const clip = await region(page, [bar, menu]);
			// Down to the end of the table
			const bottom = Math.min(VIEWPORT.height, frame.y + table.y + table.height + 24);
			clip.x = Math.max(0, frame.x + table.x - 80);
			clip.width = Math.min(VIEWPORT.width - clip.x, table.width + 160);
			clip.height = bottom - clip.y;
			await shot(page, `table-bar-${theme}`, clip);
			await close();
		}
	},

	/** Find and replace, with a search and a replacement typed. */
	async find(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await caretIn(canvas, 'h2');
			await page.keyboard.press(`${MOD}+f`);
			const find = page.getByRole('textbox', { name: 'Find', exact: true });
			await find.fill('soup');
			await page.getByRole('button', { name: 'Toggle replace' }).click();
			await page.getByRole('textbox', { name: 'Replace with' }).fill('broth');
			await find.focus();
			await find.press('Enter');
			const editor = await page.locator('.bf-editor').boundingBox();
			await shot(page, `find-${theme}`, { x: 0, y: 0, width: VIEWPORT.width, height: Math.min(VIEWPORT.height, editor.y + 620) });
			await close();
		}
	},

	/** The block menu (Insert › Block…). */
	async blocks(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await caretIn(canvas, 'h2');
			await page.getByRole('button', { name: 'Insert', exact: true }).click();
			await page.getByRole('menuitem', { name: /^Block…/ }).click();
			await page.locator('.bf-blocks, [role="dialog"]').first().waitFor();
			await page.waitForTimeout(600); // the block previews
			await shot(page, `blocks-${theme}`);
			await close();
		}
	},

	/** The Insert menu. */
	async insert(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await caretIn(canvas, 'h2');
			const button = page.getByRole('button', { name: 'Insert', exact: true });
			await button.click();
			const menu = page.getByRole('menu');
			await menu.waitFor();
			const clip = await region(page, [button, menu], 32);
			clip.x = Math.max(0, clip.x - 200);
			clip.width = Math.min(VIEWPORT.width - clip.x, clip.width + 400);
			await shot(page, `insert-menu-${theme}`, clip);
			await close();
		}
	},

	/** The image bar on a selected image. */
	async image(browser, base) {
		for (const theme of THEMES) {
			const { page, canvas, close } = await open(browser, base, { theme });
			await canvas.locator('img').first().click();
			const bar = page.locator('.bf-imagebar');
			await bar.waitFor();
			await bar.getByRole('button', { name: /^Size/ }).click();
			const menu = page.getByRole('menu');
			await menu.waitFor();
			const iframe = await page.locator('iframe.bf-canvas').boundingBox();
			const img = await canvas.locator('img').first().boundingBox();
			const clip = await region(page, [bar, menu], 32);
			const right = Math.min(VIEWPORT.width, Math.max(clip.x + clip.width, iframe.x + img.x + img.width + 32));
			const bottom = Math.min(VIEWPORT.height, Math.max(clip.y + clip.height, iframe.y + img.y + img.height + 32));
			clip.x = Math.min(clip.x, iframe.x + img.x - 32);
			clip.width = right - clip.x;
			clip.height = bottom - clip.y;
			await shot(page, `image-bar-${theme}`, clip);
			await close();
		}
	},

	/** An assistant action's suggestion, from a stand-in provider. */
	async assistant(browser, base) {
		const { page, canvas, close } = await open(browser, base, { assistant: true });
		await caretIn(canvas, 'ul + p');
		await page.getByRole('button', { name: 'Assistant actions' }).click();
		await page.getByRole('menuitem', { name: 'Improve writing' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: /Replace/ }).waitFor();
		await page.waitForFunction(() => !document.querySelector('dialog[open] button.bf-btn-primary[disabled]'));
		await shot(page, 'assistant');
		await close();
	},
};

/** Four tiles in a 2×2 grid, each labelled with its skin. */
async function composite(browser, theme, tiles, tile, name) {
	const gap = 16;
	const label = 28;
	tile = tiles[0].size;
	const width = tile.width * 2 + gap * 3;
	const height = (tile.height + label) * 2 + gap * 3;
	const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
	const page = await context.newPage();
	const dark = theme === 'dark';
	await page.setContent(`<!doctype html><style>
		body { margin: 0; padding: ${gap}px; display: grid; grid-template-columns: 1fr 1fr; gap: ${gap}px; background: ${dark ? '#0b1118' : '#eef1f5'}; color: ${dark ? '#e6edf3' : '#0f172a'}; font: 600 17px/${label}px system-ui, sans-serif; }
		figure { margin: 0; } figcaption { height: ${label}px; }
		img { display: block; width: ${tile.width}px; height: ${tile.height}px; object-fit: cover; object-position: top left; }
	</style>${tiles.map((t) => `<figure><figcaption>${SKIN_NAMES[t.skin]}</figcaption><img src="data:image/png;base64,${t.png}"></figure>`).join('')}`);
	await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
	await page.screenshot({ path: join(OUT, `${name}.png`) });
	console.log(`  ${name}.png`);
	await context.close();
}

const wanted = process.argv.slice(2);
const unknown = wanted.filter((w) => !shots[w]);
if (unknown.length) {
	console.error(`Unknown shot: ${unknown.join(', ')}. Shots: ${Object.keys(shots).join(', ')}`);
	process.exit(1);
}
await mkdir(OUT, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launch();
try {
	for (const [id, take] of Object.entries(shots)) {
		if (wanted.length && !wanted.includes(id)) continue;
		console.log(id);
		await take(browser, base);
	}
} finally {
	await browser.close();
	server.close();
}
