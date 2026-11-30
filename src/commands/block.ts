/**
 * Block operations on the canvas selection: block type, lists, indent,
 * quotes and alignment. Moved from text.ts unchanged.
 */
import type { Editor } from '../editor';
import { blockCommand } from './normalise-legacy';
import { ALIGNABLE, elementOf, selectionNode } from './text';

/** The innermost text blocks a range touches (a caret: the one it is in). */
function textBlocksIn(content: HTMLElement, range: Range): HTMLElement[] {
	const holds = (el: Element) => Array.from(el.childNodes).some((n) => (n.nodeType === 3 && !!n.textContent?.trim()) || (n.nodeType === 1 && !(n as Element).matches(ALIGNABLE + ',ul,ol,dl,table,thead,tbody,tfoot,tr,hr,figure')));
	if (range.collapsed) {
		const at = elementOf(range.startContainer);
		let el = at?.closest<HTMLElement>(ALIGNABLE) ?? null;
		while (el && content.contains(el) && el !== content && !holds(el) && el.parentElement) el = el.parentElement.closest<HTMLElement>(ALIGNABLE);
		return el && el !== content && content.contains(el) ? [el] : [];
	}
	// A selection ending at the very start of a block (a triple click) doesn't take that block in
	const reachesInto = (el: Element) => {
		if (!el.contains(range.endContainer) || el.contains(range.startContainer)) return true;
		const r = content.ownerDocument.createRange();
		r.setStart(el, 0);
		r.setEnd(range.endContainer, range.endOffset);
		return !!r.toString();
	};
	return Array.from(content.querySelectorAll<HTMLElement>(ALIGNABLE)).filter((el) => range.intersectsNode(el) && holds(el) && !el.hasAttribute('data-bf-embed') && reachesInto(el));
}

/**
 * Align the text blocks the selection touches: `text-align` on each
 * paragraph, heading, list item, quote line or cell, the same in every
 * browser. The browsers' own commands differ (Firefox writes align="center",
 * aligns a table with its margins and wraps a quote in a div). Left takes the
 * alignment off, unless the block would still not be left aligned (a centred
 * header cell), when it is set.
 */
export function align(editor: Editor, label: string, value: 'left' | 'center' | 'right' | 'justify'): boolean {
	return editor.runText(label, (d, content) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const view = d.defaultView;
		for (const el of textBlocksIn(content, sel.getRangeAt(0))) {
			el.removeAttribute('align');
			el.style.removeProperty('text-align');
			if (value !== 'left') el.style.textAlign = value;
			else if (view && !/^(left|start)$/.test(view.getComputedStyle(el).textAlign)) el.style.textAlign = 'left';
			if (!el.getAttribute('style')) el.removeAttribute('style');
		}
	});
}

const INDENT_STEP = 40;
const INDENTABLE = 'p,h1,h2,h3,h4,h5,h6,pre,blockquote,div';

/** Top-level blocks of a column that the range touches. */
function blocksInRange(content: HTMLElement, range: Range): HTMLElement[] {
	const out: HTMLElement[] = [];
	for (const el of Array.from(content.children) as HTMLElement[]) {
		if (el.matches(INDENTABLE) && range.intersectsNode(el)) out.push(el);
	}
	return out;
}

/**
 * Indent or outdent: list items nest (browser command); other blocks get a
 * left margin in 40px steps rather than Chrome's styled blockquote.
 */
export function indent(editor: Editor, delta: 1 | -1): boolean {
	const label = delta > 0 ? 'Increase indent' : 'Decrease indent';
	return editor.runText(label, (d, content) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const range = sel.getRangeAt(0);
		const start = elementOf(range.startContainer);
		if (start?.closest('li') && content.contains(start.closest('li'))) {
			d.execCommand(delta > 0 ? 'indent' : 'outdent');
			return;
		}
		for (const block of blocksInRange(content, range)) {
			const now = parseFloat(block.style.marginLeft) || 0;
			const next = Math.max(0, now + delta * INDENT_STEP);
			if (next) block.style.marginLeft = `${next}px`;
			else block.style.removeProperty('margin-left');
			if (!block.getAttribute('style')) block.removeAttribute('style');
		}
	});
}

const BLOCK_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'li', 'div'];

