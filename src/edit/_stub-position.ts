/**
 * TEMPORARY stand-in for `position.ts` (plan 2.4), being written in parallel
 * (P1B). Same types and names as the plan. `blocks.ts` uses only the types
 * and `comparePos`; `posFromDom`/`domFromPos` here are a minimal version for
 * the block tests. When `position.ts` lands, imports switch to it and this
 * file is deleted.
 */
import { isAtom, isBlockRole, isTextBlock, leafBlockOf } from './_stub-schema';

export interface Pos {
	block: number[];
	offset: number;
	side?: -1 | 1;
	gap?: true;
}

export interface Sel {
	col: string;
	anchor: Pos;
	focus: Pos;
}

/**
 * Document order. A gap `[...c] @ i` sorts as the path `[...c, i]`, before
 * anything inside child `i`; a shorter path sorts before a longer one it
 * prefixes (a mixed list item's own text comes before its nested list).
 */
export function comparePos(a: Pos, b: Pos): number {
	const ka = a.gap ? [...a.block, a.offset] : a.block;
	const kb = b.gap ? [...b.block, b.offset] : b.block;
	const n = Math.min(ka.length, kb.length);
	for (let i = 0; i < n; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
	if (ka.length !== kb.length) return ka.length - kb.length;
	if (a.gap && b.gap) return 0;
	if (a.gap) return -1;
	if (b.gap) return 1;
	return a.offset - b.offset;
}

export function samePos(a: Pos, b: Pos): boolean {
	return comparePos(a, b) === 0 && !!a.gap === !!b.gap;
}

function pathOf(root: Element, el: Element): number[] {
	const path: number[] = [];
	for (let e: Element = el; e !== root; e = e.parentElement!) path.unshift(Array.prototype.indexOf.call(e.parentElement!.children, e));
	return path;
}

function elementAt(root: Element, path: number[]): Element | null {
	let el: Element | null = root;
	for (const i of path) el = el?.children[i] ?? null;
	return el;
}

/** Inline nodes of a text block, skipping block children (a mixed list item's nested list). */
function inlineKids(el: Node): Node[] {
	return Array.from(el.childNodes).filter((n) => n.nodeType !== 1 || !isBlockRole(n as Element));
}

function isPlaceholder(leaf: Element): boolean {
	const kids = inlineKids(leaf).filter((n) => n.nodeType !== 3 || n.textContent);
	return kids.length === 1 && (kids[0] as Element).tagName === 'BR';
}

function unitsOf(n: Node): number {
	if (n.nodeType === 3) return (n as Text).data.length;
	if (n.nodeType !== 1) return 0;
	if (isAtom(n)) return 1;
	return inlineKids(n).reduce((s, c) => s + unitsOf(c), 0);
}

export function posFromDom(root: Element, node: Node, offset: number): Pos | null {
	if (!root.contains(node)) return null;
	const leaf = leafBlockOf(node, root);
	if (!leaf) {
		const c = node.nodeType === 1 ? (node as Element) : node.parentElement!;
		const before = Array.from(c.childNodes).slice(0, node.nodeType === 1 ? offset : 0).filter((n) => n.nodeType === 1).length;
		return { block: c === root ? [] : pathOf(root, c), offset: before, gap: true };
	}
	if (isPlaceholder(leaf)) return { block: pathOf(root, leaf), offset: 0, side: 1 };
	let units = 0;
	let done = false;
	const walk = (el: Node) => {
		for (const c of inlineKids(el)) {
			if (el === node && Array.prototype.indexOf.call(el.childNodes, c) >= offset) {
				done = true;
				return;
			}
			if (c === node && c.nodeType === 3) {
				units += offset;
				done = true;
				return;
			}
			if (c.nodeType === 1 && !isAtom(c) && c.contains(node)) {
				walk(c);
				if (done) return;
				continue;
			}
			units += unitsOf(c);
		}
		if (el === node) done = true;
	};
	walk(leaf);
	const total = unitsOf(leaf);
	// At an inline boundary: a point at the start of a text node (or inside an element at its start) binds forwards
	let side: -1 | 1 = -1;
	if (units === 0) side = 1;
	else if (units < total && ((node.nodeType === 3 && offset === 0) || (node.nodeType === 1 && node !== leaf && offset === 0))) side = 1;
	return { block: pathOf(root, leaf), offset: units, side };
}

export function domFromPos(root: Element, pos: Pos): { node: Node; offset: number } | null {
	const el = elementAt(root, pos.block);
	if (!el) return null;
	if (pos.gap) {
		const kid = el.children[pos.offset];
		return { node: el, offset: kid ? Array.from(el.childNodes).indexOf(kid) : el.childNodes.length };
	}
	if (!isTextBlock(el) || isPlaceholder(el)) return { node: el, offset: 0 };
	const texts: Array<{ node: Node; offset: number }> = [];
	const elems: Array<{ node: Node; offset: number }> = [];
	let at = 0;
	const walk = (n: Node) => {
		for (const c of inlineKids(n)) {
			const idx = Array.prototype.indexOf.call(n.childNodes, c) as number;
			if (c.nodeType === 3) {
				const len = (c as Text).data.length;
				if (pos.offset >= at && pos.offset <= at + len) texts.push({ node: c, offset: pos.offset - at });
				at += len;
			} else if (c.nodeType === 1 && isAtom(c)) {
				if (at === pos.offset) elems.push({ node: n, offset: idx });
				at += 1;
				if (at === pos.offset) elems.push({ node: n, offset: idx + 1 });
			} else if (c.nodeType === 1) {
				if (at === pos.offset && !c.childNodes.length) elems.push({ node: c, offset: 0 });
				walk(c);
			}
		}
	};
	walk(el);
	const list = texts.length ? texts : elems;
	if (!list.length) return { node: el, offset: el.childNodes.length };
	return pos.side === 1 ? list[list.length - 1] : list[0];
}
