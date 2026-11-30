/**
 * Block transforms (plan 2.8): block type, lists, list indent, quotes and
 * alignment, done by the editor on the DOM of a column rather than by
 * `execCommand`, so every browser gets the same result.
 *
 * Two levels:
 * - DOM transforms with the plan's signatures (`setBlockType(leaves, tag)`,
 *   `toggleList(range, leaves, kind)`, ...). Each takes an optional `Track`
 *   that records the elements it changed (for `tr.touch`) and, when a text
 *   block's inline content moved wholesale into another element (a `p`
 *   retagged to `h2`, a `p` that became an `li`, a cell's text quoted into a
 *   `p`), the old and new element.
 * - `applyBlock(root, sel, op)`: works out the leaves and range from a `Sel`,
 *   runs the transform and returns the new `Sel`, mapped through the moves.
 *   Block transforms never change offsets within a text block (in `pre`
 *   conversion `<br>` and `\n` both count 1), so only the paths change.
 *
 * Rules every transform keeps: attributes (`dir`, `class`, `style`, `id`,
 * `lang`…) go with the content on every retag; a table is only ever moved
 * whole; headings are moved, never unwrapped; nothing outside the range is
 * touched.
 */
import { isBareInline, isBlockRole, isDualRole, isN1Container, isTextHolder, roleOf, uiAttrNames } from './schema';
import { comparePos, domFromPos, elementAt, pathOf, type Pos, type Sel } from './position';
import { keepingSel } from './sel-points';

/** A leaf, or a mixed holder (`<li>text<ul>…</ul></li>`): see the mixed-holder rule in schema.ts. */
const isTextBlock = (el: Element): boolean => isTextHolder(el);

/** Element children `[from, to)` of a flow container (or the root). */
export interface BlockRange {
	container: Element;
	from: number;
	to: number;
}

export type ListKind = 'ul' | 'ol';
export type BlockTag = 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'pre';
export type Align = 'left' | 'center' | 'right' | 'justify';

export type BlockOp =
	| { type: 'setBlockType'; tag: BlockTag }
	| { type: 'toggleList'; kind: ListKind }
	| { type: 'indent' }
	| { type: 'outdent' }
	| { type: 'toggleQuote' }
	| { type: 'wrapQuote' }
	| { type: 'unwrapQuote' }
	| { type: 'align'; value: Align }
	/**
	 * Take the line at the focus one level out: a list item is outdented (a
	 * top-level one leaves its list, which is split around it), a line in a
	 * quote leaves the quote (split around it). What Enter on an empty list
	 * item or quote line does (splitBlock calls it); nothing elsewhere.
	 */
	| { type: 'lift' };

/** What a transform did: for the transaction's `touch` and selection mapping. */
export interface Track {
	/** A text block whose inline content now lives in another element. */
	moved: Map<Element, Element>;
	/** Elements created or changed (blocks, lists, quotes). */
	touched: Set<Element>;
	changed: boolean;
}

export interface BlockResult {
	sel: Sel;
	touched: Element[];
	changed: boolean;
}

export function track(): Track {
	return { moved: new Map(), touched: new Set(), changed: false };
}

const TOUCH = (t: Track | undefined, ...els: Element[]) => {
	if (!t) return;
	t.changed = true;
	for (const el of els) t.touched.add(el);
};
const MOVED = (t: Track | undefined, from: Element, to: Element) => {
	if (!t) return;
	t.moved.set(from, to);
	TOUCH(t, to);
};

const RETAGGABLE = /^(P|H[1-6]|PRE)$/;
const HEADING = /^H[1-6]$/;
const LIST_TAG = /^(UL|OL)$/;
const INDENTABLE = /^(P|H[1-6]|PRE|BLOCKQUOTE|DIV|ADDRESS|DD)$/;
const INDENT_STEP = 40;

const significant = (n: Node) => (n.nodeType === 3 ? !!n.textContent?.trim() : n.nodeType === 1);
const isBlockEl = (n: Node): n is Element => n.nodeType === 1 && isBlockRole(n as Element);
const indexIn = (el: Element) => Array.prototype.indexOf.call(el.parentElement!.children, el) as number;
const isFlowLike = (el: Element, root: Element) => el === root || roleOf(el) === 'flow';

/**
 * Copy every content attribute. Editor-only ones (a typing line's
 * `data-bf-typing`, listed in `data-bf-ui`) stay behind: a typing line given
 * a block type or made a list item is a real block from then on.
 */
function copyAttrs(from: Element, to: Element, opts: { skip?: string[] } = {}): void {
	const ui = uiAttrNames(from);
	for (const a of Array.from(from.attributes)) if (!opts.skip?.includes(a.name) && !ui.has(a.name)) to.setAttribute(a.name, a.value);
}

function moveAttrs(from: Element, to: Element, skip: string[] = []): void {
	const ui = uiAttrNames(from);
	for (const a of Array.from(from.attributes)) {
		if (skip.includes(a.name)) continue;
		if (!ui.has(a.name)) to.setAttribute(a.name, a.value);
		from.removeAttribute(a.name);
	}
}

/** Same attributes, in any order. */
function sameAttrs(a: Element, b: Element): boolean {
	if (a.attributes.length !== b.attributes.length) return false;
	return Array.from(a.attributes).every((x) => b.getAttribute(x.name) === x.value);
}

/** The element sibling before or after, across white space only (null when other content is between). */
function siblingAcrossSpace(el: Element, dir: -1 | 1): Element | null {
	let n = dir < 0 ? el.previousSibling : el.nextSibling;
	while (n && n.nodeType === 3 && !n.textContent?.trim()) n = dir < 0 ? n.previousSibling : n.nextSibling;
	return n && n.nodeType === 1 ? (n as Element) : null;
}

