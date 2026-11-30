/**
 * Word counts and the page outline, worked out from the neutral model.
 *
 * Words: text is split on spaces and on dashes used as punctuation (an em or
 * en dash), and a piece counts when it holds a letter or a digit, so "well-known"
 * and "1,234" are one word each and a lone "&" or "-" is none. Chinese and
 * Japanese text has no spaces, so each Han, Hiragana or Katakana character
 * counts as one word. Characters are every character of the text, spaces
 * included, as people see them (an emoji is one).
 * Only text in rich columns counts: code rows and `pre` blocks are left out.
 */
import { fragment } from '../converters/html';
import type { Col, Doc } from './types';

export interface TextStats {
	words: number;
	characters: number;
}

export interface WordCount extends TextStats {
	/** Minutes to read at 200 words a minute, rounded up (0 for no words). */
	readingMinutes: number;
}

export const WORDS_PER_MINUTE = 200;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;

/** Count the words and characters of plain text. */
export function countText(text: string): TextStats {
	const clean = text.replace(/­|​/g, '');
	let cjk = 0;
	const rest = clean.replace(CJK, () => {
		cjk++;
		return ' ';
	});
	let words = cjk;
	for (const piece of rest.split(/[\s–—]+/)) if (piece && HAS_WORD_CHAR.test(piece)) words++;
	const characters = Array.from(clean.replace(/\s+/g, ' ').trim()).length;
	return { words, characters };
}

/** Minutes to read `words` words, rounded up; 0 when there are none. */
export function readingMinutes(words: number): number {
	return words > 0 ? Math.ceil(words / WORDS_PER_MINUTE) : 0;
}

/**
 * Inline (phrasing) elements: text either side of them can belong to the same word. Every
 * other element (paragraphs, list items, table cells and captions, `br`, `details`, ...) is a
 * boundary between words. An explicit inline list keeps that robust: an element the list
 * doesn't know separates words rather than gluing them together.
 */
const INLINE = new Set([
	'a', 'abbr', 'acronym', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'label',
	'mark', 'nobr', 'q', 'rb', 'rp', 'rt', 'rtc', 'ruby', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt',
	'u', 'var', 'wbr',
]);

/** The text of a column's HTML, with a space between blocks and none inside a word, and no code blocks. */
export function textOf(html: string | Element): string {
	const root = typeof html === 'string' ? fragment(html) : (html.cloneNode(true) as Element);
	for (const el of Array.from(root.querySelectorAll('pre, script, style, template'))) el.remove();
	for (const el of Array.from(root.querySelectorAll('*'))) {
		if (INLINE.has(el.localName)) continue;
		el.before(' ');
		el.after(' ');
	}
	return root.textContent ?? '';
}

/** Counts by column object, kept while its HTML is the same: after a keystroke only that column is counted again. */
const counted = new WeakMap<Col, { html: string; stats: TextStats }>();

function colStats(col: Col): TextStats {
	const hit = counted.get(col);
	if (hit && hit.html === col.html) return hit.stats;
	const stats = countText(textOf(col.html));
	counted.set(col, { html: col.html, stats });
	return stats;
}

/** Words, characters and reading time for the page's text. */
export function docWordCount(doc: Doc): WordCount {
	let words = 0;
	let characters = 0;
	for (const row of doc.rows) {
		for (const col of row.cols) {
			if (col.kind !== 'rich') continue;
			const t = colStats(col);
			words += t.words;
			characters += t.characters;
		}
	}
	return { words, characters, readingMinutes: readingMinutes(words) };
}

/** The reading time as shown in the status bar. */
export function readingLabel(words: number): string {
	if (!words) return '';
	if (words < WORDS_PER_MINUTE) return 'under a minute';
	return `${readingMinutes(words)} min read`;
}

export interface OutlineItem {
	rowId: string;
	colId: string;
	/** Which heading of the column this is (for finding it in the canvas). */
	index: number;
	level: number;
	text: string;
	/** The level is more than one deeper than the heading before it. */
	skipped: boolean;
}

/** The page's headings in reading order (rows, then columns), with skipped levels marked. */
export function docOutline(doc: Doc): OutlineItem[] {
	const out: OutlineItem[] = [];
	let last = 0;
	for (const row of doc.rows) {
		for (const col of row.cols) {
			if (col.kind !== 'rich') continue;
			const heads = Array.from(fragment(col.html).querySelectorAll('h1,h2,h3,h4,h5,h6'));
			heads.forEach((el, index) => {
				const level = Number(el.tagName[1]);
				out.push({ rowId: row.id, colId: col.id, index, level, text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(), skipped: last > 0 && level > last + 1 });
				last = level;
			});
		}
	}
	return out;
}