/** Tag of the block holding the caret ('p', 'h2', 'pre', ...). */
export function currentBlock(editor: Editor): string | null {
	let el = elementOf(selectionNode(editor));
	while (el && !el.hasAttribute('data-bf-content')) {
		const tag = el.tagName.toLowerCase();
		if (BLOCK_TAGS.includes(tag) && tag !== 'blockquote') return tag;
		el = el.parentElement;
	}
	return el ? 'p' : null;
}

export function inBlockquote(editor: Editor): boolean {
	const el = elementOf(selectionNode(editor));
	return !!el?.closest('blockquote') && !!el.closest('[data-bf-content]')?.contains(el.closest('blockquote'));
}

export function setBlock(editor: Editor, tag: string, label: string): boolean {
	return editor.runText(label, (d, content) => blockCommand(d, content, 'formatBlock', `<${tag}>`));
}

/**
 * Run a DOM change that moves nodes around, keeping a selection whose ends
 * are in nodes that stay in the page (moving a node takes a caret in it out to
 * its old parent).
 */
function keepingSelection<T>(root: HTMLElement, fn: () => T): T {
	const sel = root.ownerDocument.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const saved = r && ([r.startContainer, r.startOffset, r.endContainer, r.endOffset] as const);
	const out = fn();
	if (saved && sel && root.contains(saved[0]) && root.contains(saved[2])) {
		try {
			const back = root.ownerDocument.createRange();
			back.setStart(saved[0], saved[1]);
			back.setEnd(saved[2], saved[3]);
			sel.removeAllRanges();
			sel.addRange(back);
		} catch {
			/* an offset no longer fits: leave the browser's */
		}
	}
	return out;
}

/** Blocks a quote takes in as they are (its lines). */
const QUOTABLE = /^(P|H[1-6]|PRE|UL|OL|DL)$/;

/**
 * Quote the blocks the selection is in, as they are:
 * `<blockquote><p>…</p></blockquote>`, the same in every browser (the
 * browser's own command writes the text straight into the quote, which then
 * splits into one quote a line on Enter). In a table cell holding just text,
 * the text becomes the quote's paragraph. False when the selection isn't in
 * plain blocks, to leave it to the browser.
 */
function quoteBlocks(content: HTMLElement): boolean {
	const sel = content.ownerDocument.getSelection();
	if (!sel?.rangeCount) return false;
	const r = sel.getRangeAt(0);
	// The blocks are those of the column, or of the cell the selection is in
	const cell = elementOf(r.commonAncestorContainer)?.closest('td, th');
	const box: Element = cell && content.contains(cell) ? cell : content;
	const doc = content.ownerDocument;
	if (box !== content && !Array.from(box.children).some((c) => /^(P|H[1-6]|PRE|UL|OL|DL|DIV|TABLE|BLOCKQUOTE|HR|FIGURE)$/.test(c.tagName))) {
		// A cell of text: its text is the quote's one line
		const bq = doc.createElement('blockquote');
		const p = doc.createElement('p');
		keepingSelection(content, () => {
			while (box.firstChild) p.appendChild(box.firstChild);
			if (!p.childNodes.length) p.append(doc.createElement('br'));
			bq.append(p);
			box.append(bq);
		});
		return true;
	}
	const top = (n: Node, offset: number): Node | null => {
		if (n === box) return box.childNodes[Math.min(offset, box.childNodes.length - 1)] ?? null;
		let x: Node | null = n;
		while (x && x.parentNode !== box) x = x.parentNode;
		return x;
	};
	const a = top(r.startContainer, r.startOffset);
	const b = top(r.endContainer, r.endOffset);
	if (!a || !b) return false;
	const blocks: Node[] = [];
	for (let n: Node | null = a; n; n = n.nextSibling) {
		blocks.push(n);
		if (n === b) break;
	}
	if (blocks[blocks.length - 1] !== b) return false;
	if (!blocks.every((n) => (n.nodeType === 3 ? !n.textContent?.trim() : QUOTABLE.test((n as Element).tagName)))) return false;
	const bq = doc.createElement('blockquote');
	keepingSelection(content, () => {
		(a as ChildNode).before(bq);
		bq.append(...blocks);
	});
	return true;
}

const significantNode = (n: Node) => n.nodeType === 1 || !!n.textContent?.trim();

/**
 * Take the quote off the lines the selection is in: they leave the quote,
 * which is split around them (the lines before and after stay quoted). A
 * quote of loose text becomes a paragraph; a cell's one-line quote goes back
 * to being the cell's text.
 */
