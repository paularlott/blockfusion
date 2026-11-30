/**
 * A `Sel` through DOM changes: the bridge between position.ts (which speaks
 * `Pos`) and code that moves nodes (normalise.ts, which tracks DOM points in
 * `ctx.points`; block transforms that wrap or move content).
 *
 * The plan's `keepingSel` (CORE-PLAN 2.5): convert the selection to DOM
 * points before, keep the points valid while nodes move, convert back with
 * `posFromDom` after.
 */
import { normalise, type NormaliseCtx } from './normalise';
import { domFromPos, posFromDom, resolveCaret, type DomPoint, type Pos, type Sel } from './position';

/** The selection's ends as DOM points (anchor, focus), or null when a path does not fit. */
export function selToPoints(root: Element, sel: Pick<Sel, 'anchor' | 'focus'>): [DomPoint, DomPoint] | null {
	const a = domFromPos(root, sel.anchor);
	const f = domFromPos(root, sel.focus);
	return a && f ? [a, f] : null;
}

/** DOM points back to a `Sel` (a point no longer in the root falls back to `fallback`, resolved). */
export function pointsToSel(root: Element, col: string, a: DomPoint, f: DomPoint, fallback?: Pick<Sel, 'anchor' | 'focus'>): Sel {
	const back = (p: DomPoint, old: Pos | undefined): Pos =>
		(root.contains(p.node) && posFromDom(root, p.node, p.offset)) || resolveCaret(root, old ?? { block: [], offset: 0, gap: true });
	return { col, anchor: back(a, fallback?.anchor), focus: back(f, fallback?.focus) };
}

/**
 * Normalise touched content keeping a selection: the `Sel` goes in as
 * `ctx.points`, normalise keeps them valid through every node it moves or
 * removes, and the result comes back as a `Sel`.
 */
export function normaliseSel(blocks: readonly Node[], ctx: Omit<NormaliseCtx, 'points'>, sel: Sel): { sel: Sel; changed: boolean } {
	const pts = selToPoints(ctx.root, sel);
	if (!pts) return { sel, changed: normalise(blocks, ctx) };
	const [a, f] = pts;
	const changed = normalise(blocks, { ...ctx, points: [a, f] });
	return { sel: pointsToSel(ctx.root, sel.col, a, f, sel), changed };
}

/** A point held by nodes rather than indexes, so it survives the nodes around it moving. */
type Anchor = { text: Text; offset: number } | { after: Node } | { before: Node } | { parent: Node };

function anchorOf(p: DomPoint): Anchor {
	if (p.node.nodeType === 3) return { text: p.node as Text, offset: p.offset };
	const kids = p.node.childNodes;
	if (p.offset > 0 && kids[p.offset - 1]) return { after: kids[p.offset - 1] };
	if (kids[p.offset]) return { before: kids[p.offset] };
	return { parent: p.node };
}

function pointOf(a: Anchor): DomPoint | null {
	const idx = (n: Node) => Array.prototype.indexOf.call(n.parentNode!.childNodes, n) as number;
	if ('text' in a) return { node: a.text, offset: Math.min(a.offset, a.text.length) };
	if ('after' in a) return a.after.parentNode ? { node: a.after.parentNode, offset: idx(a.after) + 1 } : null;
	if ('before' in a) return a.before.parentNode ? { node: a.before.parentNode, offset: idx(a.before) } : null;
	return { node: a.parent, offset: 0 };
}

/**
 * Run `fn`, which moves nodes without removing the ones the selection is in
 * (wrapping, unwrapping, reparenting), and return the selection mapped
 * through it. Points are held by their text node, or by the node beside them.
 */
export function keepingSel(root: Element, sel: Sel, fn: () => void): Sel {
	const pts = selToPoints(root, sel);
	if (!pts) {
		fn();
		return sel;
	}
	const [a, f] = pts.map(anchorOf);
	fn();
	const pa = pointOf(a) ?? { node: root, offset: 0 };
	const pf = pointOf(f) ?? { node: root, offset: 0 };
	return pointsToSel(root, sel.col, pa, pf, sel);
}
