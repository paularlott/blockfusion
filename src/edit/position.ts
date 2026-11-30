/**
 * Positions and selections in a column (CORE-PLAN 2.4).
 *
 * A `Pos` is a path of element-child indexes from the column root down to a
 * leaf block, plus an offset in that leaf's inline content where every UTF-16
 * code unit of text counts 1 and every inline atom (`br`, `img`, icons, ...)
 * counts 1. So the end of "line one" and the start of "line two" in
 * `line one<br>line two` are different positions (8 and 9). Inline element
 * boundaries count 0; `side` says which side of one a position binds to.
 *
 * A gap position (`gap: true`) is between element children of a flow
 * container: `offset` is the index of the child it is before. A block atom
 * (`hr`, an embed) selected as a node is `anchor = gap(i)`, `focus = gap(i+1)`.
 *
 * Two kinds of text holder carry a caret (the mixed-holder rule in schema.ts):
 * - a leaf block (`p`, `h2`, a bare-text `td`, ...);
 * - a flow container's own bare inline content (`<li>outer<ul>…</ul></li>`,
 *   legacy bare text in the root). Its position has the container's path and
 *   no `gap`; the offset counts its bare inline children only (`isBareInline`:
 *   block children and whitespace between blocks are skipped).
 *
 * Offsets agree exactly with runs.ts (`runsLength(toRuns(holder))`, run by
 * run); test/edit/integration.test.ts checks every holder in the corpus.
 *
 * Everything here is pure except `writeSel` (which sets the DOM selection).
 */
import { isAtom, isBareInline, isBlockRole as isBlockRoleEl, roleOf, type Role } from './schema';

export interface Pos {
	/** Element-child indexes from the column root down to the leaf (for a gap: to the flow container; [] is the root). */
	block: number[];
	/** In a leaf: units before the point. For a gap: the element-child index the point is before. */
	offset: number;
	/** At an inline element boundary: -1 (default) binds to what is before, 1 to what follows. */
	side?: -1 | 1;
	/** Between element children of a flow container. */
	gap?: true;
}

export interface Sel {
	col: string;
	anchor: Pos;
	focus: Pos;
}

export interface DomPoint {
	node: Node;
	offset: number;
}

/** Something that holds the canvas document (the Canvas class), or the document itself. */
export type SelHost = Document | { doc: Document | null | undefined };

/* ------------------------------------------------------------------ */
/* Roles and paths                                                     */
/* ------------------------------------------------------------------ */

const roleIn = (el: Element, root: Element): Role => (el === root ? 'root' : roleOf(el));

const isBlockRole = (el: Element, root: Element) => el === root || isBlockRoleEl(el);
const isFlow = (el: Element, root: Element) => {
	const r = roleIn(el, root);
	return r === 'root' || r === 'flow';
};
const isStruct = (el: Element, root: Element) => {
	const r = roleIn(el, root);
	return r === 'list' || r === 'table-part';
};

const isText = (n: Node): n is Text => n.nodeType === 3;
const isEl = (n: Node): n is Element => n.nodeType === 1;
const indexOf = (n: Node) => Array.prototype.indexOf.call(n.parentNode!.childNodes, n) as number;
const sameArr = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Element-child indexes from root down to el ([] for root itself). */
export function pathOf(root: Element, el: Element): number[] {
	const path: number[] = [];
	for (let n: Element = el; n !== root; n = n.parentElement!) {
		if (!n.parentElement) throw new Error('pathOf: element is not inside root');
		// (Counting siblings: an indexOf over a live HTMLCollection is many times slower in a long column)
		let i = 0;
		for (let p = n.previousElementSibling; p; p = p.previousElementSibling) i++;
		path.unshift(i);
	}
	return path;
}

/** The element at a path, or null when the path does not fit. */
export function elementAt(root: Element, path: readonly number[]): Element | null {
	let el: Element | null = root;
	for (const i of path) el = el?.children[i] ?? null;
	return el;
}

/** Child-node index of element child `i` of el (childNodes.length when i is past the last). */
function nodeIndexOfElement(el: Element, i: number): number {
	const c = el.children[i];
	return c ? indexOf(c) : el.childNodes.length;
}