/**
 * A list made or retagged by a command joins a list of the same kind directly
 * before or after it, as in a word processor (two bulleted lists one under
 * the other read as one list). Lists with different attributes are joined
 * only when one of them has none; the one before keeps its element.
 */
function joinAdjacentLists(list: Element, t?: Track): Element {
	let cur = list;
	const prev = siblingAcrossSpace(cur, -1);
	if (prev && prev.tagName === cur.tagName && (sameAttrs(prev, cur) || !cur.attributes.length || !prev.attributes.length)) {
		if (!prev.attributes.length) copyAttrs(cur, prev);
		for (let n = prev.nextSibling; n && n !== cur; ) {
			const next = n.nextSibling;
			n.remove();
			n = next;
		}
		prev.append(...Array.from(cur.childNodes));
		cur.remove();
		cur = prev;
		TOUCH(t, cur);
	}
	const next = siblingAcrossSpace(cur, 1);
	if (next && next.tagName === cur.tagName && (sameAttrs(next, cur) || !cur.attributes.length || !next.attributes.length)) {
		if (!cur.attributes.length) copyAttrs(next, cur, { skip: ['id'] });
		while (cur.nextSibling && cur.nextSibling !== next) cur.nextSibling.remove();
		cur.append(...Array.from(next.childNodes));
		next.remove();
		TOUCH(t, cur);
	}
	return cur;
}

/** A shallow copy for the second half of a split container: attributes kept, `id` dropped. */
function splitClone(el: Element): Element {
	const c = el.ownerDocument.createElement(el.tagName.toLowerCase());
	copyAttrs(el, c, { skip: ['id'] });
	return c;
}

/** Replace `el` by a new element `tag`, moving its children and every attribute. */
function retag(el: Element, tag: string, skip: string[] = []): Element {
	const n = el.ownerDocument.createElement(tag);
	copyAttrs(el, n, { skip });
	while (el.firstChild) n.appendChild(el.firstChild);
	el.replaceWith(n);
	return n;
}

/** Inline content of a text block (a mixed list item's nested blocks are not included). */
function inlineNodes(el: Element): Node[] {
	return Array.from(el.childNodes).filter((n) => !isBlockEl(n));
}

function isPlaceholderOnly(el: Element): boolean {
	const kids = inlineNodes(el).filter((n) => n.nodeType !== 3 || (n as Text).data);
	return kids.length === 1 && (kids[0] as Element).tagName === 'BR';
}

function toPre(el: Element): void {
	if (isPlaceholderOnly(el)) return;
	for (const br of Array.from(el.querySelectorAll('br'))) br.replaceWith(el.ownerDocument.createTextNode('\n'));
}

function fromPre(el: Element): void {
	const walker = el.ownerDocument.createTreeWalker(el, 4);
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
	for (const t of texts) {
		if (!t.data.includes('\n')) continue;
		const parts = t.data.split('\n');
		const frag = el.ownerDocument.createDocumentFragment();
		parts.forEach((part, i) => {
			if (i) frag.appendChild(el.ownerDocument.createElement('br'));
			if (part) frag.appendChild(el.ownerDocument.createTextNode(part));
		});
		t.replaceWith(frag);
	}
}

/** Element and text nodes from `children[from]` to `children[to - 1]` of a container. */
function nodesOf(range: BlockRange): Node[] {
	const kids = range.container.children;
	const first = kids[range.from];
	const last = kids[range.to - 1];
	if (!first || !last) return [];
	const out: Node[] = [];
	for (let n: Node | null = first; n; n = n.nextSibling) {
		out.push(n);
		if (n === last) break;
	}
	return out;
}

/** Wrap each run of bare inline nodes (with some text or an element) in a new `p`. */
function wrapInlineRuns(nodes: Node[], t?: Track): Node[] {
	const out: Node[] = [];
	let run: Node[] = [];
	const flush = () => {
		if (run.some(significant)) {
			const p = run[0].ownerDocument!.createElement('p');
			run[0].parentNode!.insertBefore(p, run[0]);
			// Trailing whitespace stays outside
			while (run.length && run[run.length - 1].nodeType === 3 && !run[run.length - 1].textContent?.trim()) run.pop();
			p.append(...run);
			TOUCH(t, p);
			out.push(p);
		} else out.push(...run);
		run = [];
	};
	for (const n of nodes) {
		if (isBlockEl(n)) {
			flush();
			out.push(n);
		} else run.push(n);
	}
	flush();
	return out;
}

/** A dual-role text block used as a container for its own inline content (a cell's text). */
export function isInlineRange(range: BlockRange): boolean {
	return roleOf(range.container) === 'leaf';
}

// ---------------------------------------------------------------------------
// Ranges

function ordered(sel: Sel): [Pos, Pos] {
	return comparePos(sel.anchor, sel.focus) <= 0 ? [sel.anchor, sel.focus] : [sel.focus, sel.anchor];
}

/**
 * Every text block under `root`, in document order (the root first when it holds bare
 * inline content: its positions sort before its children's, as in `comparePos`).
 */
export function textBlocks(root: Element): Element[] {
	const out: Element[] = isTextHolder(root, root) ? [root] : [];
	const walk = (el: Element) => {
		for (const c of Array.from(el.children)) {
			const role = roleOf(c);
			if (isTextBlock(c)) out.push(c);
			if (role === 'flow' || role === 'list' || role === 'table-part') walk(c);
		}
	};
	walk(root);
	return out;
}

const startOf = (root: Element, el: Element): Pos => ({ block: pathOf(root, el), offset: 0 });

