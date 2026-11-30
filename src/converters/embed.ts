/**
 * Responsive embeds (a video or map in a box of a fixed shape) in each
 * framework's markup.
 *
 * Neutral form (what the model stores, and what the CSS grid converter writes):
 *
 *   <div class="bf-embed bf-embed-16x9"><iframe src="…" title="…"></iframe></div>
 *
 * with the shape 16x9, 4x3, 1x1 or 9x16. A converter describes its wrapper
 * with an EmbedConfig; one without keeps the neutral classes.
 */
import { fragment, tokens } from './html';

export type EmbedRatio = '16x9' | '4x3' | '1x1' | '9x16';
export const EMBED_RATIOS: readonly EmbedRatio[] = ['16x9', '4x3', '1x1', '9x16'];
export const NEUTRAL_EMBED = 'bf-embed';
export const neutralRatioClass = (r: EmbedRatio) => `${NEUTRAL_EMBED}-${r}`;

export interface EmbedConfig {
	/** Classes every wrapper has. Empty when a ratio class says it all (Tailwind's aspect-video). */
	wrapper: string[];
	/** The framework's classes for each shape ([] for the wrapper's own shape). */
	ratios: Partial<Record<EmbedRatio, string[]>>;
	/** Inline style for a shape without a class. */
	style?: Partial<Record<EmbedRatio, string>>;
	/** The shape of a wrapper with neither (default 16x9). */
	default?: EmbedRatio;
	/** Classes on the iframe (Bootstrap 3's embed-responsive-item). */
	item?: string[];
}

/** "a: 1; b: 2" as normalised declarations. */
function decls(style: string | null): string[] {
	return (style ?? '')
		.split(';')
		.map((d) => {
			const i = d.indexOf(':');
			return i < 0 ? '' : `${d.slice(0, i).trim().toLowerCase()}: ${d.slice(i + 1).trim().replace(/\s+/g, ' ')}`;
		})
		.filter(Boolean);
}

function setStyle(el: Element, list: string[]): void {
	if (list.length) el.setAttribute('style', list.join('; '));
	else el.removeAttribute('style');
}

function setClass(el: Element, list: string[]): void {
	if (list.length) el.setAttribute('class', list.join(' '));
	else el.removeAttribute('class');
}

/** The one iframe a wrapper holds (whitespace aside), or null. */
export function wrappedIframe(el: Element): HTMLIFrameElement | null {
	if (el.tagName !== 'DIV' || el.children.length !== 1 || el.children[0].tagName !== 'IFRAME') return null;
	for (const n of Array.from(el.childNodes)) if (n.nodeType === 3 && (n.textContent ?? '').trim()) return null;
	return el.children[0] as HTMLIFrameElement;
}

/** The neutral shape of a neutral wrapper, or null when it isn't one. */
export function neutralRatioOf(el: Element): EmbedRatio | null {
	const cls = tokens(el.getAttribute('class'));
	if (!cls.includes(NEUTRAL_EMBED) || !wrappedIframe(el)) return null;
	return EMBED_RATIOS.find((r) => cls.includes(neutralRatioClass(r))) ?? '16x9';
}

/** Neutral wrapper -> framework markup, in place. */
function toFramework(el: Element, cfg: EmbedConfig): boolean {
	const ratio = neutralRatioOf(el);
	if (!ratio) return false;
	const rest = tokens(el.getAttribute('class')).filter((t) => t !== NEUTRAL_EMBED && !EMBED_RATIOS.some((r) => t === neutralRatioClass(r)));
	const own = cfg.ratios[ratio];
	setClass(el, [...cfg.wrapper, ...(own ?? []), ...rest]);
	const extra = own ? '' : (cfg.style?.[ratio] ?? '');
	if (extra) {
		const list = decls(el.getAttribute('style'));
		if (!list.includes(decls(extra)[0])) setStyle(el, [...list, ...decls(extra)]);
	}
	const frame = wrappedIframe(el)!;
	if (cfg.item?.length) setClass(frame, [...cfg.item, ...tokens(frame.getAttribute('class')).filter((t) => !cfg.item!.includes(t))]);
	return true;
}

/** A framework wrapper -> the neutral form, in place. */
function toNeutral(el: Element, cfg: EmbedConfig): boolean {
	const frame = wrappedIframe(el);
	if (!frame) return false;
	const cls = tokens(el.getAttribute('class'));
	const has = (list: string[]) => list.every((t) => cls.includes(t));
	const withClass = EMBED_RATIOS.filter((r) => cfg.ratios[r]?.length && has(cfg.ratios[r]!));
	if (cfg.wrapper.length ? !has(cfg.wrapper) : !withClass.length) return false;
	let ratio: EmbedRatio | undefined = withClass[0];
	let style = decls(el.getAttribute('style'));
	if (!ratio) {
		ratio = EMBED_RATIOS.find((r) => cfg.style?.[r] && style.includes(decls(cfg.style[r]!)[0]));
		if (ratio) style = style.filter((d) => d !== decls(cfg.style![ratio!]!)[0]);
	}
	ratio ??= EMBED_RATIOS.find((r) => cfg.ratios[r] && !cfg.ratios[r]!.length) ?? cfg.default ?? '16x9';
	const used = [...cfg.wrapper, ...(cfg.ratios[ratio] ?? [])];
	setClass(el, [NEUTRAL_EMBED, neutralRatioClass(ratio), ...cls.filter((t) => !used.includes(t))]);
	setStyle(el, style);
	if (cfg.item?.length) setClass(frame, tokens(frame.getAttribute('class')).filter((t) => !cfg.item!.includes(t)));
	return true;
}

/**
 * Map the embeds in an HTML fragment between the neutral form and a
 * framework's. Returns the input unchanged when there are none.
 */
export function mapEmbedHtml(html: string, cfg: EmbedConfig | undefined, dir: 'out' | 'in'): string {
	if (!cfg || !/<iframe/i.test(html)) return html;
	const root = fragment(html);
	let changed = false;
	for (const el of Array.from(root.querySelectorAll('div'))) {
		if (dir === 'out' ? toFramework(el, cfg) : toNeutral(el, cfg)) changed = true;
	}
	return changed ? root.innerHTML : html;
}
