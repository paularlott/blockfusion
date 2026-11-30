/**
 * Level A of the editing test plan: table-driven tests of pure editing
 * functions in jsdom. A table file (`test/edit/<name>.table.ts`) exports a
 * `table` built with defineTable(); tables.test.ts finds every one and runs
 * its rows, so adding a table needs no other change.
 *
 *   export const table = defineTable<MarkOp>({
 *     name: 'runs: addMark',
 *     run(root, op) { ... change root, move the selection ...; return { marks } },
 *     rows: [
 *       { name: 'bold a word', html: '<p>[alpha] beta</p>', op: { add: 'bold' }, expect: '<p><strong>[alpha]</strong> beta</p>' },
 *       { name: 'R5-3 link hoisting', html: …, op: …, expect: …, bug: 'R5-3', fail: 'R5-3' },
 *     ],
 *   });
 *
 * `html` and `expect` carry the selection with markers (see markers.ts):
 * `|` a caret, `[` the anchor, `]` the focus; stored marks after it as
 * `{+bold -italic}`. A row whose `fail` is set is expected to fail (a known
 * bug, by id): it runs as it.fails, so it turns red when the bug is fixed and
 * the marker must come off. `expect` is compared after a canonical parse and
 * print of both sides (attribute quoting and entity spelling don't matter;
 * text, structure, attribute order and the selection do).
 */
import { applySelection, parseMarked, printMarked, type StoredMarksSpec } from './markers';

export interface Row<Op> {
	name: string;
	/** The fixture, with selection markers. */
	html: string;
	op: Op;
	/** The result, with the selection after the operation (and stored marks, if any). */
	expect: string;
	/** The historical bug this row covers (plan 4.4), for reference. */
	bug?: string;
	/** A known open bug (its id): the row is expected to fail until it is fixed. */
	fail?: string;
}

export interface RunContext {
	/** Stored marks given in the fixture, if any. */
	marks: StoredMarksSpec | null;
	doc: Document;
}

export interface Table<Op> {
	name: string;
	rows: Row<Op>[];
	/**
	 * Apply one operation to `root` (a div holding the fixture, attached to
	 * the document, with the selection set). Change the selection to where the
	 * operation leaves it. Return stored marks when the operation sets them.
	 */
	run(root: HTMLElement, op: Op, ctx: RunContext): { marks?: StoredMarksSpec | null } | void;
}

export function defineTable<Op>(t: Table<Op>): Table<Op> {
	return t;
}

/** A marked string in canonical form: parsed and printed again. */
export function canonical(marked: string, doc: Document = document): string {
	const m = parseMarked(marked, doc);
	const root = doc.createElement('div');
	root.innerHTML = m.html;
	const at = (p: typeof m.anchor) => {
		if (!p) return null;
		let n: Node = root;
		for (const i of p.path) n = n.childNodes[i];
		return { node: n, offset: p.offset };
	};
	return printMarked(root, at(m.anchor), at(m.focus), m.marks);
}

/** Run one row: the result as a canonical marked string. */
export function runRow<Op>(table: Table<Op>, row: Row<Op>, doc: Document = document): string {
	const m = parseMarked(row.html, doc);
	const root = doc.createElement('div');
	root.setAttribute('data-bf-content', '');
	root.innerHTML = m.html;
	doc.body.replaceChildren(root);
	if (m.anchor && m.focus && !applySelection(root, m.anchor, m.focus)) throw new Error(`${row.name}: the selection markers don't resolve`);
	const res = table.run(root, row.op, { marks: m.marks, doc }) || {};
	const sel = doc.getSelection();
	const inRoot = !!sel?.rangeCount && !!sel.anchorNode && root.contains(sel.anchorNode) && !!sel.focusNode && root.contains(sel.focusNode);
	return printMarked(
		root,
		inRoot ? { node: sel!.anchorNode!, offset: sel!.anchorOffset } : null,
		inRoot ? { node: sel!.focusNode!, offset: sel!.focusOffset } : null,
		res.marks ?? null,
	);
}
