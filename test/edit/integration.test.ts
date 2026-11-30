/**
 * Cross-module checks for the P1 editing core: schema, position, runs,
 * normalise and blocks agree with each other.
 *
 * - Offsets: for every text holder in the corpus (leaves, mixed holders, the
 *   root's bare text), position.ts and runs.ts count the same units, run by run.
 * - leafBlockOf (schema) and posFromDom (position) name the same holder.
 * - normaliseSel keeps a selection through the normaliser.
 * - A seeded property test (EDIT_SEED): random corpus fixtures, sequences of
 *   up to four edits at random positions, each a runs operation or a block
 *   transform, then normalise: validate is empty, every
 *   position round-trips, the selection still resolves, untouched top-level
 *   blocks are byte-identical.
 */
import { describe, expect, it } from 'vitest';
import { applyBlock, type BlockOp } from '../../src/edit/blocks';
import type { Mark, MarkSpec } from '../../src/edit/marks';
import {
	comparePos,
	domFromPos,
	elementAt,
	pathOf,
	posFromDom,
	positionsIn,
	resolveSel,
	type Sel,
} from '../../src/edit/position';
import { addMark, clearMarks, editLeaf, removeMark, runsLength, runWidths, setStyle, toRuns, type Run } from '../../src/edit/runs';
import { isTextHolder, leafBlockOf, validate } from '../../src/edit/schema';
import { keepingSel, normaliseSel } from '../../src/edit/sel-points';
import { CONTEXTS, CORPUS } from './corpus';
import { load, print } from './sel-markers';

function column(html: string, col = 'c'): HTMLElement {
	const root = document.createElement('div');
	root.setAttribute('data-bf-content', col);
	root.innerHTML = html;
	document.body.replaceChildren(root);
	return root;
}

/** Every text holder in a column (the elements non-gap positions point at). */
function holdersIn(root: Element): Element[] {
	const seen = new Set<Element>();
	for (const p of positionsIn(root)) if (!p.gap) seen.add(elementAt(root, p.block)!);
	return Array.from(seen);
}

const idx = (n: Node): number => Array.prototype.indexOf.call(n.parentNode!.childNodes, n);

const EXTRA = [
	'ab<p>x</p>cd<br><p>y</p>',
	'<ul><li>ab<ul><li>x</li></ul>cd</li></ul>',
	'<ul><li><b>a</b> <i>b</i><ul><li>x</li></ul></li></ul>',
	'<table><tbody><tr><td>te<b>x</b>t<p>p</p> tail</td></tr></tbody></table>',
	'<div class="b"><p>x</p> ab <p>y</p>c</div>',
	'<blockquote>intro<p>para</p>outro</blockquote>',
	'<p><a id="top"></a>anchor <!-- c --> and <i class="fa fa-x"></i> icon</p>',
	'<p><strong><br></strong></p><p>a<br><br></p><p>x<br></p>',
	'<p>a<img src="x.png" alt="">b<span contenteditable="false">chip</span>c</p>',
	'<p><span>bare span</span> <span style="font-weight: bold;">heavy</span></p>',
	'<ul><li><br><ul><li>x</li></ul></li></ul>',
];
const ALL = [...CORPUS, ...EXTRA];

describe('position and runs offsets agree', () => {
	it('for every holder in the corpus: same total, and every run starts and ends where position says', () => {
		let holders = 0;
		let runs = 0;
		for (const html of ALL) {
			const root = column(html);
			for (const h of holdersIn(root)) {
				holders++;
				const label = `${h === root ? 'root' : h.outerHTML.slice(0, 80)} in ${html.slice(0, 80)}`;
				expect(isTextHolder(h, root), label).toBe(true);
				const rs: Run[] = toRuns(h);
				const ws = runWidths(rs);
				const total = ws.reduce((a, b) => a + b, 0);
				expect(runsLength(rs), label).toBe(total);
				// Position's last offset in the holder
				const path = h === root ? [] : pathOf(root, h);
				const end = positionsIn(root).filter((p) => !p.gap && p.block.length === path.length && p.block.every((x, i) => x === path[i]));
				expect(Math.max(...end.map((p) => p.offset)), label).toBe(total);
				let at = 0;
				rs.forEach((r, i) => {
					const w = ws[i];
					if (w > 0) {
						runs++;
						const node = r.text !== undefined ? r.src! : r.atom!;
						const [sn, so, en, eo] = r.text !== undefined ? [node, 0, node, w] : [node.parentNode!, idx(node), node.parentNode!, idx(node) + 1];
						expect(posFromDom(root, sn, so)?.offset, `${label}: run ${i} start`).toBe(at);
						expect(posFromDom(root, en, eo)?.offset, `${label}: run ${i} end`).toBe(at + w);
						expect(posFromDom(root, sn, so)?.block, `${label}: run ${i} holder`).toEqual(path);
					}
					at += w;
				});
			}
		}
		expect(holders).toBeGreaterThan(100);
		expect(runs).toBeGreaterThan(200);
	});

	it('the placeholder <br> of an empty holder counts 0 in both', () => {
		for (const html of ['<p><br></p>', '<p><strong><em><br></em></strong></p>', '<ul><li><br><ul><li>x</li></ul></li></ul>']) {
			const root = column(html);
			const h = root.querySelector('p, li')!;
			expect(runsLength(toRuns(h)), html).toBe(0);
			expect(posFromDom(root, h.querySelector('br')!.parentNode!, idx(h.querySelector('br')!) + 1)?.offset, html).toBe(0);
		}
	});
});

