/**
 * Image alignment and size, on an image in the canvas (framework markup).
 *
 * Alignment is a neutral class (img-left, img-right, img-center) mapped to the
 * framework's own classes by its converter, plus inline style for what the
 * framework has no class for (the margin beside a float in Bootstrap 3).
 *
 * Size is `width: N%; height: auto`, a share of the column the image is in,
 * so it scales with the page, small images included. The width and height
 * attributes stay only as the image's natural size: they give browsers its
 * shape before it loads (no layout shift), and the inline width and
 * height: auto override them. (Older content may use max-width: N%; it is
 * read as the same size and written back as width.)
 */
import { DEFAULT_IMAGE_ALIGN_STYLE, NEUTRAL_FLUID_IMAGE, NEUTRAL_IMAGE_ALIGN, putOn, takeOff, type ImageAlign } from '../converters/classmap';
import type { Converter } from '../converters/types';
import type { Editor } from '../editor';

export type { ImageAlign };

export const IMAGE_ALIGNS: ImageAlign[] = ['none', 'left', 'center', 'right'];
export const ALIGN_LABEL: Record<ImageAlign, string> = { none: 'None', left: 'Left', center: 'Centre', right: 'Right' };

/** Smallest and largest share of the column an image can be given. */
export const MIN_PERCENT = 5;
export const MAX_PERCENT = 100;

const NEUTRALS = Object.values(NEUTRAL_IMAGE_ALIGN);

function tokens(el: Element): string[] {
	return (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

/** The inline style a converter adds for an alignment ('' for none). */
export function alignStyle(conv: Converter, align: ImageAlign): string {
	if (align === 'none') return '';
	return (conv.imageAlignStyle ? conv.imageAlignStyle[align] : DEFAULT_IMAGE_ALIGN_STYLE[align]) ?? '';
}

function tidyStyle(img: HTMLElement): void {
	if (!img.style.length || !(img.getAttribute('style') ?? '').trim()) img.removeAttribute('style');
}

/** The framework's full class set for an alignment (Bootstrap 5 left: float-start me-3 mb-3). */
export function alignClasses(conv: Converter, align: Exclude<ImageAlign, 'none'>, doc: Document = document): string[] {
	return conv.toFramework([NEUTRAL_IMAGE_ALIGN[align]], doc.createElement('img'));
}

/**
 * The classes that do the aligning, without the spacing: the float for left
 * and right (float-start), the whole set for centre (d-block mx-auto).
 */
function alignCore(conv: Converter, align: Exclude<ImageAlign, 'none'>, doc: Document): string[] {
	const all = alignClasses(conv, align, doc);
	return align === 'center' ? all : all.slice(0, 1);
}

/**
 * How an image is aligned, read from its classes: the framework's full set,
 * or just its float class (a Bootstrap 5 image with float-start alone).
 */
export function imageAlignOf(img: Element, conv: Converter): ImageAlign {
	const list = tokens(img);
	// A copy: reading the classes must not touch the image's style
	const neutral = conv.toNeutral(list, img.cloneNode(false) as Element);
	for (const k of ['left', 'right', 'center'] as const) if (neutral.includes(NEUTRAL_IMAGE_ALIGN[k])) return k;
	for (const k of ['left', 'right', 'center'] as const) {
		const core = alignCore(conv, k, img.ownerDocument);
		if (core.length && core.every((t) => list.includes(t))) return k;
	}
	return 'none';
}

/**
 * Align an image in the canvas (framework markup): the framework's classes
 * in place of any alignment it had (a full set, or a float class on its
 * own), and the inline style the framework needs for it. Style any alignment
 * added before is taken off first, when it is all still there; a margin of
 * the image's own is kept.
 */
export function setImageAlign(img: HTMLElement, align: ImageAlign, conv: Converter): void {
	const doc = img.ownerDocument;
	// To neutral (this also takes off the framework's style for the old alignment)
	let neutral = conv.toNeutral(tokens(img), img).filter((t) => !NEUTRALS.includes(t));
	const strip = new Set<string>();
	for (const k of ['left', 'right', 'center'] as const) for (const t of alignCore(conv, k, doc)) strip.add(t);
	neutral = neutral.filter((t) => !strip.has(t));
	for (const k of ['left', 'right', 'center'] as const) {
		takeOff(img, alignStyle(conv, k));
		takeOff(img, DEFAULT_IMAGE_ALIGN_STYLE[k]);
	}
	if (align !== 'none') neutral.push(NEUTRAL_IMAGE_ALIGN[align]);
	// Once each (a spacing class the image already had, say)
	const out = [...new Set(conv.toFramework(neutral, img))];
	if (out.length) img.setAttribute('class', out.join(' '));
	else img.removeAttribute('class');
	// For a converter that doesn't map images itself
	if (align !== 'none') putOn(img, alignStyle(conv, align));
	tidyStyle(img);
}

/** The image's width as a share of its column (width: N%, or an older max-width: N%), or null. */
export function imageWidthPercent(img: HTMLElement): number | null {
	const m = /^(\d+(?:\.\d+)?)%$/.exec(img.style.width.trim()) ?? /^(\d+(?:\.\d+)?)%$/.exec(img.style.maxWidth.trim());
	return m ? Number(m[1]) : null;
}

export function clampPercent(n: number): number {
	return Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, Math.round(n)));
}