/**
 * The text blocks (leaves) the selection touches, in document order. A
 * selection ending at offset 0 of a block it did not start in (a triple
 * click) does not include that block.
 */
export function leavesOf(root: Element, sel: Sel): Element[] {
	const all = textBlocks(root);
	const [a, b] = ordered(sel);
	const collapsed = comparePos(a, b) === 0;
	const exact = (p: Pos) => {
		if (p.gap) return -1;
		const el = elementAt(root, p.block);
		return el ? all.indexOf(el) : -1;
	};
	let i = exact(a);
	if (i < 0) i = all.findIndex((l) => comparePos(startOf(root, l), a) >= 0);
	let j = exact(b);
	if (j < 0) {
		j = -1;
		all.forEach((l, k) => {
			if (comparePos(startOf(root, l), b) < 0) j = k;
		});
	} else if (!collapsed && b.offset === 0 && j > i) j--;
	return i < 0 || j < i ? [] : all.slice(i, j + 1);
}

/** The elements at the two ends of the selection (a leaf, or the element beside a gap). */
function endElements(root: Element, sel: Sel): [Element, Element] | null {
	const [a, b] = ordered(sel);
	const leaves = leavesOf(root, sel);
	const gapEl = (p: Pos, start: boolean): Element | null => {
		const c = elementAt(root, p.block);
		if (!c) return null;
		const kids = c.children;
		if (comparePos(a, b) === 0) return kids[p.offset] ?? kids[p.offset - 1] ?? null;
		return start ? (kids[p.offset] ?? null) : (kids[p.offset - 1] ?? null);
	};
	const from = a.gap ? gapEl(a, true) : (leaves[0] ?? elementAt(root, a.block));
	const to = b.gap ? gapEl(b, false) : (leaves[leaves.length - 1] ?? elementAt(root, b.block));
	return from && to ? [from, to] : null;
}

/**
 * The lowest common flow container of both ends, and its children the
 * selection touches. Both ends in one cell (or other dual-role block such as
 * a bare quote or an author `div`) holding only inline content: that block
 * is the container and the range is its inline content (`isInlineRange`).
 * Ends in different cells, or one outside the table: the container is the
 * table's parent and the table is one child.
 */
export function blockRangeOf(root: Element, sel: Sel): BlockRange | null {
	const ends = endElements(root, sel);
	if (!ends) return null;
	const [fromEl, toEl] = ends;
	// (an attribute-less div is a plain paragraph, like a p)
	if (fromEl === toEl && roleOf(fromEl) === 'leaf' && isDualRole(fromEl) && fromEl.tagName !== 'LI' && !(fromEl.tagName === 'DIV' && !fromEl.attributes.length)) {
		return { container: fromEl, from: 0, to: fromEl.children.length };
	}
	let c: Element = fromEl;
	while (!c.contains(toEl)) c = c.parentElement!;
	while (c !== root && (c === fromEl || c === toEl || !isFlowLike(c, root))) c = c.parentElement!;
	const childOf = (el: Element) => {
		let e = el;
		while (e.parentElement !== c) e = e.parentElement!;
		return e;
	};
	// An end that is the root's own bare text (a mixed holder) spans from its start or to its end
	return { container: c, from: c === fromEl ? 0 : indexIn(childOf(fromEl)), to: c === toEl ? c.children.length : indexIn(childOf(toEl)) + 1 };
}

// ---------------------------------------------------------------------------
// Block type

/**
 * Paragraph, heading or preformatted. `p`, `h1`-`h6`, `pre` and an
 * attribute-less `div` are retagged (children moved, every attribute
 * copied). A dual-role text block (`li`, `td`, `th`, `blockquote`, `dd`, an
 * author `div` with attributes) gets its inline content wrapped in the new
 * element; for `p` it is left as it is (bare text already reads as a
 * paragraph). A heading or `pre` that is the only content of a list item,
 * cell or `dd` is unwrapped back to bare text for `p` (when it has no
 * attributes). `caption`, `figcaption`, `summary`, `dt`, `address`: no-op.
 */
export function setBlockType(leaves: Element[], tag: BlockTag, t?: Track): void {
	const doc = leaves[0]?.ownerDocument;
	if (!doc) return;
	const TAG = tag.toUpperCase();
	for (const leaf of leaves) {
		const was = leaf.tagName;
		if (was === TAG) continue;
		const plainDiv = was === 'DIV' && !leaf.attributes.length && roleOf(leaf) === 'leaf';
		if (RETAGGABLE.test(was) || plainDiv) {
			const parent = leaf.parentElement;
			if (TAG === 'P' && !plainDiv && !leaf.attributes.length && parent && /^(LI|TD|TH|DD)$/.test(parent.tagName) && Array.from(parent.childNodes).filter(significant).length === 1) {
				if (was === 'PRE') fromPre(leaf);
				const kids = Array.from(leaf.childNodes);
				leaf.replaceWith(...kids);
				MOVED(t, leaf, parent);
				continue;
			}
			const n = retag(leaf, tag);
			if (TAG === 'PRE') toPre(n);
			else if (was === 'PRE') fromPre(n);
			MOVED(t, leaf, n);
			continue;
		}
		if (isDualRole(leaf) && isTextBlock(leaf)) {
			if (TAG === 'P') continue;
			const inline = inlineNodes(leaf);
			if (!inline.length) continue;
			const n = doc.createElement(tag);
			leaf.insertBefore(n, inline[0]);
			n.append(...inline);
			if (TAG === 'PRE') toPre(n);
			MOVED(t, leaf, n);
			TOUCH(t, leaf);
		}
	}
}

// ---------------------------------------------------------------------------
// Lists

