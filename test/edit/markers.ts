/**
 * Selection markers in HTML, for table-driven editing tests (vitest rows in
 * test/edit/*.table.ts and the browser matrix in e2e/matrix).
 *
 *   <p>alp|ha</p>                 a caret
 *   <p>[alpha] beta</p>           anchor at [, focus at ] (forwards)
 *   <p>]alpha[ beta</p>           the same text selected backwards
 *   <p>a</p>|<table>…</table>     a point between blocks (a gap)
 *   <p>bold|</p> {+bold -italic}  stored marks after the caret
 *
 * `\|`, `\[` and `\]` are the literal characters. Markers are only read in
 * text, never inside tags, so attribute values are safe.
 *
 * Positions are DOM points relative to a root: a path of child-node indexes
 * to a node, plus an offset (characters in a text node, a child index in an
 * element). A path computed on the parsed fixture resolves to the same node
 * in another parse of the same clean HTML (the canvas column), which is how
 * the browser matrix sets a selection. Nothing here depends on the editor:
 * plain DOM, so it runs in jsdom and, bundled, in the page.
 */

export interface DomPath {
	path: number[];
	offset: number;
}

export interface StoredMarksSpec {
	add: string[];
	remove: string[];
}

export interface Marked {
	/** The HTML without markers. */
	html: string;
	anchor: DomPath | null;
	focus: DomPath | null;
	marks: StoredMarksSpec | null;
}

const CARET = '';
const ANCHOR = '';
const FOCUS = '';
const SENTINEL = /[-]/;

/** Split `… {+bold -italic}` off the end of a marked string. */
export function splitStoredMarks(marked: string): { html: string; marks: StoredMarksSpec | null } {
	const m = /\s*\{((?:\s*[+-][\w:.()-]+)*)\s*\}\s*$/.exec(marked);
	if (!m) return { html: marked, marks: null };
	const add: string[] = [];
	const remove: string[] = [];
	for (const t of m[1].trim().split(/\s+/).filter(Boolean)) (t[0] === '+' ? add : remove).push(t.slice(1));
	return { html: marked.slice(0, m.index), marks: { add, remove } };
}

/** The stored marks as written in an expected string ('' for none). */
export function formatStoredMarks(marks: StoredMarksSpec | null): string {
	if (!marks || (!marks.add.length && !marks.remove.length)) return '';
	return ` {${[...marks.add.map((m) => '+' + m), ...marks.remove.map((m) => '-' + m)].join(' ')}}`;
}

/** Replace the markers in the text parts of some HTML (not inside tags) with sentinels. */
function toSentinels(html: string): string {
	let out = '';
	let inTag = false;
	for (let i = 0; i < html.length; i++) {
		const c = html[i];
		if (inTag) {
			out += c;
			if (c === '>') inTag = false;
			continue;
		}
		if (c === '<') {
			inTag = true;
			out += c;
		} else if (c === '\\' && /[|[\]]/.test(html[i + 1] ?? '')) {
			out += html[++i];
		} else if (c === '|') out += CARET;
		else if (c === '[') out += ANCHOR;
		else if (c === ']') out += FOCUS;
		else out += c;
	}
	return out;
}

export function pathOf(root: Node, node: Node): number[] {
	const path: number[] = [];
	for (let n: Node | null = node; n && n !== root; n = n.parentNode) {
		if (!n.parentNode) throw new Error('pathOf: node is not inside root');
		path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
	}
	return path;
}

export function nodeAt(root: Node, path: number[]): Node | null {
	let n: Node | null = root;
	for (const i of path) n = n?.childNodes[i] ?? null;
	return n;
}

/** A parsed fragment root that keeps table parts (<td>, <tr>) where they are. */
function fragmentRoot(doc: Document, html: string): Element {
	const t = doc.createElement('template');
	t.innerHTML = html;
	// The template's content is a fragment; a div holding it gives an element root with innerHTML
	const holder = doc.createElement('div');
	holder.appendChild(t.content);
	return holder;
}

/**
 * Parse marked HTML: the clean HTML and where its markers were. `doc` is any
 * document to parse with (jsdom's, the page's).
 */
export function parseMarked(marked: string, doc: Document): Marked {
	const { html: body, marks } = splitStoredMarks(marked);
	const root = fragmentRoot(doc, toSentinels(body));
	type Point = { node: Node; offset: number } | { parent: Node; before: Node | null };
	const found: Record<string, Point> = {};
	const texts: Text[] = [];
	const w = doc.createTreeWalker(root, 4 /* text */);
	for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (SENTINEL.test(n.data)) texts.push(n);
	for (const t of texts) {
		let clean = '';
		const here: Array<[string, number]> = [];
		for (const c of t.data) {
			if (c === CARET || c === ANCHOR || c === FOCUS) here.push([c, clean.length]);
			else clean += c;
		}
		if (!clean) {
			// Only markers: a point between nodes, where the text node was
			for (const [c] of here) found[c] = { parent: t.parentNode!, before: t.nextSibling };
			t.remove();
		} else {
			t.data = clean;
			for (const [c, off] of here) found[c] = { node: t, offset: off };
		}
	}
	const toPath = (p: Point | undefined): DomPath | null => {
		if (!p) return null;
		if ('node' in p) return { path: pathOf(root, p.node), offset: p.offset };
		const kids = Array.from(p.parent.childNodes);
		return { path: pathOf(root, p.parent), offset: p.before ? kids.indexOf(p.before as ChildNode) : kids.length };
	};
	if (found[CARET] && (found[ANCHOR] || found[FOCUS])) throw new Error(`parseMarked: both | and [ ] in ${marked}`);
	if (!!found[ANCHOR] !== !!found[FOCUS]) throw new Error(`parseMarked: [ without ] (or ] without [) in ${marked}`);
	const caret = toPath(found[CARET]);
	return {
		html: root.innerHTML,
		anchor: caret ?? toPath(found[ANCHOR]),
		focus: caret ?? toPath(found[FOCUS]),
		marks,
	};
}

