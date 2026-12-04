/**
 * Tailwind CSS: `grid grid-cols-12 gap-6` rows with `col-span-N` and
 * responsive `sm:` ... `2xl:` prefixes (2xl is the model's xxl). In a CSS
 * grid an item without a span covers one track, so the base span is always
 * written. Any column count works (`grid-cols-24`, Tailwind v4).
 */
import type { Range } from './classmap';
import { createGridConverter, spanParser } from './grid';

/** Utility sets used for the two standard buttons. */
export const TAILWIND_BUTTON = ['inline-block', 'rounded-md', 'px-4', 'py-2', 'font-semibold', 'no-underline'];
export const TAILWIND_PRIMARY = [...TAILWIND_BUTTON, 'bg-slate-200', 'text-slate-900'];
export const TAILWIND_ACCENT = [...TAILWIND_BUTTON, 'bg-sky-700', 'text-white'];

const PREFIX: Record<string, string> = { sm: 'sm', md: 'md', lg: 'lg', xl: 'xl', xxl: '2xl' };

export const tailwind = createGridConverter((columns) => ({
	id: 'tailwind',
	name: 'Tailwind CSS',
	breakpoints: ['base', 'sm', 'md', 'lg', 'xl', 'xxl'],
	row: {
		tokens: ['grid', `grid-cols-${columns}`],
		defaults: [{ token: 'gap-6', family: /^gap-/ }],
	},
	col: {
		spanClass: (bp, n) => (bp === 'base' ? `col-span-${n}` : `${PREFIX[bp]}:col-span-${n}`),
		parseSpan: spanParser(/^(?:(sm|md|lg|xl|2xl):)?col-span-(\d+)$/, { '': 'base', sm: 'sm', md: 'md', lg: 'lg', xl: 'xl', '2xl': 'xxl' }),
		base12Implicit: false,
	},
	// Below the breakpoint the row is a flex column, last first (max-* variants: Tailwind 3.2 and later)
	reverse: {
		row: {
			sm: ['max-sm:flex', 'max-sm:flex-col-reverse'],
			md: ['max-md:flex', 'max-md:flex-col-reverse'],
			lg: ['max-lg:flex', 'max-lg:flex-col-reverse'],
			xl: ['max-xl:flex', 'max-xl:flex-col-reverse'],
			xxl: ['max-2xl:flex', 'max-2xl:flex-col-reverse'],
		},
	},
	embed: {
		wrapper: [],
		ratios: { '16x9': ['aspect-video'], '4x3': ['aspect-[4/3]'], '1x1': ['aspect-square'], '9x16': ['aspect-[9/16]'] },
		item: ['w-full', 'h-full'],
	},
	utilities: {
		// No table component: tables are written bare
		table: [],
		tableClasses: {},
		imageAlign: { left: ['float-left', 'mr-4', 'mb-4'], right: ['float-right', 'ml-4', 'mb-4'], center: ['block', 'mx-auto'] },
		buttons: [
			[['button', 'primary'], TAILWIND_PRIMARY],
			[['button', 'accent'], TAILWIND_ACCENT],
		],
		image: ['max-w-full', 'h-auto'],
		visibility: {
			kind: 'display',
			ranges: ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'],
			token: (r, d) => {
				const v = d === 'none' ? 'hidden' : 'block';
				return r === 'xs' ? v : `${PREFIX[r]}:${v}`;
			},
			parse(t) {
				const m = /^(?:(sm|md|lg|xl|2xl):)?(hidden|block|inline|inline-block|flex|inline-flex|grid|inline-grid|table|contents)$/.exec(t);
				if (!m) return null;
				const r = m[1] === '2xl' ? 'xxl' : (m[1] ?? 'xs');
				return {
					range: r as Range,
					display: m[2] === 'hidden' ? 'none' : m[2],
				};
			},
		},
	},
}));