export interface Natural {
	width: number;
	height: number;
}

/** The image's own size, when it has loaded. */
export function naturalSize(img: HTMLImageElement): Natural | null {
	return img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
}

/** A size: a share of the column, a number of pixels, or the image's own size (null). */
export type ImageSize = { percent: number } | { px: number; height?: number } | null;

/**
 * Size an image. A percentage becomes width: N%; height: auto, with the
 * width and height attributes set to the natural size (a shape hint only).
 * Pixels become the width attribute, with a height in proportion when the
 * shape is known (the same width keeps its height). null: its own size,
 * capped by the column, with the natural size as the hint.
 */
export function setImageSize(img: HTMLImageElement, size: ImageSize, natural: Natural | null = naturalSize(img)): void {
	const oldWidth = img.getAttribute('width');
	img.style.removeProperty('max-width');
	if (/%$/.test(img.style.width)) img.style.removeProperty('width');
	if (img.style.getPropertyValue('height') === 'auto') img.style.removeProperty('height');
	// The natural size as a shape hint, always with height: auto, so a site's
	// img { max-width: 100% } can't squash it
	const hint = () => {
		if (natural) {
			img.setAttribute('width', String(natural.width));
			img.setAttribute('height', String(natural.height));
			img.style.setProperty('height', 'auto');
		} else {
			img.removeAttribute('width');
			img.removeAttribute('height');
		}
	};
	if (size && 'percent' in size) {
		img.style.setProperty('width', `${clampPercent(size.percent)}%`);
		hint();
		img.style.setProperty('height', 'auto');
	} else if (size && 'px' in size) {
		const w = String(Math.round(size.px));
		const keep = oldWidth === w && img.hasAttribute('height');
		img.setAttribute('width', w);
		// The same width keeps the height it has (the author's); a new one gets its proportion
		const h = size.height ?? (keep ? Number(img.getAttribute('height')) : natural ? Math.round((size.px * natural.height) / natural.width) : 0);
		if (h) img.setAttribute('height', String(h));
		else img.removeAttribute('height');
	} else hint();
	tidyStyle(img);
}

/** The current size of an image, as setImageSize takes it. */
export function imageSizeOf(img: HTMLImageElement): ImageSize {
	const pct = imageWidthPercent(img);
	if (pct !== null) return { percent: pct };
	// Size attributes with height: auto are only the natural size, as a hint
	if (img.style.height === 'auto') return null;
	const w = Number(img.getAttribute('width'));
	return w > 0 ? { px: w } : null;
}

/** A short description of a size: "40%", "300 px", "Original". */
export function sizeLabel(size: ImageSize): string {
	if (!size) return 'Original';
	return 'percent' in size ? `${size.percent}%` : `${size.px} px`;
}

/**
 * The width a percentage size is a share of: the content width of the block
 * the image sits in (its paragraph, figure or column).
 */
export function containerWidth(img: HTMLElement): number {
	const win = img.ownerDocument.defaultView;
	let el = img.parentElement;
	while (el && win && /^(inline|contents)/.test(win.getComputedStyle(el).display) && el.parentElement) el = el.parentElement;
	if (!el || !win) return 0;
	const cs = win.getComputedStyle(el);
	return el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
}

/**
 * Point an image at a new file, keeping its alt text, classes and style.
 * A pixel width keeps its width with the new shape's height; otherwise the
 * size hints become the new file's.
 */
export function replaceImageSrc(img: HTMLImageElement, src: string, natural: Natural | null): void {
	const size = imageSizeOf(img);
	img.setAttribute('src', src);
	setImageSize(img, size && 'px' in size ? { px: size.px } : size, natural);
}

