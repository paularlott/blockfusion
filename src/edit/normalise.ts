/**
 * The normaliser (CORE-PLAN 2.5): one pass, run only on the blocks a
 * transaction touched, idempotent. Rules N1-N10 bring touched content into the
 * schema's shape; nothing outside the touched blocks is looked at, so untouched
 * author content (empty paragraphs, <b>, &nbsp;, style="") round-trips as is.
 *
 * Order: the block rules N2, N1, N9, N8, N10, then per touched leaf the inline
 * rules N5, N6, N4, N7, N3. The pass repeats until nothing changes (normally
 * once), which is what makes normalise(normalise(x)) == normalise(x).
 *
 * `validate` (schema.ts) runs the same rules in check-only mode on a clone.
 *
 * Note: this module must not use schema.ts values at load time (the two import
 * each other); everything from schema.ts is used inside functions only.
 */
import {
	atomAncestor,
	contentAttrs,
	formatStyle,
	hasClassOrId,
	hasContent,
	isAtom,
	isBlockRole,
	isCollapsible,
	isFlow,
	isInlineRole,
	isKeptEmpty,
	isMixedHolder,
	isN1Container,
	isRoot,
	keepsWhitespace,
	LEAF_TAGS,
	LEGACY_TAGS,
	HIDDEN_TAGS,
	MEDIA_TAGS,
	leafBlockOf,
	markKey,
	parseStyle,
	roleOf,
	snippet,
	UNSPLITTABLE_TAGS,
	type Violation,
	type ViolationRule,
} from './schema';

import type { DomPoint } from './position';

export type { DomPoint };

export interface NormaliseCtx {
	/** The column root ([data-bf-content]). */
	root: Element;
	/** Nodes the transaction created or moved: touched, and the only lists/quotes N9/N10 may merge or unwrap. */
	created?: Iterable<Node>;
	/**
	 * Live DOM points (the selection's ends) kept valid through every node the
	 * rules move or remove; updated in place. The transaction converts its `Sel`
	 * to DOM points before and back with `posFromDom` after (CORE-PLAN `keepingSel`).
	 * A leaf or table cell holding one of them counts as holding the caret (N3, N10).
	 */
	points?: DomPoint[];
	/**
	 * A U+00A0 typed in this typing run (N7): `node` is its text node, `offset`
	 * its index. Updated in place when text nodes merge; set to null when it is
	 * turned into a space, or at `seal`.
	 */
	provisionalSpace?: DomPoint | null;
	/** The typing run is being sealed: a provisional U+00A0 at the end of its leaf becomes a space. */
	seal?: boolean;
	/** Elements whose text-align this transaction set: their obsolete align attribute goes (N6). */
	aligned?: Iterable<Element>;
	/** Innermost empty mark wrappers made for stored marks: kept empty (N4), the placeholder goes inside (N3). */
	materialised?: Iterable<Element>;
	/**
	 * Text nodes N7 leaves as separate nodes (not merged with a neighbour).
	 * Legacy, until P6: a non-breaking space the author inserted is kept in a
	 * text node of its own, so the browser's native typing next to it does not
	 * turn it into an ordinary space.
	 */
	separate?: { has(node: Node): boolean };
}

/**
 * Normalise the touched content of a column. `blocks` are the touched nodes:
 * a block element touches its whole subtree; a text node or inline element
 * touches its leaf (or, directly in the root or a quote, its inline run, N1).
 * Returns true when anything changed.
 */
export function normalise(blocks: readonly Node[], ctx: NormaliseCtx): boolean {
	// A page-wide count for tests (no normalising while an input method composes, CORE-PLAN P6)
	const g = globalThis as { __bfNormaliseCalls?: number };
	g.__bfNormaliseCalls = (g.__bfNormaliseCalls ?? 0) + 1;
	const eng = new Engine(ctx.root, blocks, ctx, null);
	let changed = false;
	for (let i = 0; i < 8; i++) {
		eng.changed = false;
		eng.pass();
		if (!eng.changed) break;
		changed = true;
	}
	eng.finish(ctx);
	return changed;
}

/**
 * The rules in check-only mode (used by `validate`): one pass over a clone of
 * `root`, every change a rule would make reported as a violation on the
 * original node. The original tree is never changed.
 */
export function normaliseRules(root: Element, touched: readonly Node[], ctx: Omit<NormaliseCtx, 'root'>): Violation[] {
	const clone = root.cloneNode(true) as Element;
	const toClone = new Map<Node, Node>();
	const toOrig = new Map<Node, Node>();
	const pair = (a: Node, b: Node): void => {
		toClone.set(a, b);
		toOrig.set(b, a);
		for (let x = a.firstChild, y = b.firstChild; x && y; x = x.nextSibling, y = y.nextSibling) pair(x, y);
	};
	pair(root, clone);
	const map = <T extends Node>(n: T): T | null => (toClone.get(n) as T) ?? null;
	const mapAll = <T extends Node>(it: Iterable<T> | undefined): T[] => (it ? (Array.from(it).map(map).filter(Boolean) as T[]) : []);
	const mapPoint = (p: DomPoint | null | undefined): DomPoint | null => {
		const node = p && map(p.node);
		return node ? { node, offset: p!.offset } : null;
	};
	const cctx: NormaliseCtx = {
		root: clone,
		created: mapAll(ctx.created),
		points: (ctx.points ?? []).map(mapPoint).filter(Boolean) as DomPoint[],
		provisionalSpace: mapPoint(ctx.provisionalSpace),
		seal: ctx.seal,
		aligned: mapAll(ctx.aligned),
		materialised: mapAll(ctx.materialised),
		separate: ctx.separate && { has: (n: Node) => ctx.separate!.has(toOrig.get(n) ?? n) },
	};
	const out: Violation[] = [];
	const seen = new Set<string>();
	const report = (rule: ViolationRule, node: Node, message: string): void => {
		const orig = toOrig.get(node) ?? null;
		const html = snippet(node);
		const key = `${rule}|${message}|${html}`;
		if (seen.has(key)) return;
		seen.add(key);
		out.push({ rule, message, node: orig, html });
	};
	const eng = new Engine(clone, mapAll(touched), cctx, report);
	eng.pass();
	return out;
}