/** The innermost list item holding a text block (the block itself for a bare item). */
function itemOf(leaf: Element, root: Element): HTMLLIElement | null {
	const li = leaf.closest('li');
	return li && root.contains(li) && li !== root && LIST_TAG.test(li.parentElement?.tagName ?? '') ? (li as HTMLLIElement) : null;
}

/** Items, without any whose ancestor item is also in the set, in document order. */
function topItems(items: Element[]): Element[] {
	const set = Array.from(new Set(items));
	return set.filter((li) => !set.some((o) => o !== li && o.contains(li)));
}

/** A list item's list is nested in another item. */
const isNested = (li: Element) => li.parentElement?.parentElement?.tagName === 'LI';

/**
 * Move a nested item after its parent item, taking its following siblings
 * into a list nested under it.
 */
function outdentItem(li: Element, t?: Track): void {
	const list = li.parentElement!;
	const outer = list.parentElement!;
	const rest: Node[] = [];
	for (let n = li.nextSibling; n; n = n.nextSibling) rest.push(n);
	if (rest.some((n) => n.nodeType === 1)) {
		let sub = li.lastElementChild;
		if (!sub || sub.tagName !== list.tagName) {
			sub = splitClone(list);
			li.appendChild(sub);
		}
		sub.append(...rest);
		TOUCH(t, sub);
	}
	outer.after(li);
	if (!list.children.length) list.remove();
	TOUCH(t, outer, li);
}

/**
 * Take a top-level item out of its list: the list is split around it, bare
 * content becomes a `p` (the item's attributes go with it), block children
 * are lifted as they are, and nested lists are lifted one level (joining the
 * rest of the list when they are of its type).
 */
function liftItem(li: Element, t?: Track): void {
	const doc = li.ownerDocument;
	const list = li.parentElement!;
	const rest: Node[] = [];
	for (let n = li.nextSibling; n; n = n.nextSibling) rest.push(n);
	let after: Element | null = null;
	if (rest.some((n) => n.nodeType === 1)) {
		after = splitClone(list);
		after.append(...rest);
		list.after(after);
		TOUCH(t, after);
	}
	const out: Node[] = [];
	let run: Node[] = [];
	let firstP = true;
	const bare = isTextBlock(li);
	const flush = () => {
		if (run.some(significant)) {
			const p = doc.createElement('p');
			if (firstP) copyAttrs(li, p, { skip: ['value'] });
			firstP = false;
			p.append(...run);
			if (bare && !t?.moved.has(li)) MOVED(t, li, p);
			TOUCH(t, p);
			out.push(p);
		}
		run = [];
	};
	for (const n of Array.from(li.childNodes)) {
		if (isBlockEl(n)) {
			flush();
			out.push(n);
		} else run.push(n);
	}
	flush();
	// An empty item still gives a line to type in
	if (bare && !out.length) {
		run = [doc.createElement('br')];
		flush();
	}
	li.remove();
	list.after(...out);
	// The last lifted nested list joins the rest of the list when it is the same kind
	const last = out[out.length - 1] as Element | undefined;
	if (after && last?.nodeType === 1 && last.tagName === after.tagName && LIST_TAG.test(last.tagName)) {
		after.prepend(...Array.from(last.childNodes));
		last.remove();
	}
	if (!list.children.length) list.remove();
	else TOUCH(t, list);
	TOUCH(t, ...(out.filter((n) => n.nodeType === 1) as Element[]));
}

function unlistItem(li: Element, t?: Track): void {
	while (isNested(li)) outdentItem(li, t);
	const cell = li.parentElement!.parentElement;
	liftItem(li, t);
	cellBack(cell, t);
}

/** Turn the range's blocks into list items of one or more new lists. */
function listify(range: BlockRange, kind: ListKind, t?: Track): void {
	const c = range.container;
	const doc = c.ownerDocument;
	if (isInlineRange(range)) {
		const inline = inlineNodes(c);
		if (!inline.some(significant)) return;
		const list = doc.createElement(kind);
		const li = doc.createElement('li');
		c.insertBefore(list, inline[0]);
		li.append(...inline);
		list.appendChild(li);
		MOVED(t, c, li);
		TOUCH(t, list, c);
		return;
	}
	const nodes = wrapInlineRuns(nodesOf(range), t);
	let cur: Element | null = null;
	const made: Element[] = [];
	const ensure = (before: Element) => {
		if (!cur) {
			cur = doc.createElement(kind);
			before.before(cur);
			made.push(cur);
			TOUCH(t, cur);
		}
		return cur;
	};
	for (const n of nodes) {
		if (n.nodeType !== 1) {
			if (significant(n)) cur = null;
			continue;
		}
		const el = n as Element;
		const tag = el.tagName;
		const leaf = roleOf(el) === 'leaf';
		if (tag === 'P' || tag === 'ADDRESS' || (tag === 'DIV' && leaf && !el.attributes.length)) {
			const list = ensure(el);
			const li = doc.createElement('li');
			moveAttrs(el, li);
			while (el.firstChild) li.appendChild(el.firstChild);
			list.appendChild(li);
			el.remove();
			MOVED(t, el, li);
		} else if (HEADING.test(tag) || tag === 'PRE' || (tag === 'DIV' && leaf)) {
			const list = ensure(el);
			const li = doc.createElement('li');
			list.appendChild(li);
			li.appendChild(el);
			TOUCH(t, li);
		} else if (LIST_TAG.test(tag)) {
			if (!cur) {
				cur = tag === kind.toUpperCase() ? el : retag(el, kind);
				made.push(cur);
				TOUCH(t, cur);
			} else {
				(cur as Element).append(...Array.from(el.childNodes));
				el.remove();
			}
		} else cur = null; // table, quote, dl, atom, author div with blocks: the list breaks here
	}
	// The first and last list join a list of the kind directly above or below
	if (made.length) {
		joinAdjacentLists(made[0], t);
		if (made.length > 1) joinAdjacentLists(made[made.length - 1], t);
	}
}

