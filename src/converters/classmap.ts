/**
 * Utility class mapping between the neutral vocabulary and a framework.
 *
 * Neutral vocabulary (what the model stores):
 *   hidden-xs ... hidden-xxl         hidden in that width range only
 *   button primary / button accent   the two standard buttons
 *   img-fluid                        an image that shrinks to fit its column
 *   img-left / img-right / img-center an image floated left or right (text
 *                                    wraps round it), or centred on its own line
 *   table                            a table styled as the framework styles tables
 *   table-striped, table-bordered,   a table style (on `<table>` only): striped rows,
 *   table-borderless, table-hover,   borders on all cells, no borders, the row under
 *   table-compact, table-stack       the pointer highlighted, compact rows, cells
 *                                    stacked on small screens
 *
 * "Visible only in range X" is stored as hidden in every other range, so each
 * visibility state has exactly one neutral form and round trips are exact.
 *
 * A framework with fewer ranges (Bootstrap 3 stops at lg) has a top range
 * that runs on to the widest screens, so its "hidden-lg" is neutral
 * hidden-lg + hidden-xl + hidden-xxl. A neutral state it can't express (hidden
 * at xl only) keeps its neutral classes rather than guessing.
 */

export type Range = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl';
export const RANGES: readonly Range[] = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'];
export const NEUTRAL_HIDDEN: Record<Range, string> = {
	xs: 'hidden-xs',
	sm: 'hidden-sm',
	md: 'hidden-md',
	lg: 'hidden-lg',
	xl: 'hidden-xl',
	xxl: 'hidden-xxl',
};

/** Visibility done with one class per range (fusionCSS, Bootstrap 3, Foundation). */
export interface ClassVisibility {
	kind: 'classes';
	/** A class per range the framework has; it must include xs. */
	hidden: Partial<Record<Range, string>>;
	/** "Visible only in this range" classes, if the framework has them. */
	visible?: Partial<Record<Range, string>>;
}

/** Visibility done with responsive display utilities (Bootstrap 5, Tailwind). */
export interface DisplayVisibility {
	kind: 'display';
	/** Ranges the framework has, smallest first, starting with xs. Default xs-lg. */
	ranges?: readonly Range[];
	/** Class that sets `display` (none or block) from a range up. */
	token(range: Range, display: 'none' | 'block'): string;
	/**
	 * Recognise any display class. `range` is null for breakpoints the model
	 * does not know, which stops the mapping for that element.
	 */
	parse(token: string): { range: Range | null; display: string } | null;
}

/** The framework's ranges, smallest first. */
function frameworkRanges(vis: ClassVisibility | DisplayVisibility): Range[] {
	if (vis.kind === 'classes') return RANGES.filter((r) => vis.hidden[r] !== undefined);
	return RANGES.filter((r) => (vis.ranges ?? ['xs', 'sm', 'md', 'lg']).includes(r));
}

/** The neutral ranges a framework range covers: up to its next range. */
function coverOf(fr: Range[], r: Range): Range[] {
	const i = fr.indexOf(r);
	const from = RANGES.indexOf(r);
	const to = i + 1 < fr.length ? RANGES.indexOf(fr[i + 1]) : RANGES.length;
	return RANGES.slice(from, to);
}

/** The neutral class for an image that shrinks to fit its column. */
export const NEUTRAL_FLUID_IMAGE = 'img-fluid';

/** The neutral class for a table styled the framework's way (on `<table>` only). */
export const NEUTRAL_TABLE = 'table';

/** The neutral table styles, by name (on `<table>` only). */
export const NEUTRAL_TABLE_STYLE = {
	striped: 'table-striped',
	bordered: 'table-bordered',
	borderless: 'table-borderless',
	hover: 'table-hover',
	compact: 'table-compact',
	stack: 'table-stack',
} as const;
export type TableStyleName = keyof typeof NEUTRAL_TABLE_STYLE;
/**
 * A table that turns off the stripes its framework draws by default
 * (Foundation 6's `unstriped`), kept where it was among the classes. Only
 * such a framework writes it; every other drops it.
 */
const NEUTRAL_UNSTRIPED = 'table-unstriped';
const TABLE_STYLE_NAMES = Object.keys(NEUTRAL_TABLE_STYLE) as TableStyleName[];

/** How an image sits in its column. */
export type ImageAlign = 'none' | 'left' | 'right' | 'center';
/** The neutral classes for an aligned image. */
export const NEUTRAL_IMAGE_ALIGN: Record<Exclude<ImageAlign, 'none'>, string> = {
	left: 'img-left',
	right: 'img-right',
	center: 'img-center',
};