// ---- Point tracking -----------------------------------------------------------

/** A point anchored to nodes rather than indexes, so it survives moves: in a text node, or before a child (null: at the end). */
type Anchor = { text: Text; offset: number } | { parent: Node; before: Node | null };

class Tracker {
	private items: Array<{ ext: DomPoint; a: Anchor; user: boolean }> = [];

	add(p: DomPoint, user: boolean): void {
		this.items.push({ ext: p, a: this.anchor(p), user });
	}

	private anchor(p: DomPoint): Anchor {
		if (p.node.nodeType === 3) return { text: p.node as Text, offset: p.offset };
		return { parent: p.node, before: p.node.childNodes[p.offset] ?? null };
	}

	/** Before a node is removed: points inside it go to where it was. */
	removing(node: Node): void {
		for (const it of this.items) {
			const a = it.a;
			if ('text' in a) {
				if (node === a.text || node.contains(a.text)) it.a = { parent: node.parentNode!, before: node.nextSibling };
			} else if (node === a.parent || node.contains(a.parent)) {
				it.a = { parent: node.parentNode!, before: node.nextSibling };
			} else if (a.before === node) {
				a.before = node.nextSibling;
			}
		}
	}

	/** Before text node `b` is merged into `a` (b follows a). */
	merging(a: Text, b: Text): void {
		for (const it of this.items) {
			const p = it.a;
			if ('text' in p && p.text === b) it.a = { text: a, offset: a.data.length + p.offset };
			else if (!('text' in p) && p.before === b) it.a = { text: a, offset: a.data.length };
		}
	}

	/** An element is replaced by another that takes its children. */
	replacing(old: Element, neu: Element): void {
		for (const it of this.items) {
			const p = it.a;
			if ('text' in p) continue;
			if (p.parent === old) p.parent = neu;
			if (p.before === old) p.before = neu;
		}
	}

	/** Before an element is unwrapped (its children take its place). */
	unwrapping(el: Element): void {
		for (const it of this.items) {
			const p = it.a;
			if ('text' in p) continue;
			if (p.before === el) p.before = el.firstChild ?? el.nextSibling;
			else if (p.parent === el && p.before === null) it.a = { parent: el.parentNode!, before: el.nextSibling };
		}
	}

	/** Every point inside `host` moves to just before `ref` in `parent` (an emptied leaf's placeholder). */
	collapse(host: Element, parent: Element, ref: Node | null): void {
		for (const it of this.items) if (this.inside(it.a, host)) it.a = { parent, before: ref };
	}

	private inside(a: Anchor, el: Element): boolean {
		if ('text' in a) return el.contains(a.text);
		return el.contains(a.parent) || (a.before !== null && el.contains(a.before));
	}

	/** True when a user point (not the provisional space) is inside the element. */
	holds(el: Element): boolean {
		return this.items.some((it) => it.user && this.inside(it.a, el));
	}

	/** The provisional space's current anchor (a text point), if any. */
	text(p: DomPoint): { text: Text; offset: number } | null {
		const it = this.items.find((i) => i.ext === p);
		return it && 'text' in it.a ? it.a : null;
	}

	/** Write every point back into its DomPoint. */
	finish(): void {
		for (const { ext, a } of this.items) {
			if ('text' in a) {
				ext.node = a.text;
				ext.offset = Math.min(a.offset, a.text.data.length);
			} else if (a.before && a.before.parentNode) {
				ext.node = a.before.parentNode;
				ext.offset = Array.prototype.indexOf.call(a.before.parentNode.childNodes, a.before);
			} else {
				ext.node = a.parent;
				ext.offset = a.parent.childNodes.length;
			}
		}
	}
}

// ---- Helpers --------------------------------------------------------------------

const tagOf = (el: Element): string => el.localName.toLowerCase();
const isEl = (n: Node | null): n is Element => !!n && n.nodeType === 1;
const isText = (n: Node | null): n is Text => !!n && n.nodeType === 3;
const LISTS = new Set(['ul', 'ol', 'menu']);

/** True when the node is an inline node: text, or an element with an inline role. */
function isInlineNode(n: Node): boolean {
	if (n.nodeType === 3) return true;
	return n.nodeType === 1 && isInlineRole(roleOf(n as Element));
}

/** Content attributes as a comparable string (style by sorted declarations). */
function attrKey(el: Element): string {
	return markKey(el).replace(/^[^|]*\|/, '');
}

