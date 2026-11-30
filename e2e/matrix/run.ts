/**
 * The matrix runner: loads a (context, selection) fixture, plays an
 * operation's steps, and checks the oracles of CORE-PLAN.md 4.2:
 *
 *   1  exact HTML (golden rows, T1)          html  (white space between top-level blocks aside)
 *   2  validate() of the changed blocks      validate     (src/edit/schema.ts, touched = blocks the operation changed)
 *   3  no editor artefacts / invented styles artefacts, styles
 *   4  locality                              locality
 *   5  caret: a typed sentinel lands there    caret (the `|` in a golden expect)
 *   6  undo/redo exact HTML and selection     undo, redo   (the selection when the canvas has focus)
 *   7  getHTML → setHTML → getHTML           roundtrip
 *   8  toolbar state = marks at the caret    pressed
 *   9  no page or console errors             errors
 *  10  clipboard payload                     clipboard
 *
 * Used by t1.spec.ts (golden rows, one Playwright test each) and t2.spec.ts
 * (the generated cross product, many cells a test, against a baseline).
 */
import type { Page } from '@playwright/test';
import type { Violation } from '../../test/edit/invariants';
import { caretAt, colHtmls, exec, load, paste, pressedMarks, redoAll, settle, undoAll, type Loaded } from '../editing';
import { contextById, withNeighbours } from './tables/contexts';
import { operationById, type Operation, type Step } from './tables/operations';

export type Oracle = 'html' | 'caret' | 'validate' | 'artefacts' | 'styles' | 'locality' | 'undo' | 'redo' | 'roundtrip' | 'pressed' | 'errors' | 'clipboard';
export const ORACLES: Oracle[] = ['html', 'caret', 'validate', 'artefacts', 'styles', 'locality', 'undo', 'redo', 'roundtrip', 'pressed', 'errors', 'clipboard'];

export interface Cell {
	context: string;
	selection: string;
	op: string;
	/** A marked fixture for the whole column instead of the context's (bug repros). */
	html?: string;
}

export interface CellRun {
	marked: string;
	cols: string[] | undefined;
	loaded: Loaded;
	final: string[];
	violations: Violation[];
}

export function cellFixture(cell: Cell): { marked: string | null; cols?: string[] } {
	if (cell.html) return { marked: cell.html };
	const ctx = contextById(cell.context);
	if (ctx.cols) {
		const cols = ctx.cols[cell.selection];
		if (!cols) throw new Error(`Context ${ctx.id} has no selection ${cell.selection}`);
		return { marked: null, cols };
	}
	const m = ctx.sel[cell.selection];
	if (m === undefined) throw new Error(`Context ${ctx.id} has no selection ${cell.selection}`);
	return { marked: withNeighbours(ctx, m) };
}

/** Play one step. */
export async function playStep(page: Page, step: Step): Promise<void> {
	if ('type' in step) await page.keyboard.type(step.type);
	else if ('press' in step) await page.keyboard.press(step.press);
	else if ('exec' in step) await exec(page, step.exec, step.arg);
	else if ('toolbar' in step) await page.locator(`.bf-toolbar [data-id="${step.toolbar}"]`).click();
	// (not there, such as Remove link with no link: the dialog is closed instead)
	else if ('click' in step) await page.locator(step.click).click({ timeout: 2000 }).catch(() => page.keyboard.press('Escape'));
	else if ('paste' in step) await paste(page, step.paste);
	else if ('caret' in step) await caretAt(page, step.caret[0], step.caret[1]);
	else if ('undo' in step) await page.evaluate(() => (window as any).ed.undo());
	else if ('redo' in step) await page.evaluate(() => (window as any).ed.redo());
	else if ('wait' in step) await page.waitForTimeout(step.wait);
	else if ('copy' in step) {
		await page.evaluate(() => {
			const d = (window as any).ed.canvas.doc as Document;
			const n = d.getSelection()!.focusNode!;
			const e = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
			(n.nodeType === 1 ? (n as Element) : n.parentElement!).dispatchEvent(e);
			// When the editor doesn't write the clipboard, the browser copies the selection as it is
			const box = d.createElement('div');
			box.append(d.getSelection()!.getRangeAt(0).cloneContents());
			// (the markers of the editor's own copy, src/paste/clean.ts OWN_COPY_MARK and the cell marks, are not content)
			(window as any).__bfCopied = e.defaultPrevented ? e.clipboardData!.getData('text/html').replace(/<!--bf:[a-z-]+-->/g, '') : box.innerHTML;
		});
	}
	await settle(page, 20);
}