/** Element children among the first k child nodes. */
function elementsBefore(el: Node, k: number): number {
	let n = 0;
	const kids = el.childNodes;
	for (let i = 0; i < k && i < kids.length; i++) if (isEl(kids[i])) n++;
	return n;
}

/* ------------------------------------------------------------------ */
/* Scanning a text holder                                              */
/* ------------------------------------------------------------------ */

interface Unit {
	node: Node;
	start: number;
	len: number;
	atom: boolean;
	/** Inline elements between the holder (exclusive) and the unit (exclusive), outermost first. */
	chain: Element[];
}

interface Scan {
	el: Element;
	/** A flow container's bare inline content, rather than a leaf. */
	anon: boolean;
	units: Unit[];
	total: number;
	/** The placeholder `<br>` of an empty leaf (counts 0). */
	placeholder: Element | null;
	firstEmptyText: Text | null;
	/** Where a requested DOM point fell. */
	at: { offset: number; chain: Element[] } | null;
}

function scan(root: Element, el: Element, anon: boolean, pt?: DomPoint): Scan {
	const units: Unit[] = [];
	let total = 0;
	let at: Scan['at'] = null;
	let firstEmptyText: Text | null = null;
	const visit = (parent: Element, chain: Element[]) => {
		const kids = parent.childNodes;
		for (let i = 0; i <= kids.length; i++) {
			if (pt && !at && pt.node === parent && pt.offset === i) at = { offset: total, chain };
			if (i === kids.length) break;
			const n = kids[i];
			if (parent === el && anon && !isBareInline(n)) continue;
			if (isText(n)) {
				if (n.length) {
					if (pt && pt.node === n) at = { offset: total + Math.min(Math.max(pt.offset, 0), n.length), chain };
					units.push({ node: n, start: total, len: n.length, atom: false, chain });
					total += n.length;
				} else {
					firstEmptyText ??= n;
					if (pt && pt.node === n) at = { offset: total, chain };
				}
			} else if (isEl(n)) {
				if (isAtom(n)) {
					units.push({ node: n, start: total, len: 1, atom: true, chain });
					total += 1;
				} else if (!isBlockRole(n, root)) visit(n, [...chain, n]);
			}
		}
	};
	visit(el, []);
	let placeholder: Element | null = null;
	if (units.length === 1 && units[0].atom && units[0].node.nodeName === 'BR') {
		placeholder = units[0].node as Element;
		units.length = 0;
		total = 0;
		const found = at as Scan['at'];
		if (found) at = { offset: 0, chain: found.chain };
	}
	return { el, anon, units, total, placeholder, firstEmptyText, at };
}

/** The units either side of an offset: prev covers the unit just before it, next the one just after. */
function around(s: Scan, o: number): { prev: Unit | null; next: Unit | null } {
	let prev: Unit | null = null;
	let next: Unit | null = null;
	for (const u of s.units) {
		if (u.start < o) prev = u;
		if (!next && u.start + u.len > o) next = u;
	}
	return { prev, next };
}

/** Whether offset o is on an inline element boundary (the chains before and after differ). */
function boundaryAt(s: Scan, o: number): boolean {
	if (!s.units.length) return false;
	const { prev, next } = around(s, o);
	if (prev && prev === next) return false;
	return !sameArr(prev?.chain ?? [], next?.chain ?? []);
}

/** The side for a point at offset o whose inline ancestors (within the holder) are `chain`. */
function sideFor(s: Scan, o: number, chain: Element[]): -1 | 1 | undefined {
	if (!boundaryAt(s, o)) return undefined;
	if (o === 0) return 1;
	if (o === s.total) return -1;
	const { prev, next } = around(s, o);
	const L = prev!.chain;
	const R = next!.chain;
	const lOnly = L.filter((e) => !R.includes(e));
	const rOnly = R.filter((e) => !L.includes(e));
	if (chain.some((e) => lOnly.includes(e))) return -1;
	if (chain.some((e) => rOnly.includes(e))) return 1;
	// At a level both share: outside the elements that close here, so with what follows
	if (lOnly.length && !rOnly.length) return 1;
	return -1;
}

