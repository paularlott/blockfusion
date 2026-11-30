/**
 * A column's live DOM to its saved HTML (CORE-PLAN 2.1 `serialise.ts`).
 *
 * P2: the read-back that was `Editor.readCol`, unchanged, without the block
 * cache (P7 adds a per-top-level-block cache and `invalidate`). The legacy
 * read-time passes (semanticInline, trailingBreaks, trailingSpaces) still run
 * on the whole column until the phases that replace them (P3-P6) switch over;
 * P8 removes them, leaving only the editor-only markup to strip here.
 */
import { semanticInline, trailingBreaks, trailingSpaces } from '../commands/normalise-legacy';
import type { Converter } from '../converters/types';
import { flags } from './flags';
import { dropTypingLines, stripUiAttrs } from '../ui/canvas';

/** The saved HTML of a column (neutral classes), from its content element. */
export function serialiseCol(el: Element, converter: Converter): string {
	const copy = el.cloneNode(true) as HTMLElement;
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
	let html = copy.innerHTML.trim();
	if (/^(<p>)?(<br>)?(<\/p>)?$/.test(html)) html = '';
	return converter.mapHtml(html, 'in');
}
