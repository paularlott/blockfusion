/**
 * Inline formatting on the canvas selection: bold, italic, underline,
 * strikethrough, subscript and superscript, fonts, sizes and colours, and
 * clearing them. The toolbar's commands by name; each goes to the editor's
 * own implementation in marks.ts (runs and stored marks, no execCommand).
 */
import type { Editor } from '../editor';
import { hasMark } from '../edit/marks';
import { MARK_OF, applyStyle, clearMarksCmd, currentMarks, currentStyleMark, toggleMark } from './marks';

/**
 * Bold, italic, underline, strikethrough, subscript and superscript, by
 * command name (`bold`, `strikeThrough`, ...). Over a range: on, or off when
 * the whole range has it; at a caret: on or off for the text typed next.
 */
export function toggleInline(editor: Editor, label: string, cmd: string): boolean {
	return MARK_OF[cmd] ? toggleMark(editor, label, MARK_OF[cmd]) : false;
}

/** Whether an inline style is on at the selection, stored marks included (see toggleInline). */
export function inlineState(editor: Editor, cmd: string): boolean {
	return MARK_OF[cmd] ? hasMark(currentMarks(editor), MARK_OF[cmd]) : false;
}

/** The value of an inline style at the selection, stored marks included, or null. */
export function currentStyle(editor: Editor, prop: string): string | null {
	return currentStyleMark(editor, prop);
}

/**
 * Apply an inline style (font-family, font-size, color) to the selection,
 * or to the text typed next at a caret. `value` null removes it.
 */
export function applyInlineStyle(editor: Editor, label: string, prop: string, value: string | null): boolean {
	return applyStyle(editor, label, prop, value);
}

/** Every mark off the selection (links, code and classed spans stay), or off the text typed next at a caret. */
export function clearFormatting(editor: Editor): boolean {
	return clearMarksCmd(editor);
}