/**
 * Bullets or numbers. Every touched leaf in a list item: all in lists of
 * `kind`, take them out of their lists (`unlist`); otherwise retag the lists
 * that are not `kind` (attributes kept). Otherwise each block of the range
 * becomes one item: a `p` (or plain `div`) gives its content whole,
 * `<br>` lines included, and its attributes to the `li`; a heading, `pre`
 * or author `div` goes inside the `li`; lists in the range are merged in;
 * tables, quotes and atoms break the list.
 */
export function toggleList(range: BlockRange, leaves: Element[], kind: ListKind, t?: Track): void {
	const root = range.container.closest('[data-bf-content]') ?? range.container.ownerDocument.documentElement;
	if (allListed(leaves, root, kind, t)) return;
	listify(range, kind, t);
}

/**
 * The list-off and retag cases of toggleList: every leaf in a list item. All
 * in lists of `kind`: unlist them; otherwise retag the other lists (a retagged
 * list joins a list of its new kind beside it). False when some leaf is not
 * in a list (the blocks are to be made into lists).
 */
function allListed(leaves: Element[], root: Element, kind: ListKind, t?: Track): boolean {
	const items = leaves.map((l) => itemOf(l, root));
	if (!leaves.length || !items.every(Boolean)) return false;
	const lists = Array.from(new Set(items.map((li) => li!.parentElement!)));
	const K = kind.toUpperCase();
	if (lists.every((l) => l.tagName === K)) {
		unlist(leaves, root, t);
		return true;
	}
	for (const l of lists) {
		if (l.tagName === K || !l.isConnected) continue;
		const n = retag(l, kind);
		TOUCH(t, n);
		joinAdjacentLists(n, t);
	}
	return true;
}

/** The innermost table cell holding a node, within root (null outside tables). */
function cellOf(el: Element, root: Element): Element | null {
	const c = el.closest('td, th');
	return c && c !== root && root.contains(c) ? c : null;
}

/**
 * Lists for a selection whose leaves are in more than one table cell, or in
 * a cell and outside the table: each cell gets lists of its own, and the
 * blocks outside are made into lists as usual (the table breaks the list).
 * The groups are consecutive leaves with the same cell (or none).
 */
function listPerCell(root: Element, leaves: Element[], kind: ListKind, t?: Track): void {
	if (allListed(leaves, root, kind, t)) return;
	const groups: Element[][] = [];
	let key: Element | null | undefined;
	for (const l of leaves) {
		const c = cellOf(l, root);
		if (!groups.length || c !== key) groups.push([]);
		groups[groups.length - 1].push(l);
		key = c;
	}
	for (const g of groups) {
		const first = g[0];
		const last = g[g.length - 1];
		if (!first.isConnected || !last.isConnected) continue;
		const sub: Sel = { col: '', anchor: { block: pathOf(root, first), offset: 0 }, focus: { block: pathOf(root, last), offset: Number.MAX_SAFE_INTEGER } };
		const r = blockRangeOf(root, sub);
		if (r) listify(r, kind, t);
	}
}

/** The selection's leaves are spread over table cells (more than one, or a cell and blocks outside it). */
function spansCells(root: Element, leaves: Element[]): boolean {
	const cells = new Set(leaves.map((l) => cellOf(l, root)));
	return cells.size > 1 && [...cells].some(Boolean);
}

/** Take the leaves' items out of their lists (all levels). */
export function unlist(leaves: Element[], root: Element, t?: Track): void {
	// Outer items first: their nested lists are lifted a level, and a selected
	// item in one of those is then taken out in turn
	for (let round = 0; round < 32; round++) {
		const items = leaves.filter((l) => l.isConnected).map((l) => itemOf(l, root)).filter(Boolean) as Element[];
		if (!items.length) return;
		for (const li of topItems(items)) unlistItem(li, t);
	}
}

function shiftMargin(el: HTMLElement, delta: 1 | -1, t?: Track): void {
	const now = parseFloat(el.style.marginLeft) || 0;
	const next = Math.max(0, now + delta * INDENT_STEP);
	if (next === now) return;
	if (next) el.style.marginLeft = `${next}px`;
	else el.style.removeProperty('margin-left');
	if (!el.getAttribute('style')) el.removeAttribute('style');
	TOUCH(t, el);
}

/**
 * Indent: each selected item moves into a list (of its own list's type) at
 * the end of its previous sibling item; an item with no previous item (or
 * whose previous item could not move) stays. Other blocks: `margin-left` in
 * 40px steps.
 */
export function indentList(leaves: Element[], root: Element, t?: Track): void {
	const items = topItems(leaves.map((l) => itemOf(l, root)).filter(Boolean) as Element[]);
	const stayed = new Set<Element>();
	for (const li of items) {
		const prev = li.previousElementSibling;
		if (!prev || prev.tagName !== 'LI' || stayed.has(prev)) {
			stayed.add(li);
			continue;
		}
		const list = li.parentElement!;
		let sub = prev.lastElementChild;
		if (!sub || sub.tagName !== list.tagName) {
			sub = splitClone(list);
			prev.appendChild(sub);
		}
		sub.appendChild(li);
		TOUCH(t, prev, sub, li);
	}
	for (const leaf of leaves) if (!itemOf(leaf, root) && INDENTABLE.test(leaf.tagName)) shiftMargin(leaf as HTMLElement, 1, t);
}

