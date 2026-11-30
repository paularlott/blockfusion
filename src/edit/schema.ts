/**
 * The editing schema: the one table of element roles (CORE-PLAN 2.3).
 *
 * Every question of the form "is this a block", "where does the caret live",
 * "can this be split" is answered here and nowhere else. A role depends on the
 * tag and, for dual-role tags (blockquote, li, td, div, ...), on content: one
 * with a block-role element child is a flow container, one without is a leaf.
 *
 * Nothing in this file changes the DOM. `validate` runs the normaliser's rules
 * in check-only mode (on a clone), so the two can never disagree.
 */
import { normaliseRules, type NormaliseCtx } from './normalise';

export type Role =
	| 'root' // the column ([data-bf-content]); a flow container
	| 'flow' // children are blocks
	| 'leaf' // holds inline content directly; carries the caret
	| 'list' // ul, ol, dl (and menu)
	| 'table-part' // table, thead, tbody, tfoot, tr, colgroup, col
	| 'atom-block' // one unit at block level, never entered
	| 'mark' // splittable, mergeable formatting (no class or id)
	| 'opaque' // inline element never split by removing a mark
	| 'inline-atom'; // counts 1 in offsets

/** The attribute that marks a column root. */
export const ROOT_ATTR = 'data-bf-content';
/** A typing line: an empty paragraph the editor made for the caret. */
export const TYPING_ATTR = 'data-bf-typing';
/** Lists the editor-only attributes of an element (taken off when saving). */
export const UI_ATTR = 'data-bf-ui';

const set = (s: string): ReadonlySet<string> => new Set(s.split(' '));

/** Always leaves: they hold inline content directly. */
export const LEAF_TAGS = set('p h1 h2 h3 h4 h5 h6 pre caption figcaption dt summary address');
/** Leaves that can't be split (Enter inserts a line break, blocks pasted in are flattened). */
export const UNSPLITTABLE_TAGS = set('caption figcaption summary dt');
/**
 * Dual-role: a flow container when they have a block-role element child, else a leaf.
 * The plan's list plus center, dialog, fieldset, form, hgroup and search (block
 * containers that turn up in author HTML).
 */
export const DUAL_TAGS = set(
	'blockquote li td th div section article aside header footer main nav details figure dd center dialog fieldset form hgroup search',
);
export const LIST_TAGS = set('ul ol dl menu');
export const TABLE_PART_TAGS = set('table thead tbody tfoot tr colgroup col');
/** Media: an atom-block at block level, an inline atom inside a leaf or inline element. */
export const MEDIA_TAGS = set('iframe video audio object embed picture canvas');
/** Never entered or edited: treated like media (atom at block level, inline atom otherwise). */
export const HIDDEN_TAGS = set('script style template noscript');
/** Always inline atoms. */
export const INLINE_ATOM_TAGS = set('br img svg math input button select textarea wbr meter progress');
/** Mark tags: a mark when the element has no class and no id (span: only a style attribute). */
export const MARK_TAGS = set('strong b em i u s strike del sub sup span');
/** Inline elements that are opaque by tag (any other unknown inline element is opaque too). */
export const OPAQUE_TAGS = set('a code kbd samp var abbr cite q mark small ins dfn time bdi bdo font data label ruby rt rp tt big');
/** Tags N5 canonicalises in edited blocks (when without class and id). */
export const LEGACY_TAGS = set('b i u strike font');

const tagOf = (el: Element): string => el.localName.toLowerCase();

/** The attributes listed in data-bf-ui (editor-only, not part of the content), plus data-bf-ui itself. */
export function uiAttrNames(el: Element): Set<string> {
	const names = new Set<string>();
	const list = el.getAttribute(UI_ATTR);
	if (list !== null) {
		names.add(UI_ATTR);
		for (const n of list.split(/\s+/)) if (n) names.add(n.toLowerCase());
	}
	return names;
}

