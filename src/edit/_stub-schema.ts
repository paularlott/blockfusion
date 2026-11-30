/**
 * TEMPORARY stand-in for `schema.ts` (phase P1A, built in parallel), so `runs.ts` can be
 * written and tested before it lands. Same names and signatures as CORE-PLAN 2.1/2.3; only
 * the inline half of the role table is complete here. When `schema.ts` is merged, point the
 * import in `runs.ts` at it and delete this file.
 */

export type Role =
	| 'root'
	| 'flow'
	| 'leaf'
	| 'list'
	| 'table-part'
	| 'atom-block'
	| 'mark'
	| 'opaque'
	| 'inline-atom';

const LEAF_ONLY = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'caption', 'figcaption', 'dt', 'summary', 'address']);
const DUAL = new Set([
	'blockquote', 'li', 'td', 'th', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
	'details', 'figure', 'dd',
]);
const LIST = new Set(['ul', 'ol', 'dl']);
const TABLE_PART = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'col']);
const ATOM_BLOCK = new Set(['hr', 'iframe', 'video', 'audio', 'object', 'embed', 'picture']);
const MARK_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'sub', 'sup']);
const INLINE_ATOM = new Set(['br', 'wbr', 'img', 'svg', 'math', 'input', 'button', 'select', 'textarea', 'canvas']);

function isBlockTag(tag: string): boolean {
	return LEAF_ONLY.has(tag) || DUAL.has(tag) || LIST.has(tag) || tag === 'table' || ATOM_BLOCK.has(tag);
}

function hasBlockChild(el: Element): boolean {
	for (const c of Array.from(el.children)) if (isBlockTag(c.localName) || c.hasAttribute('data-bf-embed')) return true;
	return false;
}

export function roleOf(el: Element): Role {
	const tag = el.localName;
	if (el.hasAttribute('data-bf-content')) return 'root';
	if (LEAF_ONLY.has(tag)) return 'leaf';
	if (DUAL.has(tag)) return hasBlockChild(el) ? 'flow' : 'leaf';
	if (LIST.has(tag)) return 'list';
	if (TABLE_PART.has(tag)) return 'table-part';
	if (ATOM_BLOCK.has(tag) || el.hasAttribute('data-bf-embed')) return 'atom-block';
	if (INLINE_ATOM.has(tag)) return 'inline-atom';
	if (el.getAttribute('contenteditable') === 'false') return 'inline-atom';
	if (el.classList.contains('bf-dictation')) return 'inline-atom';
	const hasClassOrId = el.hasAttribute('class') || el.hasAttribute('id');
	if (MARK_TAGS.has(tag) && !hasClassOrId) return 'mark';
	if (tag === 'span' && Array.from(el.attributes).every(a => a.name === 'style')) return 'mark';
	// Opaque. An empty one with a class is an icon: an atom.
	if (el.hasAttribute('class') && el.childNodes.length === 0) return 'inline-atom';
	return 'opaque';
}

/** An inline atom or an atom-block: counted as one unit, never entered. */
export function isAtom(node: Node): boolean {
	if (node.nodeType !== 1) return false;
	const r = roleOf(node as Element);
	return r === 'inline-atom' || r === 'atom-block';
}
