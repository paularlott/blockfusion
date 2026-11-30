import { expect, test, type Page } from '@playwright/test';
import { ROW, compact } from './helpers';

/** The editor with the assistant bundle and a stand-in provider that puts "NEW " before the text. */
async function open(page: Page, html: string) {
	await page.goto('e2e/harness-ai.html');
	await page.evaluate((h) => {
		const w = window as any;
		return w.make(
			{
				assistant: {
					name: 'Stand-in',
					rewrite: async (r: { text: string }) => {
						await new Promise((x) => setTimeout(x, 30));
						return 'NEW ' + r.text;
					},
					chat: async () => ({ text: 'Hello', calls: [] }),
				},
				assistantChat: true,
			},
			h,
		);
	}, html);
	await expect(page.locator('.bf-editor')).toBeVisible();
	return page.frameLocator('iframe.bf-canvas');
}

/** Run the first quick action on the block the caret is in, and accept the result. */
async function improve(page: Page) {
	await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
	await page.getByRole('button', { name: 'Assistant actions' }).click();
	await page.getByRole('menu').getByRole('menuitem').first().click();
	const dlg = page.getByRole('dialog');
	await expect(dlg.getByRole('button', { name: /Replace/ })).toBeEnabled({ timeout: 5000 });
	await dlg.getByRole('button', { name: /Replace/ }).click();
	await expect(dlg).toBeHidden();
}

const cases: Array<[string, string, string, string]> = [
	['a table caption', '<table class="table"><caption>Caption words</caption><tbody><tr><td>x</td></tr></tbody></table>', 'caption', '<caption>NEW Caption words</caption>'],
	['a table cell', '<table class="table"><tbody><tr><td>Cell words</td><td>y</td></tr></tbody></table>', 'td >> nth=0', '<td>NEW Cell words</td>'],
	['a definition term', '<dl><dt>Term words</dt><dd>Meaning</dd></dl>', 'dt', '<dt>NEW Term words</dt>'],
	['a definition', '<dl><dt>Term</dt><dd>Meaning words</dd></dl>', 'dd', '<dd>NEW Meaning words</dd>'],
];

for (const [what, html, sel, want] of cases) {
	test(`a quick action rewrites ${what}`, async ({ page }) => {
		const canvas = await open(page, ROW(`${html}<p>After</p>`));
		await canvas.locator(sel).click();
		await improve(page);
		await expect.poll(() => compact(page)).toContain(want);
		expect(await compact(page)).toContain('<p>After</p>');
	});
}
