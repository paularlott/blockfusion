import { describe, expect, it } from 'vitest';
import { History } from '../src/history/history';
import type { Doc } from '../src/model/types';

const doc = (text: string): Doc => ({
	rows: [{ id: 'r', kind: 'grid', cols: [{ id: 'c', kind: 'rich', span: { base: 12 }, html: text }] }],
});

describe('History', () => {
	it('undoes and redoes in order with labels', () => {
		const h = new History();
		h.record('Insert row', doc('a'), doc('b'));
		h.record('Delete row', doc('b'), doc('c'));
		expect(h.undoLabel).toBe('Delete row');
		expect(h.undo()?.before).toEqual(doc('b'));
		expect(h.undoLabel).toBe('Insert row');
		expect(h.redoLabel).toBe('Delete row');
		expect(h.redo()?.after).toEqual(doc('c'));
		expect(h.canRedo).toBe(false);
	});

	it('clears redo on a new change', () => {
		const h = new History();
		h.record('A', doc('a'), doc('b'));
		h.undo();
		h.record('B', doc('a'), doc('x'));
		expect(h.canRedo).toBe(false);
		expect(h.undoLabel).toBe('B');
	});

	it('merges typing in one column within the window', () => {
		let t = 0;
		const h = new History(200, 1000, () => t);
		h.record('Typing', doc(''), doc('h'), { mergeKey: 'type:c' });
		t = 300;
		h.record('Typing', doc('h'), doc('he'), { mergeKey: 'type:c' });
		t = 600;
		h.record('Typing', doc('he'), doc('hey'), { mergeKey: 'type:c' });
		expect(h.size.undo).toBe(1);
		const e = h.undo()!;
		expect(e.before).toEqual(doc(''));
		expect(e.after).toEqual(doc('hey'));
	});

	it('starts a new step after a pause, a seal or another column', () => {
		let t = 0;
		const h = new History(200, 1000, () => t);
		h.record('Typing', doc(''), doc('a'), { mergeKey: 'type:c' });
		t = 5000;
		h.record('Typing', doc('a'), doc('ab'), { mergeKey: 'type:c' });
		expect(h.size.undo).toBe(2);
		h.seal();
		h.record('Typing', doc('ab'), doc('abc'), { mergeKey: 'type:c' });
		expect(h.size.undo).toBe(3);
		h.record('Typing', doc('abc'), doc('abcd'), { mergeKey: 'type:d' });
		expect(h.size.undo).toBe(4);
	});

	it('does not merge into a structural step', () => {
		const h = new History();
		h.record('Insert row', doc(''), doc('a'));
		h.record('Typing', doc('a'), doc('ab'), { mergeKey: 'type:c' });
		expect(h.size.undo).toBe(2);
	});

	it('keeps snapshots independent of later mutation', () => {
		const h = new History();
		const before = doc('a');
		const after = doc('b');
		h.record('X', before, after);
		after.rows[0].cols[0].html = 'mutated';
		expect(h.undo()!.after).toEqual(doc('b'));
	});

	it('respects the limit', () => {
		const h = new History(3);
		for (let i = 0; i < 5; i++) h.record('S' + i, doc(String(i)), doc(String(i + 1)));
		expect(h.size.undo).toBe(3);
		expect(h.undoLabel).toBe('S4');
	});
});

describe('History caret marks', () => {
	it('keeps the selection before the first change of a merged run and after the latest', () => {
		let t = 0;
		const at = (offset: number, end = offset) => ({ col: 'c', anchor: { block: [0], offset }, focus: { block: [0], offset: end } });
		const h = new History(200, 1000, () => t);
		h.record('Typing', doc(''), doc('h'), { mergeKey: 'type:c', caret: { col: 'c', before: at(0, 3), after: at(1) } });
		t = 300;
		h.record('Typing', doc('h'), doc('he'), { mergeKey: 'type:c', caret: { col: 'c', before: at(1), after: at(2) } });
		const e = h.undo()!;
		// The whole selection (anchor and focus) the run started from
		expect(e.caret).toEqual({ col: 'c', before: at(0, 3), after: at(2) });
		expect(h.redo()!.caret?.after).toEqual(at(2));
	});
});