function holderPos(root: Element, s: Scan, offset: number, side?: -1 | 1): Pos {
	const o = Math.min(Math.max(offset, 0), s.total);
	const p: Pos = { block: pathOf(root, s.el), offset: o };
	if (boundaryAt(s, o)) p.side = o === 0 ? 1 : o === s.total ? -1 : (side ?? -1);
	return p;
}

/* ------------------------------------------------------------------ */
/* First and last caret places                                         */
/* ------------------------------------------------------------------ */

/** The first leaf position inside el (in document order), or null when it holds none. */
export function firstCaretIn(root: Element, el: Element): Pos | null {
	return edgeCaret(root, el, 1);
}

/** The last leaf position inside el, or null when it holds none. */
export function lastCaretIn(root: Element, el: Element): Pos | null {
	return edgeCaret(root, el, -1);
}

function edgeCaret(root: Element, el: Element, dir: 1 | -1): Pos | null {
	if (el !== root && isAtom(el)) return null;
	const role = roleIn(el, root);
	if (role === 'leaf') {
		const s = scan(root, el, false);
		return holderPos(root, s, dir === 1 ? 0 : s.total);
	}
	if (role !== 'root' && role !== 'flow' && role !== 'list' && role !== 'table-part') return null;
	const kids = Array.from(el.childNodes);
	if (dir === -1) kids.reverse();
	for (const k of kids) {
		if (isEl(k) && isBlockRole(k, root)) {
			const p = edgeCaret(root, k, dir);
			if (p) return p;
		} else if ((role === 'root' || role === 'flow') && isBareInline(k)) {
			const s = scan(root, el, true);
			return holderPos(root, s, dir === 1 ? 0 : s.total);
		}
	}
	return null;
}

/* ------------------------------------------------------------------ */
/* DOM point to Pos                                                    */
/* ------------------------------------------------------------------ */

/**
 * The position of a DOM point inside root, or null when the point is not in
 * root. `dir` is the direction of travel, used only for points in table or
 * list structure (Firefox puts carets in `tr`): 1 looks for the next cell
 * first, -1 for the previous one; by default the child after the point, else
 * the one before.
 *
 * - A point inside an atom (inline or block) is taken as the point just after it.
 * - A point in a leaf, or in a flow container's bare inline content, gives a
 *   leaf position with the `side` taken from the elements the point is in.
 * - A point between blocks of a flow container (or in whitespace between them) is a gap.
 */
export function posFromDom(root: Element, node: Node, offset: number, dir?: -1 | 1): Pos | null {
	if (node !== root && !root.contains(node)) return null;
	let c: Node = node;
	let k = Math.max(0, Math.min(offset, isText(node) ? node.length : node.childNodes.length));
	// Inside an atom: just after the outermost one
	let atom: Element | null = null;
	for (let e: Element | null = isEl(c) ? c : c.parentElement; e && e !== root; e = e.parentElement) if (isAtom(e)) atom = e;
	if (atom) {
		c = atom.parentNode!;
		k = indexOf(atom) + 1;
	}
	// Other node types (comments): the point before them
	if (!isText(c) && !isEl(c)) {
		k = indexOf(c);
		c = c.parentNode!;
	}
	// The block-level element the point is in
	let e: Element = isText(c) ? c.parentElement! : (c as Element);
	for (; e !== root; e = e.parentElement!) {
		const r = roleOf(e);
		if (r === 'leaf' || r === 'flow' || r === 'list' || r === 'table-part') break;
	}
	const role = roleIn(e, root);
	if (role === 'leaf') {
		const s = scan(root, e, false, { node: c, offset: k });
		return holderPos(root, s, s.at?.offset ?? 0, sideFor(s, s.at?.offset ?? 0, s.at?.chain ?? []));
	}
	if (role === 'root' || role === 'flow') {
		let inline: boolean;
		let gapAt: number;
		if (c === e) {
			const kids = e.childNodes;
			inline = (k > 0 && isBareInline(kids[k - 1])) || (k < kids.length && isBareInline(kids[k]));
			gapAt = elementsBefore(e, k);
		} else {
			let child: Node = c;
			while (child.parentNode !== e) child = child.parentNode!;
			inline = isBareInline(child);
			gapAt = elementsBefore(e, indexOf(child));
		}
		if (!inline) return { block: pathOf(root, e), offset: gapAt, gap: true };
		const s = scan(root, e, true, { node: c, offset: k });
		return holderPos(root, s, s.at?.offset ?? 0, sideFor(s, s.at?.offset ?? 0, s.at?.chain ?? []));
	}
	// Table or list structure: the nearest cell or item edge
	return structPos(root, e, c, k, dir);
}

