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
	{ id: 'R5-1', bug: 'toolbar Bold then Italic: italic only, Bold not pressed', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma|</p>'), pressed: { bold: true, italic: true }, skipOracles: { caret: 'the sentinel takes the stored marks (R5-1b)' } },
	{ id: 'R5-1b', bug: 'toolbar Bold then Italic, then type: both marks', context: 'p', selection: 'end', op: 'bold-italic-toolbar', expect: N('<p>alpha beta gamma<strong><em>|</em></strong></p>'), skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-2', bug: 'list on a paragraph with <br> reverses the lines', context: 'p-br', selection: 'mid', op: 'ul', expect: N('<ul><li>fi|rst line<br>second line</li></ul>'), fail: { id: 'R5-2' } },
	{ id: 'R5-3', bug: 'bold off in a link inside bold splits the link', context: 'in-strong-a', selection: 'mid', op: 'bold-off', expect: N('<p><strong>see </strong><a href="#l"><strong>this</strong>|<strong> link</strong></a> end</p>'), skipOracles: { html: 'stored marks: only the sentinel shows them' } },
	{ id: 'R5-4a', bug: 'bold off is lost on Enter', context: 'li-strong', selection: 'end', op: 'bold-off-enter', expect: N('<ul><li><strong>item</strong></li><li>|<br></li></ul>') },
	{ id: 'R5-4b', bug: 'bold off is lost on paste', context: 'in-strong', selection: 'mid', op: 'bold-off-paste', expect: N('<p><strong>boldwo</strong>PLAIN|<strong>rd</strong> rest</p>') },
	{ id: 'R5-5', bug: 'a space typed after bold off is saved as &nbsp;', context: 'p', selection: 'end', op: 'bold-B-off-space', expect: N('<p>alpha beta gamma<strong>B</strong> </p>') },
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
	},
	{ id: 'R5-8', bug: "the author's empty <p> deleted on the first edit of its column", context: 'p-empty-author', selection: 'mid', op: 'align-center', expect: N('<p>one</p><p></p><p style="text-align: center;">tw|o</p>'), fail: { id: 'R5-8' } },
	// P3: marks and stored marks (CORE-PLAN 2.6, 2.7) over contexts
	{ id: 'M-caret-end', bug: 'bold at a caret, then type', context: 'p', selection: 'end', op: 'bold-type', expect: N('<p>alpha beta gamma<strong>X|</strong></p>'), pressed: { bold: true } },
	{ id: 'M-caret-mid', bug: 'bold mid-word, then type', context: 'p', selection: 'mid', op: 'bold-type', expect: N('<p>alpha be<strong>X|</strong>ta gamma</p>'), pressed: { bold: true } },
	{ id: 'M-italic', bug: 'italic at a caret, then type', context: 'p', selection: 'mid', op: 'italic-type', expect: N('<p>alpha be<em>X|</em>ta gamma</p>'), pressed: { italic: true, bold: false } },
	{ id: 'M-underline', bug: 'underline at a caret, then type', context: 'p', selection: 'end', op: 'underline-type', expect: N('<p>alpha beta gamma<span style="text-decoration-line: underline;">X|</span></p>'), pressed: { underline: true } },
	{ id: 'M-strike', bug: 'strikethrough at a caret, then type', context: 'p', selection: 'end', op: 'strike-type', expect: N('<p>alpha beta gamma<s>X|</s></p>'), pressed: { strike: true } },
	{ id: 'M-sub', bug: 'subscript at a caret, then type', context: 'p', selection: 'end', op: 'sub-type', expect: N('<p>alpha beta gamma<sub>X|</sub></p>'), pressed: { subscript: true } },
	{ id: 'M-sub-sup', bug: 'subscript then superscript at a caret: superscript only', context: 'p', selection: 'end', op: 'sub-sup-type', expect: N('<p>alpha beta gamma<sup>X|</sup></p>'), pressed: { subscript: false, superscript: true } },
	{ id: 'M-range', bug: 'bold over a word', context: 'p', selection: 'word', op: 'bold', expect: N('<p>alpha <strong>beta</strong> gamma</p>'), pressed: { bold: true } },
	{ id: 'M-range-back', bug: 'bold over a word selected backwards', context: 'p', selection: 'backwards', op: 'bold', expect: N('<p>alpha <strong>beta</strong> gamma</p>'), pressed: { bold: true } },
	{ id: 'M-range-twice', bug: 'bold on and off over a word', context: 'p', selection: 'word', op: 'bold-twice', expect: N('<p>alpha beta gamma</p>'), pressed: { bold: false } },
	{ id: 'M-range-sub-sup', bug: 'subscript then superscript over a word', context: 'p', selection: 'word', op: 'sub-sup', expect: N('<p>alpha <sup>beta</sup> gamma</p>'), pressed: { subscript: false, superscript: true } },
	{ id: 'M-twice', bug: 'bold on and off at a caret, then type: plain', context: 'p', selection: 'end', op: 'bold-twice-type', expect: N('<p>alpha beta gammaX|</p>'), pressed: { bold: false } },
	{ id: 'M-two', bug: 'bold then italic at a caret, then type: both', context: 'p', selection: 'end', op: 'bold-italic-type', expect: N('<p>alpha beta gamma<strong><em>X|</em></strong></p>'), pressed: { bold: true, italic: true } },
	{ id: 'M-off-mid', bug: 'bold off inside bold, then type', context: 'in-strong', selection: 'mid', op: 'bold-type', expect: N('<p><strong>boldwo</strong>X|<strong>rd</strong> rest</p>'), pressed: { bold: false } },
	{ id: 'M-off-end', bug: 'bold off at the end of bold, then type', context: 'in-strong', selection: 'end', op: 'bold-type', expect: N('<p><strong>boldword</strong>X| rest</p>'), pressed: { bold: false } },
	{ id: 'M-off-on', bug: 'bold off and on again inside bold, then type: still bold', context: 'in-strong', selection: 'mid', op: 'bold-twice-type', expect: N('<p><strong>boldwoX|rd</strong> rest</p>'), pressed: { bold: true } },
	{ id: 'M-moved', bug: 'bold off, the caret moved away and back: stored marks cleared', context: 'in-strong', selection: 'mid', op: 'bold-move-type', expect: N('<p><strong>boldwoX|rd</strong> rest</p>'), pressed: { bold: true } },
	{ id: 'M-off-enter', bug: 'bold off mid-bold, Enter: the new line types plain', context: 'in-strong', selection: 'mid', op: 'bold-off-enter', expect: N('<p><strong>boldwo</strong></p><p>|<strong>rd</strong> rest</p>') },
	{ id: 'M-clear-caret', bug: 'clear formatting at a caret in bold, then type', context: 'in-strong', selection: 'mid', op: 'clear-type', expect: N('<p><strong>boldwo</strong>X|<strong>rd</strong> rest</p>'), pressed: { bold: false } },
	{ id: 'M-strong-a-end', bug: 'bold off at the end of a link in bold: the link is not split', context: 'in-strong-a', selection: 'end', op: 'bold-type', expect: N('<p><strong>see </strong><a href="#l"><strong>this link</strong>X</a> end</p>'), pressed: { bold: false } },
	{ id: 'M-a-strong', bug: 'bold off inside bold inside a link', context: 'in-a-strong', selection: 'mid', op: 'bold-type', expect: N('<p><a href="#l">see <strong>th</strong>X|<strong>is</strong> link</a></p>'), pressed: { bold: false } },
	{ id: 'M-a-caret', bug: 'bold at a caret inside a link', context: 'in-a', selection: 'mid', op: 'bold-type', expect: N('<p>see <a href="#l">th<strong>X|</strong>is link</a> end</p>'), pressed: { bold: true } },
	{ id: 'M-span-caret', bug: "bold at a caret inside the author's coloured span", context: 'in-span-style', selection: 'mid', op: 'bold-type', expect: N('<p>abc <span style="color: rgb(200, 0, 0);">red <strong>X|</strong>text here</span> end</p>'), pressed: { bold: true } },
	{ id: 'M-span-range', bug: "bold over a word in the author's coloured span", context: 'in-span-style', selection: 'word', op: 'bold', expect: N('<p>abc <span style="color: rgb(200, 0, 0);">red <strong>text</strong> here</span> end</p>'), pressed: { bold: true } },
	{ id: 'M-h2-caret', bug: 'bold at a caret in a heading', context: 'h2', selection: 'mid', op: 'bold-type', expect: N('<h2>headin<strong>X|</strong>g words</h2>'), pressed: { bold: true } },
	{ id: 'M-h2-state', bug: 'NEW-4 (Firefox): Bold pressed in a heading', context: 'h2', selection: 'word', op: 'italic', expect: N('<h2>heading <em>words</em></h2>'), pressed: { bold: false, italic: true } },
	{ id: 'M-cell-caret', bug: 'bold at a caret in a table cell', context: 'td-bare', selection: 'mid', op: 'bold-type', expect: N(table('cell<strong>X|</strong> one', 'cell two')), pressed: { bold: true } },
	{ id: 'M-cell-range', bug: 'bold over a word in a table cell', context: 'td-bare', selection: 'word', op: 'bold', expect: N(table('cell <strong>one</strong>', 'cell two')), pressed: { bold: true } },
	{ id: 'M-cells', bug: 'bold over two cells', context: 'td-bare', selection: 'cell-cell', op: 'bold', expect: N(table('<strong>cell one</strong>', '<strong>cell two</strong>')), pressed: { bold: true } },
	{ id: 'M-caption', bug: 'bold at a caret in a caption', context: 'caption', selection: 'mid', op: 'bold-type', expect: N('<table class="table"><caption>Cap<strong>X|</strong>tion</caption><tbody><tr><td>a</td></tr></tbody></table>'), pressed: { bold: true } },
	{ id: 'M-rtl-caret', bug: 'bold at a caret in right-to-left text', context: 'p-rtl', selection: 'mid', op: 'bold-type', expect: N('<p dir="rtl">שלום ע<strong>X|</strong>ולם טוב</p>'), pressed: { bold: true } },
	{ id: 'M-rtl-range', bug: 'bold over a word of right-to-left text', context: 'p-rtl', selection: 'word', op: 'bold', expect: N('<p dir="rtl">שלום <strong>עולם</strong> טוב</p>'), pressed: { bold: true } },
	{ id: 'M-blocks', bug: 'italic over two list items', context: 'ul', selection: 'two-blocks', op: 'italic', expect: N('<ul><li>o<em>ne</em></li><li><em>tw</em>o</li><li>three</li></ul>'), pressed: { italic: true } },
	{ id: 'M-author-b', bug: "bold off over the author's <b>: only the edited block is canonical", context: 'b-author', selection: 'mid', op: 'italic-type', expect: N('<p><strong>bold</strong> and <em>ita</em>X|<em>lic</em></p><p><b>other</b> block</p>'), pressed: { italic: false } },
	{ id: 'M-color', bug: 'text colour over a word', context: 'p', selection: 'word', op: 'color', expect: N('<p>alpha <span style="color: #d93a2b;">beta</span> gamma</p>') },
	{ id: 'M-color-caret', bug: 'text colour at a caret, then type', context: 'p', selection: 'end', op: 'color-type', expect: N('<p>alpha beta gamma<span style="color: #d93a2b;">X|</span></p>') },
	{ id: 'M-highlight-span', bug: "highlight inside the author's coloured span", context: 'in-span-style', selection: 'word', op: 'highlight', expect: N('<p>abc <span style="color: rgb(200, 0, 0);">red <span style="background-color: #fbefb7;">text</span> here</span> end</p>') },
	{ id: 'M-uppercase', bug: 'uppercase over a word', context: 'p', selection: 'word', op: 'uppercase', expect: N('<p>alpha <span style="text-transform: uppercase;">beta</span> gamma</p>') },
	{ id: 'M-clear-range', bug: "clear formatting over a word in the author's coloured span", context: 'in-span-style', selection: 'word', op: 'clear', expect: N('<p>abc <span style="color: rgb(200, 0, 0);">red </span>text<span style="color: rgb(200, 0, 0);"> here</span> end</p>') },
	// Owner decision 3: adjacent identical marks merge in edited blocks only
	{ id: 'M-merge-type', bug: 'typing in a block of two adjacent <strong>: they merge', context: 'custom', selection: 'custom', html: '<p><strong>a</strong><strong>b|</strong> x</p><p><strong>c</strong><strong>d</strong></p>', op: 'letter', expect: '<p><strong>abx|</strong> x</p><p><strong>c</strong><strong>d</strong></p>' },
	{ id: 'M-merge-off', bug: 'bold off after two adjacent <strong>: they merge', context: 'custom', selection: 'custom', html: '<p><strong>a</strong><strong>b|</strong> x</p><p><strong>c</strong><strong>d</strong></p>', op: 'bold-type', expect: '<p><strong>ab</strong>X| x</p><p><strong>c</strong><strong>d</strong></p>' },
	{ id: 'M-merge-range', bug: 'italic over two adjacent <strong>: one of each', context: 'custom', selection: 'custom', html: '<p>[<strong>a</strong><strong>b</strong>] x</p><p><em>c</em><em>d</em></p>', op: 'italic', expect: '<p><strong><em>ab</em></strong> x</p><p><em>c</em><em>d</em></p>' },
	{ id: 'M-merge-arrowed', bug: 'a block only arrowed through keeps its adjacent <strong>', context: 'custom', selection: 'custom', html: '<p>x|</p><p><strong>a</strong><strong>b</strong></p><p>end</p>', op: 'arrow-down', expect: '<p>x</p><p><strong>a</strong><strong>b</strong></p><p>end</p>' },
	// P3: links
	{ id: 'L-add', bug: 'link over a word', context: 'p', selection: 'word', op: 'link-add', expect: N('<p>alpha <a href="#n">beta</a> gamma</p>') },
	{ id: 'L-add-caret', bug: 'link at a caret: its address as its text', context: 'p', selection: 'mid', op: 'link-add', expect: N('<p>alpha be<a href="#n">#n</a>|ta gamma</p>') },
	{ id: 'L-add-marks', bug: 'link over a range crossing bold: one link, the bold split', context: 'custom', selection: 'custom', html: '<p>a[b<strong>c]d</strong></p>', op: 'link-add', expect: '<p>a<a href="#n">b<strong>c</strong></a><strong>d</strong></p>' },
	{ id: 'L-add-in-marks', bug: 'link over a word inside bold', context: 'in-strong', selection: 'mid', op: 'link-add', expect: N('<p><strong>boldwo<a href="#n">#n</a>|rd</strong> rest</p>') },
	{ id: 'L-edit', bug: 'edit a link', context: 'in-a', selection: 'mid', op: 'link-edit', expect: N('<p>see <a href="#e">th|is link</a> end</p>') },
	{ id: 'L-edit-marks', bug: 'edit a link with bold inside', context: 'in-a-strong', selection: 'mid', op: 'link-edit', expect: N('<p><a href="#e">see <strong>th|is</strong> link</a></p>') },
	{ id: 'L-remove', bug: 'remove a link', context: 'in-a', selection: 'mid', op: 'link-remove', expect: N('<p>see th|is link end</p>') },
	{ id: 'L-remove-in-marks', bug: 'remove a link inside bold', context: 'in-strong-a', selection: 'mid', op: 'link-remove', expect: N('<p><strong>see this| link</strong> end</p>') },
	{ id: 'L-remove-marks-in', bug: 'remove a link with bold inside', context: 'in-a-strong', selection: 'mid', op: 'link-remove', expect: N('<p>see <strong>th|is</strong> link</p>') },
	// Found while building the harness
	{ id: 'NEW-2', bug: 'a paste re-formats the white space of the whole column', context: 'td-bare', selection: 'end', op: 'paste-plain', expect: N(table('cell one', 'cell twoPASTED|')), fail: { id: 'NEW-2' } },
];
