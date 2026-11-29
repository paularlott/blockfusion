import { describe, expect, it } from 'vitest';
import { moveColTo, moveRowTo, resizePair, snapSpan, spanAt } from '../src/model/doc';
import type { Col, Doc, Span } from '../src/model/types';
import { isEmptyContent, rangeAtTextOffset, textOffsetOf } from '../src/ui/canvas';

const col = (id: string, span: Span): Col => ({ id, kind: 'rich', span, html: `<p>${id}</p>` });

function doc(): Doc {
	return {
		rows: [
			{ id: 'r1', kind: 'grid', cols: [col('a', { base: 12 })] },
			{ id: 'r2', kind: 'grid', cols: [col('b', { base: 12, md: 4 }), col('c', { base: 12, md: 8 })] },
			{ id: 'r3', kind: 'raw', cols: [], raw: '<script></script>' },
			{ id: 'r4', kind: 'grid', cols: [col('d', { base: 12, md: 4 }), col('e', { base: 12, md: 4 })] },
		],
	};
}

const ids = (d: Doc) => d.rows.map((r) => r.id);
const spans = (d: Doc, rowId: string) => d.rows.find((r) => r.id === rowId)!.cols.map((c) => spanAt(c.span, 'md'));

describe('moveRowTo', () => {
	it('moves a row to a drop position counted before the move', () => {
		const d = doc();
		expect(moveRowTo(d, 'r1', 3)).toBe(true);
		expect(ids(d)).toEqual(['r2', 'r3', 'r1', 'r4']);
		expect(moveRowTo(d, 'r4', 0)).toBe(true);
		expect(ids(d)).toEqual(['r4', 'r2', 'r3', 'r1']);
		expect(moveRowTo(d, 'r2', 4)).toBe(true);
		expect(ids(d)).toEqual(['r4', 'r3', 'r1', 'r2']);
	});

	it('moves HTML rows too', () => {
		const d = doc();
		expect(moveRowTo(d, 'r3', 0)).toBe(true);
		expect(ids(d)).toEqual(['r3', 'r1', 'r2', 'r4']);
	});

	it('does nothing next to itself or for an unknown row', () => {
		const d = doc();
		expect(moveRowTo(d, 'r2', 1)).toBe(false);
		expect(moveRowTo(d, 'r2', 2)).toBe(false);
		expect(moveRowTo(d, 'nope', 0)).toBe(false);
		expect(ids(d)).toEqual(['r1', 'r2', 'r3', 'r4']);
	});
});

describe('moveColTo', () => {
	it('reorders within a row, keeping spans', () => {
		const d = doc();
		expect(moveColTo(d, 'b', 'r2', 2)).toEqual({ otherRow: false, resized: false, rowRemoved: false });
		expect(d.rows[1].cols.map((c) => c.id)).toEqual(['c', 'b']);
		expect(d.rows[1].cols[1].span).toEqual({ base: 12, md: 4 });
		expect(moveColTo(d, 'b', 'r2', 1)).toBeNull();
		expect(moveColTo(d, 'b', 'r2', 2)).toBeNull();
	});

	it('keeps its width in a row with room, and the full row it left stays full', () => {
		const d = doc();
		const res = moveColTo(d, 'b', 'r4', 2, 'md');
		expect(res).toEqual({ otherRow: true, resized: true, rowRemoved: false });
		expect(spans(d, 'r4')).toEqual([4, 4, 4]);
		// c takes b's width, so row 2 still fills the grid
		expect(spans(d, 'r2')).toEqual([12]);
		expect(d.rows[1].cols[0].span).toEqual({ base: 12 });
	});

	it('makes room in a full row: the widest columns give way', () => {
		const d = doc();
		const res = moveColTo(d, 'd', 'r2', 1, 'md');
		expect(res?.resized).toBe(true);
		expect(spans(d, 'r2')).toEqual([4, 4, 4]);
		// Phones keep stacking: the change is made at md
		expect(d.rows[1].cols[1].span).toEqual({ base: 12, md: 4 });
	});

	it('removes a row left empty', () => {
		const d = doc();
		const res = moveColTo(d, 'a', 'r4', 0, 'md');
		expect(res).toEqual({ otherRow: true, resized: true, rowRemoved: true });
		expect(ids(d)).toEqual(['r2', 'r3', 'r4']);
		// 12 + 8 is too wide: it takes the free 4
		expect(spans(d, 'r4')).toEqual([4, 4, 4]);
	});

	it('keeps every span when the target row already wraps (more than the grid)', () => {
		const d: Doc = {
			rows: [
				{ id: 'w', kind: 'grid', cols: ['p', 'q', 'r', 's'].map((id) => col(id, { base: 12, md: 6 })) },
				{ id: 'x', kind: 'grid', cols: [col('t', { base: 12, md: 4 }), col('u', { base: 12, md: 8 })] },
			],
		};
		expect(moveColTo(d, 't', 'w', 4, 'md')).toEqual({ otherRow: true, resized: true, rowRemoved: false });
		expect(spans(d, 'w')).toEqual([6, 6, 6, 6, 4]);
		// Only the row it left changes: its neighbour fills the gap
		expect(spans(d, 'x')).toEqual([12]);
	});

	it('will not go into an HTML row or a row with every column used', () => {
		const d = doc();
		expect(moveColTo(d, 'a', 'r3', 0)).toBeNull();
		d.rows[3].cols = Array.from({ length: 12 }, (_, i) => col(`f${i}`, { base: 1 }));
		expect(moveColTo(d, 'a', 'r4', 0)).toBeNull();
		expect(ids(d)).toEqual(['r1', 'r2', 'r3', 'r4']);
	});
});

