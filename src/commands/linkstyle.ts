/**
 * Link styles: the classes that make a link look like a button (or whatever
 * the framework or the host offers). A style is a list of classes, so a link
 * "has" a style when it carries all of them; the most specific match wins
 * (`button primary` over `button`).
 */
import type { NamedValue } from '../types';

const words = (value: string): string[] => value.split(/\s+/).filter(Boolean);

/** The style a link's classes show, or null for a plain link (or classes that are not a style). */
export function matchLinkStyle(classes: Iterable<string>, styles: NamedValue[]): NamedValue | null {
	const have = new Set(classes);
	let best: NamedValue | null = null;
	let bestSize = 0;
	for (const s of styles) {
		const tokens = words(s.value);
		if (tokens.length > bestSize && tokens.every((t) => have.has(t))) {
			best = s;
			bestSize = tokens.length;
		}
	}
	return best;
}

/**
 * The link's classes with its current style swapped for another (null: a
 * plain link). Only the old style's classes go; every other class stays.
 */
export function swapLinkStyle(classes: string[], styles: NamedValue[], next: NamedValue | null): string[] {
	const current = matchLinkStyle(classes, styles);
	const gone = new Set(current ? words(current.value) : []);
	const out = classes.filter((c) => !gone.has(c));
	for (const t of next ? words(next.value) : []) if (!out.includes(t)) out.push(t);
	return out;
}

/** Apply a style to a link element, tidying an empty class attribute. */
export function setLinkStyle(a: Element, styles: NamedValue[], next: NamedValue | null): void {
	const classes = swapLinkStyle(Array.from(a.classList), styles, next);
	if (classes.length) a.setAttribute('class', classes.join(' '));
	else a.removeAttribute('class');
}