/**
 * Take an image out, with a link that only wrapped it. The caret goes where
 * it was. Returns the range to put the caret at.
 */
export function removeImage(img: HTMLImageElement): Range {
	const doc = img.ownerDocument;
	let target: Element = img;
	const parent = img.parentElement;
	if (parent?.tagName === 'A' && !parent.textContent?.trim() && parent.querySelectorAll('img').length === 1) target = parent;
	const block = target.parentElement!;
	const r = doc.createRange();
	r.setStartBefore(target);
	r.collapse(true);
	target.remove();
	// An emptied paragraph keeps a line to type on
	if (block.matches('p, div, li, figure, h1, h2, h3, h4, h5, h6') && !block.textContent?.trim() && !block.querySelector('img, video, iframe, table, br')) {
		if (block.tagName === 'FIGURE') {
			const p = doc.createElement('p');
			p.append(doc.createElement('br'));
			block.replaceWith(p);
			r.setStart(p, 0);
		} else {
			block.append(doc.createElement('br'));
			r.setStart(block, 0);
		}
		r.collapse(true);
	}
	return r;
}

export interface ImageSpec {
	src: string;
	alt: string;
	/** A share of the column (width: N%), pixels, or the image's own size (null or left out). */
	size?: ImageSize;
	/** The image's own size, when known (the dialog's preview, the file picker). */
	natural?: Natural | null;
	/** The author's own classes, in place of those it had (left out: kept as they are). */
	classes?: string[];
	/** The author's own inline style, in place of what it had (left out: kept as it is). */
	style?: string;
}

/**
 * Style properties the editor sets on an image (the size, and the float
 * alignment's classes stand for). The author's style can't set them: they
 * have the Width field and Align.
 */
export const MANAGED_STYLE = ['width', 'max-width', 'height', 'float'];

/** Each declaration of a style string, longhand, with its priority. */
function declarations(doc: Document, css: string): Array<[string, string, string]> {
	if (!css.trim()) return [];
	const probe = doc.createElement('span');
	probe.setAttribute('style', css);
	const out: Array<[string, string, string]> = [];
	for (let i = 0; i < probe.style.length; i++) {
		const prop = probe.style[i];
		out.push([prop, probe.style.getPropertyValue(prop), probe.style.getPropertyPriority(prop)]);
	}
	return out;
}

/**
 * The author's own inline style on an image: all but the size and the
 * style its alignment adds (the margin beside a float, where the framework
 * has no class for it).
 */
export function customStyleOf(img: HTMLElement, conv: Converter): string {
	const copy = img.cloneNode(false) as HTMLElement;
	for (const p of MANAGED_STYLE) copy.style.removeProperty(p);
	const align = imageAlignOf(img, conv);
	if (align !== 'none') {
		takeOff(copy, alignStyle(conv, align));
		takeOff(copy, DEFAULT_IMAGE_ALIGN_STYLE[align]);
	}
	return copy.style.cssText.trim();
}

/** Why typed inline style can't be used, or null when it can. */
export function styleProblem(css: string, doc: Document = document): string | null {
	for (const raw of css.split(';')) {
		const part = raw.trim();
		if (!part) continue;
		const m = /^(--[\w-]+|-?[a-zA-Z][a-zA-Z-]*)\s*:\s*(\S[\s\S]*)$/.exec(part);
		if (!m) return `“${part}” isn’t a CSS declaration. Write property: value, separated by semicolons.`;
		const prop = m[1].toLowerCase();
		if (MANAGED_STYLE.includes(prop)) return prop === 'float' ? 'Use Align in the image bar to float the image.' : `Set the ${prop} with the Width field (or Size in the image bar).`;
		if (!declarations(doc, part).length) return `“${part}” isn’t CSS this browser understands. Check the property name and value.`;
	}
	return null;
}

/**
 * Give an image the author's own inline style in place of what it had,
 * keeping the size and alignment style the editor manages.
 */
export function setCustomStyle(img: HTMLElement, css: string, conv: Converter): void {
	const doc = img.ownerDocument;
	for (const [prop] of declarations(doc, customStyleOf(img, conv))) img.style.removeProperty(prop);
	for (const [prop, value, priority] of declarations(doc, css)) {
		if (MANAGED_STYLE.includes(prop)) continue;
		img.style.setProperty(prop, value, priority);
	}
	// An alignment margin the author's style replaced comes back when it goes
	const align = imageAlignOf(img, conv);
	if (align !== 'none') putOn(img, alignStyle(conv, align));
	tidyStyle(img);
}