export async function playOperation(page: Page, op: Operation): Promise<void> {
	for (const s of op.steps) await playStep(page, s);
	await settle(page, 80);
}

/** The history's top entry (count and time), to tell which steps edited. */
const historyMark = (page: Page) =>
	page.evaluate(() => {
		const h = (window as any).ed.history;
		const top = h.undoStack[h.undoStack.length - 1];
		return `${h.undoStack.length}:${top?.time ?? ''}:${top?.label ?? ''}`;
	});

/** The selection in the column as undo keeps it (bfTest.selState), or null. */
const selNow = (page: Page, col: number) =>
	page.evaluate((c) => {
		const ed = (window as any).ed;
		const content = ed.canvas.content(ed.getDoc().rows[0].cols[c].id);
		return content ? ((window as any).bfTest.selState(content) as string | null) : null;
	}, col);

/**
 * Play an operation noting the selection just before its first edit and just
 * after its last (oracle 6's selection part: what undo all and redo all must
 * give back).
 */
async function playTracked(page: Page, op: Operation, col: number): Promise<{ before: string | null; after: string | null }> {
	let before: string | null = null;
	let after: string | null = null;
	let edited = false;
	let mark = await historyMark(page);
	for (const s of op.steps) {
		const sel = await selNow(page, col);
		await playStep(page, s);
		const now = await historyMark(page);
		if (now !== mark) {
			if (!edited) before = sel;
			edited = true;
			after = await selNow(page, col);
		}
		mark = now;
	}
	await settle(page, 80);
	return { before, after };
}

export interface RunOptions {
	/** Reuse the page's editor (setHTML) instead of making one (T2). */
	reuse?: boolean;
	/** Oracles not to run. */
	skip?: Oracle[];
	/** Expected toolbar state after the operation (oracle 8, golden rows); otherwise computed from the marks at a caret. */
	pressed?: Partial<Record<string, boolean>>;
	/** Expected clipboard payload (oracle 10). */
	clipboard?: string;
	/** Collected page errors (oracle 9): the runner clears it first and reads it at the end. */
	errors?: { list: string[] };
}

const V = (oracle: Oracle, message: string): Violation => ({ oracle, message });

/**
 * Run a cell and check oracles 2, 3, 4, 6, 7, 8, 9, 10 (and 1 when
 * `expectFinal` is given: the exact column HTML, without a caret marker).
 */