/** The content attributes of an element: everything but the editor-only ones (data-bf-ui and what it lists). */
export function contentAttrs(el: Element): Attr[] {
	const ui = el.hasAttribute(UI_ATTR) ? uiAttrNames(el) : null;
	const out: Attr[] = [];
	for (const a of Array.from(el.attributes)) if (!ui || !ui.has(a.name)) out.push(a);
	return out;
}

/** An attribute that is present with a non-blank value (class="" and id="" count as absent). */
function hasValue(el: Element, name: string): boolean {
	const v = el.getAttribute(name);
	return v !== null && v.trim() !== '';
}

/** True when the element has a class or an id (a non-blank one). */
export function hasClassOrId(el: Element): boolean {
	return hasValue(el, 'class') || hasValue(el, 'id');
}

/** True for a column root. */
export function isRoot(el: Element): boolean {
	return el.hasAttribute(ROOT_ATTR);
}

/**
 * True when the element sits at block level: its parent is a root, a dual-role
 * container, a list or a table part (not a leaf-only block or an inline element).
 * A detached element counts as block level.
 */
function atBlockLevel(el: Element): boolean {
	const p = el.parentElement;
	if (!p) return true;
	if (isRoot(p)) return true;
	const t = tagOf(p);
	return DUAL_TAGS.has(t) || LIST_TAGS.has(t) || TABLE_PART_TAGS.has(t);
}

/** Tags that are blocks whatever their content or position. */
function isBlockTag(t: string): boolean {
	return LEAF_TAGS.has(t) || DUAL_TAGS.has(t) || LIST_TAGS.has(t) || TABLE_PART_TAGS.has(t) || t === 'hr';
}

const MEDIA_ONLY = set('img picture video audio iframe svg object embed canvas');

/** A figure holding only media (no text, no caption): one unit. */
function isMediaFigure(el: Element): boolean {
	let any = false;
	for (const n of Array.from(el.childNodes)) {
		if (n.nodeType === 3) {
			if (!isCollapsible((n as Text).data)) return false;
		} else if (n.nodeType === 1) {
			const c = n as Element;
			if (!MEDIA_ONLY.has(tagOf(c)) && !c.hasAttribute('data-bf-embed')) return false;
			any = true;
		}
	}
	return any;
}

/**
 * True when the element is block-role in its parent: leaf-only, dual-role,
 * list, table part or atom-block. Used for the dual-role test, so it never
 * needs the element's own flow/leaf role (no recursion). Agrees with
 * `roleOf`: true exactly when the role is root, flow, leaf, list, table-part
 * or atom-block (tested over the corpus).
 */
export function isBlockRole(el: Element): boolean {
	if (isRoot(el)) return true;
	if (el.hasAttribute('data-bf-embed')) return true;
	const t = tagOf(el);
	if (el.classList.contains('bf-dictation')) return false;
	if (isContentEditableFalse(el)) return isBlockTag(t) || ((MEDIA_TAGS.has(t) || HIDDEN_TAGS.has(t)) && atBlockLevel(el));
	if (isBlockTag(t)) return true;
	if (MEDIA_TAGS.has(t) || HIDDEN_TAGS.has(t)) return atBlockLevel(el);
	return false;
}

function isContentEditableFalse(el: Element): boolean {
	const ce = el.getAttribute('contenteditable');
	return ce !== null && ce.trim().toLowerCase() === 'false';
}

/** True when the element has at least one block-role element child. */
export function hasBlockChild(el: Element): boolean {
	for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (isBlockRole(c)) return true;
	return false;
}

/** An empty element: no child nodes other than empty text. */
function isEmptyElement(el: Element): boolean {
	return !el.firstElementChild && (el.textContent ?? '') === '';
}

/** True when the element is a mark by its attributes: no class or id; a span carries only style. */
function isMarkByAttrs(el: Element, t: string): boolean {
	if (hasClassOrId(el)) return false;
	if (t !== 'span') return true;
	for (const a of contentAttrs(el)) {
		if (a.name === 'style') continue;
		// class="" and id="" are cleaned by N6; they don't make a span opaque
		if ((a.name === 'class' || a.name === 'id') && a.value.trim() === '') continue;
		return false;
	}
	return true;
}

