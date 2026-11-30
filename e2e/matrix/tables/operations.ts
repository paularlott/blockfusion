/**
 * Matrix operations (CORE-PLAN.md 4.2): what is done at a selection, as
 * steps the runner plays (e2e/matrix/run.ts). Steps that need real key events
 * use Playwright's keyboard; the rest run in the page.
 *
 * `reach` widens the locality oracle: the top-level blocks before and after
 * the selection's own that the operation may change (a Backspace at a block
 * start joins the one before). `styles` lists style properties the operation
 * sets on purpose (oracle 3 otherwise reports any new style).
 */
export type Step =
	| { type: string }
	| { press: string }
	| { exec: string; arg?: unknown }
	| { toolbar: string }
	| { click: string }
	| { paste: Record<string, string> }
	| { copy: true }
	| { caret: [string, number] }
	| { undo: true }
	| { redo: true }
	| { wait: number };

export type Kind = 'typing' | 'keys' | 'mark' | 'block' | 'inline' | 'clipboard' | 'history' | 'nav';

export interface Operation {
	id: string;
	description: string;
	kind: Kind;
	steps: Step[];
	reach?: { before?: number; after?: number };
	styles?: string[];
	/** Needs the desktop toolbar (the phone folds buttons into More). */
	desktopOnly?: boolean;
	/** Can't run in this browser's automation (see the note on each). */
	skip?: Partial<Record<'chromium' | 'firefox' | 'webkit', string>>;
	/** Selections it applies to in T2 (by collapsed or not); all when left out. */
	on?: 'caret' | 'range';
}

