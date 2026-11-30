/**
 * Invariants of an edit, checked on HTML strings and DOM roots: no editor
 * artefacts in saved HTML, locality (blocks an edit didn't touch are byte
 * identical), no style the edit invented, toolbar state against the marks at
 * the selection, and the schema check (validate, see validate.ts).
 *
 * Plain DOM, no editor imports: used by vitest (Level A tables) and, bundled
 * into the page by e2e/matrix/inpage.ts, by the browser matrix and the
 * regression specs (window.bfTest). The checks that need an editor (undo and
 * redo exactness, getHTML/setHTML round trip) are in e2e/matrix/oracles.ts and
 * use these to compare.
 */
import { validate } from './validate';

export interface Violation {
	/** The oracle (plan section 4.2): 'artefacts', 'locality', 'styles', 'validate', 'pressed', 'roundtrip', 'undo', 'redo', 'errors', 'clipboard'. */
	oracle: string;
	message: string;
	/** Top-level block index, where it applies. */
	block?: number;
}

function parse(doc: Document, html: string): Element {
	const t = doc.createElement('template');
	t.innerHTML = html;
	const holder = doc.createElement('div');
	holder.appendChild(t.content);
	return holder;
}

/** A node as it serialises (text escaped as innerHTML escapes it). */
function serialise(doc: Document, n: Node): string {
	if (n.nodeType === 1) return (n as Element).outerHTML;
	const holder = doc.createElement('div');
	holder.appendChild(n.cloneNode(true));
	return holder.innerHTML;
}

/**
 * The top-level blocks of a column's HTML, each as it serialises: elements,
 * and text that isn't only white space (legacy bare text). White space
 * between blocks is not a block.
 */
export function topBlocks(html: string, doc: Document): string[] {
	const root = parse(doc, html);
	return Array.from(root.childNodes)
		.filter((n) => n.nodeType === 1 || (n.nodeType === 3 && !!n.textContent?.trim()))
		.map((n) => serialise(doc, n));
}

/** The range of top-level blocks that changed: [from, toBefore) in before, [from, toAfter) in after. */
export function changedBlocks(before: string[], after: string[]): { from: number; toBefore: number; toAfter: number } | null {
	let p = 0;
	while (p < before.length && p < after.length && before[p] === after[p]) p++;
	if (p === before.length && p === after.length) return null;
	let s = 0;
	while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
	return { from: p, toBefore: before.length - s, toAfter: after.length - s };
}

/**
 * Oracle 4, locality: blocks of `before` outside `touched` (inclusive indexes
 * of the top-level blocks the edit may change) come through byte-identical.
 * An edit may add or remove blocks inside the touched range.
 */
export function checkLocality(before: string, after: string, touched: { from: number; to: number }, doc: Document): Violation[] {
	const b = topBlocks(before, doc);
	const a = topBlocks(after, doc);
	const ch = changedBlocks(b, a);
	if (!ch) return [];
	const out: Violation[] = [];
	for (let i = ch.from; i < ch.toBefore; i++) {
		if (i < touched.from || i > touched.to) out.push({ oracle: 'locality', block: i, message: `block ${i} was not touched but changed: ${b[i]}` });
	}
	// Removed or added blocks before or after the touched range also count
	if (ch.toBefore === ch.from && (ch.from < touched.from || ch.from > touched.to + 1)) out.push({ oracle: 'locality', block: ch.from, message: `blocks inserted at ${ch.from}, outside the touched range` });
	return out;
}

const ZERO_WIDTH = /[​‌‍⁠﻿]/;
const LEGACY_INLINE = 'b:not([class]):not([id]), i:not([class]):not([id]), u:not([class]):not([id]), strike, font';
const MARK_LIKE = 'strong, em, b, i, u, s, strike, del, sub, sup, span, a, code, mark, small';

export interface ArtefactOptions {
	/**
	 * Indexes of the top-level blocks the edit touched: <b>, <i>, <u>,
	 * <strike> and <font> are only wrong there (owner decision 1: untouched
	 * author markup stays as it was). Left out: no block is checked for them.
	 */
	touched?: { from: number; to: number } | null;
}

/**
 * Oracle 3: no editor artefacts in saved HTML. data-bf-* attributes and bf-
 * classes, contenteditable, empty style or class attributes, zero-width
 * characters, empty inline elements without a class (an icon <i class> is
 * content), and legacy formatting tags in touched blocks.
 */
export function checkArtefacts(html: string, doc: Document, opts: ArtefactOptions = {}): Violation[] {
	const out: Violation[] = [];
	const root = parse(doc, html);
	const add = (message: string, block?: number) => out.push({ oracle: 'artefacts', message, block });
	const blocks = Array.from(root.childNodes).filter((n) => n.nodeType === 1 || (n.nodeType === 3 && !!n.textContent?.trim()));
	blocks.forEach((b, i) => {
		const els = b.nodeType === 1 ? [b as Element, ...Array.from((b as Element).querySelectorAll('*'))] : [];
		for (const el of els) {
			for (const a of Array.from(el.attributes)) {
				if (a.name.startsWith('data-bf')) add(`${a.name} on <${el.localName}>`, i);
				if (a.name === 'contenteditable') add(`contenteditable on <${el.localName}>`, i);
				if ((a.name === 'style' || a.name === 'class') && !a.value.trim()) add(`empty ${a.name}="" on <${el.localName}>`, i);
			}
			for (const c of Array.from(el.classList)) if (c.startsWith('bf-')) add(`class ${c} on <${el.localName}>`, i);
			if (el.matches(MARK_LIKE) && !el.hasAttribute('class') && !el.hasAttribute('id') && !(el.textContent ?? '').length && !el.querySelector('img, br, svg, input, iframe, video, audio')) add(`empty <${el.localName}>`, i);
		}
		if (ZERO_WIDTH.test(b.textContent ?? '')) add('zero-width character', i);
		const t = opts.touched;
		if (t && i >= t.from && i <= t.to && b.nodeType === 1) {
			const el = b as Element;
			for (const x of [el, ...Array.from(el.querySelectorAll('*'))]) if (x.matches(LEGACY_INLINE)) add(`<${x.localName}> in a touched block`, i);
		}
	});
	return out;
}

