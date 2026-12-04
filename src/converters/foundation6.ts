/**
 * Foundation 6 XY grid: `grid-x grid-padding-x` rows with `cell` columns
 * sized by `small-N medium-N large-N xlarge-N xxlarge-N` (xlarge and
 * xxlarge need `$breakpoint-classes` to include them).
 */
import { foundationButtons } from './foundation5';
import { IMAGE_FLOAT_MARGIN } from './classmap';
import { createGridConverter, spanParser } from './grid';

const BP: Record<string, string> = { base: 'small', sm: 'medium', md: 'large', lg: 'xlarge', xl: 'xxlarge' };

export const foundation6 = createGridConverter({
	id: 'foundation6',
	name: 'Foundation 6',
	breakpoints: ['base', 'sm', 'md', 'lg', 'xl'],
	row: {
		tokens: ['grid-x'],
		defaults: [{ token: 'grid-padding-x', family: /^grid-(padding|margin)-x$/ }],
	},
	col: {
		tokens: ['cell'],
		spanClass: (bp, n) => `${BP[bp]}-${n}`,
		parseSpan: spanParser(/^(small|medium|large|xlarge|xxlarge)-(\d+)$/, {
			small: 'base',
			medium: 'sm',
			large: 'md',
			xlarge: 'lg',
			xxlarge: 'xl',
		}),
		base12Implicit: true,
	},
	// The XY grid is flex (xlarge and xxlarge classes need $breakpoint-classes, as for the spans)
	reverse: {
		row: {
			sm: ['flex-dir-column-reverse', 'medium-flex-dir-row'],
			md: ['flex-dir-column-reverse', 'large-flex-dir-row'],
			lg: ['flex-dir-column-reverse', 'xlarge-flex-dir-row'],
			xl: ['flex-dir-column-reverse', 'xxlarge-flex-dir-row'],
		},
	},
	// responsive-embed is 4:3; widescreen is 16:9
	embed: { wrapper: ['responsive-embed'], ratios: { '16x9': ['widescreen'], '4x3': [] }, style: { '1x1': 'padding-bottom: 100%', '9x16': 'padding-bottom: 177.78%' } },
	utilities: {
		// Bare tables are styled by the base CSS
		table: [],
		// Every table is striped unless it says unstriped
		tableClasses: { hover: 'hover', stack: 'stack' },
		unstriped: 'unstriped',
		imageAlign: {
			left: ['float-left'],
			right: ['float-right'],
			center: ['float-center'],
			// No spacing utilities: the margin beside a float is inline
			style: { left: IMAGE_FLOAT_MARGIN.left, right: IMAGE_FLOAT_MARGIN.right },
		},
		buttons: foundationButtons,
		tableStyles: [
			{ name: 'Highlight the row under the pointer', value: 'hover' },
			{ name: 'No stripes', value: 'unstriped' },
			{ name: 'Stack cells on small screens', value: 'stack' },
		],
		linkStyles: [
			{ name: 'Primary button', value: 'button' },
			{ name: 'Secondary button', value: 'button secondary' },
			{ name: 'Outline button', value: 'button hollow' },
		],
		visibility: {
			kind: 'classes',
			hidden: {
				xs: 'hide-for-small-only',
				sm: 'hide-for-medium-only',
				md: 'hide-for-large-only',
				lg: 'hide-for-xlarge',
			},
			visible: {
				xs: 'show-for-small-only',
				sm: 'show-for-medium-only',
				md: 'show-for-large-only',
				lg: 'show-for-xlarge',
			},
		},
	},
});
