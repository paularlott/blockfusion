/**
 * Row harness for the normaliser tables (test/edit/normalise.test.ts). Rows are
 * `{ name, html, expect }`, so they can move into P0's table format later.
 *
 * Markers in `html`:
 * - `data-t` on an element: touched (given to normalise); `data-c`: created by
 *   the transaction (ctx.created, also touched); `data-a`: the transaction set
 *   its text-align (ctx.aligned); `data-m`: a materialised mark wrapper.
 * - `|` in text: the caret (a tracked point); `expect` shows where it ends.
 * - `~` right before a U+00A0: that no-break space is provisional (ctx.provisionalSpace).
 * - `<x-tag>`: renamed to `<tag>` after parsing, to build what the HTML parser
 *   won't (a block inside a <p>, stray content in a table).
 *
 * Unless `touch: 'root'` or `local: false`, the row is placed between two
 * untouched sentinel blocks that break every rule; they must come out byte-identical.
 */
import { normalise, type DomPoint, type NormaliseCtx } from '../../src/edit/normalise';
import { ROOT_ATTR, validate, type Violation } from '../../src/edit/schema';

export interface NRow {
	name: string;
	html: string;
	expect: string;
	/** 'root': the whole column is touched. */
	touch?: 'root';
	/** Text nodes containing this string are touched (inline seeds). */
	seed?: string;
	seal?: boolean;
	/** Leave out the sentinel blocks. */
	local?: false;
	/** The change is invisible in HTML (text nodes split or emptied by `prep`). */
	invisible?: boolean;
	/** The rule validate must report when the row changes something (default: the table's rule). */
	rule?: string;
	/** Change the parsed DOM before normalising (for shapes HTML can't express). */
	prep?: (root: HTMLElement) => void;
}

export const BEFORE = '<p></p><p style=""><b>bold</b> x&nbsp; <i>it</i><br></p>';
export const AFTER = '<blockquote></blockquote><ul>stray<li>a</li></ul><div><span>x</span><font color="red">y</font></div>';

export interface Setup {
	root: HTMLElement;
	touched: Node[];
	ctx: NormaliseCtx;
	caret: DomPoint | null;
}

function textNodes(root: Node): Text[] {
	const out: Text[] = [];
	const w = root.ownerDocument!.createTreeWalker(root, 4);
	for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text);
	return out;
}

export function setup(row: NRow, withSentinels: boolean): Setup {
	const root = document.createElement('div');
	root.setAttribute(ROOT_ATTR, '');
	document.body.appendChild(root);
	root.innerHTML = (withSentinels ? BEFORE : '') + row.html + (withSentinels ? AFTER : '');
	renameX(root);
	row.prep?.(root);
	let caret: DomPoint | null = null;
	let provisional: DomPoint | null = null;
	for (const t of textNodes(root)) {
		const j = t.data.indexOf('~\u00a0');
		if (j >= 0) {
			t.deleteData(j, 1);
			provisional = { node: t, offset: j };
		}
		const i = t.data.indexOf('|');
		if (i >= 0) {
			t.deleteData(i, 1);
			caret = { node: t, offset: i };
			if (provisional && provisional.node === t && provisional.offset > i) provisional.offset--;
		}
	}
	const take = (attr: string): Element[] => {
		const els = Array.from(root.querySelectorAll(`[${attr}]`));
		for (const e of els) e.removeAttribute(attr);
		return els;
	};
	const touchedEls = take('data-t');
	const created = take('data-c');
	const aligned = take('data-a');
	const materialised = take('data-m');
	let touched: Node[] = [...touchedEls, ...created];
	if (row.touch === 'root') touched = [root];
	if (row.seed) touched.push(...textNodes(root).filter((t) => t.data.includes(row.seed!)));
	const ctx: NormaliseCtx = {
		root,
		created,
		aligned,
		materialised,
		points: caret ? [caret] : [],
		provisionalSpace: provisional,
		seal: row.seal,
	};
	return { root, touched, ctx, caret };
}

/** The column's HTML with the caret drawn as `|`. */
export function show(root: HTMLElement, caret: DomPoint | null): string {
	if (!caret) return root.innerHTML;
	if (caret.node.nodeType === 3) {
		const t = caret.node as Text;
		t.insertData(caret.offset, '|');
		const s = root.innerHTML;
		t.deleteData(caret.offset, 1);
		return s;
	}
	const mark = document.createTextNode('|');
	caret.node.insertBefore(mark, caret.node.childNodes[caret.offset] ?? null);
	const s = root.innerHTML;
	mark.remove();
	return s;
}

export interface Outcome {
	before: string;
	after: string;
	changed: boolean;
	again: boolean;
	afterAgain: string;
	violationsBefore: Violation[];
	violationsAfter: Violation[];
	middle: string;
	sentinelsKept: boolean;
}

/** Run one row: validate, normalise, normalise again, validate again. */
export function run(row: NRow): Outcome {
	const sentinels = row.touch !== 'root' && row.local !== false;
	const s = setup(row, sentinels);
	const { root, touched, ctx } = s;
	const before = show(root, s.caret);
	const vctx = { ...ctx, points: ctx.points?.map((p) => ({ ...p })), provisionalSpace: ctx.provisionalSpace ? { ...ctx.provisionalSpace } : null };
	const violationsBefore = validate(root, { touched, ctx: vctx });
	const changed = normalise(touched, ctx);
	const after = show(root, s.caret);
	const violationsAfter = validate(root, { touched, ctx });
	const again = normalise(touched, ctx);
	const afterAgain = show(root, s.caret);
	let middle = after;
	let sentinelsKept = true;
	if (sentinels) {
		const b = canonical(BEFORE);
		const a = canonical(AFTER);
		sentinelsKept = after.startsWith(b) && after.endsWith(a);
		middle = sentinelsKept ? after.slice(b.length, after.length - a.length) : after;
	}
	root.remove();
	return { before, after, changed, again, afterAgain, violationsBefore, violationsAfter, middle, sentinelsKept };
}

/** Rename <x-tag> to <tag> (shapes the HTML parser won't build). */
export function renameX(root: Element): void {
	for (const x of Array.from(root.querySelectorAll('*')).filter((e) => e.localName.startsWith('x-'))) {
		const el = document.createElement(x.localName.slice(2));
		for (const a of Array.from(x.attributes)) el.setAttribute(a.name, a.value);
		while (x.firstChild) el.appendChild(x.firstChild);
		x.replaceWith(el);
	}
}

/** HTML as the parser and serialiser give it back (with <x-tag> renamed). */
export function canonical(html: string): string {
	const d = document.createElement('div');
	d.innerHTML = html;
	renameX(d);
	return d.innerHTML;
}