export async function runCell(page: Page, cell: Cell, opts: RunOptions & { expectFinal?: string[] } = {}): Promise<CellRun> {
	const skip = new Set(opts.skip ?? []);
	const op = operationById(cell.op);
	const fx = cellFixture(cell);
	if (opts.errors) opts.errors.list.length = 0;
	const loaded = await load(page, fx.marked, { navigate: false, cols: fx.cols, reuse: opts.reuse });
	const initialSaved = await page.evaluate(() => (window as any).ed.getHTML() as string);
	await page.evaluate(() => ((window as any).__bfCopied = null));
	const col0 = Math.max(0, loaded.col);
	// Live top-level blocks before, to find the ones the operation changed (oracle 2)
	await page.evaluate((c) => {
		const ed = (window as any).ed;
		const content = ed.canvas.content(ed.getDoc().rows[0].cols[c].id) as HTMLElement;
		(window as any).__bfLiveBefore = Array.from(content.children).map((e) => e.outerHTML);
		// Oracle 4 by cache identity too: each top-level block's saved HTML, cached by the read-back
		ed.readCol(ed.getDoc().rows[0].cols[c].id);
		const cached = (window as any).BlockFusion.internals.cachedBlock;
		(window as any).__bfCacheBefore = Array.from(content.children).map((el) => ({ el, html: cached(el) as string | undefined }));
	}, col0);
	// The selection part of oracle 6 needs undo and redo to be the run's own: not for operations that undo
	const selTracked = !op.steps.some((x) => 'undo' in x || 'redo' in x);
	const sel = selTracked ? await playTracked(page, op, col0) : (await playOperation(page, op), { before: null, after: null });
	const final = await colHtmls(page);
	const out: Violation[] = [];
	const col = col0;

	if (opts.expectFinal && !skip.has('html')) out.push(...(await compareColumns(page, 'html', final, opts.expectFinal)));

	// 2, 3, 4, 8 and 10: in the page
	const inPage = await page.evaluate(
		([initial, final, col, touched, reach, styles, pressedWant, clipboardWant, opKind, tracked]) => {
			const t = (window as any).bfTest;
			const ed = (window as any).ed;
			const v: Array<{ oracle: string; message: string }> = [];
			const content = ed.canvas.content(ed.getDoc().rows[0].cols[col].id) as HTMLElement;
			if (content) {
				// The live blocks the operation changed (common start and end left out)
				const was = ((window as any).__bfLiveBefore ?? []) as string[];
				const kids = Array.from(content.children);
				let a = 0;
				while (a < was.length && a < kids.length && was[a] === kids[a].outerHTML) a++;
				let z = 0;
				while (z < was.length - a && z < kids.length - a && was[was.length - 1 - z] === kids[kids.length - 1 - z].outerHTML) z++;
				const touched = kids.slice(a, kids.length - z);
				if (touched.length) v.push(...t.checkValidate(content, touched));
			}
			// 3: editor markers in what is saved (framework classes), legacy tags in the touched blocks
			v.push(...t.checkArtefacts(ed.getHTML(), document).filter((x: any) => !/^class bf-embed/.test(x.message)));
			const wide = touched ? { from: Math.max(0, touched.from - (reach.before ?? 0)), to: touched.to + (reach.after ?? 0) } : null;
			// Only blocks the operation changed: owner decision 1 leaves an untouched author's <b> as it is
			const ch = t.changedBlocks(t.topBlocks(initial[col], document), t.topBlocks(final[col], document));
			const edited = wide && ch ? { from: Math.max(wide.from, ch.from), to: Math.min(wide.to + (ch.toAfter - ch.toBefore), ch.toAfter - 1) } : null;
			const legacy = edited && edited.from <= edited.to ? t.checkArtefacts(final[col], document, { touched: edited }).filter((x: any) => /in a touched block/.test(x.message)) : [];
			v.push(...legacy);
			v.push(...t.checkNewStyles(initial[col], final[col], document, styles));
			// 4: locality, in every column (other columns: nothing may change)
			initial.forEach((h: string, i: number) => {
				if (i === col && wide) v.push(...t.checkLocality(h, final[i], wide, document));
				else if (i !== col && h !== final[i]) v.push({ oracle: 'locality', message: `column ${i} changed` });
			});
			// ... and by the block cache: a block outside the reach is the same element, never re-serialised
			// (only where the live blocks are the fixture's blocks one for one, and the operation has no undo)
			const kept = (window as any).__bfCacheBefore as Array<{ el: Element; html?: string }> | undefined;
			if (content && wide && kept && tracked && kept.length === t.topBlocks(initial[col], document).length) {
				const cached = (window as any).BlockFusion.internals.cachedBlock;
				ed.readCol(ed.getDoc().rows[0].cols[col].id);
				kept.forEach(({ el, html }, i) => {
					if (i >= wide.from && i <= wide.to) return;
					if (!content.contains(el) || html === undefined || cached(el) !== html) v.push({ oracle: 'locality', message: `block ${i} was not touched but was ${content.contains(el) ? 'serialised again' : 'replaced'} (block cache)` });
				});
			}
			// 8: the toolbar against the marks at a caret (or as the row says)
			const pressed: Record<string, boolean> = {};
			// (a row may also name other commands: block type, list, quote and alignment state)
			for (const id of ['bold', 'italic', 'underline', 'strike', 'subscript', 'superscript', ...Object.keys(pressedWant ?? {})]) pressed[id] = !!ed.commands.get(id)?.isActive?.(ed);
			const sel = ed.canvas.doc.getSelection();
			if (pressedWant) {
				for (const [k, want] of Object.entries(pressedWant)) if (pressed[k] !== want) v.push({ oracle: 'pressed', message: `${k} is ${pressed[k] ? '' : 'not '}pressed, expected ${want ? '' : 'not '}pressed` });
			} else if (opKind !== 'mark' && !ed.storedMarks && sel?.rangeCount && sel.isCollapsed && content?.contains(sel.anchorNode)) {
				// (After a mark toggled at a caret, or Enter carrying stored marks, the state is the stored marks', which a row has to give)
				v.push(...t.checkPressed(pressed, t.marksAt(sel.anchorNode, content)));
			}
			// 10: the clipboard
			const copied = (window as any).__bfCopied as string | null;
			if (copied !== null) {
				v.push(...t.checkArtefacts(copied, document).map((x: any) => ({ oracle: 'clipboard', message: x.message })));
				if (clipboardWant !== null && copied !== clipboardWant) v.push({ oracle: 'clipboard', message: `got ${JSON.stringify(copied)}, want ${JSON.stringify(clipboardWant)}` });
			}
			return v;
		},
		[loaded.initial, final, col, loaded.touched, op.reach ?? {}, op.styles ?? [], opts.pressed ?? null, opts.clipboard ?? null, op.kind, selTracked] as const,
	);
	for (const v of inPage) if (!skip.has(v.oracle as Oracle)) out.push(v);

	// 6: undo all gives the initial HTML, redo all the result
	if (!skip.has('undo') || !skip.has('redo')) {
		// Redo as many steps as were undone (an operation that undoes leaves redo steps of its own)
		const steps = await undoAll(page);
		const undone = await colHtmls(page);
		if (!skip.has('undo') && JSON.stringify(undone) !== JSON.stringify(loaded.initial)) out.push(V('undo', `undo all: ${JSON.stringify(undone)}, want ${JSON.stringify(loaded.initial)}`));
		// The selection too, when the canvas has focus (undo from the toolbar leaves focus there)
		const inCanvas = () => page.evaluate(() => document.activeElement === (window as any).ed.canvas.iframe);
		if (!skip.has('undo') && sel.before && (await inCanvas())) {
			const got = await selNow(page, col0);
			if (got !== sel.before) out.push(V('undo', `undo all: selection ${got}, want ${sel.before}`));
		}
		await redoAll(page, steps);
		const redone = await colHtmls(page);
		if (!skip.has('redo') && JSON.stringify(redone) !== JSON.stringify(final)) out.push(V('redo', `redo all: ${JSON.stringify(redone)}, want ${JSON.stringify(final)}`));
		if (!skip.has('redo') && sel.after && steps && (await inCanvas())) {
			const got = await selNow(page, col0);
			if (got !== sel.after) out.push(V('redo', `redo all: selection ${got}, want ${sel.after}`));
		}
	}

	// 7: saving and loading again changes nothing (and the load itself was a round trip)
	if (!skip.has('roundtrip')) {
		const rt = await page.evaluate(() => {
			const ed = (window as any).ed;
			const a = ed.getHTML();
			ed.setHTML(a);
			return [a, ed.getHTML()] as const;
		});
		if (rt[0] !== rt[1]) out.push(V('roundtrip', `getHTML → setHTML → getHTML differs: ${JSON.stringify(rt[1])}`));
		const reload = await page.evaluate((h) => {
			const ed = (window as any).ed;
			ed.setHTML(h);
			return ed.getHTML() as string;
		}, initialSaved);
		if (reload !== initialSaved) out.push(V('roundtrip', 'the fixture does not load back to itself'));
	}

	// 9
	if (opts.errors && !skip.has('errors')) for (const e of opts.errors.list) out.push(V('errors', e));
	return { marked: fx.marked ?? '', cols: fx.cols, loaded, final, violations: out };
}