describe('resizing two columns', () => {
	it('snaps a pointer position to whole grid columns, at least 1 each', () => {
		expect(snapSpan(400, 1200, 12)).toBe(4);
		expect(snapSpan(449, 1200, 12)).toBe(4);
		expect(snapSpan(451, 1200, 12)).toBe(5);
		expect(snapSpan(-50, 1200, 12)).toBe(1);
		expect(snapSpan(5000, 1200, 12)).toBe(11);
		expect(snapSpan(300, 600, 2)).toBe(1);
	});

	it('changes both spans at the breakpoint, keeping their total', () => {
		const d = doc();
		expect(resizePair(d, 'b', 6, 'md')).toEqual({ left: 6, right: 6, total: 12 });
		expect(d.rows[1].cols.map((c) => c.span)).toEqual([
			{ base: 12, md: 6 },
			{ base: 12, md: 6 },
		]);
		// Unchanged, clamped, or no column to the right
		expect(resizePair(d, 'b', 6, 'md')).toBeNull();
		expect(resizePair(d, 'b', 40, 'md')).toEqual({ left: 11, right: 1, total: 12 });
		expect(resizePair(d, 'c', 2, 'md')).toBeNull();
	});

	it('works on a pair that does not fill the row', () => {
		const d = doc();
		expect(resizePair(d, 'd', 1, 'md')).toEqual({ left: 1, right: 7, total: 8 });
		expect(spans(d, 'r4')).toEqual([1, 7]);
	});

	it('changes the key a resize at the breakpoint uses (as Make wider does)', () => {
		const d: Doc = { rows: [{ id: 'r', kind: 'grid', cols: [col('x', { base: 12, sm: 6 }), col('y', { base: 12, sm: 6 })] }] };
		resizePair(d, 'x', 4, 'md');
		expect(d.rows[0].cols.map((c) => c.span)).toEqual([
			{ base: 12, sm: 4 },
			{ base: 12, sm: 8 },
		]);
	});
});

describe('caret by text offset (the empty page becoming a row)', () => {
	it('finds a caret position and puts it back in other markup', () => {
		const a = document.createElement('div');
		a.innerHTML = '<p>Hello <b>wor</b>ld</p><p>Two</p>';
		const b = a.querySelector('b')!.firstChild!;
		expect(textOffsetOf(a, b, 2)).toBe(8);
		const copy = document.createElement('div');
		copy.innerHTML = '<p>Hello <strong>wor</strong>ld</p><p>Two</p>';
		const r = rangeAtTextOffset(copy, 8);
		expect(r.startContainer.textContent).toBe('wor');
		expect(r.startOffset).toBe(2);
		const end = rangeAtTextOffset(copy, 99);
		expect(end.collapsed).toBe(true);
		expect(end.startContainer).toBe(copy);
	});

	it('treats empty paragraphs as empty and images as content', () => {
		const el = document.createElement('div');
		el.innerHTML = '<p><br></p><p> </p>';
		expect(isEmptyContent(el)).toBe(true);
		el.innerHTML = '<p><img src="x.png" alt=""></p>';
		expect(isEmptyContent(el)).toBe(false);
	});
});
