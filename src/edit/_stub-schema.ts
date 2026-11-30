/**
 * TEMPORARY stand-in for `schema.ts` (plan 2.3), which is being written in
 * parallel (P1A). Same names and signatures as the plan; only what
 * `blocks.ts` needs, kept deliberately small. When `schema.ts` lands,
 * `blocks.ts` imports from it instead and this file is deleted.
 *
 * `isTextBlock` is not in the plan's list: it is the "leaf-like" test that
 * also counts a list item (or other dual-role element) with leading bare
 * inline content and a nested block (`<li>text<ul>…</ul></li>`, valid and
 * common, see N1) as holding text. See the open question in the P1D report.
 */

export type Role = 'root' | 'flow' | 'leaf' | 'list' | 'table-part' | 'atom-block' | 'mark' | 'opaque' | 'inline-atom';

const LEAF_ONLY = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'CAPTION', 'FIGCAPTION', 'DT', 'SUMMARY', 'ADDRESS']);
const DUAL = new Set(['BLOCKQUOTE', 'LI', 'TD', 'TH', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'DETAILS', 'FIGURE', 'DD']);
const LIST = new Set(['UL', 'OL', 'DL']);
const TABLE_PART = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'COLGROUP', 'COL']);
const MARK = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'DEL', 'SUB', 'SUP']);
const INLINE_ATOM = new Set(['BR', 'IMG', 'SVG', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);
const MEDIA = new Set(['IFRAME', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'PICTURE']);

const significantText = (n: Node) => n.nodeType === 3 && !!n.textContent?.trim();

function isAtomBlock(el: Element): boolean {
	const tag = el.tagName;
	if (tag === 'HR' || el.hasAttribute('data-bf-embed')) return true;
	if (el.getAttribute('contenteditable') === 'false' && (DUAL.has(tag) || LEAF_ONLY.has(tag))) return true;
	if (tag === 'FIGURE') {
		const kids = Array.from(el.children);
		return kids.length > 0 && kids.every((k) => MEDIA.has(k.tagName) || k.tagName === 'IMG') && !Array.from(el.childNodes).some(significantText);
	}
	if (MEDIA.has(tag)) {
		const parent = el.parentElement;
		if (!parent || LEAF_ONLY.has(parent.tagName)) return false;
		// Block level: no text or inline element beside it
		return !Array.from(parent.childNodes).some((n) => n !== el && (significantText(n) || (n.nodeType === 1 && !isBlockRole(n as Element))));
	}
	return false;
}

/** Block-role tags, for the dual-role test (plan 2.3). */
export function isBlockRole(el: Element): boolean {
	const tag = el.tagName;
	return LEAF_ONLY.has(tag) || DUAL.has(tag) || LIST.has(tag) || tag === 'TABLE' || isAtomBlock(el);
}

export function roleOf(el: Element): Role {
	if (el.hasAttribute('data-bf-content')) return 'root';
	const tag = el.tagName;
	if (isAtomBlock(el)) return 'atom-block';
	if (LEAF_ONLY.has(tag)) return 'leaf';
	if (DUAL.has(tag)) return Array.from(el.children).some(isBlockRole) ? 'flow' : 'leaf';
	if (LIST.has(tag)) return 'list';
	if (TABLE_PART.has(tag)) return 'table-part';
	if (MARK.has(tag)) return el.attributes.length ? 'opaque' : 'mark';
	if (tag === 'SPAN' && el.attributes.length === 1 && el.hasAttribute('style')) return 'mark';
	if (INLINE_ATOM.has(tag) || el.classList.contains('bf-dictation') || el.getAttribute('contenteditable') === 'false') return 'inline-atom';
	if (!el.childNodes.length && el.hasAttribute('class')) return 'inline-atom';
	return 'opaque';
}

/** Dual-role element (`li`, `td`, `blockquote`, `div`…), whatever its content. */
export function isDualRole(el: Element): boolean {
	return DUAL.has(el.tagName);
}

/**
 * Holds inline content directly: a leaf, or a dual-role element with
 * non-whitespace bare inline content beside its blocks (a mixed list item).
 */
export function isTextBlock(el: Element): boolean {
	const role = roleOf(el);
	if (role === 'leaf') return true;
	if (role !== 'flow' || !DUAL.has(el.tagName)) return false;
	return Array.from(el.childNodes).some((n) => significantText(n) || (n.nodeType === 1 && !isBlockRole(n as Element)));
}

export function leafBlockOf(node: Node, root: Element): Element | null {
	let el: Element | null = node.nodeType === 1 ? (node as Element) : node.parentElement;
	while (el && el !== root && root.contains(el)) {
		if (isTextBlock(el)) return el;
		el = el.parentElement;
	}
	return null;
}

export function flowParentOf(el: Element, root: Element): Element {
	let p = el.parentElement;
	while (p && p !== root) {
		if (roleOf(p) === 'flow') return p;
		p = p.parentElement;
	}
	return root;
}

export function isAtom(node: Node): boolean {
	if (node.nodeType !== 1) return false;
	const role = roleOf(node as Element);
	return role === 'atom-block' || role === 'inline-atom';
}
