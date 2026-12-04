/**
 * fusionCSS: `row` with `span-{t,s,m,l,x}N` columns.
 * Breakpoints: t (all widths), s >= 768px, m >= 992px, l >= 1200px,
 * x >= 1600px. The column count follows the site's `@numColumns` build
 * setting; use `fusioncss.withColumns(n)` (or the editor's `columns` option)
 * for a grid other than 12.
 */
import { IMAGE_FLOAT_MARGIN } from './classmap';
import { createGridConverter, spanParser } from './grid';

const BP: Record<string, string> = { base: 't', sm: 's', md: 'm', lg: 'l', xl: 'x' };

export const fusioncss = createGridConverter({
	id: 'fusioncss',
	name: 'fusionCSS',
	breakpoints: ['base', 'sm', 'md', 'lg', 'xl'],
	row: { tokens: ['row'] },
	col: {
		spanClass: (bp, n) => `span-${BP[bp]}${n}`,
		parseSpan: spanParser(/^span-([tsmlx])(\d+)$/, { t: 'base', s: 'sm', m: 'md', l: 'lg', x: 'xl' }),
		base12Implicit: true,
	},
	// Rows are flex: stacked last first, side by side from a breakpoint up
	reverse: {
		row: {
			sm: ['flex-column-reverse', 'flex-s-row'],
			md: ['flex-column-reverse', 'flex-m-row'],
			lg: ['flex-column-reverse', 'flex-l-row'],
			xl: ['flex-column-reverse', 'flex-x-row'],
		},
	},
	// fusionCSS's responsive embed (16:9 unless told); other shapes as an inline padding
	embed: { wrapper: ['embed-responsive'], ratios: { '16x9': ['responsive-16by9'], '4x3': ['responsive-4by3'] }, style: { '1x1': 'padding-bottom: 100%', '9x16': 'padding-bottom: 177.78%' } },
	utilities: {
		// Bare tables are styled by the base CSS
		table: [],
		// bordered is lines between rows here (Bootstrap's is every cell): the nearest there is
		tableClasses: { striped: 'striped', bordered: 'bordered', hover: 'rowhover' },
		imageAlign: {
			left: ['pull-left'],
			right: ['pull-right'],
			// block-center shifts the box by half its width: it needs to be a block
			center: ['block-center'],
			style: { left: IMAGE_FLOAT_MARGIN.left, right: IMAGE_FLOAT_MARGIN.right, center: 'display: block' },
		},
		// Buttons already use the neutral names (button primary / accent).
		tableStyles: [
			{ name: 'Striped rows', value: 'striped' },
			{ name: 'Lines between rows', value: 'bordered' },
			{ name: 'Highlight the row under the pointer', value: 'rowhover' },
		],
		linkStyles: [
			{ name: 'Button', value: 'button' },
			{ name: 'Primary button', value: 'button primary' },
			{ name: 'Accent button', value: 'button accent' },
		],
		visibility: {
			kind: 'classes',
			hidden: { xs: 'hidden-t', sm: 'hidden-s', md: 'hidden-m', lg: 'hidden-l', xl: 'hidden-x' },
			visible: { xs: 'visible-t', sm: 'visible-s', md: 'visible-m', lg: 'visible-l', xl: 'visible-x' },
		},
	},
});