/**
 * Outdent: a nested item moves after its parent item, taking the items
 * after it into a list nested under it; a top-level item leaves the list.
 * Other blocks: `margin-left` down 40px, removed at 0.
 */
export function outdentList(leaves: Element[], root: Element, t?: Track): void {
	const items = topItems(leaves.map((l) => itemOf(l, root)).filter(Boolean) as Element[]);
	for (const li of items) {
		if (isNested(li)) outdentItem(li, t);
		else unlistItem(li, t);
	}
	for (const leaf of leaves) if (!itemOf(leaf, root) && INDENTABLE.test(leaf.tagName)) shiftMargin(leaf as HTMLElement, -1, t);
}

// ---------------------------------------------------------------------------
// Quotes

/**
 * Wrap children `[from, to)` of the container in one new `blockquote`. A
 * table goes in whole; headings and lists are moved as they are. Bare
 * inline children are wrapped in `p` first; attribute-less quotes in the
 * range are unwrapped into the new one. A cell (or other dual-role block)
 * holding only inline content: `<blockquote><p>…</p></blockquote>` inside it.
 */
export function wrapQuote(range: BlockRange, t?: Track): void {
	const c = range.container;
	const doc = c.ownerDocument;
	const bq = doc.createElement('blockquote');
	if (isInlineRange(range)) {
		const inline = inlineNodes(c);
		if (!inline.some(significant)) return;
		const p = doc.createElement('p');
		c.insertBefore(bq, inline[0]);
		p.append(...inline);
		bq.appendChild(p);
		MOVED(t, c, p);
		TOUCH(t, bq, c);
		return;
	}
	const nodes = wrapInlineRuns(nodesOf(range), t);
	const first = nodes.find((n) => n.nodeType === 1) as Element | undefined;
	if (!first) return;
	first.before(bq);
	for (const n of nodes) {
		if (n.nodeType === 1 && (n as Element).tagName === 'BLOCKQUOTE' && !(n as Element).attributes.length) {
			const inner = n as Element;
			if (roleOf(inner) === 'leaf') {
				const p = retag(inner, 'p');
				bq.appendChild(p);
				MOVED(t, inner, p);
			} else {
				bq.append(...Array.from(inner.childNodes));
				inner.remove();
			}
		} else bq.appendChild(n);
	}
	// Whitespace at the edges stays outside the quote
	while (bq.lastChild?.nodeType === 3 && !bq.lastChild.textContent?.trim()) bq.after(bq.lastChild);
	TOUCH(t, bq);
}

/** Blocks only their parent may hold: a quote can't come between them and it. */
const BOUND = /^(FIGCAPTION|SUMMARY|DT|DD|CAPTION|LEGEND)$/;

/**
 * The range a quote can wrap: a range that takes in a figure's caption (or a
 * details' summary, a term or definition) quotes that figure, details or list
 * whole, as a table is quoted whole.
 */
function quotable(root: Element, range: BlockRange): BlockRange {
	let r = range;
	while (r.container !== root && r.container.parentElement && !isInlineRange(r) && nodesOf(r).some((n) => n.nodeType === 1 && BOUND.test((n as Element).tagName))) {
		const c = r.container;
		r = { container: c.parentElement!, from: indexIn(c), to: indexIn(c) + 1 };
	}
	return r;
}

/** A cell left holding one attribute-less `p`: its bare text again. */
function cellBack(cell: Element | null, t?: Track): void {
	if (!cell || !/^(TD|TH)$/.test(cell.tagName)) return;
	const kids = Array.from(cell.childNodes).filter(significant);
	const only = kids.length === 1 && kids[0].nodeType === 1 ? (kids[0] as Element) : null;
	if (only?.tagName !== 'P' || only.attributes.length) return;
	for (const n of Array.from(cell.childNodes)) if (n !== only) n.remove();
	only.replaceWith(...Array.from(only.childNodes));
	MOVED(t, only, cell);
	TOUCH(t, cell);
}

/**
 * Take the quote off the lines the selection touches, in the innermost
 * `blockquote` holding the focus: those children leave it and the quote is
 * split around them (the part after is a copy, attributes kept, `id`
 * dropped). A quote of bare inline becomes a `p`. Headings, lists and tables
 * are moved, never unwrapped. A cell left with one plain `p` gets its bare
 * text back.
 */
export function unwrapQuote(root: Element, sel: Sel, t?: Track): void {
	const focusEl = sel.focus.gap ? elementAt(root, sel.focus.block)?.children[sel.focus.offset] ?? elementAt(root, sel.focus.block) : elementAt(root, sel.focus.block);
	const bq = focusEl?.closest('blockquote');
	if (!bq || !root.contains(bq) || bq === root) return;
	const parent = bq.parentElement;
	if (roleOf(bq) === 'leaf') {
		const p = retag(bq, 'p', ['cite']);
		MOVED(t, bq, p);
		cellBack(parent, t);
		return;
	}
	const leaves = leavesOf(root, sel);
	wrapInlineRuns(Array.from(bq.childNodes), t);
	const kids = Array.from(bq.children);
	let picked = kids.filter((k) => leaves.some((l) => k === l || k.contains(l)));
	if (!picked.length) picked = kids.filter((k) => k === focusEl || k.contains(focusEl!));
	if (!picked.length) picked = kids;
	const first = picked[0];
	const last = picked[picked.length - 1];
	const moving = kids.slice(kids.indexOf(first), kids.indexOf(last) + 1);
	const rest: Node[] = [];
	for (let n = last.nextSibling; n; n = n.nextSibling) rest.push(n);
	if (rest.some((n) => n.nodeType === 1)) {
		const more = splitClone(bq);
		more.append(...rest);
		bq.after(more);
		TOUCH(t, more);
	}
	bq.after(...moving);
	if (!Array.from(bq.childNodes).some(significant)) bq.remove();
	else TOUCH(t, bq);
	TOUCH(t, ...moving);
	cellBack(parent, t);
}

