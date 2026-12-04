/**
 * Foundation 5: `row` with `small-N medium-N large-N columns`.
 * The model's sm/md/lg map to medium/large/xlarge (as the original
 * contentbuilder mapped span-s to medium and span-m to large). Foundation 5
 * has no xlarge grid classes, so an lg span is kept as `xlarge-N`, which
 * round-trips but is not styled by Foundation itself.
 */
import { IMAGE_FLOAT_MARGIN } from './classmap';
import { createGridConverter, spanParser } from './grid';

const BP: Record<string, string> = { base: 'small', sm: 'medium', md: 'large', lg: 'xlarge' };

export const foundationButtons: Array<[string[], string[]]> = [
	[['button', 'primary'], ['button', 'secondary']],
	[['button', 'accent'], ['button', 'primary']],
];

export const foundation5 = createGridConverter({
	id: 'foundation5',
	name: 'Foundation 5',
	row: { tokens: ['row'] },
	col: {
		tokens: ['columns'],
		altTokens: ['column'],
		spanClass: (bp, n) => `${BP[bp]}-${n}`,
		parseSpan: spanParser(/^(small|medium|large|xlarge)-(\d+)$/, {
			small: 'base',
			medium: 'sm',
			large: 'md',
			xlarge: 'lg',
		}),
		base12Implicit: true,
	},
	// Floats: stacked last first by writing the columns last first, put back with push and pull
	reverse: {
		shift: {
			push: (bp, n) => `${BP[bp]}-push-${n}`,
			pull: (bp, n) => `${BP[bp]}-pull-${n}`,
			parse(t) {
				const m = /^(medium|large|xlarge)-(push|pull)-(\d+)$/.exec(t);
				const bp = m ? ({ medium: 'sm', large: 'md', xlarge: 'lg' } as const)[m[1] as 'medium' | 'large' | 'xlarge'] : null;
				return m && bp ? { bp, n: Number(m[3]), pull: m[2] === 'pull' } : null;
			},
			// 40.0625em, 64.0625em and 90.0625em
			widths: { sm: 641, md: 1025, lg: 1441 },
			lastFloatsRight: true,
		},
	},
	// flex-video is 4:3 (room for controls above); widescreen is 16:9
	embed: { wrapper: ['flex-video'], ratios: { '16x9': ['widescreen'], '4x3': [] }, style: { '1x1': 'padding-bottom: 100%', '9x16': 'padding-bottom: 177.78%' } },
	utilities: {
		// Bare tables are styled by the base CSS
		table: [],
		// No table classes: every table is striped, with no way to turn it off
		tableClasses: {},
		alwaysStriped: true,
		imageAlign: {
			left: ['left'],
			right: ['right'],
			// No centring helper: the neutral class, centred inline
			center: ['img-center'],
			style: { ...IMAGE_FLOAT_MARGIN },
		},
		buttons: foundationButtons,
		// Foundation 5 has no hollow button
		linkStyles: [
			{ name: 'Primary button', value: 'button' },
			{ name: 'Secondary button', value: 'button secondary' },
			{ name: 'Success button', value: 'button success' },
		],
		visibility: {
			kind: 'classes',
			hidden: {
				xs: 'hide-for-small-only',
				sm: 'hide-for-medium-only',
				md: 'hide-for-large-only',
				lg: 'hide-for-xlarge-up',
			},
			visible: {
				xs: 'show-for-small-only',
				sm: 'show-for-medium-only',
				md: 'show-for-large-only',
				lg: 'show-for-xlarge-up',
			},
		},
	},
});
