/**
 * T1 golden rows (CORE-PLAN.md 4.2): hand-picked (context, selection,
 * operation) cells with the exact expected column HTML, the same in every
 * browser. Seeded with one row per historical bug (plan 4.4); the editing
 * core's phases add rows for what they build (P5 the Enter context table and
 * the delete boundary pairs, P3 the mark rows, ...), aiming at about 400.
 *
 * `expect` is the whole column (neighbours included), as saved. A `|` in it
 * is where the caret must be after the operation: the runner also types a
 * sentinel `#` and compares with `#` there (oracles 1 and 5; see
 * withSentinel in test/edit/markers.ts: `<p>|<br></p>` expects `<p>#</p>`,
 * and a caret between blocks expects a new paragraph there, the typing line).
 * Without one the HTML is compared as it is. Several columns: an array.
 * White space between top-level blocks is not compared (formatting).
 *
 * `fail` marks a row that fails today because of an open bug (by id, in the
 * browsers listed, all when none): it runs as test.fail() and turns red when
 * fixed. `failOracles` does the same for one oracle of a row whose HTML is
 * right (it must still fail; when it passes, the entry comes off).
 */
import type { Cell, Oracle } from '../run';
import { AFTER, BEFORE, EMBED_SAVED, table } from './contexts';

export type Engine = 'chromium' | 'firefox' | 'webkit';

export interface Golden extends Cell {
	id: string;
	/** The bug this row covers (plan 4.4), in words. */
	bug: string;
	expect: string | string[];
	/** Toolbar state expected after the operation (oracle 8). */
	pressed?: Partial<Record<'bold' | 'italic' | 'underline' | 'strike' | 'subscript' | 'superscript', boolean>>;
	/** Expected clipboard HTML (oracle 10). */
	clipboard?: string;
	fail?: { id: string; browsers?: Engine[] };
	failOracles?: Partial<Record<Oracle, { id: string; browsers?: Engine[] }>>;
	/** Oracles that don't apply, with the reason. */
	skipOracles?: Partial<Record<Oracle, string>>;
}

const N = (html: string) => BEFORE + html + AFTER;