describe('schema leafBlockOf and position agree', () => {
	it('every text node with a holder is in that holder by position', () => {
		let n = 0;
		for (const html of ALL) {
			const root = column(html);
			const walker = document.createTreeWalker(root, 4);
			for (let t = walker.nextNode(); t; t = walker.nextNode()) {
				const leaf = leafBlockOf(t, root);
				const pos = posFromDom(root, t, 0)!;
				if (leaf) {
					n++;
					expect(pos.gap, `${(t as Text).data} in ${html.slice(0, 80)}`).toBeUndefined();
					expect(elementAt(root, pos.block), `${(t as Text).data} in ${html.slice(0, 80)}`).toBe(leaf);
				} else if (t.parentNode === root || (t.parentElement && !t.parentElement.closest('table, [data-bf-embed]'))) {
					// No holder: whitespace between blocks, a gap
					if (!(t as Text).data.trim()) expect(pos.gap, `${JSON.stringify((t as Text).data)} in ${html.slice(0, 80)}`).toBe(true);
				}
			}
		}
		expect(n).toBeGreaterThan(150);
	});
});

describe('comparePos and mixed holders', () => {
	it('without a root the holder sorts first; with the root the DOM decides', () => {
		const root = column('<ul><li>ab<ul><li>x</li></ul>cd</li></ul>');
		const tail = posFromDom(root, root.querySelector('li')!.lastChild!, 1)!;
		const inner = posFromDom(root, root.querySelector('li li')!.firstChild!, 0)!;
		const head = posFromDom(root, root.querySelector('li')!.firstChild!, 1)!;
		expect(comparePos(tail, inner)).toBe(-1);
		expect(comparePos(tail, inner, root)).toBe(1);
		expect(comparePos(head, inner, root)).toBe(-1);
		expect(comparePos(inner, tail, root)).toBe(-1);
	});
});

/* ------------------------------------------------------------------ selection through DOM changes */

describe('normaliseSel and keepingSel', () => {
	const rows: Array<{ name: string; html: string; touch: string; expect: string }> = [
		{ name: 'bare root text wrapped by N1', html: '<p>a</p>lo|ose', touch: ':text', expect: '<p>a</p><p>lo|ose</p>' },
		{ name: 'legacy tag retagged by N5', html: '<p><b>bo|ld</b> x</p>', touch: 'p', expect: '<p><strong>bo|ld</strong> x</p>' },
		{ name: 'adjacent marks merged by N4', html: '<p><strong>ab</strong><strong>c|d</strong></p>', touch: 'p', expect: '<p><strong>abc|d</strong></p>' },
		{ name: 'selection across an N2 split', html: '<p>a[b</p><p>cd]</p>', touch: 'p', expect: '<p>a[b</p><p>cd]</p>' },
		{ name: 'empty paragraph gets its placeholder', html: '<p>x</p><p>|</p>', touch: 'p', expect: '<p>x</p><p>|<br></p>' },
		{ name: 'trailing br removed by N3, caret at the end', html: '<p>ab|<br></p>', touch: 'p', expect: '<p>ab|</p>' },
		{ name: 'mixed li: caret in the text after the nested list', html: '<ul><li>a<ul><li>x</li></ul><b>c|</b><b>d</b></li></ul>', touch: 'li', expect: '<ul><li>a<ul><li>x</li></ul><strong>c|d</strong></li></ul>' },
	];
	for (const r of rows) {
		it(r.name, () => {
			const { root, sel } = load(r.html);
			const touched: Node[] = r.touch === ':text' ? [root.lastChild!] : Array.from(root.querySelectorAll(r.touch));
			const out = normaliseSel(touched, { root }, sel);
			expect(print(root, out.sel)).toBe(r.expect);
			expect(validate(root, { touched: Array.from(root.querySelectorAll('*')).filter((e) => touched.some((t) => e.contains(t) || t.contains(e))) })).toEqual([]);
		});
	}

	it('keepingSel maps a selection through wrapping', () => {
		const { root, sel } = load('a[b<br>c<p>x</p>d]e');
		const run = Array.from(root.childNodes).slice(0, 3);
		const tail = root.lastChild!;
		const next = keepingSel(root, sel, () => {
			const p1 = document.createElement('p');
			root.insertBefore(p1, run[0]);
			p1.append(...run);
			const p2 = document.createElement('p');
			root.appendChild(p2);
			p2.append(tail);
		});
		expect(print(root, next)).toBe('<p>a[b<br>c</p><p>x</p><p>d]e</p>');
	});
});

/* ------------------------------------------------------------------ property test */