/** A new list joins a list of its kind directly above or below it (as in a word processor). */
const LIST_JOIN = { before: 1, after: 1 };
/** A paste from Word (Office markup, a list as paragraphs, an empty paragraph). */
const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body>
<p class=MsoNormal style='margin-bottom:0cm'><b><span style='font-family:Calibri'>Heading text</span></b><o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]>First point<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span><![endif]>Second point<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
</body></html>`;

const SHIFT_ENTER_WEBKIT = "Playwright's WebKit sends insertParagraph for Shift+Enter (Safari sends insertLineBreak)";

export const OPERATIONS: Operation[] = [
	// Typing and keys
	{ id: 'letter', description: 'type a letter', kind: 'typing', steps: [{ type: 'x' }] },
	{ id: 'space', description: 'type a space', kind: 'typing', steps: [{ type: ' ' }] },
	{ id: 'two-spaces', description: 'type two spaces', kind: 'typing', steps: [{ type: '  ' }] },
	{ id: 'space-x', description: 'type a space and a letter', kind: 'typing', steps: [{ type: ' x' }] },
	{ id: 'enter', description: 'Enter', kind: 'keys', steps: [{ press: 'Enter' }], reach: { after: 1 } },
	{ id: 'enter-enter', description: 'Enter twice', kind: 'keys', steps: [{ press: 'Enter' }, { press: 'Enter' }], reach: { after: 1 } },
	{ id: 'shift-enter', description: 'Shift+Enter', kind: 'keys', steps: [{ press: 'Shift+Enter' }], skip: { webkit: SHIFT_ENTER_WEBKIT } },
	{ id: 'backspace', description: 'Backspace', kind: 'keys', steps: [{ press: 'Backspace' }], reach: { before: 1 } },
	{ id: 'delete', description: 'Delete', kind: 'keys', steps: [{ press: 'Delete' }], reach: { after: 1 } },
	{ id: 'tab', description: 'Tab', kind: 'keys', steps: [{ press: 'Tab' }] },
	{ id: 'shift-tab', description: 'Shift+Tab', kind: 'keys', steps: [{ press: 'Shift+Tab' }] },
	// Marks
	{ id: 'bold', description: 'Bold (shortcut)', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }] },
	{ id: 'italic', description: 'Italic (shortcut)', kind: 'mark', steps: [{ press: 'ControlOrMeta+i' }] },
	{ id: 'underline', description: 'Underline (shortcut)', kind: 'mark', steps: [{ press: 'ControlOrMeta+u' }], styles: ['text-decoration-line'] },
	{ id: 'strike', description: 'Strikethrough', kind: 'mark', steps: [{ exec: 'strike' }] },
	{ id: 'subscript', description: 'Subscript', kind: 'mark', steps: [{ exec: 'subscript' }] },
	{ id: 'superscript', description: 'Superscript', kind: 'mark', steps: [{ exec: 'superscript' }] },
	{ id: 'bold-twice', description: 'Bold on and off', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { press: 'ControlOrMeta+b' }] },
	{ id: 'bold-italic-toolbar', description: 'toolbar Bold then Italic', kind: 'mark', steps: [{ toolbar: 'bold' }, { toolbar: 'italic' }], desktopOnly: true, on: 'caret' },
	{ id: 'bold-type-off-type', description: 'Bold, type, Bold off, type', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { type: 'bold' }, { press: 'ControlOrMeta+b' }, { type: ' after' }], on: 'caret' },
	{ id: 'bold-B-off-space', description: 'Bold, B, Bold off, space', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { type: 'B' }, { press: 'ControlOrMeta+b' }, { type: ' ' }], on: 'caret' },
	{ id: 'bold-B-off-space-x', description: 'Bold, B, Bold off, space, letter', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { type: 'B' }, { press: 'ControlOrMeta+b' }, { type: ' x' }], on: 'caret' },
	{ id: 'bold-off', description: 'Bold (off, inside bold)', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }], on: 'caret' },
	{ id: 'bold-off-enter', description: 'Bold off, Enter', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { press: 'Enter' }], on: 'caret', reach: { after: 1 } },
	{ id: 'bold-off-paste', description: 'Bold off, paste plain text', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { paste: { 'text/plain': 'PLAIN' } }], on: 'caret' },
	{ id: 'bold-type', description: 'Bold (on or off), type', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { type: 'X' }], on: 'caret' },
	{ id: 'italic-type', description: 'Italic (on or off), type', kind: 'mark', steps: [{ press: 'ControlOrMeta+i' }, { type: 'X' }], on: 'caret' },
	{ id: 'underline-type', description: 'Underline, type', kind: 'mark', steps: [{ press: 'ControlOrMeta+u' }, { type: 'X' }], on: 'caret', styles: ['text-decoration-line'] },
	{ id: 'strike-type', description: 'Strikethrough, type', kind: 'mark', steps: [{ exec: 'strike' }, { type: 'X' }], on: 'caret' },
	{ id: 'sub-type', description: 'Subscript, type', kind: 'mark', steps: [{ exec: 'subscript' }, { type: 'X' }], on: 'caret' },
	{ id: 'sub-sup-type', description: 'Subscript, superscript, type', kind: 'mark', steps: [{ exec: 'subscript' }, { exec: 'superscript' }, { type: 'X' }], on: 'caret' },
	{ id: 'sub-sup', description: 'Subscript, then superscript', kind: 'mark', steps: [{ exec: 'subscript' }, { exec: 'superscript' }] },
	{ id: 'bold-twice-type', description: 'Bold on and off, type', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { press: 'ControlOrMeta+b' }, { type: 'X' }], on: 'caret' },
	{ id: 'bold-italic-type', description: 'Bold, Italic, type', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { press: 'ControlOrMeta+i' }, { type: 'X' }], on: 'caret' },
	{ id: 'bold-move-type', description: 'Bold, caret left and back, type (stored marks cleared)', kind: 'mark', steps: [{ press: 'ControlOrMeta+b' }, { press: 'ArrowLeft' }, { press: 'ArrowRight' }, { type: 'X' }], on: 'caret', reach: { before: 1, after: 1 } },
	{ id: 'clear-type', description: 'Clear formatting at a caret, type', kind: 'mark', steps: [{ exec: 'clear' }, { type: 'X' }], on: 'caret' },
	{ id: 'color', description: 'Text colour (the first one)', kind: 'inline', steps: [{ exec: 'color' }], styles: ['color'] },
	{ id: 'highlight', description: 'Highlight (the first one)', kind: 'inline', steps: [{ exec: 'highlight' }], styles: ['background-color'] },
	{ id: 'uppercase', description: 'Uppercase', kind: 'inline', steps: [{ exec: 'uppercase' }], styles: ['text-transform'] },
	{ id: 'color-type', description: 'Text colour at a caret, type', kind: 'inline', steps: [{ exec: 'color' }, { type: 'X' }], styles: ['color'], on: 'caret' },
	// Links, through the link dialog (the address field has focus; Enter adds)
	{ id: 'link-add', description: 'Add a link to #n', kind: 'inline', steps: [{ press: 'ControlOrMeta+k' }, { wait: 100 }, { type: '#n' }, { press: 'Enter' }] },
	{ id: 'link-edit', description: 'Change a link to #e', kind: 'inline', steps: [{ press: 'ControlOrMeta+k' }, { wait: 100 }, { press: 'ControlOrMeta+a' }, { type: '#e' }, { press: 'Enter' }] },
	{ id: 'link-remove', description: 'Remove a link', kind: 'inline', steps: [{ press: 'ControlOrMeta+k' }, { wait: 100 }, { click: '.bf-dialog .bf-btn-danger' }] },
	// Blocks
	{ id: 'p', description: 'Paragraph', kind: 'block', steps: [{ exec: 'block-p' }] },
	{ id: 'h1', description: 'Heading 1', kind: 'block', steps: [{ exec: 'block-h1' }] },
	{ id: 'h2', description: 'Heading 2', kind: 'block', steps: [{ exec: 'block-h2' }] },
	{ id: 'pre', description: 'Preformatted', kind: 'block', steps: [{ exec: 'block-pre' }] },
	{ id: 'ul', description: 'Bulleted list', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+8' }], reach: LIST_JOIN },
	{ id: 'ol', description: 'Numbered list', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+7' }], reach: LIST_JOIN },
	{ id: 'ul-ol', description: 'Bulleted then numbered list', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+8' }, { press: 'ControlOrMeta+Shift+7' }], reach: LIST_JOIN },
	{ id: 'ul-off', description: 'Bulleted list on and off', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+8' }, { press: 'ControlOrMeta+Shift+8' }], // (the new list joins a list next to it, which it splits off again)
		reach: { before: 1, after: 1 } },
	{ id: 'indent', description: 'Increase indent', kind: 'block', steps: [{ exec: 'indent' }], styles: ['margin-left'] },
	{ id: 'outdent', description: 'Decrease indent', kind: 'block', steps: [{ exec: 'outdent' }], styles: ['margin-left'] },
	{ id: 'quote', description: 'Quote (on or off)', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+9' }] },
	{ id: 'align-center', description: 'Align centre', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+E' }], styles: ['text-align'] },
	{ id: 'align-right', description: 'Align right', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+R' }], styles: ['text-align'] },
	{ id: 'align-center-left', description: 'Align centre, then left', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+E' }, { press: 'ControlOrMeta+Shift+L' }], styles: ['text-align'] },
	{ id: 'align-justify', description: 'Justify', kind: 'block', steps: [{ press: 'ControlOrMeta+Shift+J' }], styles: ['text-align'] },
	{ id: 'h6', description: 'Heading 6', kind: 'block', steps: [{ exec: 'block-h6' }] },
	// Inline extras
	{ id: 'clear', description: 'Clear formatting', kind: 'mark', steps: [{ exec: 'clear' }] },
	// Clipboard
	{ id: 'paste-plain', description: 'paste plain text', kind: 'clipboard', steps: [{ paste: { 'text/plain': 'PASTED' } }] },
	{ id: 'paste-lines', description: 'paste plain text of two lines', kind: 'clipboard', steps: [{ paste: { 'text/plain': 'one\ntwo' } }], reach: { after: 2 } },
	{ id: 'paste-inline', description: 'paste inline HTML', kind: 'clipboard', steps: [{ paste: { 'text/html': 'some <b>bold</b> text', 'text/plain': 'some bold text' } }] },
	{ id: 'paste-blocks', description: 'paste HTML blocks', kind: 'clipboard', steps: [{ paste: { 'text/html': '<p>one</p><p>two <b>bold</b></p>', 'text/plain': 'one\n\ntwo bold' } }], reach: { after: 2 } },
	{ id: 'paste-word', description: 'paste from Word', kind: 'clipboard', steps: [{ paste: { 'text/html': WORD, 'text/plain': 'Heading text\nFirst point\nSecond point' } }], reach: { after: 2 }, on: 'caret' },
	{ id: 'paste-table', description: 'paste a table', kind: 'clipboard', steps: [{ paste: { 'text/html': '<table border=1><tr><td>t1</td><td>t2</td></tr></table>', 'text/plain': 't1\tt2' } }], reach: { after: 2 }, on: 'caret' },
	{ id: 'cut', description: 'cut', kind: 'clipboard', steps: [{ press: 'ControlOrMeta+x' }], on: 'range', reach: { before: 1, after: 1 } },
	{ id: 'copy', description: 'copy', kind: 'clipboard', steps: [{ copy: true }], on: 'range' },
	// History
	{ id: 'type-undo', description: 'type a letter, undo', kind: 'history', steps: [{ type: 'X' }, { press: 'ControlOrMeta+z' }] },
	{ id: 'type-enter-type-undo', description: 'type, Enter, type, undo', kind: 'history', steps: [{ type: 'A' }, { press: 'Enter' }, { type: 'B' }, { undo: true }], reach: { after: 1 } },
	// Navigation, then typing the sentinel
	{ id: 'arrow-down', description: 'ArrowDown', kind: 'nav', steps: [{ press: 'ArrowDown' }], reach: { after: 2 } },
	{ id: 'arrow-down-2', description: 'ArrowDown twice', kind: 'nav', steps: [{ press: 'ArrowDown' }, { press: 'ArrowDown' }], reach: { after: 2 } },
	{ id: 'arrow-up-2-paste', description: 'ArrowUp twice, paste HTML', kind: 'nav', steps: [{ press: 'ArrowUp' }, { press: 'ArrowUp' }, { paste: { 'text/html': '<p>Pasted <b>line</b></p>', 'text/plain': 'Pasted line' } }], reach: { before: 2 } },
	{ id: 'arrow-down-backspace', description: 'ArrowDown, Backspace', kind: 'nav', steps: [{ press: 'ArrowDown' }, { press: 'Backspace' }], reach: { after: 2 } },
	{ id: 'arrow-up-2', description: 'ArrowUp twice', kind: 'nav', steps: [{ press: 'ArrowUp' }, { press: 'ArrowUp' }], reach: { before: 2 } },
];

export const operationById = (id: string): Operation => {
	const o = OPERATIONS.find((x) => x.id === id);
	if (!o) throw new Error(`No matrix operation ${id}`);
	return o;
};
