import type { Breakpoint, Col, Doc, Row } from '../model/types';
import type { NamedValue, SiteTheme } from '../types';

export interface RenderOptions {
	/**
	 * Wrap raw HTML/JavaScript in `<!--bf:raw-->` comments so it is recognised
	 * as raw code when loaded again. Default true.
	 */
	rawMarkers?: boolean;
}

export interface ParseContext {
	/** Verbatim raw code, referenced from `<!--bf:raw:N-->` placeholders. */
	raws?: string[];
}

/**
 * A converter turns the neutral model into one framework's markup and back.
 * Build one with `createGridConverter` or implement the interface directly.
 */
export interface Converter {
	id: string;
	name: string;
	/** Columns in this framework's grid (12 unless configured otherwise). */
	columns?: number;
	/**
	 * Breakpoints the framework has classes for, starting with 'base'.
	 * Spans at other breakpoints are left out on render (the next smaller
	 * one applies). Default base, sm, md, lg.
	 */
	breakpoints?: readonly Breakpoint[];
	/**
	 * The same converter for a grid built with another column count (a site
	 * compiled with 24 columns, say). Omit it when the grid size is fixed.
	 */
	withColumns?(columns: number): Converter;
	/** How sites built with this framework usually switch light/dark, if they have a convention. */
	siteTheme?: SiteTheme;
	/** CSS the canvas needs for this framework's grid, if it is not a host stylesheet. */
	stylesheet?: string;
	/** 0..1 confidence that the markup under `root` was made for this framework. */
	detect(root: Element): number;
	/** Markup -> model. Unrecognised markup is wrapped, never dropped. */
	parse(root: Element, ctx?: ParseContext): Doc;
	/** Model -> markup. Spans are rescaled when the document's grid size differs. */
	render(doc: Doc, opts?: RenderOptions): string;
	/** Full class attribute for a row element (grid classes plus the row's own). */
	rowClass(row: Row): string;
	/** Full class attribute for a column element (span classes plus the column's own). */
	colClass(col: Col): string;
	/**
	 * The breakpoint below which this row's columns are stacked, when they can
	 * be stacked last first (`Row.reverse`) in this framework; otherwise null.
	 */
	reverseAt?(row: Row): Breakpoint | null;
	/** CSS the canvas adds for this framework (never written to the page). */
	canvasCss?: string;
	/**
	 * Inline style the editor adds to an aligned image, for what the
	 * framework's classes leave out (the margin beside a float when it has no
	 * spacing utilities). Undefined: the neutral classes styled inline.
	 */
	imageAlignStyle?: Partial<Record<'left' | 'right' | 'center', string>>;
	/**
	 * Styles for a link in this framework's own classes, offered in the link
	 * dialog next to a plain link: `{ name: 'Primary button', value: 'btn btn-primary' }`.
	 * Omit it when the framework has no button classes of its own.
	 */
	linkStyles?: NamedValue[];
	/**
	 * Table styles in this framework's own classes, offered in Table
	 * properties as on/off choices that combine: `{ name: 'Striped rows',
	 * value: 'table-striped' }`. Omit it when the framework has none.
	 */
	tableStyles?: NamedValue[];
	/** Map neutral utility classes (visibility, buttons) to this framework's. */
	toFramework(tokens: string[], el?: Element): string[];
	/** Map this framework's utility classes to the neutral vocabulary. */
	toNeutral(tokens: string[], el?: Element): string[];
	/** Apply the utility mapping to every element in an HTML fragment. */
	mapHtml(html: string, direction: 'out' | 'in'): string;
}