/**
 * The classes the editor manages on this image: its alignment's full set
 * (Bootstrap 5 left: float-start me-3 mb-3), the fluid image class and the
 * neutral alignment classes. The rest, bf- markers aside, are the author's.
 */
function managedOn(img: Element, conv: Converter): Set<string> {
	const doc = img.ownerDocument;
	const out = new Set<string>([...conv.toFramework([NEUTRAL_FLUID_IMAGE], doc.createElement('img')), ...NEUTRALS]);
	const align = imageAlignOf(img, conv);
	if (align !== 'none') for (const t of alignClasses(conv, align, doc)) out.add(t);
	return out;
}

/** The author's own classes on an image: all but alignment, fit and the editor's markers. */
export function customClassesOf(img: Element, conv: Converter): string[] {
	const managed = managedOn(img, conv);
	return tokens(img).filter((t) => !managed.has(t) && !t.startsWith('bf-'));
}

/**
 * Whether typed classes would do the editor's work: the fluid image class,
 * or all of the classes that align an image one way (float-start; d-block
 * mx-auto). Returns a message, or null.
 */
export function managedClassProblem(names: string[], conv: Converter, doc: Document = document): string | null {
	const fluid = conv.toFramework([NEUTRAL_FLUID_IMAGE], doc.createElement('img'));
	const hit = names.find((n) => fluid.includes(n) || NEUTRALS.includes(n));
	if (hit) return `“${hit}” is set by the editor. Leave it out.`;
	for (const k of ['left', 'right', 'center'] as const) {
		const core = alignCore(conv, k, doc);
		if (core.length && core.every((t) => names.includes(t))) return `${core.map((t) => `“${t}”`).join(' and ')} ${core.length === 1 ? 'aligns' : 'align'} the image. Use Align in the image bar instead.`;
	}
	return null;
}

/** Class names typed by the author: split on spaces (or commas), each once. */
export function parseClassList(text: string): string[] {
	return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

/** Why a typed class name can't be used, or null when it can. */
export function classNameProblem(name: string): string | null {
	if (/["'<>=`\\]/.test(name)) return `“${name}” has a character a class name can’t have (quotes, < > = or a backslash).`;
	if (name.startsWith('bf-')) return `“${name}” starts with bf-, which the editor keeps for itself.`;
	return null;
}

/**
 * Give an image the author's own classes in place of the ones it had,
 * leaving alignment, fit and the editor's markers where they are.
 */
export function setCustomClasses(img: HTMLElement, classes: string[], conv: Converter): void {
	const managed = managedOn(img, conv);
	const kept = tokens(img).filter((t) => managed.has(t) || t.startsWith('bf-'));
	const out = [...new Set([...kept, ...classes.filter((t) => !managed.has(t) && !t.startsWith('bf-'))])];
	if (out.length) img.setAttribute('class', out.join(' '));
	else img.removeAttribute('class');
}

/**
 * Let an image shrink to fit its column: the framework's fluid image class
 * (img-fluid, img-responsive, max-w-full h-auto, bf-img, ...).
 */
export function fluidImage(img: HTMLImageElement, converter: Converter): void {
	for (const c of converter.toFramework([NEUTRAL_FLUID_IMAGE])) img.classList.add(c);
}

/** Insert an image at the selection (replacing it), as it is, the caret after it. */
export function insertImage(d: Document, content: Element, img: HTMLImageElement): void {
	const sel = d.getSelection();
	const r = sel?.rangeCount && content.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
	if (!r) return void content.append(img);
	if (!r.collapsed) r.deleteContents();
	r.insertNode(img);
	const after = d.createRange();
	after.setStartAfter(img);
	sel!.removeAllRanges();
	sel!.addRange(after);
}

export function applyImage(editor: Editor, spec: ImageSpec, existing: HTMLImageElement | null): boolean {
	return editor.runText(existing ? 'Edit image' : 'Insert image', (d, content) => {
		const target = (existing && content.contains(existing) ? existing : d.createElement('img')) as HTMLImageElement;
		target.setAttribute('src', spec.src);
		target.setAttribute('alt', spec.alt);
		setImageSize(target, spec.size ?? null, spec.natural ?? (target === existing ? naturalSize(target) : null));
		if (editor.options.fluidImages) fluidImage(target, editor.converter);
		if (spec.classes) setCustomClasses(target, spec.classes, editor.converter);
		if (spec.style !== undefined) setCustomStyle(target, spec.style, editor.converter);
		if (target !== existing) {
			target.classList.remove('bf-selected');
			insertImage(d, content, target);
		}
	});
}