function structPos(root: Element, s: Element, c: Node, k: number, dir?: -1 | 1): Pos | null {
	let idx = k;
	if (c !== s) {
		let child: Node = c;
		while (child.parentNode !== s) child = child.parentNode!;
		idx = indexOf(child);
	}
	const forward = dir ? dir === 1 : idx < s.childNodes.length;
	const search = (el: Element, i: number, fwd: boolean): Pos | null => {
		const kids = el.childNodes;
		if (fwd) {
			for (let j = i; j < kids.length; j++) {
				const p = isEl(kids[j]) ? edgeCaret(root, kids[j] as Element, 1) : null;
				if (p) return p;
			}
		} else {
			for (let j = i - 1; j >= 0; j--) {
				const p = isEl(kids[j]) ? edgeCaret(root, kids[j] as Element, -1) : null;
				if (p) return p;
			}
		}
		return null;
	};
	let el = s;
	let i = idx;
	for (;;) {
		const p = search(el, i, forward) ?? search(el, i, !forward);
		if (p) return p;
		const parent = el.parentElement;
		if (el === root || !parent || !isStruct(parent, root)) break;
		i = indexOf(el);
		el = parent;
	}
	// No cell anywhere: beside the outermost table or list
	const parent = el.parentNode!;
	return posFromDom(root, parent, indexOf(el) + (forward ? 1 : 0));
}

/* ------------------------------------------------------------------ */
/* Pos to DOM point                                                    */
/* ------------------------------------------------------------------ */

/** The holder scan for a non-gap position whose path ends at el, or null when el holds no inline content. */
function holderScan(root: Element, el: Element): Scan | null {
	const role = roleIn(el, root);
	if (role === 'leaf') return scan(root, el, false);
	if ((role === 'root' || role === 'flow') && Array.from(el.childNodes).some((n) => isBareInline(n))) return scan(root, el, true);
	return null;
}

/**
 * The DOM point for a position, or null when its path does not fit. The offset
 * is clamped. Text-node points are preferred; next to an inline atom with no
 * text on that side the point is (parent, index). `side` picks the end of what
 * is before (-1) or the start of what follows (1) at an inline boundary. In an
 * empty leaf the point is just before its placeholder `<br>` (inside any mark
 * wrappers around it).
 */
export function domFromPos(root: Element, pos: Pos): DomPoint | null {
	const el = elementAt(root, pos.block);
	if (!el) return null;
	if (pos.gap) return { node: el, offset: nodeIndexOfElement(el, Math.max(0, Math.min(pos.offset, el.children.length))) };
	const s = holderScan(root, el);
	if (!s) return null;
	const o = Math.max(0, Math.min(pos.offset, s.total));
	if (!s.units.length) {
		if (s.placeholder) return { node: s.placeholder.parentNode!, offset: indexOf(s.placeholder) };
		if (s.firstEmptyText) return { node: s.firstEmptyText, offset: 0 };
		return { node: el, offset: 0 };
	}
	const { prev, next } = around(s, o);
	if (prev && prev === next) return { node: prev.node, offset: o - prev.start };
	const endOf = (u: Unit): DomPoint => (u.atom ? { node: u.node.parentNode!, offset: indexOf(u.node) + 1 } : { node: u.node, offset: u.len });
	const startOf = (u: Unit): DomPoint => (u.atom ? { node: u.node.parentNode!, offset: indexOf(u.node) } : { node: u.node, offset: 0 });
	if (boundaryAt(s, o)) {
		const side = o === 0 ? 1 : o === s.total ? -1 : (pos.side ?? -1);
		return side === -1 ? endOf(prev!) : startOf(next!);
	}
	if (prev && !prev.atom) return endOf(prev);
	if (next && !next.atom) return startOf(next);
	return prev ? endOf(prev) : startOf(next!);
}