/**
 * Inline style for what a framework's classes leave out (the margin beside a
 * float, when the framework has no spacing utilities). Used when nothing is
 * configured: the neutral classes, styled inline.
 */
export const DEFAULT_IMAGE_ALIGN_STYLE: Record<Exclude<ImageAlign, 'none'>, string> = {
	left: 'margin: 0 1rem 1rem 0',
	right: 'margin: 0 0 1rem 1rem',
	center: 'display: block; margin-left: auto; margin-right: auto',
};
/** The margin beside a floated image, for frameworks without spacing utilities. */
export const IMAGE_FLOAT_MARGIN = DEFAULT_IMAGE_ALIGN_STYLE;

export interface ImageAlignConfig {
	/** The framework's classes for each alignment (neutral img-left, img-right, img-center). */
	left: string[];
	right: string[];
	center: string[];
	/**
	 * Inline style the editor adds with the classes, for what the framework
	 * has no class for (the margin beside a float in Bootstrap 3).
	 */
	style?: Partial<Record<Exclude<ImageAlign, 'none'>, string>>;
}

export interface UtilityConfig {
	/** [neutral tokens, framework tokens] pairs. */
	buttons?: Array<[string[], string[]]>;
	/** The framework's classes for a fluid image (neutral img-fluid). Default img-fluid. */
	image?: string[];
	/** The framework's classes for an aligned image. Default: the neutral classes, with inline style. */
	imageAlign?: ImageAlignConfig;
	/**
	 * The framework's classes for a table (neutral `table`), e.g. Bootstrap's
	 * `table`. An empty list when the framework styles bare tables (written
	 * without a class). Default: the neutral class.
	 */
	table?: string[];
	/**
	 * The framework's class for each neutral table style (`striped`, `bordered`,
	 * ...). A style left out is one the framework lacks: it is dropped when a
	 * table is written in this framework. Default: the neutral classes.
	 */
	tableClasses?: Partial<Record<TableStyleName, string>>;
	/**
	 * The class that turns off the stripes the framework draws on every table
	 * (Foundation 6's `unstriped`). With it, a table without the class reads
	 * as striped, and one that isn't striped is written with it.
	 */
	unstriped?: string;
	/**
	 * The framework stripes every table and has no class to turn it off
	 * (Foundation 5): every table reads as striped, and stripes are never written.
	 */
	alwaysStriped?: boolean;
	visibility?: ClassVisibility | DisplayVisibility;
	/** Styles offered for a link in the link dialog (framework classes), if the framework has buttons. */
	linkStyles?: Array<{ name: string; value: string }>;
	/** Table styles offered in the table dialog as on/off choices (framework classes, e.g. `table-striped`). */
	tableStyles?: Array<{ name: string; value: string }>;
}

/**
 * Maps class lists. Given the element (an image), it also maps image
 * alignment, adding or taking off the inline style that goes with it.
 */
export interface ClassMapper {
	toFramework(tokens: string[], el?: Element): string[];
	toNeutral(tokens: string[], el?: Element): string[];
}

/** Each longhand property of a style string, as the browser writes it. */
export function styleDeclarations(doc: Document, css: string): Array<[string, string]> {
	if (!css) return [];
	const probe = doc.createElement('span');
	probe.setAttribute('style', css);
	const out: Array<[string, string]> = [];
	for (let i = 0; i < probe.style.length; i++) {
		const prop = probe.style[i];
		out.push([prop, probe.style.getPropertyValue(prop)]);
	}
	return out;
}

function tidyStyle(el: HTMLElement): void {
	if (!el.style.length || !(el.getAttribute('style') ?? '').trim()) el.removeAttribute('style');
}

/** Take off a style the editor wrote, only when all of it is still there as written. */
export function takeOff(el: HTMLElement, css: string): void {
	const list = styleDeclarations(el.ownerDocument, css);
	if (!list.length || !list.every(([prop, value]) => el.style.getPropertyValue(prop) === value)) return;
	for (const [prop] of list) el.style.removeProperty(prop);
	tidyStyle(el);
}

/** Add a style, unless the element sets any of its properties itself. */
export function putOn(el: HTMLElement, css: string): void {
	const list = styleDeclarations(el.ownerDocument, css);
	if (!list.length || list.some(([prop]) => el.style.getPropertyValue(prop) !== '')) return;
	for (const [prop, value] of list) el.style.setProperty(prop, value);
}

/**
 * Replace groups of tokens in place: the replacement goes where the first
 * consumed token was, so the order of the other classes is kept.
 */