/** The role of an element (see the table in CORE-PLAN 2.3). */
export function roleOf(el: Element): Role {
	if (isRoot(el)) return 'root';
	if (el.hasAttribute('data-bf-embed')) return 'atom-block';
	if (el.classList.contains('bf-dictation')) return 'inline-atom';
	const t = tagOf(el);
	if (isContentEditableFalse(el)) {
		if (isBlockTag(t)) return 'atom-block';
		if ((MEDIA_TAGS.has(t) || HIDDEN_TAGS.has(t)) && atBlockLevel(el)) return 'atom-block';
		return 'inline-atom';
	}
	if (t === 'hr') return 'atom-block';
	if (MEDIA_TAGS.has(t) || HIDDEN_TAGS.has(t)) return atBlockLevel(el) ? 'atom-block' : 'inline-atom';
	if (LEAF_TAGS.has(t)) return 'leaf';
	if (LIST_TAGS.has(t)) return 'list';
	if (TABLE_PART_TAGS.has(t)) return 'table-part';
	if (t === 'figure' && isMediaFigure(el)) return 'atom-block';
	if (DUAL_TAGS.has(t)) return hasBlockChild(el) ? 'flow' : 'leaf';
	if (INLINE_ATOM_TAGS.has(t)) return 'inline-atom';
	if (MARK_TAGS.has(t) && isMarkByAttrs(el, t)) return 'mark';
	// An empty opaque element with a class is an icon (<i class="fa fa-star"></i>)
	if (hasValue(el, 'class') && isEmptyElement(el)) return 'inline-atom';
	return 'opaque';
}

/** Dual-role by tag (blockquote, li, td, div, ...): a flow container or a leaf depending on content. */
export function isDualRole(el: Element): boolean {
	return DUAL_TAGS.has(tagOf(el));
}

/** True for the inline roles: mark, opaque, inline-atom. */
export function isInlineRole(r: Role): boolean {
	return r === 'mark' || r === 'opaque' || r === 'inline-atom';
}

/** True for an inline element (mark, opaque or inline atom). */
export function isInline(el: Element): boolean {
	return isInlineRole(roleOf(el));
}

/** True for a leaf block. */
export function isLeaf(el: Element): boolean {
	return roleOf(el) === 'leaf';
}

/** True for a flow container or a root. */
export function isFlow(el: Element): boolean {
	const r = roleOf(el);
	return r === 'flow' || r === 'root';
}

/** True for an atom: an inline atom or an atom-block (counted as one unit, never entered). Text is never an atom. */
export function isAtom(node: Node): boolean {
	if (node.nodeType !== 1) return false;
	const r = roleOf(node as Element);
	return r === 'inline-atom' || r === 'atom-block';
}

/** The nearest atom that is the node or holds it, below `root` (null when none). */
export function atomAncestor(node: Node, root: Element): Element | null {
	let found: Element | null = null;
	for (let el = node.nodeType === 1 ? (node as Element) : node.parentElement; el && el !== root; el = el.parentElement) {
		if (isAtom(el)) found = el;
	}
	return found;
}