/* ------------------------------------------------------------------ */
/* Resolving                                                           */
/* ------------------------------------------------------------------ */

/**
 * Where a caret at pos really is (pure, no DOM change):
 * - a leaf position: its offset clamped and its `side` made canonical;
 * - a gap: the end of the previous sibling's last leaf if it has one, else the
 *   start of the next sibling's first leaf, else it stays a gap; a table with
 *   nothing after it counts as having no leaf here, like an atom-block, so the
 *   caret after a table that ends the column stays a gap (a typing line);
 * - a point inside an atom-block: the gap after it (then as a gap);
 * - a path that no longer fits (a typing line gone after undo): the nearest
 *   valid point where the path stops fitting, then as above.
 */
export function resolveCaret(root: Element, pos: Pos): Pos {
	let p = pos;
	for (let guard = 0; guard < 8; guard++) {
		const next = resolveOnce(root, p);
		if (samePos(next, p) && !!next.gap === !!p.gap && next.side === p.side) return next;
		p = next;
	}
	return p;
}

function resolveOnce(root: Element, pos: Pos): Pos {
	// Walk the path as far as it fits
	let el = root;
	for (let d = 0; d < pos.block.length; d++) {
		const child = el.children[pos.block[d]];
		if (!child) {
			const i = Math.min(pos.block[d], el.children.length);
			return posFromDom(root, el, nodeIndexOfElement(el, i)) ?? gapPos(root, root, 0);
		}
		if (isAtom(child)) return posFromDom(root, child, 0) ?? gapPos(root, root, 0);
		el = child;
	}
	if (pos.gap) {
		if (!isFlow(el, root)) return posFromDom(root, el, nodeIndexOfElement(el, Math.max(0, Math.min(pos.offset, el.children.length)))) ?? gapPos(root, root, 0);
		const i = Math.max(0, Math.min(pos.offset, el.children.length));
		const before = el.children[i - 1];
		const after = el.children[i];
		// A table is passed like an atom-block: a caret beside it goes to the text on its
		// other side, or stays a gap (a typing line goes there: ensureCaretBlock) when there
		// is none (after a table that ends its container, before one that starts it,
		// between two tables), never into its cells
		const isTable = (el: Element | undefined) => !!el && el.tagName === 'TABLE';
		const p = (before && !isTable(before) && lastCaretIn(root, before)) || (after && !isTable(after) && firstCaretIn(root, after));
		return p || { block: pos.block.slice(), offset: i, gap: true };
	}
	const s = holderScan(root, el);
	if (!s) {
		// A path to a container that is not a text holder: its start (offset 0) or end
		const p = pos.offset > 0 ? lastCaretIn(root, el) : firstCaretIn(root, el);
		if (p) return p;
		return posFromDom(root, el, pos.offset > 0 ? el.childNodes.length : 0) ?? gapPos(root, root, 0);
	}
	const o = Math.max(0, Math.min(pos.offset, s.total));
	const at = domFromPos(root, { block: pos.block, offset: o, side: pos.side })!;
	return posFromDom(root, at.node, at.offset)!;
}

const gapPos = (root: Element, el: Element, offset: number): Pos => ({ block: pathOf(root, el), offset, gap: true });

/** An atom-block selected as a node: both ends gaps in one container, one element apart, that element an atom. */
export function isNodeSel(root: Element, sel: Pick<Sel, 'anchor' | 'focus'>): boolean {
	const { anchor: a, focus: f } = sel;
	if (!a.gap || !f.gap || !sameArr(a.block, f.block) || Math.abs(a.offset - f.offset) !== 1) return false;
	const el = elementAt(root, a.block)?.children[Math.min(a.offset, f.offset)];
	return !!el && isAtom(el);
}

