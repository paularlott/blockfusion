/**
 * Round 3 (fixed in 98186e2): a list made on a new line, author <div>s
 * rewritten, paste above a leading table, an erased typing line saved,
 * leaving a quote with Enter, ArrowDown past a trailing embed (Firefox),
 * WebKit's spans on paste, Firefox's align=, editor markers in copies,
 * &nbsp; left beside inline elements.
 */
import { caretAt, colBlocks, colHtml, load, paste, settle } from '../editing';
import { T, YT, YT_SAVED, expect, test } from './fixture';

test('R3-1 new line, bulleted list, two items, Enter twice: the list ends and typing goes after it', async ({ page }) => {
	await load(page, '<p>Intro text.|</p>');
	await page.keyboard.press('Enter');
	await page.keyboard.press('ControlOrMeta+Shift+8');
	await settle(page);
	await page.keyboard.type('One');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Two');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('After');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>Intro text.</p><ul><li>One</li><li>Two</li></ul><p>After</p>');
});

test('R3-2 the author\'s divs survive typing elsewhere in the column', async ({ page }) => {
	await load(page, '<div>Plain div line</div><div class="box">Boxed</div><p>para|</p>');
	await page.keyboard.type('X');
	await settle(page);
	expect(await colHtml(page)).toBe('<div>Plain div line</div><div class="box">Boxed</div><p>paraX</p>');
});

test('R3-3 paste above a leading table goes before it', async ({ page, isMobile, browserName }) => {
	test.skip(isMobile, 'Arrow keys');
	// Firefox: ArrowUp from the second table's cell twice stays in the first cell, so the paste goes there
	test.fail(browserName === 'firefox', 'R3-3 (Firefox): the caret never reaches the place above a leading table');
	await load(page, `${T('a')}${T('b|')}<p>end</p>`);
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	await settle(page);
	await paste(page, { 'text/html': '<p>Pasted <b>line</b></p>', 'text/plain': 'Pasted line' });
	// Where it went; the white space the paste adds to the tables is NEW-2 below
	const blocks = await page.evaluate((h) => (window as any).bfTest.topBlocks(h, document), await colHtml(page));
	expect(blocks.map((b: string) => b.replace(/\n/g, ''))).toEqual(['<p>Pasted <strong>line</strong></p>', T('a'), T('b'), '<p>end</p>']);
});

test('NEW-2 a paste changes nothing outside the place it goes in (no re-formatting of other blocks)', async ({ page }) => {
	test.fail(true, 'NEW-2: blockLineBreaks after a paste re-formats the white space of the whole column, also in the saved HTML');
	await load(page, `<p>x|</p>${T('a')}<ul><li>i</li></ul><p>end</p>`);
	await paste(page, { 'text/plain': 'plain' });
	expect(await colHtml(page)).toBe(`<p>xplain</p>${T('a')}<ul><li>i</li></ul><p>end</p>`);
});

test('R3-4 a typing line typed in and erased again is not saved', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys');
	const { initial } = await load(page, `<p>x</p>${T('a|')}`);
	await page.keyboard.press('ArrowDown');
	await settle(page);
	await page.keyboard.type('ab');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Backspace');
	await settle(page, 150);
	expect(await colHtml(page)).toBe(initial[0]);
});

test('R3-5 a quote: Enter on an empty line leaves it, and no empty quote is saved', async ({ page }) => {
	await load(page, '<p>Intro text.|</p>');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Quoted words');
	await page.keyboard.press('ControlOrMeta+Shift+9');
	await settle(page);
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('more quote');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.type('After');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>Intro text.</p><blockquote><p>Quoted words</p><p>more quote</p></blockquote><p>After</p>');
});

test('R3-6 ArrowDown past a trailing embed, then type: a new paragraph after it', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys');
	await load(page, `<p>x|</p>${YT}`);
	await page.keyboard.press('ArrowDown');
	await settle(page);
	await page.keyboard.press('ArrowDown');
	await settle(page);
	await page.keyboard.type('new');
	await settle(page);
	expect(await colHtml(page)).toBe(`<p>x</p>${YT_SAVED}<p>new</p>`);
});

test('R3-7 pasted HTML gets no copied computed styles (WebKit spans)', async ({ page, browserName }) => {
	// Firefox puts the first pasted paragraph after the one the caret is in instead of joining it (plan 2.9 insertFragment)
	test.fail(browserName === 'firefox', 'R3-7 (Firefox): the first pasted block is not merged into the paragraph at the caret');
	await load(page, null, { cols: ['<p>fox</p>', '<p>r|</p>'] });
	await paste(page, { 'text/html': '<p>one</p><p>two <b>bold</b></p>', 'text/plain': 'one\n\ntwo bold' });
	expect(await colHtml(page, 0)).toBe('<p>fox</p>');
	expect(await colBlocks(page, 1)).toBe('<p>rone</p><p>two <strong>bold</strong></p>');
});

test('R3-8 alignment is CSS in every browser (Firefox wrote align=)', async ({ page }) => {
	await load(page, '<p>pa|ra</p><blockquote><p>quoted</p></blockquote>');
	await page.keyboard.press('ControlOrMeta+Shift+E');
	await settle(page);
	await caretAt(page, 'quoted', 2);
	await page.keyboard.press('ControlOrMeta+Shift+R');
	await settle(page);
	expect(await colHtml(page)).toBe('<p style="text-align: center;">para</p><blockquote><p style="text-align: right;">quoted</p></blockquote>');
});

test('R3-9 a copy holding editor markup writes the content as saved', async ({ page }) => {
	await load(page, `<p>Alpha <strong>bold</strong></p>${YT}<p>Tail</p>`);
	const copied = await page.evaluate(() => {
		const ed = (window as any).ed;
		const el = ed.canvas.content(ed.getDoc().rows[0].cols[0].id) as HTMLElement;
		const d = el.ownerDocument;
		const r = d.createRange();
		r.selectNodeContents(el);
		el.focus();
		d.getSelection()!.removeAllRanges();
		d.getSelection()!.addRange(r);
		const e = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
		el.dispatchEvent(e);
		// Firefox copies the DataTransfer given to the constructor: read the event's own
		return { html: e.clipboardData!.getData('text/html'), prevented: e.defaultPrevented };
	});
	expect(copied.prevented).toBe(true);
	expect(copied.html).not.toMatch(/data-bf|contenteditable|inert|tabindex|bf-selected|role="img"|aria-label/);
	expect(copied.html).toContain('<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe>');
});

test('R3-10 a space typed before a link is saved as an ordinary space', async ({ page }) => {
	await load(page, '<p>see|<a href="#x">link</a> end</p>');
	await page.keyboard.type(' ');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>see <a href="#x">link</a> end</p>');
});

test('R3-10 spaces between inline elements survive an edit in the same paragraph', async ({ page }) => {
	await load(page, '<p>Alpha <strong>bold</strong> <a href="#x">link</a> <em>it</em> end|</p>');
	await page.keyboard.type('!');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>Alpha <strong>bold</strong> <a href="#x">link</a> <em>it</em> end!</p>');
});
