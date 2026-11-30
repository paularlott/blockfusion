/**
 * The inline model (CORE-PLAN 2.7).
 *
 * A leaf block's inline content is flattened into runs: one per text node or inline atom,
 * each carrying its chain of inline ancestors (`stack`, outermost first). Formatting
 * operations rewrite the stacks; `render`/`renderInto` rebuild the tree.
 *
 * Rendering keeps, for every run, the longest prefix of its stack that matches the stack
 * still open from the previous run, so content nobody touched re-renders to the same markup
 * byte for byte, and `renderInto` only replaces the leaf children that actually changed.
 *
 * Offsets follow the position encoding (2.4) exactly, run by run: each UTF-16 code unit of
 * text counts 1, each atom counts 1, element boundaries count 0, and the placeholder `<br>`
 * of an empty leaf counts 0. Comments, empty elements (an `<a id>` target) and pass-through
 * runs count 0 (see `runWidths`).
 *
 * A mixed holder (schema.ts, the mixed-holder rule: `<li>text<ul>…</ul></li>`, bare text in
 * the root) is read like a leaf over its bare inline children; its block children and the
 * whitespace between blocks become zero-width pass-through runs (`pass`) that no operation
 * changes and rendering puts back as they are. A block met inside a leaf (before N2 hoists
 * it) is a pass-through run too.
 */

import { formatStyle, isAtom, isBareInline, isBlockRole, parseStyle, roleOf } from './schema';
import { STYLE_PROPS, sameMark, type Mark, type MarkSpec, type MarkType } from './marks';

/** One inline ancestor of a run. Marks are splittable and mergeable; opaque elements are not. */
export interface MarkRef {
	tag: string;
	attrs: Array<[string, string]>;
	opaque: boolean;
	/** The element this ref was read from. Untouched refs keep it; edited mark refs drop it. */
	src?: Element;
}

/** A text node or an inline atom, with its inline ancestors (outermost first). */
export interface Run {
	text?: string;
	atom?: Node;
	stack: MarkRef[];
	/** A zero-width node carried through unchanged: a block child of a mixed holder or of a leaf, or whitespace between blocks. */
	pass?: true;
	/** The text node this run was read from (kept by the first piece when a run is split). */
	src?: Text;
}

/* ------------------------------------------------------------------ reading */

function refOf(el: Element): MarkRef {
	return {
		tag: el.localName,
		attrs: Array.from(el.attributes, a => [a.name, a.value] as [string, string]),
		opaque: roleOf(el) !== 'mark',
		src: el,
	};
}

/**
 * Flatten a text holder's inline content into runs, in document order: a leaf, or a mixed
 * holder (its bare inline children; the rest pass through).
 */
export function toRuns(leaf: Element): Run[] {
	const out: Run[] = [];
	const mixed = roleOf(leaf) !== 'leaf';
	const walk = (node: Node, stack: MarkRef[]): void => {
		for (const child of Array.from(node.childNodes)) {
			if (node === leaf && mixed && !isBareInline(child)) out.push({ atom: child, stack, pass: true });
			else if (child.nodeType === 3) out.push({ text: (child as Text).data, stack, src: child as Text });
			else if (child.nodeType !== 1) out.push({ atom: child, stack });
			else if (isAtom(child)) out.push({ atom: child, stack });
			else if (isBlockRole(child as Element)) out.push({ atom: child, stack, pass: true });
			else {
				const inner = [...stack, refOf(child as Element)];
				// An empty inline element still renders: keep it as a zero-width run.
				if (!child.firstChild) out.push({ text: '', stack: inner });
				else walk(child, inner);
			}
		}
	};
	walk(leaf, []);
	return out;
}

/** Width of each run in offset units. */
export function runWidths(runs: Run[]): number[] {
	const ws = runs.map(r => (r.pass ? 0 : r.text !== undefined ? r.text.length : r.atom!.nodeType === 1 ? 1 : 0));
	// The placeholder <br> of an empty leaf counts 0: an empty leaf has one position.
	let units = 0;
	let br = -1;
	runs.forEach((r, i) => {
		if (ws[i] === 0) return;
		units++;
		if (r.atom && (r.atom as Element).localName === 'br') br = i;
	});
	if (units === 1 && br >= 0) ws[br] = 0;
	return ws;
}

/** Total length of a leaf's runs in offset units. */
export function runsLength(runs: Run[]): number {
	return runWidths(runs).reduce((a, b) => a + b, 0);
}

/* ------------------------------------------------------------- mark identity */

