/**
 * Matrix selections (CORE-PLAN.md 4.2). Each context writes the ones that
 * apply to it into its fixtures with markers (contexts.ts); this is the list
 * of ids and what they mean, and which kinds of operation make sense on each
 * (`kinds`, matched against Operation.kind in operations.ts).
 */
export interface Selection {
	id: string;
	description: string;
	collapsed: boolean;
}

export const SELECTIONS: Selection[] = [
	{ id: 'start', description: 'caret at the start of the leaf', collapsed: true },
	{ id: 'mid', description: 'caret in the middle of the leaf', collapsed: true },
	{ id: 'end', description: 'caret at the end of the leaf', collapsed: true },
	{ id: 'empty', description: 'caret in an empty leaf', collapsed: true },
	{ id: 'before-a', description: 'caret just before an inline element', collapsed: true },
	{ id: 'end-a', description: 'caret at the end of the text inside an inline element', collapsed: true },
	{ id: 'cell-start', description: 'caret at the start of a cell', collapsed: true },
	{ id: 'cell-end', description: 'caret at the end of a cell', collapsed: true },
	{ id: 'word', description: 'a word in one text node', collapsed: false },
	{ id: 'backwards', description: 'a word selected backwards (focus before anchor)', collapsed: false },
	{ id: 'across-inline', description: 'a range over an inline boundary', collapsed: false },
	{ id: 'two-blocks', description: 'from one block into the next of the same type', collapsed: false },
	{ id: 'p-h2', description: 'paragraph into heading', collapsed: false },
	{ id: 'p-li', description: 'paragraph into list item … (several blocks)', collapsed: false },
	{ id: 'h2-p', description: 'heading back into paragraph (backwards)', collapsed: false },
	{ id: 'quote-p', description: 'quote into paragraph', collapsed: false },
	{ id: 'into-cell', description: 'from outside a table into a cell', collapsed: false },
	{ id: 'cell-cell', description: 'from one cell into another', collapsed: false },
	{ id: 'cell-to-nested-list', description: 'from a cell into a nested list (R5-6)', collapsed: false },
	{ id: 'all', description: 'everything in the column', collapsed: false },
	{ id: 'triple', description: 'a whole block, ending at offset 0 of the next (triple click)', collapsed: false },
	{ id: 'hr-node', description: 'a divider selected as a node', collapsed: false },
	{ id: 'img-node', description: 'an image selected as a node', collapsed: false },
	{ id: 'embed-node', description: 'an embed selected as a node', collapsed: false },
];

export const selectionById = (id: string): Selection => {
	const s = SELECTIONS.find((x) => x.id === id);
	if (!s) throw new Error(`No matrix selection ${id}`);
	return s;
};
