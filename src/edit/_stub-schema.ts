/**
 * TEMPORARY stand-in for `./schema` (phase P1A), so `position.ts` can be
 * built and tested before the real schema lands. It follows the role table
 * in CORE-PLAN 2.3 and the signatures in 2.1. The integrator switches the
 * import in `position.ts` to './schema' and deletes this file.
 */

export type Role = 'root' | 'flow' | 'leaf' | 'list' | 'table-part' | 'atom-block' | 'mark' | 'opaque' | 'inline-atom';

const LEAF_ONLY = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'CAPTION', 'FIGCAPTION', 'DT', 'SUMMARY', 'ADDRESS']);
const DUAL = new Set(['BLOCKQUOTE', 'LI', 'TD', 'TH', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'DETAILS', 'FIGURE', 'DD']);
const LIST = new Set(['UL', 'OL', 'DL']);
const TABLE_PART = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'COLGROUP', 'COL']);
const ATOM_BLOCK = new Set(['HR', 'IFRAME', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'PICTURE']);
const MEDIA = new Set(['IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'IFRAME', 'SVG', 'OBJECT', 'EMBED']);
const INLINE_ATOM = new Set(['BR', 'IMG', 'SVG', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);
const MARK = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'DEL', 'SUB', 'SUP']);
/** Tags that make a contenteditable=false element a block-level atom. */
const BLOCKISH = new Set([...LEAF_ONLY, ...DUAL, ...LIST, 'TABLE']);

const tag = (el: Element) => el.tagName.toUpperCase();

/** Media-only figure: element children are all media, no text. */
function mediaFigure(el: Element): boolean {
	if (!el.children.length) return false;
	for (const c of Array.from(el.childNodes)) {
		if (c.nodeType === 3 && /\S/.test(c.textContent ?? '')) return false;
		if (c.nodeType === 1 && !MEDIA.has(tag(c as Element))) return false;
	}
	return true;
}

/** A block-role element, for the dual-role test (2.3: leaf-only, dual, list, table, atom-block). */
function blockRoleTag(el: Element): boolean {
	const t = tag(el);
	if (LEAF_ONLY.has(t) || DUAL.has(t) || LIST.has(t) || t === 'TABLE') return true;
	return isAtomBlock(el);
}

function isAtomBlock(el: Element): boolean {
	const t = tag(el);
	if (ATOM_BLOCK.has(t) || el.hasAttribute('data-bf-embed')) return true;
	if (t === 'FIGURE' && mediaFigure(el)) return true;
	return el.getAttribute('contenteditable') === 'false' && BLOCKISH.has(t);
}

export function roleOf(el: Element): Role {
	if (el.hasAttribute('data-bf-content')) return 'root';
	const t = tag(el);
	if (isAtomBlock(el)) return 'atom-block';
	if (INLINE_ATOM.has(t) || el.getAttribute('contenteditable') === 'false' || el.classList.contains('bf-dictation')) return 'inline-atom';
	if (LIST.has(t)) return 'list';
	if (TABLE_PART.has(t)) return 'table-part';
	if (LEAF_ONLY.has(t)) return 'leaf';
	if (DUAL.has(t)) return Array.from(el.children).some(blockRoleTag) ? 'flow' : 'leaf';
	const plain = !el.hasAttribute('class') && !el.hasAttribute('id');
	if (MARK.has(t) && plain) return 'mark';
	if (t === 'SPAN' && Array.from(el.attributes).every((a) => a.name === 'style')) return 'mark';
	// Opaque; an empty one with a class is an icon (inline atom)
	if (el.hasAttribute('class') && !el.childNodes.length) return 'inline-atom';
	return 'opaque';
}

/** Counted as one unit in offsets (inline atom), or selected as a node (atom-block). */
export function isAtom(node: Node): boolean {
	if (node.nodeType !== 1) return false;
	const r = roleOf(node as Element);
	return r === 'inline-atom' || r === 'atom-block';
}

/** The nearest leaf block holding a node (itself included), inside root. */
export function leafBlockOf(node: Node, root: Element): Element | null {
	for (let n: Node | null = node; n && n !== root; n = n.parentNode) {
		if (n.nodeType === 1 && roleOf(n as Element) === 'leaf') return n as Element;
	}
	return null;
}

/** The nearest flow container above an element (the root counts). */
export function flowParentOf(el: Element, root: Element): Element | null {
	for (let n = el.parentElement; n; n = n.parentElement) {
		if (n === root || roleOf(n) === 'flow' || roleOf(n) === 'root') return n;
	}
	return null;
}
