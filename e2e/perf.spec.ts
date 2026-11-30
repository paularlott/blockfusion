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
	// 137: the new editing core (src/edit: schema, positions, normaliser, transactions) beside
	// the legacy code it replaces, until P8 removes that and sets the budget again;
	// 143: the inline model and stored marks wired in (runs.ts was tree-shaken before P3).
	// 151: the block transforms (blocks.ts) and structural input (dom.ts, structural.ts) in use beside the legacy code;
	// 157: P3, P4 and P5 together (marks, blocks, structural input) beside the legacy code; P8 removes that and resets it.
	// 158: P7's block cache, text history entries and grouping rules.
	// 160: P6 typing, input methods and spaces (src/edit/typing.ts) beside the legacy code.
	// 161: P6 and P7 together (160.5KB); P8 removes the legacy code and resets it.
	// CSS 9: the glass skin's chips, rims and sheen (8.2KB with them)
	expect(gz('dist/blockfusion.js')).toBeLessThan(161 * 1024);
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