export const GOLDEN: Golden[] = [
	// R1
	{ id: 'R1-1a', bug: 'caret after undo beside a trailing table', context: 'after-table', selection: 'end', op: 'type-undo', expect: BEFORE + table('one|') },
	{ id: 'R1-1b', bug: 'caret after undo beside a trailing divider', context: 'after-hr', selection: 'end', op: 'type-undo', expect: `${BEFORE}<p>text|</p><hr>` },
	{ id: 'R1-1c', bug: 'caret after undo beside a trailing embed', context: 'after-embed', selection: 'end', op: 'type-undo', expect: `${BEFORE}<p>x|</p>${EMBED_SAVED}` },
	{ id: 'R1-2', bug: 'a second caption on Enter', context: 'caption', selection: 'end', op: 'enter', expect: N('<table class="table"><caption>Caption<br>|<br></caption><tbody><tr><td>a</td></tr></tbody></table>') },
	{ id: 'R1-3', bug: 'computed-style spans on joining blocks', context: 'mixed', selection: 'p-h2', op: 'backspace', expect: '<p>pa|ad two</p><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>' },
	{
		id: 'R1-3b',
		bug: 'computed-style spans on joining a coloured paragraph into a heading',
		context: 'custom',
		selection: 'custom',
		html: '<h2>He[ad</h2><p><span style="color: rgb(200, 0, 0);">r]ed</span> tail</p>',
		op: 'backspace',
		expect: '<h2>He|<span style="color: rgb(200, 0, 0);">ed</span> tail</h2>',
		fail: { id: 'R1-3 (Firefox): the rest of the line is taken into the span', browsers: ['firefox'] },
	},
	// R2
	{
		id: 'R2-1',
		bug: 'empty paragraphs saved from arrow keys between tables',
		context: 'between-tables',
		selection: 'cell-start',
		op: 'arrow-up-2',
		expect: `${table('a')}<hr>${table('b')}<p>end</p>`,
		// The caret is left between the blocks: where a sentinel goes there is the typing-line rows' business
		skipOracles: { pressed: 'caret between blocks' },
	},
	{ id: 'R2-2', bug: 'style dropped from half a span on Enter', context: 'in-span-style', selection: 'mid', op: 'enter', expect: N('<p>abc <span style="color: rgb(200, 0, 0);">red </span></p><p><span style="color: rgb(200, 0, 0);">|text here</span> end</p>') },
	{ id: 'R2-4', bug: 'typing over a selected divider', context: 'hr-mid', selection: 'hr-node', op: 'letter', expect: N('<p>a</p><p>x|</p><p>b</p>') },
	{ id: 'R2-5', bug: 'Firefox makes <div> paragraphs on Enter', context: 'p', selection: 'end', op: 'enter', expect: N('<p>alpha beta gamma</p><p>|<br></p>') },
	{ id: 'R2-6', bug: 'one undo step over several blocks', context: 'p', selection: 'end', op: 'type-enter-type-undo', expect: N('<p>alpha beta gammaA</p><p>|<br></p>'), fail: { id: 'R2-6 (Enter): A, Enter, B is one undo step (Enter does not end the typing run)' } },
	// R3
	{ id: 'R3-1', bug: 'a list made on a new line loses the caret', context: 'p', selection: 'end', op: 'enter', expect: N('<p>alpha beta gamma</p><p>|<br></p>') },
	{ id: 'R3-1b', bug: 'a list made on a new line loses the caret', context: 'empty-col', selection: 'empty', op: 'ul', expect: '<ul><li>|<br></li></ul>' },
	{ id: 'R3-2', bug: "the author's divs rewritten by an edit nearby", context: 'div-author', selection: 'end', op: 'letter', expect: N('<div class="box"><p>a</p><p>bx|</p></div>') },
	{ id: 'R3-2b', bug: "the author's bare div rewritten by an edit in it", context: 'div-bare', selection: 'mid', op: 'letter', expect: N('<div>tex|xt</div>') },
	{
		id: 'R3-3',
		bug: 'paste above a leading table',
		context: 'before-table',
		selection: 'cell-end',
		op: 'arrow-up-2-paste',
		expect: `<p>Pasted <strong>line|</strong></p>${table('a')}${table('b')}${AFTER}`,
		fail: { id: 'NEW-2 (the paste adds white space inside the tables); R3-3 (Firefox: the paste goes into the first cell)' },
	},
	{ id: 'R3-4', bug: 'an erased typing line saved', context: 'after-table', selection: 'end', op: 'arrow-down', expect: `${BEFORE}${table('one')}`, skipOracles: { pressed: 'caret in a typing line' } },
	{ id: 'R3-5', bug: 'Enter never leaves a quote; empty quotes saved', context: 'quote-p', selection: 'end', op: 'enter-enter', expect: N('<blockquote><p>one</p><p>two</p></blockquote><p>|<br></p>') },
	{ id: 'R3-6', bug: 'Firefox: ArrowDown into a trailing embed', context: 'after-embed', selection: 'end', op: 'arrow-down-2', expect: `${BEFORE}<p>x</p>${EMBED_SAVED}|` },
	{ id: 'R3-7', bug: 'WebKit: spans on pasted HTML', context: 'p', selection: 'end', op: 'paste-inline', expect: N('<p>alpha beta gammasome <strong>bold</strong> text|</p>') },
	{ id: 'R3-8', bug: 'Firefox: align= instead of CSS', context: 'p', selection: 'mid', op: 'align-center', expect: N('<p style="text-align: center;">alpha be|ta gamma</p>') },
	{
		id: 'R3-9',
		bug: 'copies carry editor markers',
		context: 'after-embed',
		selection: 'embed-node',
		op: 'copy',
		expect: `${BEFORE}<p>x</p>${EMBED_SAVED}`,
		clipboard: '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe></div>',
	},
	{ id: 'R3-10', bug: '&nbsp; left beside inline elements', context: 'in-a', selection: 'before-a', op: 'space', expect: N('<p>see |<a href="#l">link</a> end</p>') },
	// R4
	{ id: 'R4-1', bug: 'bold off while typing', context: 'p', selection: 'end', op: 'bold-type-off-type', expect: N('<p>alpha beta gamma<strong>bold</strong> after|</p>'), pressed: { bold: false } },
	{ id: 'R4-2', bug: 'Chrome: list leaves the caret at the start', context: 'p', selection: 'mid', op: 'ul', expect: N('<ul><li>alpha be|ta gamma</li></ul>') },
	{
		id: 'R4-3',
		bug: 'Firefox: alignment over tables and quotes',
		context: 'into-cell',
		selection: 'into-cell',
		op: 'align-right',
		expect: N(`<p style="text-align: right;">outside</p><table class="table"><tbody><tr><td style="text-align: right;">cell one</td><td>cell two</td></tr></tbody></table>`),
	},
	{ id: 'R4-4', bug: 'cutting cells leaves a <br> in the column', context: 'td-bare', selection: 'cell-cell', op: 'cut', expect: N(table('', '')), fail: { id: 'NEW-3 (Chrome, Edge): cutting every cell removes the table', browsers: ['chromium'] } },
	{ id: 'R4-5', bug: 'quote in a cell lacks <p>', context: 'td-bare', selection: 'mid', op: 'quote', expect: N(table('<blockquote><p>cell| one</p></blockquote>', 'cell two')) },
	{ id: 'R4-6', bug: 'quote off removes the whole quote', context: 'quote-3', selection: 'mid', op: 'quote', expect: N('<blockquote><p>one</p></blockquote><p>tw|o</p><blockquote><p>three</p></blockquote>') },
	// R5 (open)
	{ id: 'R5-1', bug: 'toolbar Bold then Italic: italic only, Bold not pressed', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma|</p>'), pressed: { bold: true, italic: true }, fail: { id: 'R5-1' } },
	{ id: 'R5-1b', bug: 'toolbar Bold then Italic, then type: both marks', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma<strong><em>|</em></strong></p>'), fail: { id: 'R5-1' }, skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-2', bug: 'list on a paragraph with <br> reverses the lines', context: 'p-br', selection: 'mid', op: 'ul', expect: N('<ul><li>fi|rst line<br>second line</li></ul>'), fail: { id: 'R5-2' } },
	{ id: 'R5-3', bug: 'bold off in a link inside bold splits the link', context: 'in-strong-a', selection: 'mid', op: 'bold-off', expect: N('<p><strong>see </strong><a href="#l"><strong>this</strong>|<strong> link</strong></a> end</p>'), fail: { id: 'R5-3' }, skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-4a', bug: 'bold off is lost on Enter', context: 'li-strong', selection: 'end', op: 'bold-off-enter', expect: N('<ul><li><strong>item</strong></li><li>|<br></li></ul>'), fail: { id: 'R5-4' } },
	{ id: 'R5-4b', bug: 'bold off is lost on paste', context: 'in-strong', selection: 'mid', op: 'bold-off-paste', expect: N('<p><strong>boldwo</strong>PLAIN|<strong>rd</strong> rest</p>'), fail: { id: 'R5-4' } },
	{ id: 'R5-5', bug: 'a space typed after bold off is saved as &nbsp;', context: 'p', selection: 'end', op: 'bold-B-off-space', expect: N('<p>alpha beta gamma<strong>B</strong> </p>'), fail: { id: 'R5-5' } },
	{
		id: 'R5-6',
		bug: 'quote over a selection from a cell into a nested list',
		context: 'cell-to-nested-list',
		selection: 'cell-to-nested-list',
		op: 'quote',
		expect: N(`<blockquote>${table('cell words')}<p>middle</p><ul><li>outer<ul><li>inner one</li></ul></li></ul></blockquote>`),
		fail: { id: 'R5-6' },
	},
	{
		id: 'R5-7',
		bug: 'Heading 2 drops dir="rtl"',
		context: 'p-rtl',
		selection: 'mid',
		op: 'h2',
		expect: N('<h2 dir="rtl">שלום ע|ולם טוב</h2>'),
		fail: { id: 'R5-7', browsers: ['chromium', 'webkit'] },
		// Firefox keeps dir, but shows Bold pressed in the heading: queryCommandState reads the computed weight
		failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } },
	},
	{ id: 'R5-8', bug: "the author's empty <p> deleted on the first edit of its column", context: 'p-empty-author', selection: 'mid', op: 'align-center', expect: N('<p>one</p><p></p><p style="text-align: center;">tw|o</p>'), fail: { id: 'R5-8' } },
	// Found while building the harness
	{ id: 'NEW-2', bug: 'a paste re-formats the white space of the whole column', context: 'td-bare', selection: 'end', op: 'paste-plain', expect: N(table('cell one', 'cell twoPASTED|')), fail: { id: 'NEW-2' } },
];
