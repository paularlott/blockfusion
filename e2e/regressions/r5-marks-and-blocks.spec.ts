/**
 * Round 5: bugs found after the inline-styles-off and block-command fixes
 * (CORE-PLAN.md 1.7, 1.8, 1.2). Every test here is an expected failure until
 * the editing core lands the phase that fixes it: P3 (marks) for R5-3, R5-4
 * (paste), R5-5; P4 (blocks) for R5-2, R5-6, R5-7; P5 (input) for the
 * author's empty paragraph. Two pass since P2: R5-1 (a command no longer
 * rewrites a selection that is already there, so the second toggle keeps the
 * first's typing style) and R5-4 on Enter (the empty <strong> Enter leaves in
 * the new item is removed by normalising the blocks the edit touched).
 *
 * The expected HTML is what the plan specifies (2.6-2.8), not what any
 * browser does today.
 */
import { colHtml, exec, load, paste, pressedMarks, settle, toolbarPressed } from '../editing';
import { T, expect, test } from './fixture';

test('R5-1 toolbar Bold then Italic, then type: both marks, both buttons pressed', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Toolbar clicks: the phone toolbar folds these into its More menu');
	await load(page, '<p>x|</p>');
	await page.locator('.bf-toolbar [data-id="bold"]').click();
	await page.locator('.bf-toolbar [data-id="italic"]').click();
	await settle(page);
	expect.soft(await toolbarPressed(page)).toEqual({ bold: true, italic: true, underline: false });
	await page.keyboard.type('both');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x<strong><em>both</em></strong></p>');
});

test('R5-2 bulleted list on a paragraph with a line break keeps the order', async ({ page }) => {
	test.fail(true, 'R5-2: normaliseContent moves the list after the rest of the paragraph');
	await load(page, '<p>fi|rst line<br>second line</p>');
	await page.keyboard.press('ControlOrMeta+Shift+8');
	await settle(page);
	await page.keyboard.type('#');
	await settle(page);
	expect(await colHtml(page)).toBe('<ul><li>fi#rst line<br>second line</li></ul>');
});

test('R5-3 bold off at the end of a link inside bold, then type', async ({ page }) => {
	test.fail(true, 'R5-3: typeOutsideStyles clones the link around the new text');
	await load(page, '<p><strong>see <a href="#l">this link|</a></strong> end</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type('!');
	await settle(page);
	expect(await colHtml(page)).toBe('<p><strong>see </strong><a href="#l"><strong>this link</strong>!</a> end</p>');
});

test('R5-3 bold off in the middle of a link inside bold, then type', async ({ page }) => {
	test.fail(true, 'R5-3: the link is split into three');
	await load(page, '<p><strong>see <a href="#l">this| link</a></strong> end</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type('Q');
	await settle(page);
	expect(await colHtml(page)).toBe('<p><strong>see </strong><a href="#l"><strong>this</strong>Q<strong> link</strong></a> end</p>');
});

test('R5-4 bold off, Enter, type: the new item is not bold', async ({ page }) => {
	// Passes since P2: Enter leaves an empty <strong> (or <b>) in the new item, which normalising the blocks the edit touched removes
	await load(page, '<ul><li><strong>item|</strong></li></ul>');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.press('Enter');
	await page.keyboard.type('next');
	await settle(page);
	expect(await colHtml(page)).toBe('<ul><li><strong>item</strong></li><li>next</li></ul>');
});

test('R5-4 bold off, paste plain text: the text is not bold', async ({ page }) => {
	test.fail(true, 'R5-4: the pending "off" is dropped on paste');
	await load(page, '<p><strong>boldwo|rd</strong> rest</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	await paste(page, { 'text/plain': 'PLAIN' });
	expect(await colHtml(page)).toBe('<p><strong>boldwo</strong>PLAIN<strong>rd</strong> rest</p>');
});

test('R5-5 a space typed after bold off is saved as an ordinary space', async ({ page }) => {
	test.fail(true, 'R5-5: typeOutsideStyles writes the trailing space as U+00A0');
	await load(page, '<p>x|</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type('B');
	await page.keyboard.press('ControlOrMeta+b');
	await page.keyboard.type(' ');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>x<strong>B</strong> </p>');
});

test('R5-6 quote over a selection from a table cell into a nested list', async ({ page }) => {
	test.fail(true, 'R5-6: falls through to formatBlock <blockquote>');
	await load(page, `${T('[cell words')}<p>middle</p><ul><li>outer<ul><li>in]ner one</li></ul></li></ul>`);
	await page.keyboard.press('ControlOrMeta+Shift+9');
	await settle(page);
	expect(await colHtml(page)).toBe(`<blockquote>${T('cell words')}<p>middle</p><ul><li>outer<ul><li>inner one</li></ul></li></ul></blockquote>`);
});

test('R5-7 Heading 2 on a right-to-left paragraph keeps dir', async ({ page, browserName }) => {
	// Firefox's formatBlock keeps the attributes; Chrome, Edge and Safari drop them
	test.fail(browserName !== 'firefox', 'R5-7: formatBlock rebuilds the element without its attributes');
	await load(page, '<p dir="rtl">שלום עו|לם טוב</p>');
	await exec(page, 'block-h2');
	await page.keyboard.type('#');
	await settle(page);
	expect(await colHtml(page)).toBe('<h2 dir="rtl">שלום עו#לם טוב</h2>');
});

test('R5-8 the author\'s empty paragraph survives an edit elsewhere in the column', async ({ page }) => {
	test.fail(true, 'R5-8 (new): normaliseContent removes every p:empty in the column on any command');
	await load(page, '<p>one</p><p></p><p>tw|o</p>');
	await page.keyboard.press('ControlOrMeta+Shift+E');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>one</p><p></p><p style="text-align: center;">two</p>');
});

test('R5 toolbar state follows the marks at the caret after a toggle', async ({ page }) => {
	// Pressed state is the editor's (commands' isActive): bold off at a caret in bold shows off
	await load(page, '<p><strong>bo|ld</strong></p>');
	expect((await pressedMarks(page)).bold).toBe(true);
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	expect((await pressedMarks(page)).bold).toBe(false);
});