/** A DOM point for a path under a root, or null when the path doesn't fit. */
export function resolvePath(root: Node, p: DomPath): { node: Node; offset: number } | null {
	const node = nodeAt(root, p.path);
	if (!node) return null;
	const max = node.nodeType === 3 ? (node as Text).length : node.childNodes.length;
	if (p.offset > max) return null;
	return { node, offset: p.offset };
}

/** Point a selection at marked positions under a root. False when a path doesn't resolve. */
export function applySelection(root: Node, anchor: DomPath, focus: DomPath): boolean {
	const a = resolvePath(root, anchor);
	const f = resolvePath(root, focus);
	const sel = root.ownerDocument?.getSelection();
	if (!a || !f || !sel) return false;
	sel.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
	return true;
}

/** Same point (path and offset). */
export const samePath = (a: DomPath | null, b: DomPath | null) => !!a && !!b && a.offset === b.offset && a.path.length === b.path.length && a.path.every((x, i) => x === b.path[i]);

/**
 * Print a root's HTML with markers at two DOM points (anchor and focus; the
 * same point prints one caret). The root is not changed.
 */
export function printMarked(root: Element, anchor: { node: Node; offset: number } | null, focus: { node: Node; offset: number } | null, marks: StoredMarksSpec | null = null): string {
	const copy = root.cloneNode(true) as Element;
	if (!anchor || !focus) return copy.innerHTML + formatStoredMarks(marks);
	const a: DomPath = { path: pathOf(root, anchor.node), offset: anchor.offset };
	const f: DomPath = { path: pathOf(root, focus.node), offset: focus.offset };
	const points = samePath(a, f) ? [{ p: a, m: '|' }] : [{ p: a, m: '[' }, { p: f, m: ']' }];
	// Resolve every point in the copy before inserting anything
	type Target = { text: Text | null; offset: number; parent: Node; before: Node | null; m: string };
	const targets: Target[] = points.map(({ p, m }) => {
		const node = nodeAt(copy, p.path)!;
		return node.nodeType === 3
			? { text: node as Text, offset: p.offset, parent: node, before: null, m }
			: { text: null, offset: p.offset, parent: node, before: node.childNodes[p.offset] ?? null, m };
	});
	// Text points from the end so earlier offsets stay right
	targets.sort((x, y) => (x.text && x.text === y.text ? y.offset - x.offset : 0));
	for (const t of targets) {
		if (t.text) t.text.insertData(t.offset, t.m);
		else t.parent.insertBefore(copy.ownerDocument.createTextNode(t.m), t.before);
	}
	return copy.innerHTML + formatStoredMarks(marks);
}

/** The current selection under a root, printed with markers (null when it isn't under the root). */
export function printSelection(root: Element): string | null {
	const sel = root.ownerDocument.getSelection();
	if (!sel?.rangeCount || !sel.anchorNode || !sel.focusNode) return null;
	if (!root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
	return printMarked(root, { node: sel.anchorNode, offset: sel.anchorOffset }, { node: sel.focusNode, offset: sel.focusOffset });
}

/**
 * What a marked expectation looks like once a sentinel is typed at its caret
 * (the matrix's caret oracle). Typing into an empty leaf replaces its
 * placeholder <br> (`<p>|<br></p>` gives `<p>#</p>`), and a caret between
 * blocks types into a new paragraph there (`<hr>|` gives `<hr><p>#</p>`):
 * the editor's typing line. No caret: the HTML without markers.
 */
export function withSentinel(marked: string, doc: Document, sentinel = '#'): string {
	const m = parseMarked(marked, doc);
	const root = doc.createElement('div');
	root.innerHTML = m.html;
	if (!m.anchor || !m.focus || !samePath(m.anchor, m.focus)) return root.innerHTML;
	const at = resolvePath(root, m.anchor);
	if (!at) throw new Error(`withSentinel: no caret position in ${marked}`);
	if (at.node.nodeType === 3) {
		(at.node as Text).insertData(at.offset, sentinel);
		return root.innerHTML;
	}
	const el = at.node as Element;
	const before = el.childNodes[at.offset] ?? null;
	const isRoot = el === root;
	const holder = isRoot ? doc.createElement('p') : null;
	const text = doc.createTextNode(sentinel);
	if (holder) holder.append(text);
	el.insertBefore(holder ?? text, before);
	// A placeholder <br> right after it, ending the element, goes
	const next = (holder ?? text).nextSibling;
	if (!isRoot && next?.nodeName === 'BR' && !next.nextSibling) next.remove();
	return root.innerHTML;
}

/** A marked string's HTML without its markers (and without stored marks). */
export function stripMarkers(marked: string, doc: Document): string {
	return parseMarked(marked, doc).html;
}