function unquote(content: HTMLElement, bq: Element): void {
	const doc = content.ownerDocument;
	const sel = doc.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	const lines = Array.from(bq.childNodes).filter(significantNode);
	const blocky = lines.some((c) => c.nodeType === 1 && /^(P|H\d|UL|OL|DL|PRE|DIV|TABLE|BLOCKQUOTE|FIGURE|HR)$/.test((c as Element).tagName));
	keepingSelection(content, () => {
		if (!blocky) {
			const p = doc.createElement('p');
			while (bq.firstChild) p.appendChild(bq.firstChild);
			bq.replaceWith(p);
			return;
		}
		const chosen = r ? lines.filter((c) => r.intersectsNode(c)) : lines;
		const picked = chosen.length ? chosen : lines;
		const first = picked[0];
		const last = picked[picked.length - 1];
		// The lines after the chosen ones: a quote of their own
		const rest: Node[] = [];
		for (let n = last.nextSibling; n; n = n.nextSibling) rest.push(n);
		const parent = bq.parentNode!;
		const after = bq.nextSibling;
		if (rest.some(significantNode)) {
			const more = bq.cloneNode(false) as Element;
			more.append(...rest);
			parent.insertBefore(more, after);
		}
		const moving: Node[] = [];
		for (let n: Node | null = first; n; n = n.nextSibling) {
			moving.push(n);
			if (n === last) break;
		}
		const anchor = bq.nextSibling;
		for (const n of moving) parent.insertBefore(n, anchor);
		if (!Array.from(bq.childNodes).some(significantNode)) bq.remove();
		// A cell left with one plain paragraph: its text again, as it was before the quote
		const cell = parent.nodeType === 1 ? (parent as Element) : null;
		if (cell?.matches('td, th')) {
			const kids = Array.from(cell.childNodes).filter(significantNode);
			const only = kids.length === 1 && kids[0].nodeType === 1 ? (kids[0] as Element) : null;
			if (only?.tagName === 'P' && !only.attributes.length) {
				while (only.firstChild) cell.insertBefore(only.firstChild, only);
				only.remove();
			}
		}
	});
}

export function toggleBlockquote(editor: Editor): boolean {
	const inside = inBlockquote(editor);
	return editor.runText(inside ? 'Remove quote' : 'Quote', (d, content) => {
		const el = elementOf(d.getSelection()?.anchorNode ?? null);
		const bq = el?.closest('blockquote');
		if (bq && content.contains(bq)) unquote(content, bq);
		else if (!quoteBlocks(content)) blockCommand(d, content, 'formatBlock', '<blockquote>');
	});
}

/**
 * Enter on an empty line of a quote leaves the quote: the line goes after it
 * (lines after it in the quote stay quoted, in a quote of their own), so a
 * second Enter ends a quote as it ends a list. True when it handled the key.
 */
export function quoteEnter(editor: Editor, e: KeyboardEvent): boolean {
	if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return false;
	const sel = editor.canvas.doc?.getSelection();
	if (!sel?.rangeCount || !sel.isCollapsed) return false;
	const el = elementOf(sel.anchorNode);
	const content = el?.closest<HTMLElement>('[data-bf-content]');
	const line = el?.closest('p, div, blockquote, h1, h2, h3, h4, h5, h6');
	const bq = line?.closest('blockquote');
	if (!content || !line || !bq || !content.contains(bq) || (line !== bq && line.parentElement !== bq)) return false;
	if ((line.textContent ?? '').trim() || line.querySelector('img, video, audio, iframe, table, hr')) return false;
	e.preventDefault();
	editor.canvas.saveSelection();
	editor.runText('Leave quote', (d) => {
		let out: Element;
		if (line === bq) {
			out = d.createElement('p');
			out.append(d.createElement('br'));
			bq.replaceWith(out);
		} else {
			const rest: Node[] = [];
			for (let n = line.nextSibling; n; n = n.nextSibling) rest.push(n);
			if (rest.some((n) => n.nodeType === 1 || n.textContent?.trim())) {
				const more = bq.cloneNode(false) as Element;
				more.append(...rest);
				bq.after(more);
			}
			bq.after(line);
			if (!Array.from(bq.childNodes).some((n) => n.nodeType === 1 || n.textContent?.trim())) bq.remove();
			out = line;
		}
		const r = d.createRange();
		r.setStart(out, 0);
		const s = d.getSelection()!;
		s.removeAllRanges();
		s.addRange(r);
	});
	return true;
}