/** Font sizes 1-7 as CSS keywords. */
const FONT_SIZES = ['x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];

function fontSize(v: string): string | null {
	const m = /^\s*([+-]?)(\d)\s*$/.exec(v);
	if (!m) return null;
	let n = Number(m[2]);
	if (m[1] === '+') n = 3 + n;
	else if (m[1] === '-') n = 3 - n;
	n = Math.max(1, Math.min(7, n));
	return FONT_SIZES[n - 1];
}

/** True for a character that is not whitespace (a no-break space counts as whitespace). */
const isNonSpace = (c: string | null): boolean => c !== null && !/[\s\u00a0]/.test(c);

// ---- The engine -------------------------------------------------------------------

interface Scope {
	/** Leaves and mixed flow containers whose inline content is touched. */
	hosts: Set<Element>;
	/** Flow containers (root or blockquote) for N1: 'all' runs, or the runs holding these top-level inline nodes. */
	n1: Map<Element, 'all' | Set<Node>>;
	lists: Set<Element>;
	tables: Set<Element>;
	quotes: Set<Element>;
}

class Engine {
	changed = false;
	private doc: Document;
	private created: Set<Node>;
	private aligned: Set<Element>;
	private materialised: Set<Element>;
	private tracker = new Tracker();
	private provisional: DomPoint | null;
	private seal: boolean;

	/** The touched nodes: grows as inline ones are resolved to their leaves. */
	private inputs: Set<Node>;
	/** Mixed flow containers (<li>text<ul>…</ul></li>) whose inline children are touched. */
	private mixed = new Set<Element>();

	constructor(
		private root: Element,
		inputs: readonly Node[],
		ctx: Omit<NormaliseCtx, 'root'>,
		private report: ((rule: ViolationRule, node: Node, message: string) => void) | null,
	) {
		this.doc = root.ownerDocument;
		this.inputs = new Set(inputs);
		this.created = new Set(ctx.created ?? []);
		this.aligned = new Set(ctx.aligned ?? []);
		this.materialised = new Set(ctx.materialised ?? []);
		for (const p of ctx.points ?? []) this.tracker.add(p, true);
		this.provisional = ctx.provisionalSpace ?? null;
		if (this.provisional) this.tracker.add(this.provisional, false);
		this.seal = !!ctx.seal;
		this.separate = ctx.separate ?? null;
	}

	private separate: { has(node: Node): boolean } | null;

	finish(ctx: NormaliseCtx): void {
		this.tracker.finish();
		if (ctx.provisionalSpace && !this.provisional) ctx.provisionalSpace = null;
	}

	private hit(rule: ViolationRule, node: Node, message: string): void {
		this.changed = true;
		this.report?.(rule, node, message);
	}

	private inRoot(n: Node): boolean {
		return n === this.root || this.root.contains(n);
	}

	// ---- DOM operations, each keeping the tracked points ----

	private remove(n: Node): void {
		this.tracker.removing(n);
		n.parentNode?.removeChild(n);
	}

	private unwrap(el: Element): void {
		this.tracker.unwrapping(el);
		const parent = el.parentNode!;
		while (el.firstChild) parent.insertBefore(el.firstChild, el);
		this.remove(el);
	}

	private retag(el: Element, tag: string, attrs: Array<[string, string]>): Element {
		const neu = this.doc.createElement(tag);
		for (const [k, v] of attrs) neu.setAttribute(k, v);
		this.tracker.replacing(el, neu);
		while (el.firstChild) neu.appendChild(el.firstChild);
		el.parentNode!.replaceChild(neu, el);
		if (this.created.has(el)) this.created.add(neu);
		if (this.materialised.has(el)) this.materialised.add(neu);
		if (this.aligned.has(el)) this.aligned.add(neu);
		return neu;
	}

	private mergeText(a: Text, b: Text): void {
		this.tracker.merging(a, b);
		a.appendData(b.data);
		this.remove(b);
	}

	/** A shallow copy (attributes kept, id dropped). */
	private shallow(el: Element): Element {
		const c = el.cloneNode(false) as Element;
		c.removeAttribute('id');
		return c;
	}

	private make(tag: string): Element {
		const el = this.doc.createElement(tag);
		this.created.add(el);
		return el;
	}

	// ---- Scope ----

	private scope(): Scope {
		const s: Scope = { hosts: new Set(), n1: new Map(), lists: new Set(), tables: new Set(), quotes: new Set() };
		const subtreeRoots: Element[] = [];
		const anchors: Element[] = [];
		const seed = (flow: Element, top: Node): void => {
			const cur = s.n1.get(flow);
			if (cur === 'all') return;
			if (cur) cur.add(top);
			else s.n1.set(flow, new Set([top]));
		};
		const classify = (n: Node, stable: boolean): void => {
			if (!this.inRoot(n)) return;
			const atom = n === this.root ? null : atomAncestor(n, this.root);
			if (atom && atom !== n) return;
			if (isEl(n) && !isInlineRole(roleOf(n))) {
				subtreeRoots.push(n);
				return;
			}
			if (!isText(n) && !isEl(n)) return;
			// Inline: its run directly in the root or a quote (N1), and its leaf
			let top: Node = n;
			while (top.parentElement && top.parentElement !== this.root && isInlineRole(roleOf(top.parentElement))) top = top.parentElement;
			const parent = top.parentElement;
			if (!parent) return;
			if (isN1Container(parent, this.root)) seed(parent, top);
			const leaf = leafBlockOf(n, this.root);
			// Bare inline content of the root or a quote is N1's (wrapped in a <p>), never a mixed host
			if (leaf && !(roleOf(leaf) !== 'leaf' && isN1Container(leaf, this.root))) {
				s.hosts.add(leaf);
				anchors.push(leaf);
				// A touched inline node stands for its leaf from now on (it may be retagged or merged away)
				if (stable && roleOf(leaf) === 'leaf') this.inputs.add(leaf);
				else if (stable) this.mixed.add(leaf);
			} else anchors.push(parent);
		};
		for (const n of Array.from(this.inputs)) classify(n, true);
		for (const n of this.created) classify(n, false);
		for (const m of this.mixed) {
			if (!this.inRoot(m)) continue;
			s.hosts.add(m);
			anchors.push(m);
		}
		for (const r of subtreeRoots) {
			anchors.push(r);
			const visit = (el: Element): void => {
				const role = roleOf(el);
				if (role === 'atom-block' || role === 'inline-atom') return;
				if (role === 'leaf') s.hosts.add(el);
				else if (role === 'flow' || role === 'root') {
					if (Array.from(el.childNodes).some((c) => (isText(c) ? !isCollapsible(c.data) : isInlineNode(c)))) s.hosts.add(el);
					if (role === 'root' || tagOf(el) === 'blockquote') s.n1.set(el, 'all');
				}
				const t = tagOf(el);
				if (LISTS.has(t)) s.lists.add(el);
				else if (t === 'table') s.tables.add(el);
				else if (t === 'blockquote') s.quotes.add(el);
				for (let c = el.firstElementChild; c; c = c.nextElementSibling) visit(c);
			};
			visit(r);
		}
		// Structural ancestors of everything touched: the nearest list and table, every quote
		for (const a of anchors) {
			let list = false;
			let table = false;
			for (let p = a.parentElement; p && p !== this.root && this.inRoot(p); p = p.parentElement) {
				const t = tagOf(p);
				if (!list && LISTS.has(t)) {
					s.lists.add(p);
					list = true;
				} else if (!table && t === 'table') {
					s.tables.add(p);
					table = true;
				} else if (t === 'blockquote') s.quotes.add(p);
			}
		}
		return s;
	}

	pass(): void {
		let s = this.scope();
		for (const h of Array.from(s.hosts)) if (this.inRoot(h)) this.n2(h);
		for (const [flow, which] of s.n1) if (this.inRoot(flow)) this.n1(flow, which);
		s = this.scope();
		for (const l of s.lists) if (this.inRoot(l)) this.n9Children(l);
		for (const l of s.lists) if (this.inRoot(l)) this.n9Merge(l, s.lists);
		for (const t of s.tables) if (this.inRoot(t)) this.n8(t);
		const depth = (el: Element): number => {
			let d = 0;
			for (let p = el.parentElement; p; p = p.parentElement) d++;
			return d;
		};
		for (const q of Array.from(s.quotes).sort((a, b) => depth(b) - depth(a))) if (this.inRoot(q)) this.n10(q);
		s = this.scope();
		for (const h of s.hosts) if (this.inRoot(h)) this.leafRules(h);
		for (const el of this.aligned) {
			if (this.inRoot(el) && el.hasAttribute('align')) {
				this.hit('N6', el, 'Obsolete align attribute beside text-align');
				el.removeAttribute('align');
			}
		}
	}

	// ---- N2: block inside leaf ----

	private firstBlockIn(host: Element): Element | null {
		const find = (el: Element): Element | null => {
			for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
				if (isBlockRole(c)) return c;
				if (isAtom(c)) continue;
				const f = find(c);
				if (f) return f;
			}
			return null;
		};
		return find(host);
	}

	private n2(host: Element): void {
		if (!LEAF_TAGS.has(tagOf(host)) || !this.inRoot(host)) return;
		let leaf: Element | null = host;
		for (let guard = 0; leaf && guard < 1000; guard++) {
			const block = this.firstBlockIn(leaf);
			if (!block) return;
			if (UNSPLITTABLE_TAGS.has(tagOf(leaf))) {
				this.flatten(leaf, block);
				continue;
			}
			this.hit('N2', block, `<${tagOf(block)}> inside <${tagOf(leaf)}>`);
			// Everything after the block goes to a copy of the inline chain and the leaf
			let node: Node = block;
			let carry: Element | null = null;
			let parent = block.parentElement!;
			for (;;) {
				const clone = this.shallow(parent);
				if (carry) clone.appendChild(carry);
				while (node.nextSibling) clone.appendChild(node.nextSibling);
				carry = clone;
				if (parent === leaf) break;
				node = parent;
				parent = parent.parentElement!;
			}
			const after = carry!;
			const flow = leaf.parentNode!;
			flow.insertBefore(block, leaf.nextSibling);
			flow.insertBefore(after, block.nextSibling);
			this.created.add(block);
			this.created.add(after);
			const afterKept = hasContent(after, { anchors: true });
			const beforeKept = hasContent(leaf, { anchors: true });
			if (!beforeKept && afterKept && leaf.hasAttribute('id')) after.setAttribute('id', leaf.getAttribute('id')!);
			if (!afterKept) this.remove(after);
			if (!beforeKept) this.remove(leaf);
			leaf = afterKept ? after : null;
		}
	}

	/** In a leaf that can't be split (caption, figcaption, summary, dt): the block becomes inline lines separated by <br>. */
	private flatten(leaf: Element, block: Element): void {
		this.hit('N2', block, `<${tagOf(block)}> inside <${tagOf(leaf)}>`);
		const lines: Node[][] = [];
		const hoist: Element[] = [];
		const collect = (el: Element): void => {
			const role = roleOf(el);
			if (role === 'leaf') {
				lines.push(Array.from(el.childNodes));
				return;
			}
			if (role === 'atom-block') {
				const t = tagOf(el);
				if (t === 'hr') return;
				// Media turn inline in the leaf; anything that stays a block (an embed, a media figure) goes after it
				const media = (MEDIA_TAGS.has(t) || HIDDEN_TAGS.has(t)) && !el.hasAttribute('data-bf-embed');
				if (media) lines.push([el]);
				else hoist.push(el);
				return;
			}
			let group: Node[] = [];
			const flush = (): void => {
				if (group.some((n) => (isText(n) ? !isCollapsible(n.data) : true))) lines.push(group);
				group = [];
			};
			for (const c of Array.from(el.childNodes)) {
				if (isInlineNode(c)) group.push(c);
				else if (isEl(c)) {
					flush();
					collect(c);
				}
			}
			flush();
		};
		collect(block);
		// Line breaks against content before and after the block
		const units = this.units(leaf, block);
		const i = units.indexOf(block);
		const prev = units[i - 1];
		const next = units[i + 1];
		const isBr = (n: Node | undefined): boolean => isEl(n ?? null) && tagOf(n as Element) === 'br';
		const frag = this.doc.createDocumentFragment();
		if (prev && !isBr(prev) && lines.length) frag.appendChild(this.doc.createElement('br'));
		lines.forEach((line, k) => {
			if (k) frag.appendChild(this.doc.createElement('br'));
			for (const n of line) frag.appendChild(n);
		});
		if (next && !isBr(next) && (lines.length || (prev && !isBr(prev)))) frag.appendChild(this.doc.createElement('br'));
		block.parentNode!.insertBefore(frag, block);
		if (hoist.length) {
			let anchor: Element = leaf;
			while (anchor.parentElement && anchor.parentElement !== this.root && !isFlow(anchor.parentElement)) anchor = anchor.parentElement;
			let ref = anchor.nextSibling;
			for (const h of hoist) {
				anchor.parentNode!.insertBefore(h, ref);
				this.created.add(h);
				ref = h.nextSibling;
			}
		}
		if (!hoist.includes(block)) this.remove(block);
	}

	/** The content units of a leaf in document order: non-empty text, atoms, and `stop` (not entered). */
	private units(leaf: Element, stop?: Element): Node[] {
		const out: Node[] = [];
		const walk = (el: Node): void => {
			for (let n = el.firstChild; n; n = n.nextSibling) {
				if (isText(n)) {
					if (n.data) out.push(n);
				} else if (isEl(n)) {
					if (n === stop || isAtom(n) || isKeptEmpty(n) || isBlockRole(n)) out.push(n);
					else walk(n);
				}
			}
		};
		walk(leaf);
		return out;
	}

	// ---- N1: bare inline in flow ----

	private n1(flow: Element, which: 'all' | Set<Node>): void {
		if (!isN1Container(flow, this.root)) return;
		const runs: Node[][] = [];
		let run: Node[] = [];
		for (const c of Array.from(flow.childNodes)) {
			if (isInlineNode(c)) run.push(c);
			else {
				if (run.length) runs.push(run);
				run = [];
			}
		}
		if (run.length) runs.push(run);
		for (let r of runs) {
			while (r.length && isText(r[0]) && isCollapsible(r[0].data)) r = r.slice(1);
			while (r.length && isText(r[r.length - 1]) && isCollapsible((r[r.length - 1] as Text).data)) r = r.slice(0, -1);
			if (!r.length) continue;
			// A run of line breaks only is left (N8 removes one beside a table)
			if (r.every((n) => (isText(n) ? isCollapsible(n.data) : tagOf(n as Element) === 'br'))) continue;
			if (which !== 'all' && !r.some((n) => which.has(n))) continue;
			this.hit('N1', r[0], 'Inline content directly in a flow container');
			const p = this.make('p');
			flow.insertBefore(p, r[0]);
			for (const n of r) p.appendChild(n);
		}
	}

	// ---- N9: lists ----

	private n9Children(list: Element): void {
		if (!LISTS.has(tagOf(list))) return;
		let n = list.firstChild;
		while (n) {
			const next: ChildNode | null = n.nextSibling;
			if (n.nodeType !== 1 && n.nodeType !== 3) {
				n = next;
				continue;
			}
			if (isText(n) && isCollapsible(n.data)) {
				n = next;
				continue;
			}
			if (isEl(n) && tagOf(n) === 'li') {
				n = next;
				continue;
			}
			if (isEl(n) && LISTS.has(tagOf(n))) {
				this.hit('N9', n, 'List directly inside a list');
				let prev = n.previousSibling;
				while (prev && !isEl(prev)) prev = prev.previousSibling;
				if (prev && tagOf(prev as Element) === 'li') prev.appendChild(n);
				else {
					const li = this.make('li');
					list.insertBefore(li, n);
					li.appendChild(n);
				}
				n = next;
				continue;
			}
			// A run of other content goes into one new item
			const run: Node[] = [];
			let m: ChildNode | null = n;
			while (m && !(isEl(m) && (tagOf(m) === 'li' || LISTS.has(tagOf(m))))) {
				run.push(m);
				m = m.nextSibling;
			}
			while (run.length && isText(run[run.length - 1]) && isCollapsible((run[run.length - 1] as Text).data)) run.pop();
			this.hit('N9', n, 'Content directly inside a list');
			const li = this.make('li');
			list.insertBefore(li, run[0]);
			for (const x of run) li.appendChild(x);
			n = m;
		}
		if (!Array.from(list.children).some((c) => tagOf(c) === 'li')) {
			this.hit('N9', list, 'List with no items');
			this.remove(list);
		}
	}

	private n9Merge(list: Element, scoped: Set<Element>): void {
		for (;;) {
			let m = list.nextSibling;
			const between: Node[] = [];
			while (isText(m) && isCollapsible(m.data)) {
				between.push(m);
				m = m.nextSibling;
			}
			if (!isEl(m) || tagOf(m) !== tagOf(list) || !(scoped.has(m) || this.created.has(m)) || attrKey(m) !== attrKey(list)) return;
			if (!scoped.has(list) && !this.created.has(list)) return;
			this.hit('N9', m, 'Adjacent lists of the same kind');
			for (const b of between) this.remove(b);
			while (m.firstChild) list.appendChild(m.firstChild);
			this.remove(m);
		}
	}

	// ---- N8: tables ----

	private cellsOf(table: Element): Element[] {
		return Array.from(table.querySelectorAll('td, th')).filter((c) => c.closest('table') === table);
	}

	private n8(table: Element): void {
		const captions = Array.from(table.children).filter((c) => tagOf(c) === 'caption');
		if (captions.length) {
			const first = captions[0];
			for (const c of captions.slice(1)) {
				this.hit('N8', c, 'A second caption');
				if (hasContent(first, { anchors: true }) && hasContent(c, { anchors: true })) first.appendChild(this.doc.createElement('br'));
				while (c.firstChild) first.appendChild(c.firstChild);
				this.remove(c);
			}
			if (table.firstElementChild !== first) {
				this.hit('N8', first, 'Caption is not the first child of its table');
				table.insertBefore(first, table.firstElementChild);
			}
		}
		this.stray(table, table, ['caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr']);
		for (const sec of Array.from(table.children)) {
			const t = tagOf(sec);
			if (t === 'thead' || t === 'tbody' || t === 'tfoot') this.stray(table, sec, ['tr']);
		}
		for (const tr of Array.from(table.querySelectorAll('tr')).filter((r) => r.closest('table') === table)) this.stray(table, tr, ['td', 'th']);
		// A <br> left directly in a flow container beside the table
		const parent = table.parentElement;
		if (parent && (isRoot(parent) || roleOf(parent) === 'flow')) {
			for (const forward of [false, true]) {
				for (;;) {
					let sib = forward ? table.nextSibling : table.previousSibling;
					while (isText(sib) && isCollapsible(sib.data)) sib = forward ? sib.nextSibling : sib.previousSibling;
					if (!isEl(sib) || tagOf(sib) !== 'br') break;
					this.hit('N8', sib, '<br> beside a table');
					this.remove(sib);
				}
			}
		}
	}

	/** Children of a table part that don't belong there: removed when empty, else moved into the nearest cell. */
	private stray(table: Element, parent: Element, allowed: string[]): void {
		for (const n of Array.from(parent.childNodes)) {
			if (isText(n)) {
				// Whitespace between table parts is kept (it is the source's formatting, and harmless)
				if (isCollapsible(n.data)) continue;
			} else if (isEl(n)) {
				if (allowed.includes(tagOf(n))) continue;
			} else continue;
			if (isEl(n) && !hasContent(n, { anchors: true })) {
				this.hit('N8', n, `Empty <${tagOf(n)}> in <${tagOf(parent)}>`);
				this.remove(n);
				continue;
			}
			const cells = this.cellsOf(table);
			const before = cells.filter((c) => c.compareDocumentPosition(n) & 4 /* FOLLOWING */);
			const prev = before[before.length - 1];
			const next = cells.find((c) => c.compareDocumentPosition(n) & 2 /* PRECEDING */);
			if (!prev && !next) continue;
			this.hit('N8', n, `Content directly in <${tagOf(parent)}>`);
			if (prev) prev.appendChild(n);
			else next!.insertBefore(n, next!.firstChild);
		}
	}

	// ---- N10: quotes ----

	private n10(quote: Element): void {
		if (!hasContent(quote, { anchors: true, breaks: true }) && !this.tracker.holds(quote)) {
			this.hit('N10', quote, 'Empty quote');
			this.remove(quote);
			return;
		}
		if (contentAttrs(quote).length) return;
		for (const c of Array.from(quote.children)) {
			if (tagOf(c) === 'blockquote' && this.created.has(c) && !contentAttrs(c).length) {
				this.hit('N10', c, 'Quote directly inside a quote');
				this.unwrap(c);
			}
		}
	}

	// ---- Leaf rules: N5, N6, N4, N7, N3 ----

	/** The inline elements of a host in document order (atoms included, not entered). Mixed hosts: inline children only. */
	private inlineEls(host: Element): Element[] {
		const out: Element[] = [];
		const walk = (el: Element): void => {
			out.push(el);
			if (isAtom(el)) return;
			for (let c = el.firstElementChild; c; c = c.nextElementSibling) walk(c);
		};
		for (let c = host.firstElementChild; c; c = c.nextElementSibling) if (isInlineRole(roleOf(c))) walk(c);
		return out;
	}

	private leafRules(host: Element): void {
		if (atomAncestor(host, this.root)) return;
		const mixed = roleOf(host) !== 'leaf';
		this.n5(host);
		this.n6(host);
		this.n4(host);
		this.n7(host);
		if (!mixed) this.n3(host);
	}

	private n5(host: Element): void {
		for (const el of this.inlineEls(host)) {
			const t = tagOf(el);
			if (!LEGACY_TAGS.has(t) || hasClassOrId(el) || !this.inRoot(el)) continue;
			const attrs = contentAttrs(el).map((a): [string, string] => [a.name, a.value]);
			const others = attrs.filter(([k]) => k !== 'style');
			let style = parseStyle(el.getAttribute('style'));
			let tag = t;
			if (t === 'b') tag = 'strong';
			else if (t === 'i') tag = 'em';
			else if (t === 'strike') tag = 's';
			else if (t === 'u') {
				tag = 'span';
				if (!style.some(([p]) => p === 'text-decoration-line')) style = [...style, ['text-decoration-line', 'underline']];
			} else if (t === 'font') {
				tag = 'span';
				const mapped: Array<[string, string]> = [];
				const face = el.getAttribute('face');
				const size = fontSize(el.getAttribute('size') ?? '');
				const color = el.getAttribute('color');
				if (face && face.trim()) mapped.push(['font-family', face.trim()]);
				if (size) mapped.push(['font-size', size]);
				if (color && color.trim()) mapped.push(['color', color.trim()]);
				style = [...mapped.filter(([p]) => !style.some(([q]) => q === p)), ...style];
			}
			const keep = others.filter(([k]) => !(t === 'font' && (k === 'face' || k === 'size' || k === 'color')));
			// UI attributes listed in data-bf-ui are carried over too
			const ui = Array.from(el.attributes)
				.filter((a) => !attrs.some(([k]) => k === a.name))
				.map((a): [string, string] => [a.name, a.value]);
			const next: Array<[string, string]> = [...keep, ...ui];
			if (style.length) next.push(['style', formatStyle(style)]);
			else if (el.hasAttribute('style')) next.push(['style', el.getAttribute('style')!]);
			this.hit('N5', el, `<${t}> in an edited block`);
			this.retag(el, tag, next);
		}
	}

	private n6(host: Element): void {
		const els = [host, ...this.inlineEls(host)];
		for (const el of els) {
			if (!this.inRoot(el) || el === this.root) continue;
			const style = el.getAttribute('style');
			if (style !== null) {
				if (style.trim() === '') {
					this.hit('N6', el, 'Empty style attribute');
					el.removeAttribute('style');
				} else if (/\s$/.test(style)) {
					this.hit('N6', el, 'Trailing whitespace in style');
					el.setAttribute('style', style.replace(/\s+$/, ''));
				}
			}
			const cls = el.getAttribute('class');
			if (cls !== null && cls.trim() === '') {
				this.hit('N6', el, 'Empty class attribute');
				el.removeAttribute('class');
			}
			if (el !== host && tagOf(el) === 'span' && el.attributes.length === 0) {
				this.hit('N6', el, 'Span with no attributes');
				this.unwrap(el);
			}
		}
	}

	/** Text, an atom, a kept-empty element or a materialised wrapper somewhere inside. */
	private hasAny(el: Element): boolean {
		for (let n = el.firstChild; n; n = n.nextSibling) {
			if (isText(n)) {
				if (n.data) return true;
			} else if (isEl(n)) {
				if (isAtom(n) || isKeptEmpty(n) || this.materialised.has(n) || this.hasAny(n)) return true;
			}
		}
		return false;
	}

	/** An element N4 removes when empty: a mark, or a link without class or id. */
	private removableWhenEmpty(el: Element): boolean {
		if (this.materialised.has(el)) return false;
		const r = roleOf(el);
		if (r === 'mark') return true;
		return tagOf(el) === 'a' && r === 'opaque' && !hasClassOrId(el);
	}

	private n4(host: Element): void {
		// Empty marks and links (innermost first)
		for (const el of this.inlineEls(host).reverse()) {
			if (this.inRoot(el) && this.removableWhenEmpty(el) && !this.hasAny(el)) {
				this.hit('N4', el, `Empty <${tagOf(el)}>`);
				this.unwrap(el);
			}
		}
		// A mark inside a mark of the same identity
		for (const el of this.inlineEls(host)) {
			if (!this.inRoot(el) || roleOf(el) !== 'mark') continue;
			const key = markKey(el);
			for (let p = el.parentElement; p && p !== host; p = p.parentElement) {
				if (roleOf(p) === 'mark' && markKey(p) === key) {
					this.hit('N4', el, `<${tagOf(el)}> inside the same mark`);
					this.unwrap(el);
					break;
				}
			}
		}
		// Adjacent marks of the same identity
		const mergeIn = (parent: Element, onlyInline: boolean): void => {
			let c = parent.firstChild;
			while (c) {
				if (isEl(c) && (!onlyInline || isInlineRole(roleOf(c))) && roleOf(c) === 'mark') {
					let m = c.nextSibling;
					const empties: Node[] = [];
					while (isText(m) && m.data === '') {
						empties.push(m);
						m = m.nextSibling;
					}
					if (isEl(m) && roleOf(m) === 'mark' && markKey(m) === markKey(c)) {
						this.hit('N4', m, `Adjacent <${tagOf(m)}> elements`);
						for (const e of empties) this.remove(e);
						while (m.firstChild) c.appendChild(m.firstChild);
						if (this.materialised.has(m)) this.materialised.add(c);
						this.remove(m);
						continue;
					}
				}
				c = c.nextSibling;
			}
			for (let k = parent.firstElementChild; k; k = k.nextElementSibling) {
				if (isInlineRole(roleOf(k)) && !isAtom(k)) mergeIn(k, false);
			}
		};
		mergeIn(host, true);
	}

	private n7(host: Element): void {
		const keepWs = keepsWhitespace(host, this.root);
		const mixed = roleOf(host) !== 'leaf';
		for (const el of [host, ...this.inlineEls(host)]) {
			if (!this.inRoot(el) || isAtom(el)) continue;
			let c = el.firstChild;
			while (c) {
				const next: ChildNode | null = c.nextSibling;
				if (isText(c)) {
					if (c.data === '') {
						this.hit('N7', c, 'Empty text node');
						this.remove(c);
						c = next;
						continue;
					}
					if (isText(next) && !this.separate?.has(c) && !this.separate?.has(next)) {
						this.hit('N7', next, 'Adjacent text nodes');
						this.mergeText(c, next);
						continue;
					}
				}
				c = next;
			}
		}
		const prov = this.provisional;
		if (prov && !keepWs) {
			const a = this.tracker.text(prov);
			if (a && host.contains(a.text) && a.text.data[a.offset] === '\u00a0') {
				const { before, after, atEnd } = this.around(host, a.text, a.offset, mixed);
				if ((isNonSpace(before) && isNonSpace(after)) || (this.seal && atEnd && isNonSpace(before))) {
					this.hit('N7', a.text, 'Provisional no-break space between words');
					a.text.replaceData(a.offset, 1, ' ');
					this.provisional = null;
				}
			}
		}
		if (this.seal) this.provisional = null;
	}

	/** The characters either side of a point in a leaf, across inline boundaries; atoms and blocks break the search. */
	private around(host: Element, text: Text, offset: number, mixed: boolean): { before: string | null; after: string | null; atEnd: boolean } {
		const seq: Array<Text | Element> = [];
		const walk = (el: Element, top: boolean): void => {
			for (let n = el.firstChild; n; n = n.nextSibling) {
				if (isText(n)) seq.push(n);
				else if (isEl(n)) {
					if (top && mixed && !isInlineRole(roleOf(n))) seq.push(n);
					else if (isAtom(n) || isBlockRole(n)) seq.push(n);
					else walk(n, false);
				}
			}
		};
		walk(host, true);
		const i = seq.indexOf(text);
		let before: string | null = offset > 0 ? text.data[offset - 1] : null;
		if (offset === 0) {
			for (let k = i - 1; k >= 0; k--) {
				const s = seq[k];
				if (isText(s)) {
					if (s.data) {
						before = s.data[s.data.length - 1];
						break;
					}
				} else break;
			}
		}
		let after: string | null = offset + 1 < text.data.length ? text.data[offset + 1] : null;
		let atEnd = after === null;
		if (after === null) {
			for (let k = i + 1; k < seq.length; k++) {
				const s = seq[k];
				if (isText(s)) {
					if (s.data) {
						after = s.data[0];
						atEnd = false;
						break;
					}
				} else {
					atEnd = false;
					break;
				}
			}
		}
		return { before, after, atEnd };
	}

	private n3(host: Element): void {
		const keepWs = keepsWhitespace(host, this.root);
		const t = tagOf(host);
		if (!hasContent(host, { keepWs })) {
			if ((t === 'td' || t === 'th') && !this.tracker.holds(host)) {
				const extra = Array.from(host.childNodes).filter((n) => !(isEl(n) && isKeptEmpty(n)));
				if (extra.length) {
					this.hit('N3', host, 'Empty table cell with content to drop');
					for (const n of extra) this.remove(n);
				}
				return;
			}
			// The innermost materialised wrapper, if any, holds the placeholder
			let target: Element = host;
			for (const m of this.materialised) {
				if (host.contains(m) && m !== host && !Array.from(this.materialised).some((o) => o !== m && m.contains(o))) target = m;
			}
			const chain: Element[] = [];
			for (let e: Element | null = target; e && e !== host; e = e.parentElement) chain.unshift(e);
			// Already the right shape: kept anchors, the chain, one <br> in the target
			const ok = (): boolean => {
				let level: Element = host;
				for (const next of [...chain, null]) {
					const kids = Array.from(level.childNodes).filter((n) => !(isEl(n) && isKeptEmpty(n)));
					if (next) {
						if (kids.length !== 1 || kids[0] !== next) return false;
						level = next;
					} else return kids.length === 1 && isEl(kids[0]) && tagOf(kids[0]) === 'br';
				}
				return false;
			};
			if (ok()) return;
			this.hit('N3', host, 'Empty leaf without exactly one placeholder <br>');
			let level: Element = host;
			for (const next of chain) {
				for (const n of Array.from(level.childNodes)) if (n !== next && !(isEl(n) && isKeptEmpty(n))) this.remove(n);
				level = next;
			}
			let br: Element | null = null;
			for (const n of Array.from(target.childNodes)) {
				if (!br && isEl(n) && tagOf(n) === 'br') br = n;
				else if (!(isEl(n) && isKeptEmpty(n) && target === host)) this.remove(n);
			}
			if (!br) {
				br = this.doc.createElement('br');
				target.appendChild(br);
			}
			this.tracker.collapse(host, target, br);
			return;
		}
		// A trailing placeholder <br> (unless it ends a blank line: <br><br>)
		const units = this.units(host);
		const last = units[units.length - 1];
		if (!isEl(last) || tagOf(last) !== 'br') return;
		const prev = units[units.length - 2];
		if (isEl(prev ?? null) && tagOf(prev as Element) === 'br') return;
		this.hit('N3', last, 'Trailing <br> after content');
		let parent: Element | null = last.parentElement;
		this.remove(last);
		// Marks left empty by it go too
		while (parent && parent !== host && this.removableWhenEmpty(parent) && !this.hasAny(parent)) {
			const up: Element | null = parent.parentElement;
			this.hit('N4', parent, `Empty <${tagOf(parent)}>`);
			this.unwrap(parent);
			parent = up;
		}
	}
}
