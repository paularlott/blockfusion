/**
 * Mark types (CORE-PLAN 2.6). Types only for now: `toggleMark` and `effectiveMarks` are
 * phase P3. The editor keeps `StoredMarks` (Editor.storedMarks) and transactions carry them
 * (Tr.marks) from P2 on.
 */
import type { Pos } from './position';

/** The formatting marks the toolbar toggles. */
export type MarkType = 'bold' | 'italic' | 'underline' | 'strike' | 'sub' | 'sup';

/**
 * A mark to apply. `style` marks are the `span[style]` properties the editor sets:
 * `font-family`, `font-size`, `color`, `background-color`, `text-transform`.
 */
export type Mark = { type: MarkType } | { type: 'style'; prop: string; value: string };

/** A mark to remove: a mark type, or every value of one style property. */
export type MarkSpec = MarkType | { style: string };

/** The style properties that are marks (carried by an attribute-only `span[style]`). */
export const STYLE_PROPS = ['font-family', 'font-size', 'color', 'background-color', 'text-transform'] as const;

export function sameMark(a: Mark, b: Mark): boolean {
	if (a.type !== b.type) return false;
	if (a.type === 'style' && b.type === 'style') return a.prop === b.prop && a.value === b.value;
	return true;
}

/**
 * Formatting to apply to the next text typed at a caret (toggled with a collapsed
 * selection): marks to add and to remove relative to those at `at`.
 */
export interface StoredMarks {
	col: string;
	at: Pos;
	add: Mark[];
	remove: MarkSpec[];
}
