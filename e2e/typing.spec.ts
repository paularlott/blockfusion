/**
 * Typing, input methods and dictation (phase P6, src/edit/typing.ts).
 *
 * Composition is driven through the Chrome DevTools Protocol
 * (Input.imeSetComposition, then Input.insertText to commit): Chromium only,
 * desktop. Each composition must be one undo step, nothing may be normalised
 * while it runs (the page-wide counter __bfNormaliseCalls), and no
 * zero-width character may reach the saved HTML. Real input methods (Japanese,
 * Korean, Chinese, dead keys, Android keyboards) are on the manual checklist
 * in docs/development.md.
 */
import { expect, type CDPSession, type Page } from '@playwright/test';
import { test } from './regressions/fixture';
import { colHtml, load, settle } from './editing';
import { table } from './matrix/tables/contexts';

const steps = (page: Page) => page.evaluate(() => (window as any).ed.history.size.undo as number);
const normalised = (page: Page) => page.evaluate(() => ((globalThis as any).__bfNormaliseCalls ?? 0) as number);
const undo = (page: Page) => page.evaluate(() => (window as any).ed.undo());

/** Compose `parts` (each an update of the composition), then commit `commit`, or cancel with null. Returns the normalise count during it. */
async function compose(page: Page, cdp: CDPSession, parts: string[], commit: string | null): Promise<number> {
	const before = await normalised(page);
	for (const p of parts) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
	await settle(page, 30);
	const during = (await normalised(page)) - before;
	const composing = await page.evaluate(() => (window as any).ed.composing as boolean);
	expect(composing).toBe(true);
	if (commit === null) await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
	else await cdp.send('Input.insertText', { text: commit });
	await settle(page);
	return during;
}

