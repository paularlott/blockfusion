/**
 * Spacer rows: a row whose one column holds nothing but an empty, sized
 * element, for space between sections.
 *
 * A new spacer is `<div class="spacer" style="height:40px"></div>`: the
 * height is inline, so it needs no stylesheet and works in any grid. Old
 * content builder spacers (`<div class="spacer height-80"></div>`) take their
 * height from the site's stylesheet, often a different one at each screen
 * width, so they keep their classes and step through `height-N` instead.
 */
import type { Editor } from '../editor';
import { createRow, findRow, insertRows, rowIndex } from '../model/doc';
import type { Col, Doc, Row } from '../model/types';
import { insertIndex, type InsertAt } from './structure';

/** The heights a spacer steps through, in pixels (the old classes' steps). */
export const SPACER_STEPS = [20, 40, 60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300];

/** A new spacer's height. */
export const SPACER_DEFAULT = 40;

export interface Spacer {
	/** 'style' is an inline height in pixels; 'class' an old height-N class. */
	kind: 'style' | 'class';
	height: number;
}

const SPACER_EL = /^<div\b([^>]*)>(?:\s|&nbsp;)*<\/div>$/i;
const attr = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(attrs)?.[2] ?? '';

/** The spacer a column's HTML is, if it is one. */
export function spacerOf(html: string): Spacer | null {
	const m = SPACER_EL.exec(html.trim());
	if (!m) return null;
	const classes = attr(m[1], 'class').split(/\s+/);
	if (!classes.includes('spacer')) return null;
	const style = attr(m[1], 'style');
	const px = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px\s*(?:;|$)/i.exec(style);
	if (px) return { kind: 'style', height: Math.round(Number(px[1])) };
	const cls = classes.map((c) => /^height-(\d+)$/.exec(c)).find(Boolean);
	if (cls && !style.trim()) return { kind: 'class', height: Number(cls[1]) };
	return null;
}

/** The column of a spacer row (a grid row with one text column holding a spacer). */
export function spacerCol(row: Row | undefined): Col | null {
	if (!row || row.kind !== 'grid' || row.cols.length !== 1) return null;
	const col = row.cols[0];
	return col.kind === 'rich' && spacerOf(col.html) ? col : null;
}

export function isSpacerRow(row: Row | undefined): boolean {
	return spacerCol(row) !== null;
}

/** A new spacer's HTML. */
export function spacerHtml(height = SPACER_DEFAULT): string {
	return `<div class="spacer" style="height:${height}px"></div>`;
}

/**
 * The next height up or down from `height`: the next step (a height between
 * steps goes to the nearest one in that direction), null at either end.
 */
export function nextHeight(height: number, dir: 1 | -1): number | null {
	const next = dir > 0 ? SPACER_STEPS.find((s) => s > height) : [...SPACER_STEPS].reverse().find((s) => s < height);
	return next ?? null;
}

/** The spacer's HTML at another height, keeping the rest of the element. */
export function resizeSpacer(html: string, height: number): string {
	const sp = spacerOf(html);
	if (!sp) return html;
	if (sp.kind === 'class') return html.replace(/\bheight-\d+\b/, `height-${height}`);
	return html.replace(/(\bstyle\s*=\s*(["'])(?:.*?;)?\s*height\s*:\s*)\d+(?:\.\d+)?px/i, `$1${height}px`);
}

const where = (doc: Doc, rowId: string) => `row ${rowIndex(doc, rowId) + 1} of ${doc.rows.length}`;

/** Insert a spacer row; focus goes to it so its height can be set straight away. */
export function insertSpacer(editor: Editor, at: InsertAt): void {
	const row = createRow([editor.columns], editor.options.breakpoint, spacerHtml(), editor.columns);
	editor.apply('Insert spacer', (d) => insertRows(d, [row], insertIndex(d, at)), {
		announce: (d) => `Spacer inserted, ${SPACER_DEFAULT} pixels high, ${where(d, row.id)}. Use its plus and minus buttons to change the height.`,
	});
	focusStep(editor, row.id, 1);
}

/**
 * Make a spacer row one step taller (1) or shorter (-1). Focus stays on the
 * button pressed, so it can be pressed again.
 */
export function stepSpacer(editor: Editor, rowId: string, dir: 1 | -1): boolean {
	const col = spacerCol(findRow(editor.doc, rowId));
	const sp = col && spacerOf(col.html);
	if (!col || !sp) return false;
	const next = nextHeight(sp.height, dir);
	if (next === null) {
		editor.announce(`Spacer is already at its ${dir > 0 ? 'tallest' : 'shortest'}, ${sp.height} pixels`);
		return false;
	}
	const ok = editor.apply(dir > 0 ? 'Make spacer taller' : 'Make spacer shorter', (d) => {
		const c = spacerCol(findRow(d, rowId));
		if (!c) return false;
		c.html = resizeSpacer(c.html, next);
	}, { announce: `Spacer ${next} pixels high` });
	if (ok) focusStep(editor, rowId, dir);
	return ok;
}

/** Focus a spacer's plus or minus button (the other one when this one is now disabled). */
function focusStep(editor: Editor, rowId: string, dir: 1 | -1): void {
	const row = editor.canvas.doc?.querySelector(`[data-bf-row="${CSS.escape(rowId)}"]`);
	const want = row?.querySelector<HTMLButtonElement>(`[data-bf-spacer-step="${dir > 0 ? 'up' : 'down'}"]`);
	const other = row?.querySelector<HTMLButtonElement>(`[data-bf-spacer-step="${dir > 0 ? 'down' : 'up'}"]`);
	(want && !want.disabled ? want : other)?.focus();
}