class Rewriter {
	private used: boolean[];
	private inserts = new Map<number, string[]>();
	constructor(private list: string[]) {
		this.used = list.map(() => false);
	}
	/** Indexes of unconsumed tokens matching every wanted token, or null. */
	find(wanted: string[]): number[] | null {
		const idx: number[] = [];
		for (const w of wanted) {
			const i = this.list.findIndex((t, j) => t === w && !this.used[j] && !idx.includes(j));
			if (i < 0) return null;
			idx.push(i);
		}
		return idx;
	}
	replace(idx: number[], withTokens: string[]): void {
		if (!idx.length) return;
		for (const i of idx) this.used[i] = true;
		const at = Math.min(...idx);
		this.inserts.set(at, [...(this.inserts.get(at) ?? []), ...withTokens]);
	}
	indexWhere(fn: (t: string, i: number) => boolean): number[] {
		return this.list.map((t, i) => (!this.used[i] && fn(t, i) ? i : -1)).filter((i) => i >= 0);
	}
	result(): string[] {
		const out: string[] = [];
		this.list.forEach((t, i) => {
			const ins = this.inserts.get(i);
			if (ins) out.push(...ins);
			if (!this.used[i]) out.push(t);
		});
		return out;
	}
}

function hiddenTokens(hidden: Set<Range>): string[] {
	return RANGES.filter((r) => hidden.has(r)).map((r) => NEUTRAL_HIDDEN[r]);
}

