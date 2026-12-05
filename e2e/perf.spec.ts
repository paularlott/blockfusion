import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { TWO_COLS, setup } from './helpers';

test('bundle stays within its size budget', async ({}, info) => {
	test.skip(info.project.name !== 'chrome', 'Once is enough');
	const gz = (f: string) => gzipSync(readFileSync(f)).length;
	// Compressed size, as a server sends it. Raise these deliberately.
	// 112: find and replace, tables, embeds, page checker, outline and status bar, special
	// characters and link styles, skins and drafts (75KB before them); 120: table and cell styling;
	// 121: the editing fixes (typing lines, quotes, ArrowDown past blocks, clean copies, spaces);
	// 123: inline styles turned off while typing, alignment and quotes done by the editor;
	// 137-161: the new editing core (src/edit) built beside the legacy execCommand code (160.5KB at its largest);
	// 154: the rewritten editing core alone, the legacy code and phase flags removed (152.5KB);
	// 156: fixes from the first bug hunt on the new core (joins, dividers, icons, table arrows, clipboard) (154KB).
	// 160: round-2 hunt fixes: clipboard context, cell paste, composition, table and divider navigation (157.2KB).
	// 170: Markdown columns: the HTML to Markdown writer, the Markdown parser and the text area (168.6KB, 9.9KB of it theirs).
	// 172: block previews in the block menu (170.2KB).
	// 173: column order, and canvas fixes for empty wrappers, spacers and rows thinner than a pointer target (172.1KB).
	// 174: classes and inline style in the image dialog, and Edit HTML… for a row (173.7KB).
	// 177: spacer rows: the Spacer choice, the canvas's minus and plus, the row menu items (175.9KB).
	// CSS 9: the glass skin's chips, rims and sheen (8.2KB with them)
	expect(gz('dist/blockfusion.js')).toBeLessThan(177 * 1024);
	expect(gz('dist/blockfusion.css')).toBeLessThan(9 * 1024);
	expect(gz('dist/blockfusion-assistant.js')).toBeLessThan(24 * 1024);
});

test('a long page loads and types quickly', async ({ page }, info) => {
	test.skip(info.project.name === 'phone', 'Desktop numbers');
	const html = Array.from({ length: 200 }, (_, i) => TWO_COLS(`<h2>Section ${i}</h2><p>Paragraph ${i} with <strong>some</strong> text.</p>`, `<p>Second column ${i}</p>`)).join('');
	await page.goto('e2e/harness.html');
	const ms = await page.evaluate(async (h) => {
		const t = performance.now();
		await (window as any).make({}, h);
		return performance.now() - t;
	}, html);
	console.log(`${info.project.name}: 200 rows loaded in ${Math.round(ms)} ms`);
	expect(ms).toBeLessThan(3000);
	const canvas = page.frameLocator('iframe.bf-canvas');
	const last = canvas.locator('[data-bf-content] p').last();
	await last.scrollIntoViewIfNeeded();
	await last.click();
	const t = Date.now();
	await page.keyboard.type('quick brown fox ');
	const each = (Date.now() - t) / 16;
	console.log(`${info.project.name}: ${each.toFixed(1)} ms a key`);
	expect(each).toBeLessThan(50);
});
