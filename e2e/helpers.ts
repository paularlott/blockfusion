import { resolve } from 'node:path';
import { expect, type Frame, type FrameLocator, type Page } from '@playwright/test';

const AXE = resolve('node_modules/axe-core/axe.min.js');

export const ROW = (html: string) => `<div class="row"><div class="col-md-12">${html}</div></div>`;
export const TWO_COLS = (a: string, b: string) => `<div class="row"><div class="col-md-6">${a}</div><div class="col-md-6">${b}</div></div>`;

/** Open the test page with an editor made from `options` and `html`. */
export async function setup(page: Page, options: Record<string, unknown> = {}, html = ''): Promise<FrameLocator> {
	await page.goto('e2e/harness.html');
	await page.evaluate(([o, h]) => (window as any).make(o, h), [options, html] as const);
	const canvas = page.frameLocator('iframe.bf-canvas');
	await expect(page.locator('.bf-editor')).toBeVisible();
	return canvas;
}

/** The saved HTML. */
export const output = (page: Page) => page.evaluate(() => (window as any).ed.getHTML() as string);

/** The saved HTML without whitespace between tags, for comparing. */
export const compact = async (page: Page) => (await output(page)).replace(/>\s+</g, '><').trim();

/** The neutral document. */
export const doc = (page: Page) => page.evaluate(() => (window as any).ed.getDoc());

/** The canvas iframe as a Frame (for evaluate and axe). */
export async function canvasFrame(page: Page): Promise<Frame> {
	const handle = await page.locator('iframe.bf-canvas').elementHandle();
	return (await handle!.contentFrame())!;
}

/**
 * Check a page or frame with axe for WCAG 2.2 A and AA problems. Returns one
 * line a problem, so a failing test shows what is wrong and where.
 */
export async function axe(target: Page | Frame, include?: string): Promise<string[]> {
	await target.addScriptTag({ path: AXE });
	const res = await target.evaluate(async (inc) => {
		const w = window as any;
		return w.axe.run(inc ? { include: [inc] } : document, {
			runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
			iframes: false,
		});
	}, include);
	return res.violations.map((v: any) => `${v.id}: ${v.help} (${v.nodes.map((n: any) => n.target.join(' ')).slice(0, 3).join(', ')})`);
}
