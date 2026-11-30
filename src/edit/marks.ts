/**
 * Mark types (CORE-PLAN 2.6). Types only for now: stored marks (`StoredMarks`, `toggleMark`,
 * `effectiveMarks`) are phase P3 and need `Pos` from `position.ts`.
 */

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