export function makeClassMapper(cfg: UtilityConfig): ClassMapper {
	const buttons: Array<[string[], string[]]> = [...(cfg.buttons ?? [])];
	if (cfg.image) buttons.push([[NEUTRAL_FLUID_IMAGE], cfg.image]);
	// Alignment before visibility: Bootstrap's d-block and Tailwind's block
	// belong to centring there, not to a display rule
	// (on images only: Foundation 5's left and Tailwind's block mx-auto mean
	// other things on other elements)
	const align = cfg.imageAlign;
	const aligns = (['left', 'right', 'center'] as const).map((k) => ({
		k,
		neutral: NEUTRAL_IMAGE_ALIGN[k],
		fw: align ? align[k] : [NEUTRAL_IMAGE_ALIGN[k]],
		style: align ? (align.style?.[k] ?? '') : DEFAULT_IMAGE_ALIGN_STYLE[k],
	}));
	const isImg = (el?: Element) => el?.tagName === 'IMG';
	const isTable = (el?: Element) => el?.tagName === 'TABLE';
	const table = cfg.table ?? [NEUTRAL_TABLE];
	const tableStyles = TABLE_STYLE_NAMES.map((k) => ({
		neutral: NEUTRAL_TABLE_STYLE[k],
		fw: cfg.tableClasses ? cfg.tableClasses[k] : NEUTRAL_TABLE_STYLE[k],
	}));
	const striped = NEUTRAL_TABLE_STYLE.striped;
	const vis = cfg.visibility;

	return {
		toFramework(list, el) {
			const rw = new Rewriter(list);
			for (const [neutral, fw] of buttons) {
				const idx = rw.find(neutral);
				if (idx) rw.replace(idx, fw);
			}
			if (isImg(el)) {
				for (const a of aligns) {
					const idx = rw.find([a.neutral]);
					if (!idx) continue;
					rw.replace(idx, a.fw);
					// What the framework has no class for, unless the image has its own
					putOn(el as HTMLElement, a.style);
				}
			}
			let unstripe = false;
			if (isTable(el)) {
				// Striped by default: a table without stripes says so (where the table class goes)
				unstripe = !!cfg.unstriped && !list.includes(striped) && !list.includes(cfg.unstriped) && !list.includes(NEUTRAL_UNSTRIPED);
				const idx = rw.find([NEUTRAL_TABLE]);
				if (idx) {
					rw.replace(idx, unstripe ? [...table, cfg.unstriped!] : table);
					unstripe = false;
				}
				// Each style as the framework writes it, or dropped when it has none
				for (const st of tableStyles) {
					const i = rw.find([st.neutral]);
					if (!i) continue;
					// Stripes in a framework that stripes every table: nothing to write
					rw.replace(i, st.fw && !(cfg.unstriped && st.neutral === striped) ? [st.fw] : []);
				}
				const u = rw.find([NEUTRAL_UNSTRIPED]);
				if (u) rw.replace(u, cfg.unstriped ? [cfg.unstriped] : []);
			}
			if (vis) {
				const idx = rw.indexWhere((t) => RANGES.some((r) => NEUTRAL_HIDDEN[r] === t));
				if (idx.length) {
					const hidden = new Set(RANGES.filter((r) => idx.some((i) => list[i] === NEUTRAL_HIDDEN[r])));
					const out = renderVisibility(vis, hidden);
					if (out) rw.replace(idx, out);
				}
			}
			const out = rw.result();
			if (unstripe) out.push(cfg.unstriped!);
			return out;
		},

		toNeutral(list, el) {
			const rw = new Rewriter(list);
			for (const [neutral, fw] of buttons) {
				const idx = rw.find(fw);
				if (idx) rw.replace(idx, neutral);
			}
			if (isImg(el)) {
				for (const a of aligns) {
					const idx = rw.find(a.fw);
					if (!idx) continue;
					rw.replace(idx, [a.neutral]);
					// The neutral form has no inline margin: take off the one written for this framework
					takeOff(el as HTMLElement, a.style);
				}
			}
			// Every table in a framework that styles bare tables is a neutral table;
			// in one with a class for it, a table without the class stays bare
			let addTable = false;
			let addStriped = false;
			if (isTable(el)) {
				if (table.length) {
					const idx = rw.find(table);
					if (idx) rw.replace(idx, [NEUTRAL_TABLE]);
				} else addTable = !list.includes(NEUTRAL_TABLE);
				for (const st of tableStyles) {
					if (!st.fw) continue;
					const i = rw.find([st.fw]);
					if (i) rw.replace(i, [st.neutral]);
				}
				if (cfg.unstriped) {
					const i = rw.find([cfg.unstriped]);
					if (i) rw.replace(i, [NEUTRAL_UNSTRIPED]);
					else addStriped = !list.includes(striped);
				} else if (cfg.alwaysStriped) addStriped = !list.includes(striped);
			}
			if (vis?.kind === 'classes') {
				const fr = frameworkRanges(vis);
				const hidden = new Set<Range>();
				const visible = new Set<Range>();
				const idx = rw.indexWhere((t) => {
					const h = fr.find((r) => vis.hidden[r] === t);
					const v = vis.visible && fr.find((r) => vis.visible![r] === t);
					if (h) for (const n of coverOf(fr, h)) hidden.add(n);
					if (v) for (const n of coverOf(fr, v)) visible.add(n);
					return !!(h || v);
				});
				if (visible.size) for (const r of RANGES) if (!visible.has(r)) hidden.add(r);
				if (idx.length) rw.replace(idx, hiddenTokens(hidden));
			} else if (vis?.kind === 'display') {
				const found: Array<{ i: number; range: Range | null; display: string }> = [];
				rw.indexWhere((t, i) => {
					const p = vis.parse(t);
					if (p) found.push({ i, ...p });
					return !!p;
				});
				const simple = found.every((f) => f.range && (f.display === 'none' || f.display === 'block'));
				const fr = frameworkRanges(vis);
				if (found.length && simple && found.some((f) => f.display === 'none') && found.every((f) => fr.includes(f.range!))) {
					const hidden = new Set<Range>();
					let shown = true;
					for (const r of fr) {
						const f = found.find((x) => x.range === r);
						if (f) shown = f.display !== 'none';
						if (!shown) for (const n of coverOf(fr, r)) hidden.add(n);
					}
					rw.replace(
						found.map((f) => f.i),
						hiddenTokens(hidden),
					);
				}
			}
			const out = rw.result();
			if (addTable) out.unshift(NEUTRAL_TABLE);
			if (addStriped) out.push(striped);
			return out;
		},
	};
}

/**
 * Framework classes for a neutral hidden set, or null when the framework's
 * ranges can't express it (part of one framework range hidden).
 */
function renderVisibility(vis: ClassVisibility | DisplayVisibility, hidden: Set<Range>): string[] | null {
	const fr = frameworkRanges(vis);
	const state = new Map<Range, boolean>();
	for (const r of fr) {
		const cover = coverOf(fr, r);
		const n = cover.filter((x) => hidden.has(x)).length;
		if (n && n !== cover.length) return null;
		state.set(r, n === 0);
	}
	if (vis.kind === 'classes') {
		const shown = fr.filter((r) => state.get(r));
		if (vis.visible && shown.length === 1 && vis.visible[shown[0]]) return [vis.visible[shown[0]]!];
		return fr.filter((r) => !state.get(r)).map((r) => vis.hidden[r]!);
	}
	const out: string[] = [];
	let shown = true;
	for (const r of fr) {
		const want = state.get(r)!;
		if (want !== shown) out.push(vis.token(r, want ? 'block' : 'none'));
		shown = want;
	}
	return out;
}