/** resolveCaret on both ends, keeping a node selection of an atom-block as it is. */
export function resolveSel(root: Element, sel: Sel): Sel {
	if (isNodeSel(root, sel)) return sel;
	return { col: sel.col, anchor: resolveCaret(root, sel.anchor), focus: resolveCaret(root, sel.focus) };
}

/* ------------------------------------------------------------------ */
/* Ordering                                                            */
/* ------------------------------------------------------------------ */

/**
 * Document order: -1, 0 or 1. Paths compare lexicographically, a gap's offset
 * acting as one more path step taken before that child's content; within one
 * leaf, offsets then side.
 *
 * A mixed holder's own position against a position inside one of its block
 * children (`<li>ab<ul>…</ul>cd</li>`: is "cd" before or after the nested
 * item?) can't be told from the paths alone. With `root`, the DOM decides.
 * Without it, the holder's position sorts first (right for the common
 * `<li>text<ul>…</ul></li>`, where the bare text leads).
 */
export function comparePos(a: Pos, b: Pos, root?: Element): -1 | 0 | 1 {
	const ka = a.gap ? [...a.block, a.offset] : a.block;
	const kb = b.gap ? [...b.block, b.offset] : b.block;
	const n = Math.min(ka.length, kb.length);
	for (let i = 0; i < n; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
	if (ka.length !== kb.length) {
		if (root) {
			const [h, o, sign] = ka.length < kb.length ? [a, kb, 1] : [b, ka, -1];
			const d = !h.gap ? holderOrder(root, h, o[h.block.length]) : 0;
			if (d) return (d * sign) as -1 | 1;
		}
		return ka.length < kb.length ? -1 : 1;
	}
	if (!!a.gap !== !!b.gap) return a.gap ? -1 : 1;
	if (a.gap) return 0;
	if (a.offset !== b.offset) return a.offset < b.offset ? -1 : 1;
	const sa = a.side ?? -1;
	const sb = b.side ?? -1;
	return sa === sb ? 0 : sa < sb ? -1 : 1;
}

/** A holder position against element child `i` of the holder: -1 when it is before that child, 1 after, 0 unknown. */
function holderOrder(root: Element, h: Pos, i: number): -1 | 0 | 1 {
	const el = elementAt(root, h.block);
	const child = el?.children[i];
	const pt = child && domFromPos(root, h);
	if (!child || !pt) return 0;
	const r = root.ownerDocument.createRange();
	r.setStart(pt.node, pt.offset);
	return r.comparePoint(child, 0) >= 0 ? -1 : 1;
}

/** The same position (a missing side is -1). Compare resolved positions: `resolveCaret` makes side canonical. */
export function samePos(a: Pos, b: Pos): boolean {
	return comparePos(a, b) === 0 && !!a.gap === !!b.gap;
}

export const isCollapsed = (sel: Pick<Sel, 'anchor' | 'focus'>) => samePos(sel.anchor, sel.focus);
export const isBackward = (sel: Pick<Sel, 'anchor' | 'focus'>) => comparePos(sel.focus, sel.anchor) < 0;

/** The selection's ends in document order. */
export function selRange(sel: Pick<Sel, 'anchor' | 'focus'>): { from: Pos; to: Pos } {
	return isBackward(sel) ? { from: sel.focus, to: sel.anchor } : { from: sel.anchor, to: sel.focus };
}

/* ------------------------------------------------------------------ */
/* Enumeration (tests, property checks)                                */
/* ------------------------------------------------------------------ */

/**
 * Every canonical position in a column: each leaf (and bare inline run) at
 * every offset, with both sides where the offset is on an inline boundary,
 * and every gap between blocks of a flow container that is not next to bare
 * inline content (where a DOM point is a leaf position instead).
 */
export function positionsIn(root: Element): Pos[] {
	const out: Pos[] = [];
	const visit = (el: Element) => {
		const s = el === root || isBlockRole(el, root) ? holderScan(root, el) : null;
		if (s) {
			for (let o = 0; o <= s.total; o++) {
				if (boundaryAt(s, o) && o > 0 && o < s.total) out.push(holderPos(root, s, o, -1), holderPos(root, s, o, 1));
				else out.push(holderPos(root, s, o));
			}
		}
		if (isFlow(el, root)) {
			const kids = el.childNodes;
			for (let i = 0; i <= el.children.length; i++) {
				const k = nodeIndexOfElement(el, i);
				const near = (k > 0 && isBareInline(kids[k - 1])) || (k < kids.length && isBareInline(kids[k]));
				if (!near) out.push({ block: pathOf(root, el), offset: i, gap: true });
			}
		}
		if (roleIn(el, root) === 'leaf') return;
		for (const c of Array.from(el.children)) if (isBlockRole(c, root) && !isAtom(c)) visit(c);
	};
	visit(root);
	return out;
}

/* ------------------------------------------------------------------ */
/* Live selection                                                      */
/* ------------------------------------------------------------------ */

const docOf = (host: SelHost): Document | null => ('nodeType' in host ? host : (host.doc ?? null));

function contentOf(node: Node | null): Element | null {
	for (let n: Node | null = node; n; n = n.parentNode) if (isEl(n) && n.hasAttribute('data-bf-content')) return n;
	return null;
}

/** Column content elements found by colRoot, by document and id (checked on use). */
const roots = new WeakMap<Document, Map<string, Element>>();

/** The column content element for a column id. */
export function colRoot(doc: Document, col: string): Element | null {
	// Called for every selection written: remembered, so it doesn't scan every column on a long page
	let known = roots.get(doc);
	const hit = known?.get(col);
	if (hit && hit.isConnected && hit.ownerDocument === doc && hit.getAttribute('data-bf-content') === col) return hit;
	for (const el of Array.from(doc.querySelectorAll('[data-bf-content]'))) {
		if (el.getAttribute('data-bf-content') !== col) continue;
		if (!known) roots.set(doc, (known = new Map()));
		known.set(col, el);
		return el;
	}
	return null;
}

/**
 * The live selection as a `Sel`, or null when it is not in a column. The
 * column is the anchor's; a focus outside it is clamped to that column's start
 * or end. Positions are not resolved (a gap stays a gap).
 */
export function readSel(host: SelHost): Sel | null {
	const doc = docOf(host);
	const ds = doc?.getSelection();
	if (!ds || !ds.rangeCount || !ds.anchorNode || !ds.focusNode) return null;
	const root = contentOf(ds.anchorNode);
	if (!root) return null;
	const col = root.getAttribute('data-bf-content')!;
	const collapsed = ds.anchorNode === ds.focusNode && ds.anchorOffset === ds.focusOffset;
	let backward = false;
	if (!collapsed) {
		const r = doc!.createRange();
		r.setStart(ds.anchorNode, ds.anchorOffset);
		backward = r.comparePoint(ds.focusNode, ds.focusOffset) < 0;
	}
	// Structure points move into the selection: the start forwards, the end backwards
	const aDir = collapsed ? undefined : backward ? -1 : 1;
	const fDir = collapsed ? undefined : backward ? 1 : -1;
	const anchor = posFromDom(root, ds.anchorNode, ds.anchorOffset, aDir)!;
	let focus: Pos | null;
	if (root.contains(ds.focusNode)) focus = posFromDom(root, ds.focusNode, ds.focusOffset, fDir);
	else {
		const after = !!(root.compareDocumentPosition(ds.focusNode) & 4 /* FOLLOWING */);
		focus = posFromDom(root, root, after ? root.childNodes.length : 0);
	}
	return { col, anchor, focus: focus! };
}

/**
 * Set the live selection from a `Sel` (anchor and focus, so direction is
 * kept). Leaves the selection alone when it is already there. False when the
 * column or a path is not found. Does not focus the column.
 */
export function writeSel(host: SelHost, sel: Sel): boolean {
	const doc = docOf(host);
	if (!doc) return false;
	const root = colRoot(doc, sel.col);
	if (!root) return false;
	const a = domFromPos(root, sel.anchor);
	const f = domFromPos(root, sel.focus);
	const ds = doc.getSelection();
	if (!a || !f || !ds) return false;
	if (ds.rangeCount && ds.anchorNode === a.node && ds.anchorOffset === a.offset && ds.focusNode === f.node && ds.focusOffset === f.offset) return true;
	ds.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
	return true;
}