test.describe('composition (Chromium, CDP)', () => {
	test.beforeEach(({ browserName, isMobile }) => {
		test.skip(browserName !== 'chromium' || isMobile, 'Input.imeSetComposition through the Chrome DevTools Protocol');
	});

	// `edits`: transactions the editor runs at compositionstart (a range across nodes is deleted first)
	const cases: Array<{ name: string; html: string; before?: (page: Page) => Promise<void>; want: string; undone?: string; edits?: number }> = [
		{ name: 'in a paragraph', html: '<p>ab|</p>', want: '<p>ab日本</p>' },
		{ name: 'in an empty paragraph', html: '<p>one</p><p>|<br></p>', want: '<p>one</p><p>日本</p>' },
		{ name: 'in a table cell', html: `<p>x</p>${table('cell|')}`, want: `<p>x</p>${table('cell日本')}` },
		{ name: 'in a caption', html: '<table class="table"><caption>Cap|</caption><tbody><tr><td>a</td></tr></tbody></table>', want: '<table class="table"><caption>Cap日本</caption><tbody><tr><td>a</td></tr></tbody></table>' },
		{
			name: 'in the typing line after a final table',
			html: `<p>x</p>${table('one|')}`,
			before: async (page) => {
				await page.keyboard.press('ArrowDown');
				await settle(page);
			},
			want: `<p>x</p>${table('one')}<p>日本</p>`,
			undone: `<p>x</p>${table('one')}`,
		},
		{ name: 'between two tables', html: `${table('a')}|${table('b')}`, want: `${table('a')}<p>日本</p>${table('b')}` },
		{ name: 'over a range across an inline edge', html: '<p>a[b<strong>c]d</strong></p>', want: '<p>a日本<strong>d</strong></p>', edits: 1 },
	];
	for (const c of cases) {
		test(`compose ${c.name}: one undo step, nothing normalised while composing`, async ({ page }) => {
			const loaded = await load(page, c.html);
			await c.before?.(page);
			const n = await steps(page);
			const cdp = await page.context().newCDPSession(page);
			expect(await compose(page, cdp, ['に', 'にほ'], '日本')).toBe(c.edits ?? 0);
			await expect.poll(() => colHtml(page)).toBe(c.want);
			expect(await colHtml(page)).not.toMatch(/[​-‍﻿]/);
			expect(await steps(page)).toBe(n + 1);
			await undo(page);
			await settle(page);
			expect(await colHtml(page)).toBe(c.undone ?? loaded.initial[0]);
		});
	}

	test('with stored marks: the composed text takes them, one step, no zero-width characters', async ({ page }) => {
		await load(page, '<p>ab|</p>');
		await page.keyboard.press('ControlOrMeta+b');
		await settle(page);
		const n = await steps(page);
		const cdp = await page.context().newCDPSession(page);
		expect(await compose(page, cdp, ['か', 'かな'], 'かな')).toBe(0);
		await expect.poll(() => colHtml(page)).toBe('<p>ab<strong>かな</strong></p>');
		expect(await steps(page)).toBe(n + 1);
		// Typing on carries the marks
		await page.keyboard.type('x');
		await expect.poll(() => colHtml(page)).toBe('<p>ab<strong>かなx</strong></p>');
		expect(await page.evaluate(() => (window as any).ed.getHTML() as string)).not.toMatch(/[​-‍﻿]/);
		await undo(page);
		await settle(page);
		expect(await colHtml(page)).toBe('<p>ab</p>');
	});

	test('with bold turned off inside bold: the composed text is not bold', async ({ page }) => {
		await load(page, '<p><strong>bo|ld</strong></p>');
		await page.keyboard.press('ControlOrMeta+b');
		await settle(page);
		const cdp = await page.context().newCDPSession(page);
		await compose(page, cdp, ['x'], 'x');
		await expect.poll(() => colHtml(page)).toBe('<p><strong>bo</strong>x<strong>ld</strong></p>');
	});

	test('cancelled: nothing changes, no undo step, and the stored marks still wait', async ({ page }) => {
		await load(page, '<p>ab|</p>');
		await page.keyboard.press('ControlOrMeta+b');
		await settle(page);
		const n = await steps(page);
		const cdp = await page.context().newCDPSession(page);
		await compose(page, cdp, ['か'], null);
		await expect.poll(() => colHtml(page)).toBe('<p>ab</p>');
		expect(await steps(page)).toBe(n);
		await page.keyboard.type('x');
		await expect.poll(() => colHtml(page)).toBe('<p>ab<strong>x</strong></p>');
	});

	test('two compositions in a row (Korean style) are kept, each normalised only at its end', async ({ page }) => {
		await load(page, '<p>|<br></p>');
		const cdp = await page.context().newCDPSession(page);
		expect(await compose(page, cdp, ['ㅎ', '하', '한'], '한')).toBe(0);
		expect(await compose(page, cdp, ['ㄱ', '그', '글'], '글')).toBe(0);
		await expect.poll(() => colHtml(page)).toBe('<p>한글</p>');
	});

	test('in the empty page: the composed text starts a row', async ({ page }) => {
		await page.goto('e2e/harness.html');
		await page.evaluate(() => (window as any).make({}, ''));
		await page.frameLocator('iframe.bf-canvas').locator('.bf-pending-row').click();
		const cdp = await page.context().newCDPSession(page);
		for (const p of ['に', 'にほ']) await cdp.send('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
		await cdp.send('Input.insertText', { text: '日本' });
		await expect.poll(() => page.evaluate(() => (window as any).ed.getDoc().rows.length)).toBe(1);
		await expect.poll(() => colHtml(page)).toBe('<p>日本</p>');
	});
});

test.describe('dictation (a fake recogniser)', () => {
	async function dictating(page: Page, html: string) {
		await page.goto('e2e/harness.html');
		await page.evaluate(async (h) => {
			const w = window as any;
			w.__dict = null;
			const provider = {
				name: 'fake',
				start(handlers: unknown) {
					w.__dict = handlers;
					return { stop() {} };
				},
			};
			await w.make({ dictation: provider }, `<div class="row"><div class="col-md-12">${h}</div></div>`);
		}, html);
		await settle(page);
	}
	const caretAtEnd = (page: Page) =>
		page.evaluate(() => {
			const ed = (window as any).ed;
			const root = ed.canvas.content(ed.getDoc().rows[0].cols[0].id) as HTMLElement;
			root.focus();
			const p = root.querySelector('p')!;
			ed.canvas.doc.getSelection().collapse(p.lastChild, (p.lastChild as Text).length);
		});
	const say = (page: Page, kind: 'onInterim' | 'onFinal', text: string) => page.evaluate(([k, t]) => (window as any).__dict[k](t), [kind, text] as const);

	test('interim words are never saved; final words are typing with commands; delete last', async ({ page }) => {
		await dictating(page, '<p>Hello</p>');
		await caretAtEnd(page);
		await settle(page);
		const n = await steps(page);
		await page.evaluate(() => (window as any).ed.exec('dictate'));
		await expect.poll(() => page.evaluate(() => !!(window as any).__dict)).toBe(true);
		await say(page, 'onInterim', 'big wor');
		await settle(page);
		// Shown in the canvas, never in what is saved
		expect(await page.evaluate(() => (window as any).ed.canvas.doc.querySelector('.bf-dictation')?.textContent)).toContain('big wor');
		expect(await colHtml(page)).toBe('<p>Hello</p>');
		expect(await page.evaluate(() => (window as any).ed.getHTML() as string)).not.toContain('wor');
		await say(page, 'onFinal', 'big world new paragraph second line');
		await settle(page);
		expect(await colHtml(page)).toBe('<p>Hello big world</p><p>second line</p>');
		expect(await page.evaluate(() => (window as any).ed.getHTML() as string)).not.toMatch(/bf-dictation|[​-‍﻿]/);
		await say(page, 'onFinal', 'delete last');
		await settle(page);
		expect(await colHtml(page)).toMatch(/^<p>Hello big world<\/p>(<p><br><\/p>)?$/);
		// Stop: the marker goes, the caret stays
		await page.evaluate(() => (window as any).ed.exec('dictate'));
		await settle(page);
		expect(await page.evaluate(() => (window as any).ed.canvas.doc.querySelector('.bf-dictation'))).toBeNull();
		// Undo goes back through what was dictated to where it started
		while ((await steps(page)) > n) await undo(page);
		await settle(page);
		expect(await colHtml(page)).toBe('<p>Hello</p>');
	});

	test('selected text is replaced by what is said', async ({ page }) => {
		await dictating(page, '<p>one two three</p>');
		await page.evaluate(() => {
			const ed = (window as any).ed;
			const root = ed.canvas.content(ed.getDoc().rows[0].cols[0].id) as HTMLElement;
			root.focus();
			const t = root.querySelector('p')!.firstChild!;
			ed.canvas.doc.getSelection().setBaseAndExtent(t, 4, t, 7);
		});
		await settle(page);
		await page.evaluate(() => (window as any).ed.exec('dictate'));
		await say(page, 'onFinal', '2');
		await settle(page);
		expect(await colHtml(page)).toBe('<p>one 2 three</p>');
	});
});