describe('random edits over the corpus', () => {
	let seed = Number(process.env.EDIT_SEED ?? 20261130);
	const rnd = (n: number): number => {
		// The high bits: an LCG's low bits have short periods
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return Math.floor((seed / 0x80000000) * n);
	};
	const pick = <T,>(xs: readonly T[]): T => xs[rnd(xs.length)];

	type RunOp = { add: Mark } | { remove: MarkSpec } | { style: [string, string | null] } | { clear: true };
	const RUN_OPS: RunOp[] = [
		{ add: { type: 'bold' } },
		{ add: { type: 'italic' } },
		{ remove: 'bold' },
		{ remove: 'italic' },
		{ add: { type: 'underline' } },
		{ add: { type: 'sub' } },
		{ style: ['color', 'red'] },
		{ style: ['color', null] },
		{ clear: true },
	];
	const BLOCK_OPS: BlockOp[] = [
		{ type: 'setBlockType', tag: 'h2' },
		{ type: 'setBlockType', tag: 'p' },
		{ type: 'setBlockType', tag: 'pre' },
		{ type: 'toggleList', kind: 'ul' },
		{ type: 'toggleList', kind: 'ol' },
		{ type: 'indent' },
		{ type: 'outdent' },
		{ type: 'toggleQuote' },
		{ type: 'align', value: 'center' },
		{ type: 'align', value: 'left' },
	];
	const applyRun = (runs: Run[], op: RunOp, from: number, to: number): Run[] => {
		if ('add' in op) return addMark(runs, from, to, op.add);
		if ('remove' in op) return removeMark(runs, from, to, op.remove);
		if ('style' in op) return setStyle(runs, from, to, op.style[0], op.style[1]);
		return clearMarks(runs, from, to);
	};

	const fixtures = [...Object.values(CONTEXTS), ...ALL].filter((h) => h.trim());

	// (About a second alone; a full suite on a busy machine can take it past the 5 s default, on core before P6 and P7 too)
	it('validate is empty, positions round-trip, the selection resolves, untouched blocks are identical', () => {
		let steps = 0;
		for (let k = 0; k < 600; k++) {
			// A fresh fixture, or another step on the same column (sequences of up to four edits)
			const fresh = k % 4 === 0;
			const html = fresh ? pick(fixtures) : document.body.firstElementChild!.innerHTML;
			const root = fresh ? column(html, 'c') : (document.body.firstElementChild as HTMLElement);
			const positions = positionsIn(root);
			const leaves = positions.filter((p) => !p.gap);
			if (!leaves.length) continue;
			const tops = Array.from(root.children).map((el) => ({ el, html: el.outerHTML }));
			let touched: Node[] = [];
			let sel: Sel;
			let label: string;
			const textBefore = root.textContent;
			const isRunOp = rnd(2) === 0;
			if (isRunOp) {
				const p = pick(leaves);
				const holder = elementAt(root, p.block)!;
				const len = runsLength(toRuns(holder));
				const a = rnd(len + 1);
				const b = rnd(len + 1);
				const [from, to] = a <= b ? [a, b] : [b, a];
				const op = pick(RUN_OPS);
				label = `runs ${JSON.stringify(op)} [${from},${to}) in ${JSON.stringify(p.block)} of ${html.slice(0, 120)}`;
				editLeaf(holder, (r) => applyRun(r, op, from, to));
				touched = [holder];
				sel = resolveSel(root, { col: 'c', anchor: { block: p.block, offset: from }, focus: { block: p.block, offset: to } });
			} else {
				const a = pick(leaves);
				const b = rnd(3) === 0 ? a : pick(leaves);
				const op = pick(BLOCK_OPS);
				label = `block ${JSON.stringify(op)} ${JSON.stringify(a)}..${JSON.stringify(b)} of ${html.slice(0, 120)}`;
				const r = applyBlock(root, { col: 'c', anchor: a, focus: b }, op);
				touched = r.touched;
				sel = r.sel;
			}
			// The transaction's normalise step, keeping the selection
			const out = normaliseSel(touched, { root }, sel);
			const live = touched.filter((t) => root.contains(t));
			expect(validate(root, { touched: live }), label).toEqual([]);
			if (isRunOp) expect(root.textContent, label).toBe(textBefore);
			// The selection still resolves to DOM points
			expect(domFromPos(root, out.sel.anchor), label).not.toBeNull();
			expect(domFromPos(root, out.sel.focus), label).not.toBeNull();
			// Every position of the result round-trips
			for (const p of positionsIn(root)) {
				const d = domFromPos(root, p);
				expect(d, `${label} ${JSON.stringify(p)}`).not.toBeNull();
				expect(posFromDom(root, d!.node, d!.offset), `${label} ${JSON.stringify(p)}`).toEqual(p);
			}
			// Untouched top-level blocks are byte-identical (and still there)
			for (const { el, html: before } of tops) {
				// (an element a transform moved into a new block and removed, a p that became an li, is not untouched)
				if (touched.some((t) => el === t || el.contains(t) || t.contains(el)) || !root.contains(el)) continue;
				expect(el.outerHTML, label).toBe(before);
			}
			steps++;
		}
		expect(steps).toBeGreaterThan(450);
	}, 30_000);
});