function attr(ref: MarkRef, name: string): string | undefined {
	return ref.attrs.find(a => a[0] === name)?.[1];
}

function declsOf(ref: MarkRef): Array<[string, string]> {
	const s = attr(ref, 'style');
	return s === undefined ? [] : parseStyle(s);
}

const identityCache = new WeakMap<MarkRef, string>();

/** Mark identity: the tag and the attribute set, style compared by sorted declarations. */
export function markKey(ref: MarkRef): string {
	let key = identityCache.get(ref);
	if (key === undefined) {
		const attrs = ref.attrs
			.map(([n, v]) => {
				if (n !== 'style') return `${n}=${v}`;
				const decls = parseStyle(v).map(([p, val]) => `${p}:${val}`);
				return `style=${decls.sort().join(';')}`;
			})
			.sort();
		key = `${ref.tag} ${attrs.join('\u0000')}`;
		identityCache.set(ref, key);
	}
	return key;
}

/**
 * Whether two refs are the same open element for rendering. Opaque refs: the same source
 * element (or the same ref object). Marks: the same mark identity, even from separate
 * source elements (owner decision 3: adjacent identical marks merge in edited blocks,
 * as N4 merges them; only edited leaves are rendered).
 */
export function sameRef(a: MarkRef, b: MarkRef): boolean {
	if (a === b) return true;
	if (a.opaque || b.opaque) return a.opaque && b.opaque && !!a.src && a.src === b.src;
	return a.tag === b.tag && markKey(a) === markKey(b);
}

const DECORATION = ['text-decoration-line', 'text-decoration'];