/**
 * Columns compared exactly, except for white space between top-level blocks
 * (formatting, which format.ts owns: plan 2.11). White space inside a block
 * counts.
 */
export async function compareColumns(page: Page, oracle: Oracle, got: string[], want: string[]): Promise<Violation[]> {
	const norm = await page.evaluate(
		([got, want]) => {
			const t = (window as any).bfTest;
			const f = (h: string) => (t.topBlocks(h, document) as string[]).join('');
			return [got.map(f), want.map(f)];
		},
		[got, want] as const,
	);
	const out: Violation[] = [];
	norm[1].forEach((w, i) => {
		if (norm[0][i] !== w) out.push(V(oracle, `column ${i}: got ${JSON.stringify(got[i])}, want ${JSON.stringify(want[i])}`));
	});
	return out;
}

/**
 * Oracles 1 and 5 for a golden row whose expected HTML has a caret: run the
 * operation, type the sentinel `#`, and give each column's HTML (the caller
 * compares with `|` replaced by `#`).
 */
/** A golden row's expected columns: as saved (markers off) and with the sentinel typed at the caret. */
export async function expectations(page: Page, want: string[]): Promise<{ saved: string[]; sentinel: string[] }> {
	return page.evaluate((want) => {
		const t = (window as any).bfTest;
		return { saved: want.map((w) => t.stripMarkers(w, document)), sentinel: want.map((w) => t.withSentinel(w, document)) };
	}, want);
}

export async function runWithSentinel(page: Page, cell: Cell, opts: { reuse?: boolean } = {}): Promise<string[]> {
	const fx = cellFixture(cell);
	await load(page, fx.marked, { navigate: false, cols: fx.cols, reuse: opts.reuse });
	await playOperation(page, operationById(cell.op));
	await page.keyboard.type('#');
	await settle(page, 80);
	return colHtmls(page);
}

/** The pressed state of the inline mark commands (oracle 8 for golden rows that check it before the sentinel). */
export { pressedMarks };