// ---- Text holders: leaves and bare inline content beside blocks -------------
//
// THE MIXED-HOLDER RULE (one rule for schema, position, runs, normalise, blocks)
//
// Inline content normally lives in a leaf. Author HTML also has bare inline
// content directly in a flow container next to block children:
// `<li>text<ul>…</ul></li>`, `<td>text<p>x</p></td>`, `<div>text<p>…</p></div>`,
// legacy `loose<p>a</p>` in the column root. Such a container is a *mixed
// holder*: the text holder of its bare inline children.
//
// - Bare inline children (`isBareInline`): inline elements (any inline role),
//   and text that is not collapsible whitespace. Collapsible whitespace counts
//   only between two such children (`a <b>b</b>`); elsewhere it is source
//   formatting between blocks. Comments never count.
// - `leafBlockOf(node)` gives the holder (the root included) for a node in or
//   under a bare inline child; null for whitespace between blocks.
// - Positions (position.ts) use the holder's path with no `gap`. Offsets count
//   its bare inline children only, in document order, across every run of them
//   in the container (block children and whitespace between blocks count 0).
// - Runs (runs.ts): `toRuns(holder)` reads the same children; block children
//   and whitespace between blocks are zero-width pass-through runs that no
//   operation changes, so `runsLength` equals the position total.
// - Normalise: N1 wraps each touched run in a `<p>` in the root and in a flow
//   `blockquote` (those are never mixed hosts for N3-N7). In every other
//   container (li, td, th, div, dd, ...) the bare content stays (valid,
//   common): N4-N7 apply to its inline children when touched; N3 never does.
// - Blocks (blocks.ts): li/td/div... holders are text blocks (retag wraps the
//   bare content; lists/quotes move it). A transform touching the bare content
//   of the root or a blockquote first wraps its runs in `<p>` (N1's shape) and
//   works on those paragraphs.

/** A child node that is significant beside blocks: an inline element, or text that is not collapsible whitespace. */
function significantInline(n: Node | null): boolean {
	if (!n) return false;
	if (n.nodeType === 3) return !isCollapsible((n as Text).data);
	return n.nodeType === 1 && !isBlockRole(n as Element);
}

/**
 * True when a child node of a flow container (or the root) is part of its
 * bare inline content (see the mixed-holder rule above).
 */
export function isBareInline(n: Node): boolean {
	if (n.nodeType === 1) return !isBlockRole(n as Element);
	if (n.nodeType !== 3 || !(n as Text).length) return false;
	if (!isCollapsible((n as Text).data)) return true;
	return significantInline(n.previousSibling) && significantInline(n.nextSibling);
}

/** True when the container has at least one bare inline child. */
export function hasBareInline(el: Element): boolean {
	for (let n = el.firstChild; n; n = n.nextSibling) if (isBareInline(n)) return true;
	return false;
}

/** True for the root itself (by identity, or by its attribute). */
const isRootOf = (el: Element, root?: Element): boolean => el === root || isRoot(el);

/**
 * True when the element holds inline content directly and carries a caret:
 * a leaf, or a flow container or root with bare inline content (a mixed holder).
 */
export function isTextHolder(el: Element, root?: Element): boolean {
	if (isRootOf(el, root)) return hasBareInline(el);
	const r = roleOf(el);
	return r === 'leaf' || (r === 'flow' && hasBareInline(el));
}

/** True for a mixed holder: a flow container or the root holding bare inline content beside its blocks. */
export function isMixedHolder(el: Element, root?: Element): boolean {
	return (isRootOf(el, root) || roleOf(el) === 'flow') && hasBareInline(el);
}

/** The containers N1 wraps bare inline runs in (root, flow blockquote): never mixed hosts for the leaf rules. */
export function isN1Container(el: Element, root?: Element): boolean {
	return isRootOf(el, root) || (tagOf(el) === 'blockquote' && roleOf(el) === 'flow');
}

/**
 * The text holder of a node, below or at `root` (see the mixed-holder rule).
 *
 * - Inline content (text, marks, opaque elements, inline atoms) gives its leaf.
 * - A leaf gives itself.
 * - A bare inline child of a flow container or the root (or anything inside
 *   one) gives that container.
 * - Whitespace between blocks, a flow container, a list, a table part,
 *   anything inside an atom-block, and the root itself give null.
 */
export function leafBlockOf(node: Node, root: Element): Element | null {
	if (!root.contains(node) || node === root) return null;
	if (node.nodeType === 1) {
		const r = roleOf(node as Element);
		if (r === 'leaf') return node as Element;
		if (!isInlineRole(r)) return null;
	}
	let child: Node = node;
	for (let el = node.parentElement; el; child = el, el = el.parentElement) {
		const r = isRootOf(el, root) ? 'root' : roleOf(el);
		if (r === 'leaf') return el;
		if (r === 'root' || r === 'flow') return isBareInline(child) ? el : null;
		if (!isInlineRole(r)) return null; // list, table-part, atom-block
	}
	return null;
}

