/**
 * A column's live DOM to its saved HTML (CORE-PLAN 2.1 `serialise.ts`).
 *
 * Serialised top-level block by top-level block, each block's saved HTML
 * (already mapped to neutral classes) cached against the element, so a
 * keystroke re-serialises only the block it changed and the cost of reading
 * a column back does not grow with the rest of it (P7). A MutationObserver
 * on each column invalidates the block holding every change, whoever made
 * it (a transaction, the browser's native typing, a plugin, a dialog), and
 * its pending records are taken before every read, so the cache is never
 * stale. `invalidate(block)` is there for a change the observer can't see.
 *
 * The block-at-a-time form is exact: every pass below works inside one
 * top-level block (a bare `<br>` or text straight in the column is
 * serialised as it is), and the converter's `mapHtml` maps class tokens and
 * embed wrappers element by element (`mapFragmentClasses`, `mapEmbedHtml`),
 * so mapping each block's HTML and joining gives what mapping the joined
 * HTML gave.
 *
 * The legacy read-time passes (semanticInline, trailingBreaks,
 * trailingSpaces) still run until P8 removes them.
 */
import { semanticInline, trailingBreaks, trailingSpaces } from '../commands/normalise-legacy';
import type { Converter } from '../converters/types';
import { flags } from './flags';
import { dropTypingLines, stripUiAttrs } from '../ui/canvas';

interface Cached {
	conv: Converter;
	html: string;
}

/** Saved HTML of top-level blocks, by element. */
const cache = new WeakMap<Element, Cached>();
/** The observer watching each column root for changes, by root. */
const watched = new WeakMap<Element, MutationObserver>();

/** Forget a top-level block's saved HTML (it is serialised again on the next read). */
export function invalidate(block: Node): void {
	if (block.nodeType === 1) cache.delete(block as Element);
}

/** The cached saved HTML (neutral classes) of a top-level block, if it is cached: undo keeps blocks it doesn't change, and oracle 4 checks the cache. */
export function cachedBlock(block: Element): string | undefined {
	// Changes not yet delivered by the observer first
	const root = block.parentElement;
	const obs = root && watched.get(root);
	if (obs) apply(root, obs.takeRecords());
	return cache.get(block)?.html;
}

/** Drop the cache of the top-level blocks the records changed. */
function apply(root: Element, records: readonly MutationRecord[]): void {
	for (const m of records) {
		let n: Node | null = m.target;
		if (n === root) {
			// A block put (back) in the column may have changed while it was out
			for (const a of Array.from(m.addedNodes)) invalidate(a);
			continue;
		}
		while (n && n.parentNode && n.parentNode !== root) n = n.parentNode;
		if (n) invalidate(n);
	}
}

/** Start watching a column root; blocks in it now are not trusted (changes before were unseen). */
function watch(root: Element): MutationObserver {
	let obs = watched.get(root);
	if (obs) return obs;
	const win = root.ownerDocument.defaultView as (Window & typeof globalThis) | null;
	const MO = win?.MutationObserver ?? MutationObserver;
	obs = new MO((records) => apply(root, records));
	obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
	watched.set(root, obs);
	for (const c of Array.from(root.children)) invalidate(c);
	return obs;
}

/** The editor-only markup off a copy, and the legacy read-time passes. */
function clean(copy: HTMLElement): void {
	// Dictation's interim words are not content
	for (const m of Array.from(copy.querySelectorAll('.bf-dictation'))) m.remove();
	// Lines the editor made for the caret are not content until typed in
	dropTypingLines(copy);
	stripUiAttrs(copy);
	for (const img of Array.from(copy.querySelectorAll('.bf-selected'))) {
		img.classList.remove('bf-selected');
		if (!img.getAttribute('class')) img.removeAttribute('class');
	}
	// With the marks phase on, canonical tags are N5's, in the blocks an edit touched only (owner decision 1)
	if (!flags.marks) semanticInline(copy);
	trailingBreaks(copy);
	// (With the typing flag on, only the provisional space a block ends with is saved as a space: src/edit/typing.ts savedForm)
	if (!flags.typing) trailingSpaces(copy);
	// "text-align: center; " (Chrome's alignment) saved without the space at the end
	for (const s of Array.from(copy.querySelectorAll('[style]'))) {
		const v = s.getAttribute('style')!;
		if (/\s$/.test(v)) s.setAttribute('style', v.trimEnd());
	}
}

/** Text as innerHTML writes it (the HTML serialisation algorithm's escaping for text). */
const escapeText = (t: string) => t.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One top-level node's saved HTML, before mapping: a copy of it alone in a container standing in for the column. */
function serialiseNode(root: Element, node: Element): string {
	const box = root.ownerDocument.createElement('div');
	box.append(node.cloneNode(true));
	clean(box);
	return box.innerHTML;
}

/** The saved HTML of a column (neutral classes), from its content element. */
export function serialiseCol(el: Element, converter: Converter): string {
	// The legacy semanticInline pass is not block-local in what it may merge: no cache while it runs
	if (!flags.marks) return serialiseColWhole(el, converter);
	const obs = watch(el);
	apply(el, obs.takeRecords());
	let html = '';
	for (const n of Array.from(el.childNodes)) {
		if (n.nodeType !== 1) {
			// Text and comments straight in the column: as they are (cheap, not cached)
			html += n.nodeType === 3 ? escapeText((n as Text).data) : n.nodeType === 8 ? `<!--${(n as Comment).data}-->` : '';
			continue;
		}
		const hit = cache.get(n as Element);
		if (hit && hit.conv === converter) {
			html += hit.html;
			continue;
		}
		const out = converter.mapHtml(serialiseNode(el, n as Element), 'in');
		cache.set(n as Element, { conv: converter, html: out });
		html += out;
	}
	return finish(html);
}

/** A whole column at once, without the cache (what the cached form must equal; tests compare them). */
export function serialiseColWhole(el: Element, converter: Converter): string {
	const copy = el.cloneNode(true) as HTMLElement;
	clean(copy);
	return converter.mapHtml(finish(copy.innerHTML), 'in');
}

/** Trimmed; a column holding only an empty paragraph is empty. */
function finish(html: string): string {
	html = html.trim();
	return /^(<p>)?(<br>)?(<\/p>)?$/.test(html) ? '' : html;
}