function decorationTokens(value: string): string[] {
	return value.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A `font-weight` value that reads as bold: `bold`, `bolder`, or 700 and up. */
function isBoldWeight(v: string): boolean {
	const w = v.trim().toLowerCase();
	if (w === 'bold' || w === 'bolder') return true;
	const n = Number(w);
	return Number.isFinite(n) && n >= 700;
}

/** The mark a tag carries, if any. */
function tagMark(tag: string): Mark | null {
	switch (tag) {
		case 'strong':
		case 'b':
			return { type: 'bold' };
		case 'em':
		case 'i':
			return { type: 'italic' };
		case 'u':
			return { type: 'underline' };
		case 's':
		case 'strike':
		case 'del':
			return { type: 'strike' };
		case 'sub':
			return { type: 'sub' };
		case 'sup':
			return { type: 'sup' };
	}
	return null;
}

/**
 * The marks a ref carries (none for opaque refs): its tag's mark, then what its style says
 * (`text-decoration` underline/line-through, `font-weight` bold or 700+, and the style mark
 * properties).
 */
export function refMarks(ref: MarkRef): Mark[] {
	if (ref.opaque) return [];
	const out: Mark[] = [];
	const t = tagMark(ref.tag);
	if (t) out.push(t);
	for (const [p, v] of declsOf(ref)) {
		if (DECORATION.includes(p)) {
			const tk = decorationTokens(v);
			if (tk.includes('underline')) out.push({ type: 'underline' });
			if (tk.includes('line-through')) out.push({ type: 'strike' });
		} else if (p === 'font-weight') {
			if (isBoldWeight(v)) out.push({ type: 'bold' });
		} else if ((STYLE_PROPS as readonly string[]).includes(p)) out.push({ type: 'style', prop: p, value: v });
	}
	return out;
}

/**
 * Canonical slot of a ref, outermost first (2.3): opaque, style span, strong, em, underline,
 * strike, sub/sup.
 */
function rankOf(ref: MarkRef): number {
	if (ref.opaque) return 0;
	switch (ref.tag) {
		case 'strong':
		case 'b':
			return 2;
		case 'em':
		case 'i':
			return 3;
		case 'u':
			return 4;
		case 's':
		case 'strike':
		case 'del':
			return 5;
		case 'sub':
		case 'sup':
			return 6;
	}
	const decls = declsOf(ref);
	if (decls.length && decls.every(([p]) => DECORATION.includes(p))) {
		return decls.some(([, v]) => decorationTokens(v).includes('underline')) ? 4 : 5;
	}
	return 1;
}

/** A new (source-less) ref for a mark. */
export function markRef(mark: Mark): MarkRef {
	const make = (tag: string, style?: string): MarkRef => ({
		tag,
		attrs: style === undefined ? [] : [['style', style]],
		opaque: false,
	});
	switch (mark.type) {
		case 'bold':
			return make('strong');
		case 'italic':
			return make('em');
		case 'underline':
			return make('span', 'text-decoration-line: underline;');
		case 'strike':
			return make('s');
		case 'sub':
			return make('sub');
		case 'sup':
			return make('sup');
		case 'style':
			return make('span', formatStyle([[mark.prop, mark.value]]));
	}
}

function withStyle(ref: MarkRef, decls: Array<[string, string]>): MarkRef | null {
	const others = ref.attrs.filter(a => a[0] !== 'style');
	if (!decls.length) {
		// A span left with no attributes is dropped; other tags lose the empty style.
		if (ref.tag === 'span' && !others.length) return null;
		return { tag: ref.tag, attrs: others, opaque: false };
	}
	const i = ref.attrs.findIndex(a => a[0] === 'style');
	const attrs = ref.attrs.slice();
	if (i < 0) attrs.push(['style', formatStyle(decls)]);
	else attrs[i] = ['style', formatStyle(decls)];
	return { tag: ref.tag, attrs, opaque: false };
}

const TAGS_OF: Record<MarkType, string[]> = {
	bold: ['strong', 'b'],
	italic: ['em', 'i'],
	underline: ['u'],
	strike: ['s', 'strike', 'del'],
	sub: ['sub'],
	sup: ['sup'],
};

/** `ref` with `spec` taken off: the same ref when unaffected, null when nothing is left. */
function without(ref: MarkRef, spec: MarkSpec): MarkRef | null {
	if (ref.opaque) return ref;
	if (typeof spec === 'string') {
		if (TAGS_OF[spec].includes(ref.tag)) return null;
		if (spec === 'bold') {
			const decls = declsOf(ref);
			const next = decls.filter(([p, v]) => !(p === 'font-weight' && isBoldWeight(v)));
			return next.length === decls.length ? ref : withStyle(ref, next);
		}
		if (spec !== 'underline' && spec !== 'strike') return ref;
		const token = spec === 'underline' ? 'underline' : 'line-through';
		const decls = declsOf(ref);
		let changed = false;
		const next: Array<[string, string]> = [];
		for (const [p, v] of decls) {
			const t = DECORATION.includes(p) ? decorationTokens(v) : [];
			if (t.includes(token)) {
				changed = true;
				const rest = t.filter(x => x !== token);
				if (rest.length && !(rest.length === 1 && rest[0] === 'none')) next.push([p, rest.join(' ')]);
			} else next.push([p, v]);
		}
		return changed ? withStyle(ref, next) : ref;
	}
	const decls = declsOf(ref);
	const next = decls.filter(([p]) => p !== spec.style);
	return next.length === decls.length ? ref : withStyle(ref, next);
}

function stripSrc(ref: MarkRef): MarkRef {
	if (ref.opaque || !ref.src) return ref;
	return { tag: ref.tag, attrs: ref.attrs, opaque: false };
}

function stackMarks(stack: MarkRef[]): Mark[] {
	const out: Mark[] = [];
	for (const ref of stack) {
		for (const m of refMarks(ref)) {
			// Inner style values override outer ones for the same property.
			const i =
				m.type === 'style'
					? out.findIndex(o => o.type === 'style' && o.prop === m.prop)
					: out.findIndex(o => o.type === m.type);
			if (i >= 0) out[i] = m;
			else out.push(m);
		}
	}
	return out;
}

/* ---------------------------------------------------------------- splitting */

/** Split text runs so that each offset falls on a run boundary. */
function splitAt(runs: Run[], offsets: number[]): Run[] {
	let out = runs;
	for (const off of offsets) {
		const ws = runWidths(out);
		let start = 0;
		for (let i = 0; i < out.length; i++) {
			const r = out[i];
			const w = ws[i];
			if (r.text !== undefined && off > start && off < start + w) {
				const k = off - start;
				const a: Run = { text: r.text.slice(0, k), stack: r.stack };
				if (r.src) a.src = r.src;
				const b: Run = { text: r.text.slice(k), stack: r.stack };
				out = [...out.slice(0, i), a, b, ...out.slice(i + 1)];
				break;
			}
			start += w;
		}
	}
	return out;
}

function startsOf(ws: number[]): number[] {
	const s: number[] = [];
	let at = 0;
	for (const w of ws) {
		s.push(at);
		at += w;
	}
	return s;
}

interface EditCtx {
	/** The ref continues outside the edited range (it is open in a neighbouring run). */
	external(ref: MarkRef): boolean;
	/** The refs every covered run's stack starts with (marks by identity, opaque refs by element). */
	shared: MarkRef[];
}

/** Same element for sharing: opaque refs by source, marks by identity (edited marks lose their source and merge). */
function sameIdentity(a: MarkRef, b: MarkRef): boolean {
	if (a.opaque || b.opaque) return sameRef(a, b);
	return a.tag === b.tag && markKey(a) === markKey(b);
}

/** The longest prefix the stacks share (by `sameIdentity`). */
function sharedPrefix(stacks: MarkRef[][]): MarkRef[] {
	if (!stacks.length) return [];
	const s0 = stacks[0];
	let n = 0;
	while (n < s0.length && stacks.every(s => n < s.length && sameIdentity(s[n], s0[n]))) n++;
	return s0.slice(0, n);
}

function sameStack(a: MarkRef[], b: MarkRef[]): boolean {
	return a.length === b.length && a.every((r, i) => r === b[i]);
}

/**
 * Apply `f` to the stack of every run in [from, to). Runs whose stack changes lose the
 * source of their mark refs (so they merge with equal neighbours); empty inline elements in
 * the range are removed; opaque elements split by the change are hoisted.
 */
function editRange(runs: Run[], from: number, to: number, f: (stack: MarkRef[], ctx: EditCtx) => MarkRef[]): Run[] {
	if (!(from < to)) return runs;
	const rs = splitAt(runs, [from, to]);
	const ws = runWidths(rs);
	const st = startsOf(ws);
	const covered = (i: number): boolean =>
		ws[i] > 0 ? st[i] >= from && st[i] + ws[i] <= to : st[i] > from && st[i] < to;
	let first = -1;
	let last = -1;
	rs.forEach((_, i) => {
		if (covered(i)) {
			if (first < 0) first = i;
			last = i;
		}
	});
	if (first < 0) return runs;
	let before: MarkRef[] = [];
	for (let i = first - 1; i >= 0; i--) if (ws[i] > 0) { before = rs[i].stack; break; }
	let after: MarkRef[] = [];
	for (let i = last + 1; i < rs.length; i++) if (ws[i] > 0) { after = rs[i].stack; break; }
	const ctx: EditCtx = {
		external: ref => before.some(r => sameRef(r, ref)) || after.some(r => sameRef(r, ref)),
		shared: sharedPrefix(rs.filter((r, i) => covered(i) && ws[i] > 0).map(r => r.stack)),
	};
	const out: Run[] = [];
	rs.forEach((orig, i) => {
		// Pass-through runs (blocks of a mixed holder) are never formatted.
		if (!covered(i) || orig.pass) {
			out.push(orig);
			return;
		}
		// An empty inline element inside the range goes, unless it is named (see `pruned`).
		const r = orig.text === '' && !orig.src ? pruned(orig) : orig;
		if (!r) return;
		// A kept empty element is formatted from outside: the edit applies to its ancestors.
		const empty = r.text === '' && !r.src;
		const next = empty ? [...f(r.stack.slice(0, -1), ctx), r.stack[r.stack.length - 1]] : f(r.stack, ctx);
		if (sameStack(next, r.stack)) out.push(r);
		else out.push({ ...r, stack: next.map(stripSrc) });
	});
	// Zero-width runs sitting on the range edges.
	return hoist(pruneEdges(out, from, to));
}

/**
 * An empty inline element left by an edit (2.5 N4): empty marks and empty links go; an
 * opaque element with a class, id or name stays (icons, anchors), as does anything else
 * opaque. Returns the run trimmed to what stays, or null.
 */
function pruned(r: Run): Run | null {
	let n = r.stack.length;
	while (n > 0) {
		const ref = r.stack[n - 1];
		const named = ref.attrs.some(([a]) => a === 'class' || a === 'id' || a === 'name');
		if (ref.opaque && (ref.tag !== 'a' || named)) break;
		n--;
	}
	if (n === r.stack.length) return r;
	return n ? { ...r, stack: r.stack.slice(0, n) } : null;
}

function pruneEdges(runs: Run[], from: number, to: number): Run[] {
	const ws = runWidths(runs);
	const st = startsOf(ws);
	const out: Run[] = [];
	runs.forEach((r, i) => {
		if (r.text === '' && !r.src && (st[i] === from || st[i] === to)) {
			const kept = pruned(r);
			if (kept) out.push(kept);
		} else out.push(r);
	});
	return out;
}

/** Index at which a new ref of `rank` goes: below opaque and continuing refs, then by rank. */
/**
 * Index at which a new ref of `rank` goes in one covered run's stack.
 *
 * Canonical slot (2.3): below opaque refs and refs that continue outside the range, then by
 * rank. Owner decision: fewer elements win over strict canonical order, so the new ref never
 * goes deeper than the prefix all covered runs share. Italic over `ab<strong>cd</strong>ef`
 * gives one `em` around the strong (`a<em>b<strong>cd</strong>e</em>f`), and bold over
 * `x<a>link</a>y` one `strong` around the link. A ref that continues outside the range (a
 * link only partly covered) always stays above the new one, so an opaque element is never
 * split (R5): the new mark goes inside it.
 */
function slotFor(stack: MarkRef[], rank: number, ctx: EditCtx): number {
	let base = 0;
	stack.forEach((r, i) => {
		if (ctx.external(r)) base = i + 1;
	});
	let canonical = 0;
	stack.forEach((r, i) => {
		if (r.opaque) canonical = i + 1;
	});
	canonical = Math.max(canonical, base);
	while (canonical < stack.length && rankOf(stack[canonical]) <= rank) canonical++;
	let shared = 0;
	while (shared < stack.length && shared < ctx.shared.length && sameIdentity(stack[shared], ctx.shared[shared])) shared++;
	return Math.max(base, Math.min(canonical, shared));
}

/* --------------------------------------------------------------- operations */

/** Add a mark to [from, to). A style mark sets that property (see `setStyle`). */
export function addMark(runs: Run[], from: number, to: number, mark: Mark): Run[] {
	if (mark.type === 'style') return setStyle(runs, from, to, mark.prop, mark.value);
	const ref = markRef(mark);
	const rank = rankOf(ref);
	return editRange(runs, from, to, (stack, ctx) => {
		let s = stack;
		// sub and sup exclude each other.
		if (mark.type === 'sub' || mark.type === 'sup') {
			const other = mark.type === 'sub' ? 'sup' : 'sub';
			s = s.map(r => without(r, other)).filter((r): r is MarkRef => r !== null);
		}
		if (stackMarks(s).some(m => sameMark(m, mark))) return s.length === stack.length ? stack : s;
		const i = slotFor(s, rank, ctx);
		return [...s.slice(0, i), ref, ...s.slice(i)];
	});
}

/** Remove a mark type (every tag carrying it) or a style property from [from, to). */
export function removeMark(runs: Run[], from: number, to: number, spec: MarkSpec): Run[] {
	return editRange(runs, from, to, stack => {
		let changed = false;
		const out: MarkRef[] = [];
		for (const r of stack) {
			const n = without(r, spec);
			if (n !== r) changed = true;
			if (n) out.push(n);
		}
		return changed ? out : stack;
	});
}

/**
 * Set (or with `value` null, remove) a style property on [from, to). The property is taken
 * off every mark span in the range, then added to a span that lies wholly in the range, or
 * in a new span at its canonical slot.
 */
export function setStyle(runs: Run[], from: number, to: number, prop: string, value: string | null): Run[] {
	prop = prop.toLowerCase();
	return editRange(runs, from, to, (stack, ctx) => {
		let changed = false;
		let s: MarkRef[] = [];
		for (const r of stack) {
			const n = without(r, { style: prop });
			if (n !== r) changed = true;
			if (n) s.push(n);
		}
		if (value === null) return changed ? s : stack;
		// A local style span (not continuing outside the range) takes the property.
		let host = -1;
		s.forEach((r, i) => {
			if (!r.opaque && r.tag === 'span' && rankOf(r) === 1 && !ctx.external(r)) host = i;
		});
		if (host >= 0) {
			const decls = declsOf(s[host]);
			s = s.slice();
			s[host] = withStyle(s[host], [...decls, [prop, value]])!;
			return s;
		}
		const ref = markRef({ type: 'style', prop, value });
		const i = slotFor(s, 1, ctx);
		return [...s.slice(0, i), ref, ...s.slice(i)];
	});
}

/** Remove every mark from [from, to). Opaque elements (links, code, classed spans) stay. */
export function clearMarks(runs: Run[], from: number, to: number): Run[] {
	return editRange(runs, from, to, stack => (stack.some(r => !r.opaque) ? stack.filter(r => r.opaque) : stack));
}

/**
 * Marks in effect at an offset. `side` -1 reads the run before the offset, 1 the run after;
 * at the start of the leaf it is forced to 1 and at the end to -1.
 */
export function marksAt(runs: Run[], offset: number, side: -1 | 1 = -1): Mark[] {
	const ws = runWidths(runs);
	const st = startsOf(ws);
	const total = ws.reduce((a, b) => a + b, 0);
	if (total === 0) return stackMarks(runs[0]?.stack ?? []);
	if (offset <= 0) side = 1;
	if (offset >= total) side = -1;
	for (let i = 0; i < runs.length; i++) {
		if (!ws[i]) continue;
		const inside = side < 0 ? st[i] < offset && offset <= st[i] + ws[i] : st[i] <= offset && offset < st[i] + ws[i];
		if (inside) return stackMarks(runs[i].stack);
	}
	return [];
}

/**
 * Marks present on the whole of [from, to) (on every text run; on every atom when the range
 * holds no text). A collapsed range reads `marksAt(from)`.
 */
export function marksIn(runs: Run[], from: number, to: number): Mark[] {
	if (!(from < to)) return marksAt(runs, from);
	const rs = splitAt(runs, [from, to]);
	const ws = runWidths(rs);
	const st = startsOf(ws);
	const inRange = rs.filter((_, i) => ws[i] > 0 && st[i] >= from && st[i] + ws[i] <= to);
	const texts = inRange.filter(r => r.text !== undefined);
	const pick = texts.length ? texts : inRange;
	if (!pick.length) return [];
	let acc = stackMarks(pick[0].stack);
	for (const r of pick.slice(1)) {
		const m = stackMarks(r.stack);
		acc = acc.filter(a => m.some(b => sameMark(a, b)));
	}
	return acc;
}

/* ------------------------------------------------------------------ hoisting */

function opaqueKey(ref: MarkRef): object {
	return ref.src ?? ref;
}

/**
 * Link hoisting (2.7): an opaque element whose runs no longer share the refs above it would
 * be split by rendering. Move it above the marks that differ (keeping the prefix all its runs
 * share, and keeping enclosing opaque refs above it), and re-add those marks beneath it.
 */
function hoist(runs: Run[]): Run[] {
	let out = runs;
	for (let guard = 0; guard < 64; guard++) {
		const groups = new Map<object, { depth: number; at: Array<[number, number]> }>();
		out.forEach((r, i) =>
			r.stack.forEach((ref, d) => {
				if (!ref.opaque) return;
				const k = opaqueKey(ref);
				const g = groups.get(k);
				if (g) {
					g.at.push([i, d]);
					g.depth = Math.min(g.depth, d);
				} else groups.set(k, { depth: d, at: [[i, d]] });
			}),
		);
		const ordered = Array.from(groups.values()).sort((a, b) => a.depth - b.depth);
		let changed = false;
		for (const g of ordered) {
			const prefixes = g.at.map(([i, d]) => out[i].stack.slice(0, d));
			const p0 = prefixes[0];
			const same = prefixes.every(p => p.length === p0.length && p.every((r, k) => sameRef(r, p0[k])));
			if (same) continue;
			let common = 0;
			while (common < p0.length && prefixes.every(p => common < p.length && sameRef(p[common], p0[common]))) common++;
			const next = out.slice();
			for (const [i, d] of g.at) {
				const stack = out[i].stack;
				const rest = stack.slice(common, d);
				next[i] = {
					...out[i],
					stack: [
						...stack.slice(0, common),
						...rest.filter(r => r.opaque),
						stack[d],
						...rest.filter(r => !r.opaque).map(stripSrc),
						...stack.slice(d + 1),
					],
				};
			}
			out = next;
			changed = true;
			break;
		}
		if (!changed) break;
	}
	return out;
}

/* ---------------------------------------------------------------- rendering */

type VNode =
	| { kind: 'text'; text: string; src?: Text }
	| { kind: 'atom'; node: Node }
	| { kind: 'el'; ref: MarkRef; srcs: Element[]; children: VNode[] };

/** Build the element tree, keeping the longest common prefix of consecutive stacks open. */
function build(runs: Run[]): VNode[] {
	const root: VNode[] = [];
	const open: Array<{ ref: MarkRef; el: Extract<VNode, { kind: 'el' }> }> = [];
	for (const run of runs) {
		let k = 0;
		while (k < open.length && k < run.stack.length && sameRef(open[k].ref, run.stack[k])) {
			const ref = run.stack[k];
			// Chain through the latest ref, so a source-less piece bridges two sources.
			open[k].ref = ref;
			if (ref.src && !open[k].el.srcs.includes(ref.src)) open[k].el.srcs.push(ref.src);
			k++;
		}
		open.length = k;
		for (let i = k; i < run.stack.length; i++) {
			const ref = run.stack[i];
			const el: Extract<VNode, { kind: 'el' }> = { kind: 'el', ref, srcs: ref.src ? [ref.src] : [], children: [] };
			(i === 0 ? root : open[i - 1].el.children).push(el);
			open.push({ ref, el });
		}
		const parent = open.length ? open[open.length - 1].el.children : root;
		if (run.atom) parent.push({ kind: 'atom', node: run.atom });
		else if (run.text !== undefined) {
			if (run.text === '' && !run.src) continue;
			const prev = parent[parent.length - 1];
			if (prev && prev.kind === 'text' && (!prev.src || !run.src)) {
				prev.text += run.text;
				prev.src ??= run.src;
			} else parent.push({ kind: 'text', text: run.text, src: run.src });
		}
	}
	return root;
}

function attrsMatch(el: Element, attrs: Array<[string, string]>): boolean {
	if (el.attributes.length !== attrs.length) return false;
	return attrs.every(([n, v], i) => el.attributes[i].name === n && el.attributes[i].value === v);
}

function setAttrs(el: Element, attrs: Array<[string, string]>): void {
	if (attrsMatch(el, attrs)) return;
	while (el.attributes.length) el.removeAttribute(el.attributes[0].name);
	for (const [n, v] of attrs) el.setAttribute(n, v);
}

function create(doc: Document, ref: MarkRef): Element {
	if (ref.src && attrsMatch(ref.src, ref.attrs)) return ref.src.cloneNode(false) as Element;
	const el = doc.createElement(ref.tag);
	for (const [n, v] of ref.attrs) el.setAttribute(n, v);
	return el;
}

/** Render runs into a new fragment. Nothing is reused: the source leaf is left alone. */
export function render(runs: Run[], doc: Document): DocumentFragment {
	const frag = doc.createDocumentFragment();
	const make = (v: VNode): Node => {
		if (v.kind === 'text') return doc.createTextNode(v.text);
		if (v.kind === 'atom') return v.node.cloneNode(true);
		const el = create(doc, v.ref);
		for (const c of v.children) el.appendChild(make(c));
		return el;
	};
	for (const v of build(runs)) frag.appendChild(make(v));
	return frag;
}

function matches(v: VNode, node: Node): boolean {
	if (v.kind === 'text') return node === v.src && (node as Text).data === v.text;
	if (v.kind === 'atom') return node === v.node;
	if (!v.srcs.includes(node as Element) || !attrsMatch(node as Element, v.ref.attrs)) return false;
	if (node.childNodes.length !== v.children.length) return false;
	return v.children.every((c, i) => matches(c, node.childNodes[i]));
}

function collect(v: VNode, node: Node, used: Set<Node>): void {
	used.add(node);
	if (v.kind === 'el') v.children.forEach((c, i) => collect(c, node.childNodes[i], used));
}

/**
 * Render runs into `leaf`, replacing only the minimal range of its children that changed.
 * Source elements, text nodes and atoms are reused where possible, so identity (and a caret
 * in an untouched text node) survives.
 */
export function renderInto(leaf: Element, runs: Run[]): void {
	const doc = leaf.ownerDocument;
	const vs = build(runs);
	const kids = Array.from(leaf.childNodes);
	let p = 0;
	while (p < vs.length && p < kids.length && matches(vs[p], kids[p])) p++;
	let s = 0;
	while (s < vs.length - p && s < kids.length - p && matches(vs[vs.length - 1 - s], kids[kids.length - 1 - s])) s++;
	if (p === vs.length && p === kids.length) return;
	const used = new Set<Node>();
	for (let i = 0; i < p; i++) collect(vs[i], kids[i], used);
	for (let i = 0; i < s; i++) collect(vs[vs.length - 1 - i], kids[kids.length - 1 - i], used);
	const ref = s ? kids[kids.length - s] : null;
	for (const k of kids.slice(p, kids.length - s)) k.remove();
	const make = (v: VNode): Node => {
		if (v.kind === 'text') {
			if (v.src && !used.has(v.src)) {
				used.add(v.src);
				if (v.src.data !== v.text) v.src.data = v.text;
				return v.src;
			}
			return doc.createTextNode(v.text);
		}
		if (v.kind === 'atom') {
			if (used.has(v.node)) return v.node.cloneNode(true);
			used.add(v.node);
			return v.node;
		}
		const src = v.srcs.find(e => !used.has(e));
		let el: Element;
		if (src) {
			used.add(src);
			el = src;
			setAttrs(el, v.ref.attrs);
			while (el.firstChild) el.removeChild(el.firstChild);
		} else el = create(doc, v.ref);
		for (const c of v.children) el.appendChild(make(c));
		return el;
	};
	const frag = doc.createDocumentFragment();
	for (const v of vs.slice(p, vs.length - s)) frag.appendChild(make(v));
	leaf.insertBefore(frag, ref);
}

/** Read a leaf, transform its runs, and render the result back into it. */
export function editLeaf(leaf: Element, fn: (runs: Run[]) => Run[]): void {
	renderInto(leaf, fn(toRuns(leaf)));
}

/* ------------------------------------------------- typing, marks and links (P3) */

const isBr = (r: Run) => !!r.atom && r.atom.nodeType === 1 && (r.atom as Element).localName === 'br';

/**
 * Insert `text` at `offset`, inside the inline elements of the run beside it on `side`
 * (-1 the run before, 1 the run after; the other one when there is none). In an empty leaf
 * the placeholder `<br>` goes and the text takes the placeholder's elements. The new run
 * has no source, so it joins the neighbouring text node when their stacks are the same.
 */
export function insertText(runs: Run[], offset: number, text: string, side: -1 | 1 = -1): Run[] {
	let base: MarkRef[] | null = null;
	let rs = runs;
	if (runsLength(runs) === 0) {
		base = runs.find(r => !r.pass && isBr(r))?.stack ?? runs.find(r => !r.pass)?.stack ?? null;
		rs = runs.filter(r => r.pass || !isBr(r));
	}
	rs = splitAt(rs, [offset]);
	const ws = runWidths(rs);
	const st = startsOf(ws);
	let i = rs.length;
	for (let k = 0; k < rs.length; k++) {
		if (st[k] >= offset) {
			i = k;
			break;
		}
	}
	let before: Run | undefined;
	for (let k = i - 1; k >= 0 && !before; k--) if (!rs[k].pass && ws[k] > 0) before = rs[k];
	let after: Run | undefined;
	for (let k = i; k < rs.length && !after; k++) if (!rs[k].pass && ws[k] > 0) after = rs[k];
	const nb = side < 0 ? (before ?? after) : (after ?? before);
	const stack = nb?.stack ?? base ?? [];
	return [...rs.slice(0, i), { text, stack }, ...rs.slice(i)];
}

/** The characters just before and just after an offset (null at the leaf's edge or beside an atom: `br` gives '\n'). */
export function charsAround(runs: Run[], offset: number): [string | null, string | null] {
	const ws = runWidths(runs);
	const st = startsOf(ws);
	let prev: string | null = null;
	let next: string | null = null;
	runs.forEach((r, i) => {
		if (!ws[i] || r.pass) return;
		const ch = (k: number) => (r.text !== undefined ? r.text[k] : isBr(r) ? '\n' : '\ufffc');
		if (st[i] < offset && offset <= st[i] + ws[i]) prev = ch(offset - st[i] - 1);
		if (st[i] <= offset && offset < st[i] + ws[i]) next = ch(offset - st[i]);
	});
	return [prev, next];
}

/**
 * Make [from, to) carry exactly `want`: marks it has that are not wanted come off (a style
 * property whole), wanted ones it lacks go on. Marks only part of the range has are left.
 */
export function setMarks(runs: Run[], from: number, to: number, want: Mark[]): Run[] {
	let rs = runs;
	for (const m of marksIn(rs, from, to)) {
		if (want.some(w => sameMark(w, m))) continue;
		rs = removeMark(rs, from, to, m.type === 'style' ? { style: m.prop } : m.type);
	}
	for (const w of want) {
		if (marksIn(rs, from, to).some(m => sameMark(m, w))) continue;
		rs = addMark(rs, from, to, w);
	}
	return rs;
}

/**
 * Make [from, to) a link with these attributes: links already in the range are taken off
 * there, and the new one goes above the marks the covered runs don't all share, so it is
 * one element (marks split around it rather than the link).
 */
export function addLink(runs: Run[], from: number, to: number, attrs: Array<[string, string]>): Run[] {
	const ref: MarkRef = { tag: 'a', attrs, opaque: true };
	return editRange(runs, from, to, (stack, ctx) => {
		const s = stack.filter(r => r.tag !== 'a');
		const shared = ctx.shared.filter(r => r.tag !== 'a');
		let k = 0;
		while (k < s.length && k < shared.length && sameIdentity(s[k], shared[k])) k++;
		return [...s.slice(0, k), ref, ...s.slice(k)];
	});
}

/** Take links off [from, to) (their text and its marks stay). */
export function removeLinks(runs: Run[], from: number, to: number): Run[] {
	return editRange(runs, from, to, stack => (stack.some(r => r.tag === 'a') ? stack.filter(r => r.tag !== 'a') : stack));
}