/** The nearest flow container or root that holds the element (skipping lists and table parts); null for the root itself or outside it. */
export function flowParentOf(el: Element, root: Element): Element | null {
	if (el === root || !root.contains(el)) return null;
	for (let p = el.parentElement; p; p = p.parentElement) {
		if (p === root) return root;
		if (roleOf(p) === 'flow') return p;
	}
	return null;
}

// ---- Whitespace and content -------------------------------------------------

const COLLAPSIBLE = /^[ \t\n\r\f]*$/;

/** True when text is only collapsible whitespace (a no-break space is not). */
export function isCollapsible(text: string): boolean {
	return COLLAPSIBLE.test(text);
}

const PRE_STYLE = /white-space\s*:\s*(pre|pre-wrap|pre-line|break-spaces)\b/i;

/** True when whitespace is kept as written at this node: inside a pre, or an element whose style says so. */
export function keepsWhitespace(node: Node, root?: Element): boolean {
	for (let el = node.nodeType === 1 ? (node as Element) : node.parentElement; el; el = el.parentElement) {
		const t = tagOf(el);
		if (t === 'pre' || t === 'textarea' || t === 'listing' || t === 'xmp') return true;
		if (PRE_STYLE.test(el.getAttribute('style') ?? '')) return true;
		if (el === root) break;
	}
	return false;
}

/** An empty opaque element kept by N4 (with a class or id): an icon or an anchor target. */
export function isKeptEmpty(el: Element): boolean {
	const r = roleOf(el);
	return (r === 'opaque' || r === 'inline-atom') && hasClassOrId(el) && isEmptyElement(el);
}

/**
 * True when the element holds content: text (beyond collapsible whitespace,
 * unless whitespace is kept), an inline atom other than `<br>`, or an
 * atom-block. With `anchors`, an empty opaque element with an id or class
 * counts too. With `breaks`, a `<br>` counts. Atoms are not entered.
 */
export function hasContent(el: Element, opts: { anchors?: boolean; breaks?: boolean; keepWs?: boolean } = {}): boolean {
	const keepWs = opts.keepWs ?? keepsWhitespace(el);
	const walk = (parent: Node): boolean => {
		for (let n = parent.firstChild; n; n = n.nextSibling) {
			if (n.nodeType === 3) {
				const d = (n as Text).data;
				if (keepWs ? d.length > 0 : !isCollapsible(d)) return true;
			} else if (n.nodeType === 1) {
				const c = n as Element;
				const r = roleOf(c);
				if (r === 'inline-atom' || r === 'atom-block') {
					if (tagOf(c) !== 'br' || opts.breaks) return true;
					continue;
				}
				if (opts.anchors && r === 'opaque' && hasClassOrId(c) && isEmptyElement(c)) return true;
				if (walk(c)) return true;
			}
		}
		return false;
	};
	return walk(el);
}

// ---- Styles and mark identity -----------------------------------------------

/** Split a style attribute into [property, value] pairs (properties lower-cased, values trimmed). */
export function parseStyle(style: string | null | undefined): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	if (!style) return out;
	let depth = 0;
	let quote = '';
	let start = 0;
	const push = (decl: string): void => {
		const i = decl.indexOf(':');
		if (i < 0) return;
		const prop = decl.slice(0, i).trim().toLowerCase();
		const value = decl.slice(i + 1).trim();
		if (prop) out.push([prop, value]);
	};
	for (let i = 0; i < style.length; i++) {
		const ch = style[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '(') depth++;
		else if (ch === ')') depth = Math.max(0, depth - 1);
		else if (ch === ';' && depth === 0) {
			push(style.slice(start, i));
			start = i + 1;
		}
	}
	push(style.slice(start));
	return out;
}

/** Write [property, value] pairs back as a style attribute value (`a: b; c: d;`). */
export function formatStyle(decls: Array<[string, string]>): string {
	return decls.map(([p, v]) => `${p}: ${v};`).join(' ');
}