/** The lift op: the focus line one level out of its list item or quote (see BlockOp). */
export function lift(root: Element, sel: Sel, t?: Track): void {
	const at = sel.focus.gap ? null : elementAt(root, sel.focus.block);
	if (!at) return;
	const li = itemOf(at, root);
	const bq = at.closest('blockquote');
	// The nearer of the two: a list inside a quote lifts the item, a quote inside an item the line
	if (li && (!bq || !root.contains(bq) || bq.contains(li))) {
		const caret: Sel = { ...sel, anchor: sel.focus };
		outdentList(leavesOf(root, caret), root, t);
	} else if (bq && bq !== root && root.contains(bq)) unwrapQuote(root, { ...sel, anchor: sel.focus }, t);
}

/** Every touched leaf (or node-selected atom) inside a `blockquote` within the root. */
export function isQuoted(root: Element, sel: Sel): boolean {
	const leaves = leavesOf(root, sel);
	const els = leaves.length ? leaves : (endElements(root, sel) ?? []);
	return els.length > 0 && els.every((l) => {
		const bq = l.closest('blockquote');
		return !!bq && bq !== root && root.contains(bq);
	});
}

// ---------------------------------------------------------------------------
// Alignment

const RTL = (el: Element) => {
	const v = el.ownerDocument.defaultView?.getComputedStyle(el).direction;
	if (v === 'rtl' || v === 'ltr') return v === 'rtl';
	return el.closest('[dir]')?.getAttribute('dir')?.toLowerCase() === 'rtl';
};

/** The alignment a text block shows, for toolbar state (`start`/`end` resolved by direction). */
export function alignOf(leaf: Element): Align {
	const view = leaf.ownerDocument.defaultView;
	let v = (view?.getComputedStyle(leaf).textAlign || (leaf as HTMLElement).style?.textAlign || leaf.getAttribute('align') || 'start').toLowerCase();
	if (v === 'match-parent' && leaf.parentElement) return alignOf(leaf.parentElement);
	if (/center/.test(v)) return 'center';
	if (v === 'justify' || v === 'left' || v === 'right') return v;
	const rtl = RTL(leaf);
	if (v === 'end') return rtl ? 'left' : 'right';
	return rtl ? 'right' : 'left';
}

/**
 * `text-align` on each text block (the innermost: a cell's paragraph, not
 * the cell), the obsolete `align` attribute removed. Left removes the
 * property, unless the block would then still not show left (a centred
 * class, an inherited alignment, a right-to-left block), when it is set.
 */
export function setAlign(leaves: Element[], value: Align, t?: Track): void {
	for (const el of leaves as HTMLElement[]) {
		const before = el.getAttribute('style');
		const hadAlign = el.hasAttribute('align');
		el.removeAttribute('align');
		el.style.removeProperty('text-align');
		if (value !== 'left') el.style.textAlign = value;
		else if (alignOf(el) !== 'left') el.style.textAlign = 'left';
		if (!el.getAttribute('style')) el.removeAttribute('style');
		if (hadAlign || el.getAttribute('style') !== before) TOUCH(t, el);
	}
}

// ---------------------------------------------------------------------------
// Selection-level entry point

type Mark =
	| { kind: 'leaf'; el: Element; offset: number; side?: -1 | 1 }
	| { kind: 'gap'; container: Element; beside: Element | null; after: boolean };

function bookmark(root: Element, p: Pos, isEnd: boolean): Mark | null {
	const el = elementAt(root, p.block);
	if (!el) return null;
	if (!p.gap) return { kind: 'leaf', el, offset: p.offset, side: p.side };
	const kids = el.children;
	// The start of a range binds to the element after the gap, the end to the one before it
	if (isEnd && kids[p.offset - 1]) return { kind: 'gap', container: el, beside: kids[p.offset - 1], after: true };
	if (kids[p.offset]) return { kind: 'gap', container: el, beside: kids[p.offset], after: false };
	return { kind: 'gap', container: el, beside: kids[p.offset - 1] ?? null, after: true };
}

function follow(t: Track, el: Element): Element {
	const seen = new Set<Element>();
	let e = el;
	while (t.moved.has(e) && !seen.has(e)) {
		seen.add(e);
		e = t.moved.get(e)!;
	}
	return e;
}

function restore(root: Element, m: Mark | null, fallback: Pos, t: Track): Pos {
	if (!m) return fallback;
	if (m.kind === 'leaf') {
		const el = follow(t, m.el);
		if (!root.contains(el) || el === root) return fallback;
		const pos: Pos = { block: pathOf(root, el), offset: m.offset };
		if (m.side) pos.side = m.side;
		return pos;
	}
	if (m.beside && root.contains(m.beside) && m.beside !== root) {
		const parent = m.beside.parentElement!;
		return { block: parent === root ? [] : pathOf(root, parent), offset: indexIn(m.beside) + (m.after ? 1 : 0), gap: true };
	}
	if (root.contains(m.container)) return { block: m.container === root ? [] : pathOf(root, m.container), offset: m.container.children.length, gap: true };
	return fallback;
}

/**
 * The mixed-holder rule (schema.ts) for block transforms: bare inline content
 * of the root or of a blockquote is N1's to wrap, so a transform that touches
 * it first wraps each touched run in a `<p>` (the shape the normaliser would
 * give it) and works on those paragraphs. Bare content of other containers
 * (`<li>text<ul>…</ul></li>`, a cell, an author div) stays a text block for
 * block type and alignment; range transforms (`rangeOp`: lists, quotes) wrap
 * it too, except in a list item (which lists handle as an item).
 */
