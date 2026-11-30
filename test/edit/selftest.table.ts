/**
 * The table loader's own rows: simple operations written with DOM ranges, so
 * the harness (markers, selection, stored marks, expected failures) is
 * tested before the editing core exists. The editing core's tables
 * (runs.table.ts, blocks.table.ts, normalise.table.ts, position.table.ts,
 * dom.table.ts) follow the same shape.
 */
import { defineTable } from './table';

type Op = { insert: string } | { wrap: string } | { collapse: 'start' | 'end' } | { marks: string } | 'nothing';

export const table = defineTable<Op>({
	name: 'harness self-test',
	run(root, op, { doc }) {
		const sel = doc.getSelection()!;
		const r = sel.getRangeAt(0);
		if (op === 'nothing') return;
		if ('insert' in op) {
			r.deleteContents();
			const t = doc.createTextNode(op.insert);
			r.insertNode(t);
			root.normalize();
			// normalize() may merge the new text into a neighbour: find the caret by text
			const w = doc.createTreeWalker(root, 4);
			for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
				const i = n.data.indexOf(op.insert);
				if (i >= 0) {
					sel.collapse(n, i + op.insert.length);
					break;
				}
			}
		} else if ('wrap' in op) {
			const el = doc.createElement(op.wrap);
			r.surroundContents(el);
			sel.selectAllChildren(el);
		} else if ('collapse' in op) {
			if (op.collapse === 'start') sel.collapseToStart();
			else sel.collapseToEnd();
		} else if ('marks' in op) {
			return { marks: { add: [op.marks], remove: [] } };
		}
	},
	rows: [
		{ name: 'nothing keeps a caret', html: '<p>alp|ha</p>', op: 'nothing', expect: '<p>alp|ha</p>' },
		{ name: 'nothing keeps a forward range', html: '<p>[alpha] beta</p>', op: 'nothing', expect: '<p>[alpha] beta</p>' },
		{ name: 'nothing keeps a backward range', html: '<p>]alpha[ beta</p>', op: 'nothing', expect: '<p>]alpha[ beta</p>' },
		{ name: 'insert at a caret', html: '<p>alp|ha</p>', op: { insert: 'X' }, expect: '<p>alpX|ha</p>' },
		{ name: 'insert over a range across an inline edge', html: '<p>a[b<strong>c]d</strong></p>', op: { insert: 'X' }, expect: '<p>aX|<strong>d</strong></p>' },
		{ name: 'wrap a word', html: '<p>[alpha] beta</p>', op: { wrap: 'strong' }, expect: '<p><strong>[alpha]</strong> beta</p>' },
		{ name: 'collapse to the end', html: '<p>[alpha] beta</p>', op: { collapse: 'end' }, expect: '<p>alpha| beta</p>' },
		{ name: 'caret between blocks', html: '<p>a</p>|<p>b</p>', op: 'nothing', expect: '<p>a</p>|<p>b</p>' },
		{ name: 'caret in an empty paragraph', html: '<p>a</p><p>|</p>', op: 'nothing', expect: '<p>a</p><p>|</p>' },
		{ name: 'stored marks come back', html: '<p>bold|</p>', op: { marks: 'bold' }, expect: '<p>bold|</p> {+bold}' },
		{ name: 'an expected failure is reported as one', html: '<p>alp|ha</p>', op: { insert: 'X' }, expect: '<p>alpha|</p>', fail: 'SELFTEST' },
	],
});
