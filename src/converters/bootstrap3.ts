/**
 * Bootstrap 3: `row` with `col-{xs,sm,md,lg}-N` columns.
 * Buttons follow the original contentbuilder mapping: fusionCSS
 * `button primary` is `btn btn-default`, `button accent` is `btn btn-primary`.
 */
import { IMAGE_FLOAT_MARGIN } from './classmap';
import { createGridConverter, spanParser } from './grid';

const BP: Record<string, string> = { base: 'xs', sm: 'sm', md: 'md', lg: 'lg' };

export const bootstrap3 = createGridConverter({
	id: 'bootstrap3',
	name: 'Bootstrap 3',
	signature: /class="[^"]*\b(col-xs-|col-(sm|md|lg)-(offset|push|pull)-|btn-default|hidden-(xs|sm|md|lg)|visible-(xs|sm|md|lg)|embed-responsive-(item|16by9|4by3))/,
	row: { tokens: ['row'] },
	col: {
		spanClass: (bp, n) => `col-${BP[bp]}-${n}`,
		parseSpan: spanParser(/^col-(xs|sm|md|lg)-(\d+)$/, { xs: 'base', sm: 'sm', md: 'md', lg: 'lg' }),
		base12Implicit: true,
	},
	// Floats: stacked last first by writing the columns last first, put back with push and pull
	reverse: {
		shift: {
			push: (bp, n) => `col-${BP[bp]}-push-${n}`,
			pull: (bp, n) => `col-${BP[bp]}-pull-${n}`,
			parse(t) {
				const m = /^col-(sm|md|lg)-(push|pull)-(\d+)$/.exec(t);
				return m ? { bp: m[1] as 'sm' | 'md' | 'lg', n: Number(m[3]), pull: m[2] === 'pull' } : null;
			},
			widths: { sm: 768, md: 992, lg: 1200 },
		},
	},
	embed: {
		wrapper: ['embed-responsive'],
		ratios: { '16x9': ['embed-responsive-16by9'], '4x3': ['embed-responsive-4by3'] },
		style: { '1x1': 'padding-bottom: 100%', '9x16': 'padding-bottom: 177.78%' },
		item: ['embed-responsive-item'],
	},
	utilities: {
		table: ['table'],
		tableClasses: { striped: 'table-striped', bordered: 'table-bordered', hover: 'table-hover', compact: 'table-condensed' },
		imageAlign: {
			left: ['pull-left'],
			right: ['pull-right'],
			center: ['center-block'],
			// No spacing utilities: the margin beside a float is inline
			style: { left: IMAGE_FLOAT_MARGIN.left, right: IMAGE_FLOAT_MARGIN.right },
		},
		tableStyles: [
			{ name: 'Striped rows', value: 'table-striped' },
			{ name: 'Borders on all cells', value: 'table-bordered' },
			{ name: 'Highlight the row under the pointer', value: 'table-hover' },
			{ name: 'Compact rows', value: 'table-condensed' },
		],
		linkStyles: [
			{ name: 'Primary button', value: 'btn btn-primary' },
			{ name: 'Default button', value: 'btn btn-default' },
		],
		buttons: [
			[['button', 'primary'], ['btn', 'btn-default']],
			[['button', 'accent'], ['btn', 'btn-primary']],
		],
		image: ['img-responsive'],
		visibility: {
			kind: 'classes',
			hidden: { xs: 'hidden-xs', sm: 'hidden-sm', md: 'hidden-md', lg: 'hidden-lg' },
			visible: { xs: 'visible-xs', sm: 'visible-sm', md: 'visible-md', lg: 'visible-lg' },
		},
	},
});