function wrapTouchedBareRuns(root: Element, sel: Sel, t: Track, rangeOp: boolean): Sel {
	const holders = leavesOf(root, sel).filter((l) => roleOf(l) !== 'leaf' && (isN1Container(l, root) || (rangeOp && l.tagName !== 'LI')));
	if (!holders.length) return sel;
	const pa = domFromPos(root, sel.anchor);
	const pb = domFromPos(root, sel.focus);
	if (!pa || !pb) return sel;
	const range = root.ownerDocument.createRange();
	range.setStart(pa.node, pa.offset);
	if (range.comparePoint(pb.node, pb.offset) < 0) range.setStart(pb.node, pb.offset);
	else range.setEnd(pb.node, pb.offset);
	const doc = root.ownerDocument;
	return keepingSel(root, sel, () => {
		for (const h of holders) {
			const runs: Node[][] = [];
			let run: Node[] = [];
			for (const n of Array.from(h.childNodes)) {
				if (isBareInline(n)) run.push(n);
				else if (run.length) {
					runs.push(run);
					run = [];
				}
			}
			if (run.length) runs.push(run);
			for (const r of runs) {
				const ends: Array<[Node, number]> = [
					[range.startContainer, range.startOffset],
					[range.endContainer, range.endOffset],
				];
				const touched =
					r.some((n) => range.intersectsNode(n) || ends.some(([c]) => n === c || n.contains(c))) ||
					ends.some(([c, o]) => c === h && (r.includes(h.childNodes[o - 1]) || r.includes(h.childNodes[o])));
				if (!touched) continue;
				const p = doc.createElement('p');
				h.insertBefore(p, r[0]);
				p.append(...r);
				TOUCH(t, p);
			}
		}
	});
}

/**
 * Run one block transform for a selection in a column root and return the
 * new selection (same leaves and offsets, paths remapped), the elements to
 * mark touched, and whether anything changed (when not, record nothing).
 */
export function applyBlock(root: Element, sel0: Sel, op: BlockOp): BlockResult {
	const t = track();
	const rangeOp = op.type === 'toggleList' || op.type === 'toggleQuote' || op.type === 'wrapQuote';
	const sel = wrapTouchedBareRuns(root, sel0, t, rangeOp);
	const [a, b] = ordered(sel);
	const forwards = a === sel.anchor;
	const mA = bookmark(root, a, false);
	const mB = bookmark(root, b, comparePos(a, b) !== 0);
	const leaves = () => leavesOf(root, sel);
	const range = () => blockRangeOf(root, sel);
	switch (op.type) {
		case 'setBlockType':
			setBlockType(leaves(), op.tag, t);
			break;
		case 'toggleList': {
			const ls = leaves();
			if (spansCells(root, ls)) listPerCell(root, ls, op.kind, t);
			else {
				const r = range();
				if (r) toggleList(r, ls, op.kind, t);
			}
			break;
		}
		case 'indent':
			indentList(leaves(), root, t);
			break;
		case 'outdent':
			outdentList(leaves(), root, t);
			break;
		case 'toggleQuote':
		case 'wrapQuote':
		case 'unwrapQuote': {
			const off = op.type === 'unwrapQuote' || (op.type === 'toggleQuote' && isQuoted(root, sel));
			if (off) unwrapQuote(root, sel, t);
			else {
				const r = range();
				if (r) wrapQuote(quotable(root, r), t);
			}
			break;
		}
		case 'align':
			setAlign(leaves(), op.value, t);
			break;
		case 'lift':
			lift(root, sel, t);
			break;
	}
	const na = restore(root, mA, a, t);
	const nb = restore(root, mB, b, t);
	return {
		sel: { col: sel.col, anchor: forwards ? na : nb, focus: forwards ? nb : na },
		touched: Array.from(t.touched).filter((el) => root.contains(el)),
		changed: t.changed,
	};
}

/** Block state at the selection, for the toolbar (plan oracle 8). */
export interface BlockState {
	/** The focus leaf's block type: `p`, `h1`-`h6` or `pre` (any other text block reads as `p`). */
	tag: string | null;
	/** The kind of the list the focus leaf is an item of. */
	list: ListKind | null;
	/** Every touched leaf is quoted. */
	quote: boolean;
	align: Align | null;
}

export function blockStateOf(root: Element, sel: Sel): BlockState {
	// A caret in a leaf (the usual case, on every key): that leaf, without walking the column
	const caretLeaf = comparePos(sel.anchor, sel.focus) === 0 && !sel.focus.gap ? elementAt(root, sel.focus.block) : null;
	const leaves = caretLeaf && isTextBlock(caretLeaf) ? [caretLeaf] : leavesOf(root, sel);
	const focus = leaves.length ? (comparePos(sel.anchor, sel.focus) <= 0 ? leaves[leaves.length - 1] : leaves[0]) : null;
	if (!focus) return { tag: null, list: null, quote: false, align: null };
	const li = itemOf(focus, root);
	const quoted = (l: Element) => {
		const bq = l.closest('blockquote');
		return !!bq && bq !== root && root.contains(bq);
	};
	return {
		tag: RETAGGABLE.test(focus.tagName) ? focus.tagName.toLowerCase() : 'p',
		list: li ? (li.parentElement!.tagName.toLowerCase() as ListKind) : null,
		quote: leaves.length === 1 ? quoted(focus) : isQuoted(root, sel),
		align: alignOf(focus),
	};
}
