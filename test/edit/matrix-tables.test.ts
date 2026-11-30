/**
 * The browser matrix's tables (e2e/matrix/tables) checked without a browser:
 * every fixture's markers parse, every golden row names a context,
 * selection and operation that exist, and its expectation parses.
 */
import { describe, expect, it } from 'vitest';
import { CONTEXTS, withNeighbours } from '../../e2e/matrix/tables/contexts';
import { GOLDEN } from '../../e2e/matrix/tables/golden';
import { OPERATIONS } from '../../e2e/matrix/tables/operations';
import { SELECTIONS } from '../../e2e/matrix/tables/selections';
import { parseMarked, withSentinel } from './markers';

describe('matrix tables', () => {
	it('ids are unique', () => {
		for (const list of [CONTEXTS, SELECTIONS, OPERATIONS, GOLDEN] as Array<Array<{ id: string }>>) {
			const ids = list.map((x) => x.id);
			expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
		}
	});

	for (const ctx of CONTEXTS) {
		it(`context ${ctx.id}: selections exist and markers parse`, () => {
			for (const [sel, marked] of Object.entries(ctx.sel)) {
				const s = SELECTIONS.find((x) => x.id === sel);
				expect(s, `selection ${sel}`).toBeDefined();
				const m = parseMarked(withNeighbours(ctx, marked), document);
				expect(m.anchor, `${ctx.id}/${sel} has a selection`).not.toBeNull();
				const collapsed = JSON.stringify(m.anchor) === JSON.stringify(m.focus);
				expect(collapsed, `${ctx.id}/${sel} collapsed`).toBe(s!.collapsed);
			}
			for (const [sel, cols] of Object.entries(ctx.cols ?? {})) {
				expect(SELECTIONS.some((x) => x.id === sel)).toBe(true);
				expect(cols.filter((c) => parseMarked(c, document).anchor).length).toBe(1);
			}
		});
	}

	for (const row of GOLDEN) {
		it(`golden ${row.id}: refers to what exists`, () => {
			expect(OPERATIONS.some((o) => o.id === row.op), `operation ${row.op}`).toBe(true);
			if (!row.html) {
				const ctx = CONTEXTS.find((c) => c.id === row.context);
				expect(ctx, `context ${row.context}`).toBeDefined();
				expect(ctx!.sel[row.selection] ?? ctx!.cols?.[row.selection], `${row.context} has ${row.selection}`).toBeDefined();
			} else expect(parseMarked(row.html, document).anchor).not.toBeNull();
			for (const w of Array.isArray(row.expect) ? row.expect : [row.expect]) expect(() => withSentinel(w, document)).not.toThrow();
		});
	}
});
