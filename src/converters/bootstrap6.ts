/**
 * Bootstrap 6 (alpha): `row` with `col-N` columns and responsive prefixes
 * written before the class, `md:col-6`, up to `2xl:` (the model's xxl).
 * Visibility uses `d-none md:d-block`. Buttons follow the alpha's
 * composable form, `btn btn-solid theme-primary`.
 *
 * Bootstrap 6 is still in alpha; this converter tracks the alpha docs and
 * may need updating when 6.0 is released.
 */
import type { Range } from './classmap';
import { createGridConverter, spanParser } from './grid';

const PREFIX: Record<string, string> = { sm: 'sm', md: 'md', lg: 'lg', xl: 'xl', xxl: '2xl' };

export const bootstrap6 = createGridConverter({
	id: 'bootstrap6',
	name: 'Bootstrap 6 (alpha)',
	// The prefix syntax only Bootstrap 6 (and Tailwind, which has no `row`) uses.
	signature: /class="[^"]*\b((sm|md|lg|xl|2xl):(col|d|offset|row-cols)-|btn-solid|theme-(primary|secondary))/,
	breakpoints: ['base', 'sm', 'md', 'lg', 'xl', 'xxl'],
	siteTheme: { attribute: 'data-bs-theme', light: 'light', dark: 'dark' },
	row: { tokens: ['row'] },
	col: {
		spanClass: (bp, n) => (bp === 'base' ? `col-${n}` : `${PREFIX[bp]}:col-${n}`),
		parseSpan: spanParser(/^(?:(sm|md|lg|xl|2xl):)?col-(\d+)$/, { '': 'base', sm: 'sm', md: 'md', lg: 'lg', xl: 'xl', '2xl': 'xxl' }),
		base12Implicit: true,
	},
	reverse: {
		row: {
			sm: ['flex-column-reverse', 'sm:flex-row'],
			md: ['flex-column-reverse', 'md:flex-row'],
			lg: ['flex-column-reverse', 'lg:flex-row'],
			xl: ['flex-column-reverse', 'xl:flex-row'],
			xxl: ['flex-column-reverse', '2xl:flex-row'],
		},
	},
	// The ratio-* classes set aspect-ratio on the wrapper; the iframe fills it
	embed: { wrapper: ['ratio'], ratios: { '16x9': ['ratio-16x9'], '4x3': ['ratio-4x3'], '1x1': ['ratio-1x1'] }, style: { '9x16': 'aspect-ratio: 9 / 16' }, item: ['w-100', 'h-100'] },
	utilities: {
		table: ['table'],
		tableClasses: { striped: 'table-striped', bordered: 'table-bordered', borderless: 'table-borderless', hover: 'table-hover', compact: 'table-sm' },
		imageAlign: { left: ['float-start', 'me-3', 'mb-3'], right: ['float-end', 'ms-3', 'mb-3'], center: ['d-block', 'mx-auto'] },
		tableStyles: [
			{ name: 'Striped rows', value: 'table-striped' },
			{ name: 'Borders on all cells', value: 'table-bordered' },
			{ name: 'No borders', value: 'table-borderless' },
			{ name: 'Highlight the row under the pointer', value: 'table-hover' },
			{ name: 'Compact rows', value: 'table-sm' },
		],
		linkStyles: [
			{ name: 'Primary button', value: 'btn btn-solid theme-primary' },
			{ name: 'Secondary button', value: 'btn btn-solid theme-secondary' },
			{ name: 'Outline button', value: 'btn btn-outline theme-primary' },
		],
		buttons: [
			[['button', 'primary'], ['btn', 'btn-solid', 'theme-secondary']],
			[['button', 'accent'], ['btn', 'btn-solid', 'theme-primary']],
		],
		visibility: {
			kind: 'display',
			ranges: ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'],
			token: (r, d) => (r === 'xs' ? `d-${d}` : `${PREFIX[r]}:d-${d}`),
			parse(t) {
				const m = /^(?:(sm|md|lg|xl|2xl):)?d-(none|inline|inline-block|block|grid|inline-grid|table|table-row|table-cell|flex|inline-flex|flow-root|contents)$/.exec(t);
				if (!m) return null;
				const r = m[1] === '2xl' ? 'xxl' : (m[1] ?? 'xs');
				return { range: r as Range, display: m[2] };
			},
		},
	},
});
