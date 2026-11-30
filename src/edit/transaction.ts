/**
 * The transaction (CORE-PLAN 2.2): what `Editor.edit(label, fn, opts)` hands
 * to `fn`, and the pure helpers the editor uses around it.
 *
 * A transaction works on one column's live DOM. `fn` changes the DOM, says
 * which blocks it changed (`touch`) and where the selection ends (`setSel`).
 * The editor then normalises only the touched blocks, writes the selection
 * once, serialises the column and records one history step carrying the
 * selection before and after.
 *
 * Changes `fn` makes without `touch` (legacy commands through `runText`, which
 * edit the DOM and its selection directly) are picked up by a MutationObserver
 * on the column, so "touched" is always the blocks the transaction actually
 * changed.
 */
import type { StoredMarks } from './marks';
import { isCollapsed, type Pos, type Sel } from './position';
import { TYPING_ATTR } from './schema';

export interface EditOptions {
	/** Join the open history step when it has the same kind and the caret carries on from where it ended. */
	merge?: 'typing' | 'delete';
	/** Run in this column (its start, when the selection is elsewhere). */
	col?: string;
	/** The edit inserts at the caret: a caret between blocks gets a typing line first (ensureCaretBlock). */
	inserting?: boolean;
	/** Keep the stored marks (otherwise they are cleared unless `fn` set them). */
	keepMarks?: boolean;
}

/** The transaction `fn` gets. */
export interface Tr {
	readonly doc: Document;
	readonly root: HTMLElement;
	readonly col: string;
	/** The resolved selection at the start; update it with setSel. */
	readonly sel: Sel;
	/** Stored marks (P3); may be consumed or replaced by the op. */
	readonly marks: StoredMarks | null;
	/** Mark a node as changed: it is normalised, and its top-level block re-serialised. */
	touch(node: Node): void;
	/** A node this transaction made (touched; N9/N10 may merge or unwrap it). */
	created(node: Node): void;
	setSel(sel: Sel): void;
	setMarks(m: StoredMarks | null): void;
	/** An empty mark element made for stored marks (an input method composes into it): normalise keeps it. */
	materialise(el: Element): void;
}

export class Transaction implements Tr {
	readonly touched = new Set<Node>();
	readonly made = new Set<Node>();
	readonly materialised = new Set<Element>();
	sel: Sel;
	marks: StoredMarks | null;
	marksSet = false;

	constructor(
		readonly doc: Document,
		readonly root: HTMLElement,
		readonly col: string,
		sel: Sel,
		marks: StoredMarks | null,
	) {
		this.sel = sel;
		this.marks = marks;
	}

	touch(node: Node): void {
		this.touched.add(node);
	}

	created(node: Node): void {
		this.made.add(node);
		this.touched.add(node);
	}

	setSel(sel: Sel): void {
		this.sel = sel;
	}

	setMarks(m: StoredMarks | null): void {
		this.marks = m;
		this.marksSet = true;
	}

	materialise(el: Element): void {
		this.materialised.add(el);
		this.touched.add(el);
	}
}

/**
 * The nodes a set of mutation records changed, as normalise wants them: a
 * changed text node or element itself, and nodes added to a container. A
 * change to a container's child list (a block added to or removed from the
 * column) touches what was added, not the whole container. Nodes no longer in
 * root are left out.
 */
export function touchedByMutations(root: Element, records: readonly MutationRecord[]): Node[] {
	const out = new Set<Node>();
	const keep = (n: Node | null) => {
		if (!n || n === root || !root.contains(n)) return;
		out.add(n);
	};
	for (const m of records) {
		if (m.type === 'childList') {
			for (const n of Array.from(m.addedNodes)) keep(n);
			// Something removed from inside a block changes that block
			if (m.removedNodes.length && m.target !== root) keep(m.target);
		} else keep(m.target);
	}
	// Drop nodes inside another touched node: the outer one covers them
	const list = Array.from(out);
	return list.filter((n) => !list.some((o) => o !== n && o.contains(n)));
}

/** The top-level blocks (children of root) holding the given nodes, in document order. */
export function topBlocksOf(root: Element, nodes: Iterable<Node>): Node[] {
	const out = new Set<Node>();
	for (let n of nodes) {
		if (!root.contains(n) || n === root) continue;
		while (n.parentNode && n.parentNode !== root) n = n.parentNode;
		out.add(n);
	}
	return Array.from(root.childNodes).filter((n) => out.has(n));
}

/* ------------------------------------------------------------------ */
/* Selections in history                                               */
/* ------------------------------------------------------------------ */

const isEmptyTypingLine = (el: Element) => el.hasAttribute(TYPING_ATTR) && !(el.textContent ?? '').trim() && !el.querySelector('img,video,audio,iframe,picture,svg,canvas,embed,object,table,hr,input,select,textarea,button');

/**
 * A position in the live DOM as a position in the saved HTML: empty typing
 * lines are not saved, so they are taken out of every path index, and a
 * position inside one becomes the gap where it was (which `ensureCaretBlock`
 * turns back into a typing line on undo).
 */
export function savedPos(root: Element, pos: Pos): Pos {
	let el: Element = root;
	const path: number[] = [];
	for (let d = 0; d < pos.block.length; d++) {
		const i = pos.block[d];
		const child = el.children[i];
		if (!child) return { ...pos, block: [...path, ...pos.block.slice(d)] };
		let skip = 0;
		for (let k = 0; k < i; k++) if (isEmptyTypingLine(el.children[k])) skip++;
		if (isEmptyTypingLine(child)) return { block: path, offset: i - skip, gap: true };
		path.push(i - skip);
		el = child;
	}
	if (pos.gap) {
		let skip = 0;
		for (let k = 0; k < pos.offset && k < el.children.length; k++) if (isEmptyTypingLine(el.children[k])) skip++;
		return { block: path, offset: pos.offset - skip, gap: true };
	}
	return { ...pos, block: path };
}

/** A live selection as it will be valid against the saved HTML (see savedPos). */
export function savedSel(root: Element, sel: Sel): Sel {
	const anchor = savedPos(root, sel.anchor);
	return { col: sel.col, anchor, focus: isCollapsed(sel) ? anchor : savedPos(root, sel.focus) };
}

/** Whether the paths of two positions point at the same leaf (or gap container). */
export function sameBlock(a: Pos, b: Pos): boolean {
	return a.block.length === b.block.length && a.block.every((x, i) => x === b.block[i]);
}
