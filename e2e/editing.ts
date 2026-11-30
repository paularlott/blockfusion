/**
 * Helpers for editing tests in the browser: the regression specs
 * (e2e/regressions) and the matrix (e2e/matrix).
 *
 * Content is compared as each column's HTML in the model
 * (`ed.getDoc().rows[r].cols[c].html`): what is saved for the column, with
 * neutral classes and no pretty-printing, so expected strings are exact. (The
 * `compact()` helper in helpers.ts drops white space between tags; these
 * don't.)
 *
 * Fixtures can carry the selection with markers (`|`, `[`, `]`, see
 * test/edit/markers.ts): load() strips them, loads the clean HTML and puts the
 * selection there in the canvas.
 */
import { resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { expect, type Page } from '@playwright/test';

let source: string | null = null;

/** test/edit's markers and invariants, bundled for the page (window.bfTest). */
export function testHelpersSource(): string {
	source ??= buildSync({
		entryPoints: [resolve('e2e/matrix/inpage.ts')],
		bundle: true,
		write: false,
		format: 'iife',
		target: 'es2020',
	}).outputFiles[0].text;
	return source;
}

export async function injectTestHelpers(page: Page): Promise<void> {
	if (await page.evaluate(() => !!(window as any).bfTest)) return;
	await page.addScriptTag({ content: testHelpersSource() });
}

const W = (page: Page, ms: number) => page.waitForTimeout(ms);

/** Let selectionchange, input and the editor's next-frame work run. */
export async function settle(page: Page, ms = 60): Promise<void> {
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
	if (ms) await W(page, ms);
}

export interface LoadOptions {
	/** Editor options (make()). */
	options?: Record<string, unknown>;
	/** Several columns in one row (each may be marked; the selection goes in the one with markers). */
	cols?: string[];
	/** Go to the harness page first (default true; the matrix reuses its page). */
	navigate?: boolean;
	/**
	 * Keep the editor and replace its content (setHTML, then clear the
	 * history) instead of making a new one: much quicker, for the T2 matrix.
	 */
	reuse?: boolean;
}

export interface Loaded {
	/** Each column's HTML as loaded (the model's, after the editor read it). */
	initial: string[];
	/** Column index holding the selection, or -1. */
	col: number;
	/**
	 * The top-level blocks of that column the selection touches (indexes
	 * among elements and non-blank text, as test/edit/invariants.ts counts
	 * them); a point between blocks touches the blocks on both sides.
	 */
	touched: { from: number; to: number } | null;
}

/**
 * Make an editor holding `html` (one full-width column; or `opts.cols`) and
 * put the selection where its markers are. Markers are optional.
 */
export async function load(page: Page, html: string | null, opts: LoadOptions = {}): Promise<Loaded> {
	if (opts.navigate !== false) await page.goto('e2e/harness.html');
	await injectTestHelpers(page);
	const cols = opts.cols ?? [html ?? ''];
	const res = await page.evaluate(
		async ([cols, options, reuse]) => {
			const t = (window as any).bfTest;
			const parsed = cols.map((c) => t.parseMarked(c, document));
			const col = parsed.findIndex((p: any) => p.anchor);
			const row = `<div class="row">${parsed.map((p: any) => `<div class="col-md-${12 / cols.length}">${p.html}</div>`).join('')}</div>`;
			if (reuse && (window as any).ed) {
				const ed = (window as any).ed;
				ed.setHTML(row);
				ed.history.clear();
				ed.toolbar.update();
			} else await (window as any).make(options, row);
			const ed = (window as any).ed;
			const doc = ed.getDoc();
			const initial = doc.rows[0].cols.map((c: any) => c.html);
			let touched: { from: number; to: number } | null = null;
			if (col >= 0) {
				const content = ed.canvas.content(doc.rows[0].cols[col].id) as HTMLElement;
				content.focus({ preventScroll: true });
				if (!t.applySelection(content, parsed[col].anchor, parsed[col].focus)) throw new Error(`load: the markers in column ${col} don't resolve in the canvas: ${content.innerHTML}`);
				// Block indexes of the two ends, in the parsed fixture
				const holder = document.createElement('div');
				holder.innerHTML = parsed[col].html;
				const kids = Array.from(holder.childNodes);
				const isBlock = (n: Node) => n.nodeType === 1 || (n.nodeType === 3 && !!n.textContent?.trim());
				const blockIndex = (i: number) => kids.slice(0, i).filter(isBlock).length;
				const ends = [parsed[col].anchor, parsed[col].focus].flatMap((p: any) => (p.path.length ? [blockIndex(p.path[0])] : [blockIndex(p.offset) - 1, blockIndex(p.offset)]));
				const blocks = kids.filter(isBlock).length;
				touched = { from: Math.max(0, Math.min(...ends)), to: Math.min(blocks - 1, Math.max(...ends)) };
			}
			return { initial, col, touched };
		},
		[cols, opts.options ?? {}, !!opts.reuse] as const,
	);
	await expect(page.locator('.bf-editor')).toBeVisible();
	await settle(page);
	return res;
}

/** The saved HTML of a column (model, neutral classes). */
export const colHtml = (page: Page, col = 0, row = 0) => page.evaluate(([c, r]) => (window as any).ed.getDoc().rows[r]?.cols[c]?.html as string, [col, row] as const);

/**
 * A column's saved HTML without the white space between its top-level blocks
 * (formatting the paste path adds). White space inside blocks is kept, unlike
 * helpers.ts's compact().
 */
export const colBlocks = (page: Page, col = 0, row = 0) =>
	page.evaluate(([c, r]) => {
		const ed = (window as any).ed;
		return ((window as any).bfTest.topBlocks(ed.getDoc().rows[r].cols[c].html, document) as string[]).join('');
	}, [col, row] as const);

/** Every column's saved HTML, first row. */
export const colHtmls = (page: Page) => page.evaluate(() => (window as any).ed.getDoc().rows[0].cols.map((c: any) => c.html) as string[]);

/** The live canvas content of a column, with the selection printed as markers (for messages). */
export const liveMarked = (page: Page, col = 0) =>
	page.evaluate((c) => {
		const ed = (window as any).ed;
		const el = ed.canvas.content(ed.getDoc().rows[0].cols[c].id);
		return ((window as any).bfTest.printSelection(el) ?? el.innerHTML) as string;
	}, col);

/**
 * Put the selection by text (the first text node containing `text`, at
 * `offset` characters into the match), optionally to an end in another text.
 */
export async function caretAt(page: Page, text: string, offset: number, end?: [string, number]): Promise<void> {
	await page.evaluate(
		([text, off, end]) => {
			const d = (window as any).ed.canvas.doc as Document;
			const find = (t: string) => {
				const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
				for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent!.includes(t)) return n;
				throw new Error(`caretAt: no text "${t}"`);
			};
			const a = find(text);
			const content = a.parentElement!.closest('[data-bf-content]') as HTMLElement;
			content.focus({ preventScroll: true });
			const at = a.textContent!.indexOf(text) + off;
			if (end) {
				const e = find(end[0]);
				d.getSelection()!.setBaseAndExtent(a, at, e, e.textContent!.indexOf(end[0]) + end[1]);
			} else d.getSelection()!.collapse(a, at);
		},
		[text, offset, end ?? null] as const,
	);
	await settle(page);
}

