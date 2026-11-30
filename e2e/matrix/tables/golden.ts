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
import { AFTER, BEFORE, EMBED, EMBED_SAVED, IMG, table } from './contexts';
import { BLOCK_GOLDEN } from './golden-blocks';

export type Engine = 'chromium' | 'firefox' | 'webkit';

export interface Golden extends Cell {
	id: string;
	/** The bug this row covers (plan 4.4), in words. */
	bug: string;
	expect: string | string[];
	/** Toolbar state expected after the operation (oracle 8): marks, or any command's isActive by id ('block-h2', 'ul', 'quote', 'alignCenter'). */
	pressed?: Partial<Record<string, boolean>>;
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
		failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } },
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
	{ id: 'R2-6', bug: 'one undo step over several blocks', context: 'p', selection: 'end', op: 'type-enter-type-undo', expect: N('<p>alpha beta gammaA</p><p>|<br></p>') },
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
	{ id: 'R4-4', bug: 'cutting cells leaves a <br> in the column', context: 'td-bare', selection: 'cell-cell', op: 'cut', expect: N(table('', '')) },
	{ id: 'R4-5', bug: 'quote in a cell lacks <p>', context: 'td-bare', selection: 'mid', op: 'quote', expect: N(table('<blockquote><p>cell| one</p></blockquote>', 'cell two')) },
	{ id: 'R4-6', bug: 'quote off removes the whole quote', context: 'quote-3', selection: 'mid', op: 'quote', expect: N('<blockquote><p>one</p></blockquote><p>tw|o</p><blockquote><p>three</p></blockquote>') },
	// R5 (open)
	{ id: 'R5-1', bug: 'toolbar Bold then Italic: italic only, Bold not pressed', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma|</p>'), pressed: { bold: true, italic: true }, fail: { id: 'R5-1' } },
	{ id: 'R5-1b', bug: 'toolbar Bold then Italic, then type: both marks', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma<strong><em>|</em></strong></p>'), skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-2', bug: 'list on a paragraph with <br> reverses the lines', context: 'p-br', selection: 'mid', op: 'ul', expect: N('<ul><li>fi|rst line<br>second line</li></ul>') },
	{ id: 'R5-3', bug: 'bold off in a link inside bold splits the link', context: 'in-strong-a', selection: 'mid', op: 'bold-off', expect: N('<p><strong>see </strong><a href="#l"><strong>this</strong>|<strong> link</strong></a> end</p>'), fail: { id: 'R5-3' }, skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-4a', bug: 'bold off is lost on Enter', context: 'li-strong', selection: 'end', op: 'bold-off-enter', expect: N('<ul><li><strong>item</strong></li><li>|<br></li></ul>') },
	{ id: 'R5-4b', bug: 'bold off is lost on paste', context: 'in-strong', selection: 'mid', op: 'bold-off-paste', expect: N('<p><strong>boldwo</strong>PLAIN|<strong>rd</strong> rest</p>'), fail: { id: 'R5-4' } },
	{ id: 'R5-5', bug: 'a space typed after bold off is saved as &nbsp;', context: 'p', selection: 'end', op: 'bold-B-off-space', expect: N('<p>alpha beta gamma<strong>B</strong> </p>'), fail: { id: 'R5-5' } },
	{
		id: 'R5-6',
		bug: 'quote over a selection from a cell into a nested list',
		context: 'cell-to-nested-list',
		selection: 'cell-to-nested-list',
		op: 'quote',
		expect: N(`<blockquote>${table('cell words')}<p>middle</p><ul><li>outer<ul><li>inner one</li></ul></li></ul></blockquote>`),
	},
	{
		id: 'R5-7',
		bug: 'Heading 2 drops dir="rtl"',
		context: 'p-rtl',
		selection: 'mid',
		op: 'h2',
		expect: N('<h2 dir="rtl">שלום ע|ולם טוב</h2>'),
		// Firefox keeps dir, but shows Bold pressed in the heading: queryCommandState reads the computed weight
		failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } },
	},
	{ id: 'R5-8', bug: "the author's empty <p> deleted on the first edit of its column", context: 'p-empty-author', selection: 'mid', op: 'align-center', expect: N('<p>one</p><p></p><p style="text-align: center;">tw|o</p>') },
	// Found while building the harness
	// The block transforms (P4)
	...BLOCK_GOLDEN,
	// P5: structural input. Enter by context (plan 2.10's table), one row a line
	{ id: 'P5-E1', bug: 'Enter in the middle of a paragraph', context: 'p', selection: 'mid', op: 'enter', expect: N('<p>alpha be</p><p>|ta gamma</p>') },
	{ id: 'P5-E2', bug: 'Enter at the start of a paragraph', context: 'p', selection: 'start', op: 'enter', expect: N('<p><br></p><p>|alpha beta gamma</p>') },
	{ id: 'P5-E3', bug: 'Enter keeps the attributes, not the id', context: 'custom', selection: 'custom', html: '<p class="lead" id="x" lang="fr">bonjour|le monde</p>', op: 'enter', expect: '<p class="lead" id="x" lang="fr">bonjour</p><p class="lead" lang="fr">|le monde</p>' },
	{ id: 'P5-E4', bug: 'Enter at the end of a heading gives a paragraph', context: 'h2', selection: 'end', op: 'enter', expect: N('<h2>heading words</h2><p>|<br></p>') },
	{ id: 'P5-E5', bug: 'Enter at the start of a heading puts a paragraph before it', context: 'h2', selection: 'start', op: 'enter', expect: N('<p><br></p><h2>|heading words</h2>'), failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } } },
	{ id: 'P5-E6', bug: 'Enter in the middle of a heading splits it', context: 'h2', selection: 'mid', op: 'enter', expect: N('<h2>headin</h2><h2>|g words</h2>'), failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } } },
	{ id: 'P5-E7', bug: 'Enter at the end of a right-to-left heading keeps the direction', context: 'h2-rtl', selection: 'end', op: 'enter', expect: N('<h2 dir="rtl">כותרת ראשית</h2><p dir="rtl">|<br></p>') },
	{ id: 'P5-E8', bug: 'Enter in preformatted text is a newline', context: 'pre', selection: 'mid', op: 'enter', expect: N('<pre>line 1\nli\n|ne 2</pre>') },
	{ id: 'P5-E9', bug: 'Enter in a list item splits it', context: 'ul', selection: 'mid', op: 'enter', expect: N('<ul><li>one</li><li>t</li><li>|wo</li><li>three</li></ul>') },
	{ id: 'P5-E10', bug: 'Enter twice at the end of a list leaves it', context: 'ul', selection: 'end', op: 'enter-enter', expect: N('<ul><li>one</li><li>two</li><li>three</li></ul><p>|<br></p>') },
	{ id: 'P5-E11', bug: 'Enter on an empty item in the middle splits the list', context: 'custom', selection: 'custom', html: '<ul><li>one</li><li>|</li><li>three</li></ul>', op: 'enter', expect: '<ul><li>one</li></ul><p>|<br></p><ul><li>three</li></ul>' },
	{ id: 'P5-E12', bug: 'Enter twice in a nested list goes up a level', context: 'li-nested', selection: 'end', op: 'enter-enter', expect: N('<ul><li>outer<ul><li>inner one</li><li>inner two</li></ul></li><li>|<br></li></ul>') },
	{ id: 'P5-E13', bug: 'Enter in an item with a nested list: the list stays with the second half', context: 'custom', selection: 'custom', html: '<ul><li>ou|ter<ul><li>inner</li></ul></li></ul>', op: 'enter', expect: '<ul><li>ou</li><li>|ter<ul><li>inner</li></ul></li></ul>' },
	{ id: 'P5-E14', bug: 'Enter in a paragraph of a list item splits the paragraph', context: 'li-p', selection: 'mid', op: 'enter', expect: N('<ul><li><p>pa</p><p>|ra</p><p>para 2</p></li></ul>') },
	{ id: 'P5-E15', bug: 'Enter in a quote splits the line', context: 'quote-p', selection: 'mid', op: 'enter', expect: N('<blockquote><p>one</p><p>t</p><p>|wo</p></blockquote>') },
	{ id: 'P5-E16', bug: 'Enter on an empty quote line in the middle splits the quote', context: 'custom', selection: 'custom', html: '<blockquote><p>one</p><p>|</p><p>three</p></blockquote>', op: 'enter', expect: '<blockquote><p>one</p></blockquote><p>|<br></p><blockquote><p>three</p></blockquote>' },
	{ id: 'P5-E17', bug: 'Enter at the end of a quote of bare text', context: 'quote-bare', selection: 'end', op: 'enter', expect: N('<blockquote><p>bare text</p><p>|<br></p></blockquote>') },
	{ id: 'P5-E18', bug: 'Enter in a cell of text is a line break (owner decision 2)', context: 'td-bare', selection: 'end', op: 'enter', expect: N(table('cell one', 'cell two<br>|<br>')) },
	{ id: 'P5-E19', bug: 'Enter in a header cell is a line break', context: 'th-bare', selection: 'mid', op: 'enter', expect: N('<table class="table"><thead><tr><th scope="col">Hea<br>|der</th></tr></thead><tbody><tr><td>x</td></tr></tbody></table>'), skipOracles: { pressed: 'NEW-4: Bold shows pressed in a bold header cell (queryCommandState reads the computed weight; P3)' } },
	{ id: 'P5-E20', bug: 'Enter in a paragraph in a cell splits it', context: 'td-p', selection: 'mid', op: 'enter', expect: N(table('<p>fi</p><p>|rst</p><p>second</p>')) },
	{ id: 'P5-E21', bug: 'Enter in a figure caption is a line break', context: 'figure', selection: 'end', op: 'enter', expect: N(`<figure>${IMG}<figcaption>cap<br>|<br></figcaption></figure>`) },
	{ id: 'P5-E22', bug: 'Enter in a term is a line break', context: 'dl', selection: 'mid', op: 'enter', expect: N('<dl><dt>te<br>|rm</dt><dd>definition</dd></dl>'), skipOracles: { pressed: 'NEW-4: Bold shows pressed in a bold term (queryCommandState reads the computed weight; P3)' } },
	{ id: 'P5-E23', bug: "Enter in the author's div splits it, class kept", context: 'div-author', selection: 'mid', op: 'enter', expect: N('<div class="box">te</div><div class="box">|xt</div>') },
	{ id: 'P5-E24', bug: 'Enter in a bare div splits it', context: 'div-bare', selection: 'mid', op: 'enter', expect: N('<div>te</div><div>|xt</div>') },
	{ id: 'P5-E25', bug: 'Enter inside a link: both halves linked', context: 'in-a', selection: 'mid', op: 'enter', expect: N('<p>see <a href="#l">th</a></p><p>|<a href="#l">is link</a> end</p>'), skipOracles: { pressed: 'NEW-4: Underline shows pressed in a link (queryCommandState reads the computed decoration; P3)' } },
	{ id: 'P5-E26', bug: 'Enter on a selected divider goes to the line after it', context: 'hr-mid', selection: 'hr-node', op: 'enter', expect: N('<p>a</p><hr><p>|b</p>') },
	{ id: 'P5-E27', bug: 'Enter in an empty column', context: 'empty-col', selection: 'empty', op: 'enter', expect: '<p><br></p><p>|<br></p>' },
	{ id: 'P5-E28', bug: 'Enter over a range across blocks', context: 'mixed', selection: 'p-h2', op: 'enter', expect: '<p>pa</p><p>|ad two</p><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>' },
	{ id: 'P5-LB1', bug: 'Shift+Enter in the middle of a paragraph', context: 'p', selection: 'mid', op: 'shift-enter', expect: N('<p>alpha be<br>|ta gamma</p>') },
	{ id: 'P5-LB2', bug: 'Shift+Enter at the end of a paragraph shows the new line', context: 'p', selection: 'end', op: 'shift-enter', expect: N('<p>alpha beta gamma<br>|<br></p>') },
	// Delete at block boundaries: every pair, Backspace at the start of the second, Delete at the end of the first
	...([
		['p|p', '<p>one</p><p>|two</p>', '<p>one|</p><p>two</p>', '<p>one|two</p>', '<p>one|two</p>'],
		['p|h2', '<p>one</p><h2>|two</h2>', '<p>one|</p><h2>two</h2>', '<p>one|two</p>', '<p>one|two</p>'],
		['h2|p', '<h2>one</h2><p>|two</p>', '<h2>one|</h2><p>two</p>', '<h2>one|two</h2>', '<h2>one|two</h2>'],
		['p|li', '<p>one</p><ul><li>|two</li><li>three</li></ul>', '<p>one|</p><ul><li>two</li><li>three</li></ul>', '<p>one</p><p>|two</p><ul><li>three</li></ul>', '<p>one|two</p><ul><li>three</li></ul>'],
		['li|p', '<ul><li>one</li></ul><p>|two</p>', '<ul><li>one|</li></ul><p>two</p>', '<ul><li>one|two</li></ul>', '<ul><li>one|two</li></ul>'],
		['li|li', '<ul><li>one</li><li>|two</li></ul>', '<ul><li>one|</li><li>two</li></ul>', '<ul><li>one|two</li></ul>', '<ul><li>one|two</li></ul>'],
		['p|quote', '<p>one</p><blockquote><p>|two</p></blockquote>', '<p>one|</p><blockquote><p>two</p></blockquote>', '<p>one</p><p>|two</p>', '<p>one|two</p>'],
		['quote|p', '<blockquote><p>one</p></blockquote><p>|two</p>', '<blockquote><p>one|</p></blockquote><p>two</p>', '<blockquote><p>one|two</p></blockquote>', '<blockquote><p>one|two</p></blockquote>'],
		['p|table', `<p>one</p>${table('|a')}`, `<p>one|</p>${table('a')}`, `<p>one</p>${table('|a')}`, `<p>one</p>${table('|a')}`],
		['table|p', `${table('a')}<p>|two</p>`, `${table('a|')}<p>two</p>`, `${table('a|')}<p>two</p>`, `${table('a|')}<p>two</p>`],
		// (The divider goes at once, the caret to the end of the block before: the divider's own keys)
		['p|hr', '<p>one</p><hr><p>|two</p>', '<p>one|</p><hr><p>two</p>', '<p>one|</p><p>two</p>', '<p>one|</p><p>two</p>'],
		['cell', table('a', '|b'), table('a|', 'b'), table('a', '|b'), table('a|', 'b')],
		['caption', '<table class="table"><caption>|Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>x</p>', '<p>x</p><table class="table"><caption>Cap|</caption><tbody><tr><td>a</td></tr></tbody></table>', '<table class="table"><caption>|Cap</caption><tbody><tr><td>a</td></tr></tbody></table><p>x</p>', '<p>x</p><table class="table"><caption>Cap|</caption><tbody><tr><td>a</td></tr></tbody></table>'],
	] as const).flatMap(([pair, bs, del, wantBs, wantDel]): Golden[] => [
		{ id: `P5-B ${pair}`, bug: `Backspace at a ${pair} boundary`, context: 'custom', selection: 'custom', html: bs, op: 'backspace', expect: wantBs, ...(pair === 'h2|p' ? { failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } } } : {}) },
		{ id: `P5-D ${pair}`, bug: `Delete at a ${pair} boundary`, context: 'custom', selection: 'custom', html: del, op: 'delete', expect: wantDel, ...(pair === 'h2|p' ? { failOracles: { pressed: { id: 'NEW-4 (Firefox): Bold pressed in a heading', browsers: ['firefox'] } } } : {}) },
	]),
	{ id: 'P5-B embed', bug: 'Backspace after an embed selects it, nothing deleted', context: 'custom', selection: 'custom', html: `<p>one</p>${EMBED}<p>|two</p>`, op: 'backspace', expect: `<p>one</p>${EMBED_SAVED}<p>two</p>`, skipOracles: { pressed: 'an embed selected' } },
	{ id: 'P5-B typing line', bug: 'Backspace in an empty typing line after a table goes back into the table', context: 'after-table', selection: 'end', op: 'arrow-down-backspace', expect: `${BEFORE}${table('one|')}` },
	{ id: 'P5-B li start', bug: 'Backspace at the start of a nested item outdents it', context: 'custom', selection: 'custom', html: '<ul><li>outer<ul><li>|inner one</li><li>inner two</li></ul></li></ul>', op: 'backspace', expect: '<ul><li>outer</li><li>|inner one<ul><li>inner two</li></ul></li></ul>' },
	{ id: 'P5-R1', bug: 'Backspace over a range from a paragraph into a list item and on', context: 'mixed', selection: 'p-li', op: 'backspace', expect: '<p>para one</p><h2>head two</h2><ul><li>it|ra five</li></ul>' },
	{ id: 'P5-R2', bug: 'Backspace over a range from a quote into a paragraph', context: 'mixed', selection: 'quote-p', op: 'backspace', expect: '<p>para one</p><h2>head two</h2><ul><li>item three</li></ul><blockquote><p>quo|ra five</p></blockquote>' },
	{ id: 'P5-R3', bug: 'Backspace over everything', context: 'mixed', selection: 'all', op: 'backspace', expect: '', skipOracles: { caret: 'an empty column saves as nothing' } },
	{ id: 'P5-R4', bug: 'Backspace over a whole block (triple click) leaves the next block as it is', context: 'mixed', selection: 'triple', op: 'backspace', expect: '<p>|<br></p><h2>head two</h2><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>' },
	{ id: 'P5-R5', bug: 'Delete over a range from outside a table into a cell clears the covered cell part', context: 'into-cell', selection: 'into-cell', op: 'delete', expect: N(`<p>out|</p>${table('ll one', 'cell two')}`) },
	{ id: 'P5-R6', bug: 'Delete over a range across cells clears them, keeps the table', context: 'td-bare', selection: 'cell-cell', op: 'delete', expect: N(table('|', '')) },
	{ id: 'P5-R7', bug: 'Backspace over a selected divider', context: 'hr-mid', selection: 'hr-node', op: 'backspace', expect: N('<p>a|</p><p>b</p>') },
	// Paste: kinds × contexts
	{ id: 'P5-P1', bug: 'plain text into the middle of a paragraph', context: 'p', selection: 'mid', op: 'paste-plain', expect: N('<p>alpha bePASTED|ta gamma</p>') },
	{ id: 'P5-P2', bug: 'plain text into a list item', context: 'ul', selection: 'mid', op: 'paste-plain', expect: N('<ul><li>one</li><li>tPASTED|wo</li><li>three</li></ul>') },
	{ id: 'P5-P3', bug: 'plain text into a caption', context: 'caption', selection: 'mid', op: 'paste-plain', expect: N('<table class="table"><caption>CapPASTED|tion</caption><tbody><tr><td>a</td></tr></tbody></table>') },
	{ id: 'P5-P4', bug: 'plain text into an empty column', context: 'empty-col', selection: 'empty', op: 'paste-plain', expect: '<p>PASTED|</p>' },
	{ id: 'P5-P5', bug: 'plain text over a selected divider replaces it', context: 'hr-mid', selection: 'hr-node', op: 'paste-plain', expect: N('<p>a</p><p>PASTED|</p><p>b</p>') },
	{ id: 'P5-P6', bug: 'two lines of plain text into a paragraph', context: 'p', selection: 'mid', op: 'paste-lines', expect: N('<p>alpha beone<br>two|ta gamma</p>') },
	{ id: 'P5-P7', bug: 'two lines of plain text into a caption', context: 'caption', selection: 'mid', op: 'paste-lines', expect: N('<table class="table"><caption>Capone<br>two|tion</caption><tbody><tr><td>a</td></tr></tbody></table>') },
	{ id: 'P5-P8', bug: 'inline HTML into the middle of a paragraph', context: 'p', selection: 'mid', op: 'paste-inline', expect: N('<p>alpha besome <strong>bold</strong> text|ta gamma</p>') },
	{ id: 'P5-P9', bug: 'HTML blocks into the middle of a paragraph: first and last joined', context: 'p', selection: 'mid', op: 'paste-blocks', expect: N('<p>alpha beone</p><p>two <strong>bold|</strong>ta gamma</p>') },
	{ id: 'P5-P10', bug: 'HTML blocks into an empty column', context: 'empty-col', selection: 'empty', op: 'paste-blocks', expect: '<p>one</p><p>two <strong>bold|</strong></p>' },
	{ id: 'P5-P11', bug: 'HTML blocks into a list item', context: 'ul', selection: 'end', op: 'paste-blocks', expect: N('<ul><li>one</li><li>two</li><li>threeone<p>two <strong>bold|</strong></p></li></ul>') },
	{ id: 'P5-P12', bug: 'HTML blocks into a cell', context: 'td-bare', selection: 'end', op: 'paste-blocks', expect: N(table('cell one', 'cell twoone<p>two <strong>bold|</strong></p>')) },
	{ id: 'P5-P13', bug: 'HTML blocks into a caption: lines', context: 'caption', selection: 'end', op: 'paste-blocks', expect: N('<table class="table"><caption>Captionone<br>two <strong>bold|</strong></caption><tbody><tr><td>a</td></tr></tbody></table>') },
	{ id: 'P5-P14', bug: 'HTML blocks over a range across blocks', context: 'mixed', selection: 'p-h2', op: 'paste-blocks', expect: '<p>paone</p><p>two <strong>bold|</strong>ad two</p><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>' },
	{ id: 'P5-P15', bug: 'a paste from Word into an empty column', context: 'empty-col', selection: 'empty', op: 'paste-word', expect: '<p><strong>Heading text</strong></p><ul><li>First point</li><li>Second point|</li></ul>' },
	{ id: 'P5-P16', bug: 'a table pasted at the end of a paragraph', context: 'p', selection: 'end', op: 'paste-table', expect: N(`<p>alpha beta gamma</p>${table('t1', 't2|')}`) },
	{ id: 'P5-P17', bug: 'a table pasted into a cell is nested', context: 'td-bare', selection: 'end', op: 'paste-table', expect: N(table('cell one', `cell two${table('t1', 't2|')}`)) },
	// Cut
	{ id: 'P5-C1', bug: 'cut a word', context: 'p', selection: 'word', op: 'cut', expect: N('<p>alpha |gamma</p>'), clipboard: 'beta' },
	{ id: 'P5-C2', bug: 'cut across blocks joins them', context: 'mixed', selection: 'p-h2', op: 'cut', expect: '<p>pa|ad two</p><ul><li>item three</li></ul><blockquote><p>quote four</p></blockquote><p>para five</p>' },
	{ id: 'P5-C3', bug: 'cut from outside a table into a cell', context: 'into-cell', selection: 'into-cell', op: 'cut', expect: N(`<p>out|</p>${table('ll one', 'cell two')}`) },
	// Found while building the harness

	{ id: 'NEW-2', bug: 'a paste re-formats the white space of the whole column', context: 'td-bare', selection: 'end', op: 'paste-plain', expect: N(table('cell one', 'cell twoPASTED|')) },
];