/** Every "property: value" declared in style attributes of some HTML. */
export function declaredStyles(html: string, doc: Document): Set<string> {
	const out = new Set<string>();
	// As written (not el.style, which expands shorthands differently in each engine)
	for (const el of Array.from(parse(doc, html).querySelectorAll('[style]'))) {
		for (const decl of el.getAttribute('style')!.split(';')) {
			const i = decl.indexOf(':');
			if (i > 0) out.add(`${decl.slice(0, i).trim().toLowerCase()}: ${decl.slice(i + 1).trim()}`);
		}
	}
	return out;
}

/**
 * Oracle 3 (styles): a style in `after` that wasn't in `before` and whose
 * property the command didn't set (`allowed`: property names, or
 * "property: value" pairs) was invented by the edit, like the computed-style
 * spans browsers make when joining blocks.
 */
export function checkNewStyles(before: string, after: string, doc: Document, allowed: string[] = []): Violation[] {
	const had = declaredStyles(before, doc);
	const out: Violation[] = [];
	for (const s of declaredStyles(after, doc)) {
		const prop = s.slice(0, s.indexOf(':'));
		if (had.has(s) || allowed.includes(prop) || allowed.includes(s)) continue;
		out.push({ oracle: 'styles', message: `style not in the fixture or set by the command: ${s}` });
	}
	return out;
}

export type MarkName = 'bold' | 'italic' | 'underline' | 'strike' | 'subscript' | 'superscript';
export const MARK_NAMES: MarkName[] = ['bold', 'italic', 'underline', 'strike', 'subscript', 'superscript'];

/**
 * The marks on a point in a column (by elements and their inline styles, up
 * to the column root): what the toolbar should show pressed, before stored
 * marks are taken into account.
 */
export function marksAt(node: Node, root: Element): Set<MarkName> {
	const out = new Set<MarkName>();
	for (let el = node.nodeType === 1 ? (node as Element) : node.parentElement; el && el !== root; el = el.parentElement) {
		const tag = el.localName;
		const style = (el as HTMLElement).style;
		if (tag === 'strong' || tag === 'b' || /^(bold|[6-9]00)$/.test(style?.fontWeight ?? '')) out.add('bold');
		if (tag === 'em' || (tag === 'i' && !el.hasAttribute('class')) || style?.fontStyle === 'italic') out.add('italic');
		const deco = `${style?.textDecorationLine ?? ''} ${style?.textDecoration ?? ''}`;
		if (tag === 'u' || /underline/.test(deco)) out.add('underline');
		if (tag === 's' || tag === 'strike' || tag === 'del' || /line-through/.test(deco)) out.add('strike');
		if (tag === 'sub') out.add('subscript');
		if (tag === 'sup') out.add('superscript');
	}
	return out;
}

/**
 * Oracle 8 (marks part): the toolbar's pressed state against the marks
 * expected at the selection. `pressed` maps a toolbar id to aria-pressed.
 */
export function checkPressed(pressed: Partial<Record<MarkName, boolean>>, expected: Iterable<MarkName>): Violation[] {
	const want = new Set(expected);
	const out: Violation[] = [];
	for (const m of MARK_NAMES) {
		if (!(m in pressed)) continue;
		if (!!pressed[m] !== want.has(m)) out.push({ oracle: 'pressed', message: `${m} button is ${pressed[m] ? 'pressed' : 'not pressed'}, expected ${want.has(m) ? 'pressed' : 'not pressed'}` });
	}
	return out;
}

/**
 * Oracle 2: the schema check (src/edit/schema.ts) on a column root, limited to
 * the touched nodes (the blocks an operation changed: owner decision 1 leaves
 * untouched author content as it is). Without `touched` the whole column.
 */
export function checkValidate(root: Element, touched?: readonly Node[]): Violation[] {
	// The selection's ends: a leaf or cell holding the caret keeps its placeholder (N3)
	const ds = root.ownerDocument.getSelection();
	const points = ds?.anchorNode && ds.focusNode && root.contains(ds.anchorNode) ? [{ node: ds.anchorNode, offset: ds.anchorOffset }, { node: ds.focusNode, offset: ds.focusOffset }] : [];
	return validate(root, { ...(touched ? { touched } : {}), ctx: { points } }).map((v) => ({ oracle: 'validate', message: `${v.rule} ${v.message}: ${v.html}` }));
}

/**
 * The column HTML compared exactly, with a readable message: the first place
 * the strings differ.
 */
export function checkExact(oracle: string, got: string, want: string): Violation[] {
	if (got === want) return [];
	let i = 0;
	while (i < got.length && got[i] === want[i]) i++;
	return [{ oracle, message: `differs at ${i}: got …${JSON.stringify(got.slice(Math.max(0, i - 20), i + 40))}, want …${JSON.stringify(want.slice(Math.max(0, i - 20), i + 40))}` }];
}