/**
 * The identity of a mark for merging: tag plus every content attribute, with
 * style compared by its sorted property/value pairs.
 */
export function markKey(el: Element): string {
	const attrs: string[] = [];
	for (const a of contentAttrs(el)) {
		if (a.name === 'style') {
			const decls = parseStyle(a.value)
				.map(([p, v]) => `${p}:${v.replace(/\s+/g, ' ')}`)
				.sort();
			if (decls.length) attrs.push(`style=${decls.join(';')}`);
		} else if ((a.name === 'class' || a.name === 'id') && a.value.trim() === '') {
			continue;
		} else attrs.push(`${a.name}=${a.value}`);
	}
	attrs.sort();
	return `${tagOf(el)}|${attrs.join('|')}`;
}

/** True when two elements are marks with the same identity. */
export function sameMark(a: Element, b: Element): boolean {
	return roleOf(a) === 'mark' && roleOf(b) === 'mark' && markKey(a) === markKey(b);
}

// ---- Validation ---------------------------------------------------------------

export type ViolationRule = 'N1' | 'N2' | 'N3' | 'N4' | 'N5' | 'N6' | 'N7' | 'N8' | 'N9' | 'N10' | 'ui-marker' | 'zero-width';

export interface Violation {
	rule: ViolationRule;
	message: string;
	/** The offending node in the validated tree, or null when the rule reported a node it had made itself. */
	node: Node | null;
	/** A short HTML snippet of the offending node (as it was when found). */
	html: string;
}

export interface ValidateOptions {
	/**
	 * The touched nodes (as given to `normalise`). Omitted: the whole root counts
	 * as touched, so every rule applies everywhere.
	 */
	touched?: readonly Node[];
	/** The transaction context, as it would be given to `normalise` (its nodes are in the validated tree). */
	ctx?: Omit<NormaliseCtx, 'root'>;
	/** Check as saved output: any data-bf-* attribute or bf- class is a violation. */
	serialised?: boolean;
}

const ZERO_WIDTH = /[​﻿]/;

/** A short snippet of a node's HTML for a violation message. */
export function snippet(node: Node): string {
	const s = node.nodeType === 1 ? (node as Element).outerHTML : JSON.stringify((node as CharacterData).data ?? '');
	return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

/**
 * Check a column against the schema. Runs the normaliser's rules in
 * check-only mode on a clone (so the DOM is never changed), and adds:
 * zero-width characters (U+200B, U+FEFF) in the touched content, and, with
 * `serialised`, any data-bf-* attribute or bf- class.
 *
 * `validate(root, { touched })` is empty exactly when
 * `normalise(touched, { root })` would change nothing.
 */
export function validate(root: Element, opts: ValidateOptions = {}): Violation[] {
	const out = normaliseRules(root, opts.touched ?? [root], opts.ctx ?? {});
	const scope = opts.touched ?? [root];
	const seen = new Set<Node>();
	for (const t of scope) {
		if (!root.contains(t)) continue;
		const host = t.nodeType === 1 ? t : t.parentNode;
		if (!host) continue;
		const walker = (host.ownerDocument ?? document).createTreeWalker(host, 4 /* SHOW_TEXT */);
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (seen.has(n)) continue;
			seen.add(n);
			if (ZERO_WIDTH.test((n as Text).data)) out.push({ rule: 'zero-width', message: 'Zero-width character in edited content', node: n, html: snippet(n) });
		}
	}
	if (opts.serialised) {
		for (const el of Array.from(root.querySelectorAll('*'))) {
			const bad = Array.from(el.attributes).find((a) => a.name.startsWith('data-bf-'));
			const cls = Array.from(el.classList).find((c) => c.startsWith('bf-'));
			if (bad || cls) {
				out.push({ rule: 'ui-marker', message: `Editor marker in saved HTML: ${bad ? bad.name : `class ${cls}`}`, node: el, html: snippet(el) });
			}
		}
	}
	return out;
}
