/**
 * The stored selection and the transaction (CORE-PLAN P2):
 *
 * - selectionchange only records where the selection is: 200 scripted
 *   clicks and arrow presses over a column of atoms change nothing in it
 *   except a typing line after the atom that ends the column (made by the
 *   navigation code, src/edit/nav.ts, on key release or pointer up);
 * - undo and redo put the whole selection back (anchor and focus), and a
 *   caret beside a line break or an image comes back on the same side.
 */
import { colHtml, load, settle } from './editing';
import { YT, expect, test } from './regressions/fixture';

const TABLE = '<table class="table"><tbody><tr><td>one</td><td>two</td></tr></tbody></table>';
const ATOMS = `<p>Intro</p><hr>${TABLE}<p>middle text</p>${YT}${TABLE}<hr>`;

/** A small seeded random generator (the run is the same every time). */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

test('clicks and arrow keys over atoms change nothing but a typing line after the last atom', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Arrow keys need a keyboard');
	await load(page, `${ATOMS.replace('Intro', 'In|tro')}`);
	// Every change in the column from here on
	await page.evaluate(() => {
		const ed = (window as any).ed;
		const content = ed.canvas.content(ed.getDoc().rows[0].cols[0].id) as HTMLElement;
		const seen: string[] = [];
		const mo = new MutationObserver((list) => {
			for (const m of list) {
				if (m.type === 'characterData') seen.push(`text: ${JSON.stringify(m.target.textContent)}`);
				for (const n of Array.from(m.addedNodes)) {
					const el = n as Element;
					// A typing line made after the atom that ends the column
					const prev = el.previousElementSibling;
					const allowed = n.nodeType === 1 && el.hasAttribute('data-bf-typing') && m.target === content && !el.nextElementSibling && !!prev?.matches('hr, table, [data-bf-embed]');
					if (!allowed) seen.push(`added ${n.nodeType === 1 ? el.outerHTML : JSON.stringify(n.textContent)} to ${(m.target as Element).tagName}`);
				}
				for (const n of Array.from(m.removedNodes)) seen.push(`removed ${n.nodeType === 1 ? (n as Element).outerHTML : JSON.stringify(n.textContent)}`);
			}
		});
		mo.observe(content, { childList: true, subtree: true, characterData: true });
		(window as any).__bfSeen = seen;
		(window as any).__bfMo = mo;
	});
	const frame = page.frameLocator('iframe.bf-canvas');
	const box = (await frame.locator('[data-bf-content]').boundingBox())!;
	const frameBox = (await page.locator('iframe.bf-canvas').boundingBox())!;
	const random = rng(7);
	const keys = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'End', 'Home'];
	for (let i = 0; i < 200; i++) {
		if (random() < 0.4) {
			// A click somewhere in the column (the iframe sits at frameBox on the page)
			const x = frameBox.x + box.x + 4 + random() * (box.width - 8);
			const y = frameBox.y + box.y + 2 + random() * (box.height - 4);
			await page.mouse.click(x, y);
		} else await page.keyboard.press(keys[Math.floor(random() * keys.length)]);
	}
	await settle(page);
	const seen = await page.evaluate(() => {
		(window as any).__bfMo.takeRecords();
		(window as any).__bfMo.disconnect();
		return (window as any).__bfSeen as string[];
	});
	expect(seen).toEqual([]);
	// And nothing was saved
	expect(await page.evaluate(() => (window as any).ed.history.size.undo)).toBe(0);
});

/** The live selection in the column as text with markers (the anchor `[`/`|`, the focus `]`). */
const marked = (page: Parameters<typeof colHtml>[0]) =>
	page.evaluate(() => {
		const ed = (window as any).ed;
		const el = ed.canvas.content(ed.getDoc().rows[0].cols[0].id);
		return (window as any).bfTest.printSelection(el) as string;
	});

test('undo and redo put the whole selection back, backwards too', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Keyboard shortcuts depend on the platform a phone claims');
	await load(page, '<p>alpha b]eta ga[mma</p>');
	await page.keyboard.press('ControlOrMeta+b');
	await settle(page);
	expect(await colHtml(page)).toBe('<p>alpha b<strong>eta ga</strong>mma</p>');
	const after = await marked(page);
	await page.evaluate(() => (window as any).ed.undo());
	await settle(page);
	expect(await colHtml(page)).toBe('<p>alpha beta gamma</p>');
	expect(await page.evaluate(() => (window as any).bfTest.selState((window as any).ed.canvas.content((window as any).ed.getDoc().rows[0].cols[0].id)))).toBe('[0]:13 → [0]:7');
	await page.evaluate(() => (window as any).ed.redo());
	await settle(page);
	expect(await marked(page)).toBe(after);
});

for (const [name, fixture, typed] of [
	['after a line break', '<p>one<br>|two</p>', '<p>one<br>Ztwo</p>'],
	['before a line break', '<p>one|<br>two</p>', '<p>oneZ<br>two</p>'],
	['after an image', '<p>one <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">|end</p>', '<p>one <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">Zend</p>'],
	['before an image', '<p>one |<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">end</p>', '<p>one Z<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">end</p>'],
] as const) {
	test(`a caret ${name} survives undo`, async ({ page }) => {
		await load(page, fixture);
		await page.keyboard.type('X');
		await settle(page);
		await page.keyboard.press('ControlOrMeta+z');
		await settle(page);
		await page.keyboard.type('Z');
		await settle(page);
		expect(await colHtml(page)).toBe(typed);
	});
}
