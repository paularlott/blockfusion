/**
 * Selection markers for Level A rows (CORE-PLAN 4.1): `|` a caret, `[` the
 * anchor and `]` the focus (`]…[` is backwards), written in the row's HTML.
 * Markers between nodes are points (parent, index); markers in text are
 * points in that text node. Shared by the block and integration suites until
 * P0's table harness (test/edit/markers.ts) takes over.
 */
import { domFromPos, posFromDom, type Sel } from '../../src/edit/position';

const TO: Record<string, string> = { '|': '', '[': '', ']': '' };
const FROM: Record<string, string> = { '': '|', '': '[', '': ']' };
const ANY = /[-]/;

const encode = (s: string) => s.split(/(<[^>]*>)/).map((part, i) => (i % 2 ? part : part.replace(/[|[\]]/g, (c) => TO[c]))).join('');

/** A column root holding the marked HTML (attached to the document), and its selection. */
export function load(marked: string): { root: HTMLElement; sel: Sel } {
	const root = document.createElement('div');
	root.setAttribute('data-bf-content', '');
	root.innerHTML = encode(marked);
	document.body.replaceChildren(root);
	const points: Record<string, { node: Node; offset: number }> = {};
	for (;;) {
		const walker = document.createTreeWalker(root, 4);
		let found: Text | null = null;
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (ANY.test((n as Text).data)) {
				found = n as Text;
				break;
			}
		}
		if (!found) break;
		const i = found.data.search(ANY);
		const ch = found.data[i];
		found.deleteData(i, 1);
		if (found.data) points[ch] = { node: found, offset: i };
		else {
			const parent = found.parentNode!;
			points[ch] = { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, found) };
			found.remove();
		}
	}
	const pos = (p: { node: Node; offset: number } | undefined) => (p ? posFromDom(root, p.node, p.offset) : null);
	const caret = pos(points['']);
	const anchor = caret ?? pos(points['']);
	const focus = caret ?? pos(points['']);
	if (!anchor || !focus) throw new Error(`no selection in ${marked}`);
	return { root, sel: { col: 'c', anchor, focus } };
}

/** The column's HTML with the selection drawn in markers. */
export function print(root: HTMLElement, sel: Sel): string {
	const a = domFromPos(root, sel.anchor);
	const f = domFromPos(root, sel.focus);
	if (!a || !f) throw new Error('selection does not resolve: ' + JSON.stringify(sel));
	const collapsed = a.node === f.node && a.offset === f.offset;
	const marks = collapsed ? [{ ...a, ch: '|' }] : [{ ...a, ch: '[' }, { ...f, ch: ']' }];
	// Insert the later point first, so the earlier one's offset still holds
	const r = document.createRange();
	marks.sort((x, y) => {
		r.setStart(x.node, x.offset);
		r.collapse(true);
		return r.comparePoint(y.node, y.offset);
	});
	const clone = root.cloneNode(true) as HTMLElement;
	const map = (n: Node): Node => {
		const path: number[] = [];
		for (let e = n; e !== root; e = e.parentNode!) path.unshift(Array.prototype.indexOf.call(e.parentNode!.childNodes, e));
		let m: Node = clone;
		for (const i of path) m = m.childNodes[i];
		return m;
	};
	for (const m of marks) {
		const node = map(m.node);
		if (node.nodeType === 3) (node as Text).insertData(m.offset, m.ch);
		else node.insertBefore(document.createTextNode(m.ch), node.childNodes[m.offset] ?? null);
	}
	return clone.innerHTML;
}

/** A marked string as positions print it (canonical caret placement). */
export function canonical(marked: string): string {
	const { root, sel } = load(marked);
	return print(root, sel);
}

