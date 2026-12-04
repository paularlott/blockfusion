/**
 * Bootstrap 5: `row` with `col-N` / `col-{sm,md,lg,xl,xxl}-N` columns.
 * Visibility uses the display utilities (`d-none d-md-block`). The column
 * count follows `$grid-columns`.
 */
import type { Range } from './classmap';
import { createGridConverter, spanParser } from './grid';

export const bootstrap5 = createGridConverter({
	id: 'bootstrap5',
	name: 'Bootstrap 5',
	signature: /class="[^"]*\b(col-\d|col-auto|d-(sm-|md-|lg-)?(none|block)|btn-secondary|g[xy]?-\d|offset-\d|flex-(sm|md|lg|xl|xxl)-row)/,
	breakpoints: ['base', 'sm', 'md', 'lg', 'xl', 'xxl'],
	siteTheme: { attribute: 'data-bs-theme', light: 'light', dark: 'dark' },
	row: { tokens: ['row'] },
	col: {
		spanClass: (bp, n) => (bp === 'base' ? `col-${n}` : `col-${bp}-${n}`),
		parseSpan: spanParser(/^col-(?:(sm|md|lg|xl|xxl)-)?(\d+)$/, { '': 'base', sm: 'sm', md: 'md', lg: 'lg', xl: 'xl', xxl: 'xxl' }),
		base12Implicit: true,
	},
	reverse: {
		row: {
			sm: ['flex-column-reverse', 'flex-sm-row'],
			md: ['flex-column-reverse', 'flex-md-row'],
			lg: ['flex-column-reverse', 'flex-lg-row'],
			xl: ['flex-column-reverse', 'flex-xl-row'],
			xxl: ['flex-column-reverse', 'flex-xxl-row'],
		},
	},
	// A custom shape is the documented --bs-aspect-ratio
	embed: { wrapper: ['ratio'], ratios: { '16x9': ['ratio-16x9'], '4x3': ['ratio-4x3'], '1x1': ['ratio-1x1'] }, style: { '9x16': '--bs-aspect-ratio: 177.78%' } },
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
			{ name: 'Primary button', value: 'btn btn-primary' },
			{ name: 'Secondary button', value: 'btn btn-secondary' },
			{ name: 'Outline button', value: 'btn btn-outline-primary' },
		],
		buttons: [
			[['button', 'primary'], ['btn', 'btn-secondary']],
			[['button', 'accent'], ['btn', 'btn-primary']],
		],
		visibility: {
			kind: 'display',
			ranges: ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'],
			token: (r, d) => (r === 'xs' ? `d-${d}` : `d-${r}-${d}`),
			parse(t) {
				const m = /^d-(?:(sm|md|lg|xl|xxl)-)?(none|inline|inline-block|block|grid|inline-grid|table|table-row|table-cell|flex|inline-flex)$/.exec(t);
				if (!m) return null;
				const r = (m[1] ?? 'xs') as string;
				return { range: r as Range, display: m[2] };
			},
		},
	},
});