describe('History text entries', () => {
	const at = (offset: number) => ({ col: 'c', anchor: { block: [0], offset }, focus: { block: [0], offset } });
	const step = (h: History, from: string, to: string, b: number, a: number, key = 'typing:c') =>
		h.recordText('Typing', { col: 'c', before: from, after: to }, { mergeKey: key, caret: { col: 'c', before: at(b), after: at(a) } });

	it('hold only the column HTML, and merge while the caret carries on', () => {
		const h = new History();
		step(h, 'a', 'ab', 1, 2);
		step(h, 'ab', 'abc', 2, 3);
		expect(h.size.undo).toBe(1);
		const e = h.undo()!;
		expect(e.text).toEqual([{ col: 'c', before: 'a', after: 'abc' }]);
		expect(e.before).toBeUndefined();
		expect(e.caret).toEqual({ col: 'c', before: at(1), after: at(3) });
	});

	it('start a new step when the caret moved, the kind changed or after a seal', () => {
		const h = new History();
		step(h, 'a', 'ab', 1, 2);
		// The caret went back to the start of the block before this change
		step(h, 'ab', 'xab', 0, 1);
		expect(h.size.undo).toBe(2);
		step(h, 'xab', 'ab', 1, 0, 'delete:c');
		expect(h.size.undo).toBe(3);
		h.seal();
		step(h, 'ab', 'b', 0, 0, 'delete:c');
		expect(h.size.undo).toBe(4);
		// Which side of an inline boundary a caret binds to doesn't matter
		h.recordText('Typing', { col: 'c', before: 'b', after: 'bc' }, { mergeKey: 'typing:c', caret: { col: 'c', before: at(1), after: at(2) } });
		const side = { col: 'c', anchor: { block: [0], offset: 2, side: 1 as const }, focus: { block: [0], offset: 2, side: 1 as const } };
		h.recordText('Typing', { col: 'c', before: 'bc', after: 'bcd' }, { mergeKey: 'typing:c', caret: { col: 'c', before: side, after: at(3) } });
		expect(h.size.undo).toBe(5);
	});

	it('join a run begun by a structural step (the empty page, typed into) and back out of it', () => {
		const h = new History();
		h.record('Add row', { rows: [] }, doc('h'), { mergeKey: 'typing:c' });
		h.recordText('Typing', { col: 'c', before: 'h', after: 'he' }, { mergeKey: 'typing:c' });
		expect(h.size.undo).toBe(1);
		const e = h.undo()!;
		expect(e.before).toEqual({ rows: [] });
		expect(e.after).toEqual(doc('he'));
	});

	it('a structural step joining a text run takes the run\'s text back into its before', () => {
		const h = new History();
		h.recordText('Typing', { col: 'c', before: 'a', after: 'ab' }, { mergeKey: 'typing:c' });
		h.record('Typing', doc('ab'), doc('abc'), { mergeKey: 'typing:c' });
		const e = h.undo()!;
		expect(e.text).toBeUndefined();
		expect(e.before).toEqual(doc('a'));
		expect(e.after).toEqual(doc('abc'));
	});

	it('joinLast makes two column changes one step', () => {
		const h = new History();
		h.recordText('Move text', { col: 'c', before: 'a', after: 'aX' });
		h.recordText('Move text', { col: 'd', before: 'Xb', after: 'b' });
		h.joinLast('Move text');
		expect(h.size.undo).toBe(1);
		expect(h.undo()!.text).toEqual([
			{ col: 'c', before: 'a', after: 'aX' },
			{ col: 'd', before: 'Xb', after: 'b' },
		]);
	});

	it('weighs text by its HTML, a shared string once', () => {
		const h = new History();
		const s = 'x'.repeat(100);
		h.recordText('A', { col: 'c', before: '', after: s });
		h.recordText('B', { col: 'c', before: s, after: s + 'y' });
		expect(h.weight).toBe(100 + 101);
	});
});
