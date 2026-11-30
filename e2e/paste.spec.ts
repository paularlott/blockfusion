import { expect, test, type Page } from '@playwright/test';
import { ROW, compact, setup } from './helpers';

/**
 * Paste through a paste event at the caret. A scripted event can't use the
 * real clipboard (and Firefox ignores clipboardData given to one), so the
 * data is attached to the event the way the browser presents it.
 */
async function paste(page: Page, data: Record<string, string>) {
	const frame = page.frameLocator('iframe.bf-canvas');
	await frame.locator('[data-bf-content]').first().evaluate((el, d) => {
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		const clipboardData = { getData: (t: string) => d[t] ?? '', types: Object.keys(d), files: [] as File[] };
		Object.defineProperty(e, 'clipboardData', { value: clipboardData });
		(el.ownerDocument.getSelection()?.focusNode?.parentElement ?? el).dispatchEvent(e);
	}, data);
}

test('an empty clipboard leaves the text alone', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p>Keep</p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await paste(page, {});
	await page.waitForTimeout(100);
	expect(await compact(page)).toContain('<p>Keep</p>');
});

const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body>
<p class=MsoNormal style='margin-bottom:0cm'><b><span style='font-family:Calibri'>Heading text</span></b><o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]>First point<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]>Second point<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
</body></html>`;

test('Word paste is cleaned: lists, no Office markup, no blank paragraphs', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p><br></p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await paste(page, { 'text/html': WORD, 'text/plain': 'Heading text\nFirst point\nSecond point' });
	await expect.poll(() => compact(page)).toContain('<li>First point</li><li>Second point</li>');
	const html = await compact(page);
	expect(html).not.toMatch(/Mso|mso-|<o:p|font-family|&nbsp;<\/p>|<p>\s*<\/p>/);
	expect(html).toContain('<strong>Heading text</strong>');
});

test('plain text: blank lines make paragraphs', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p><br></p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await paste(page, { 'text/plain': 'One\n\nTwo' });
	await expect.poll(() => compact(page)).toMatch(/<p>One<\/p><p>Two<\/p>/);
});

test('scripts and event handlers in pasted HTML are dropped', async ({ page }) => {
	const canvas = await setup(page, {}, ROW('<p><br></p>'));
	await canvas.locator('[data-bf-content] p').first().click();
	await paste(page, { 'text/html': '<p onclick="alert(1)">Safe <a href="javascript:alert(1)">link</a></p><script>alert(2)</script>' });
	await expect.poll(() => compact(page)).toContain('Safe');
	const html = await compact(page);
	expect(html).not.toMatch(/onclick|javascript:|<script/);
});