/** A paste event at the selection, with the given clipboard data (as the browsers' own paste goes through onCanvasPaste). */
export async function paste(page: Page, data: Record<string, string>): Promise<void> {
	await page.evaluate((data) => {
		const d = (window as any).ed.canvas.doc as Document;
		const n = d.getSelection()!.focusNode!;
		const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(e, 'clipboardData', { value: { getData: (t: string) => data[t] ?? '', types: Object.keys(data), files: [], items: [] } });
		(n.nodeType === 1 ? (n as Element) : n.parentElement!).dispatchEvent(e);
	}, data);
	await settle(page, 150);
}

/** Run an editor command (ed.exec) and let it settle. */
export async function exec(page: Page, id: string, arg?: unknown): Promise<void> {
	await page.evaluate(([id, arg]) => (window as any).ed.exec(id, arg), [id, arg] as const);
	await settle(page);
}

/** Inline marks as the editor's commands report them (what the toolbar shows pressed). */
export const pressedMarks = (page: Page) =>
	page.evaluate(() => {
		const ed = (window as any).ed;
		const out: Record<string, boolean> = {};
		for (const id of ['bold', 'italic', 'underline', 'strike', 'subscript', 'superscript']) out[id] = !!ed.commands.get(id)?.isActive?.(ed);
		return out;
	});

/** aria-pressed of the toolbar buttons shown (bold, italic, underline). */
export const toolbarPressed = (page: Page) =>
	page.evaluate(() => {
		const out: Record<string, boolean> = {};
		for (const id of ['bold', 'italic', 'underline']) {
			const b = document.querySelector(`.bf-toolbar [data-id="${id}"]`);
			if (b && (b as HTMLElement).offsetParent) out[id] = b.getAttribute('aria-pressed') === 'true';
		}
		return out;
	});

/** Undo until there is nothing left; the number of steps. */
export async function undoAll(page: Page, max = 200): Promise<number> {
	const n = await page.evaluate((max) => {
		const ed = (window as any).ed;
		let i = 0;
		while (ed.history.canUndo && i < max) {
			ed.undo();
			i++;
		}
		return i;
	}, max);
	await settle(page);
	return n;
}

/** Redo `n` steps (all there are when left out); the number done. */
export async function redoAll(page: Page, max = 200): Promise<number> {
	const n = await page.evaluate((max) => {
		const ed = (window as any).ed;
		let i = 0;
		while (ed.history.canRedo && i < max) {
			ed.redo();
			i++;
		}
		return i;
	}, max);
	await settle(page);
	return n;
}

/**
 * Collect page errors and console errors (oracle 9). Call before loading;
 * read `.list` at the end. Known noise (missing favicon, third-party embeds)
 * is left out.
 */
export function watchErrors(page: Page): { list: string[] } {
	const out = { list: [] as string[] };
	// The YouTube embed's own frame reports policy errors in WebKit; a missing favicon is not ours
	const noise = /404|youtube|Permissions? policy|favicon/i;
	page.on('pageerror', (e) => {
		if (!noise.test(String(e))) out.list.push(`pageerror: ${String(e)}`);
	});
	page.on('console', (m) => {
		if (m.type() === 'error' && !noise.test(m.text())) out.list.push(`console: ${m.text()}`);
	});
	return out;
}
