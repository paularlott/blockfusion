/**
 * Inline formatting on the canvas selection: bold, italic, underline,
 * strikethrough, subscript and superscript, fonts, sizes and colours, and
 * clearing them.
 *
 * With the `marks` flag on (src/edit/flags.ts) each of these goes to the
 * editor's own implementation in marks.ts (runs and stored marks, no
 * execCommand); the legacy code below runs only with the flag off and goes
 * in P8.
 */
import type { Editor } from '../editor';
import { flags } from '../edit/flags';
import { hasMark } from '../edit/marks';
import { ALIGNABLE, elementOf, exec, selectionNode } from './text';
import { MARK_OF, applyStyle, clearMarksCmd, currentMarks, currentStyleMark, toggleMark } from './marks';

const MARKER = 'bf-marker-7f3a';

/** queryCommandState in the canvas, only when the caret is in a column. */
/** The elements each inline command writes (or reads as its own). */
const INLINE_TAGS: Record<string, string> = {
	bold: 'strong, b',
	italic: 'em, i',
	underline: 'u, span[style*="underline"]',
	strikeThrough: 's, strike',
	subscript: 'sub',
	superscript: 'sup',
};

interface PendingOff {
	node: Node;
	offset: number;
	off: Set<string>;
}

/**
 * Styles turned off at a caret, for the next letter typed. Browsers keep a
 * "typing style" of their own for this, but it is lost when anything touches
 * the selection, and Chrome and Safari can't turn subscript and superscript
 * off at all (they nest another). So turning a style off at a caret inside
 * it is the editor's: the next letter goes in outside the element.
 */
const pendingOff = new WeakMap<Editor, PendingOff>();

function caretOf(editor: Editor): Range | null {
	const sel = editor.canvas.doc?.getSelection();
	const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
	return r && r.collapsed && editor.canvas.colOf(r.startContainer) ? r : null;
}

/** The styles turned off at the caret, if it is still where they were turned off. */
function pendingAt(editor: Editor): PendingOff | null {
	const p = pendingOff.get(editor);
	const r = caretOf(editor);
	if (!p || !r || r.startContainer !== p.node || r.startOffset !== p.offset) return null;
	return p;
}

/** The outermost element of a command's style around a node, within its block. */
function styleAround(node: Node, cmd: string): Element | null {
	const sel = INLINE_TAGS[cmd];
	if (!sel) return null;
	let found: Element | null = null;
	for (let el = elementOf(node); el && !el.matches(ALIGNABLE + ',[data-bf-content]'); el = el.parentElement) if (el.matches(sel)) found = el;
	return found;
}

/**
 * Bold, italic, underline, strikethrough, subscript and superscript. With a
 * caret inside text of that style, the style is turned off for what is typed
 * next (see pendingOff); pressed again, on again. Otherwise the browser's own
 * command.
 */
export function toggleInline(editor: Editor, label: string, cmd: string): boolean {
	if (flags.marks && MARK_OF[cmd]) return toggleMark(editor, label, MARK_OF[cmd]);
	const p = pendingAt(editor);
	if (p?.off.has(cmd)) {
		p.off.delete(cmd);
		editor.canvas.restoreSelection();
		editor.toolbar.update();
		return true;
	}
	const r = editor.canvas.restoreSelection() ? caretOf(editor) : null;
	if (r && styleAround(r.startContainer, cmd)) {
		const now = p ?? { node: r.startContainer, offset: r.startOffset, off: new Set<string>() };
		now.off.add(cmd);
		pendingOff.set(editor, now);
		editor.toolbar.update();
		editor.announce(`${label} off`);
		return true;
	}
	return exec(editor, label, cmd);
}

/** Whether an inline style is on at the selection (see toggleInline). */
export function inlineState(editor: Editor, cmd: string): boolean {
	if (flags.marks && MARK_OF[cmd]) return hasMark(currentMarks(editor), MARK_OF[cmd]);
	const p = pendingAt(editor);
	if (p) {
		if (p.off.has(cmd)) return false;
	}
	const r = caretOf(editor);
	if (r && styleAround(r.startContainer, cmd)) return true;
	return commandState(editor, cmd);
}

/**
 * The first letter typed after a style was turned off at the caret: put it
 * in outside the style's elements (split around the caret), as one undo
 * step. True when it did (the caller cancels the browser's insertion).
 */
export function typeOutsideStyles(editor: Editor, typed: string): boolean {
	// The editor's stored marks do this (marks.ts typeWithStoredMarks)
	if (flags.marks) return false;
	const p = pendingAt(editor);
	pendingOff.delete(editor);
	if (!p || !p.off.size || !typed) return false;
	return editor.runText('Typing', (d) => {
		const sel = d.getSelection();
		if (!sel?.rangeCount) return;
		const r = sel.getRangeAt(0);
		// The outermost element of the styles turned off: the new text goes beside it
		const offSel = Array.from(p.off).map((c) => INLINE_TAGS[c]).filter(Boolean).join(',');
		let outer: Element | null = null;
		for (const cmd of p.off) {
			const el = styleAround(r.startContainer, cmd);
			if (el && (!outer || el.contains(outer))) outer = el;
		}
		// A space at the end would collapse (and the caret with it): a non-breaking one, as browsers type it
		const text = d.createTextNode(typed.replace(/ $/, '\u00a0'));
		if (!outer) {
			r.insertNode(text);
		} else {
			// Styles inside it that stay on (italic in bold) go round the new text
			let node: Node = text;
			for (let x = elementOf(r.startContainer); x && x !== outer; x = x.parentElement) {
				if (x.matches(offSel)) continue;
				const shell = x.cloneNode(false);
				shell.appendChild(node);
				node = shell;
			}
			const tail = d.createRange();
			tail.setStart(r.startContainer, r.startOffset);
			tail.setEnd(outer, outer.childNodes.length);
			const rest = tail.extractContents();
			if ((rest.textContent ?? '').length) {
				const more = outer.cloneNode(false) as Element;
				more.append(rest);
				outer.after(more);
			}
			outer.after(node);
			if (!(outer.textContent ?? '').length && !outer.querySelector('img')) outer.remove();
		}
		const caret = d.createRange();
		caret.setStart(text, text.length);
		sel.removeAllRanges();
		sel.addRange(caret);
	});
}

export function commandState(editor: Editor, cmd: string): boolean {
	if (!editor.canvas.selectionCol || !editor.canvas.doc) return false;
	try {
		return editor.canvas.doc.queryCommandState(cmd);
	} catch {
		return false;
	}
}

/** The value of an inline style at the caret (from our spans), or null. */
export function currentStyle(editor: Editor, prop: string): string | null {
	if (flags.marks) return currentStyleMark(editor, prop);
	let el = elementOf(selectionNode(editor)) as HTMLElement | null;
	while (el && !el.hasAttribute('data-bf-content')) {
		const v = el.style?.getPropertyValue(prop);
		if (v) return v;
		el = el.parentElement;
	}
	return null;
}

/**
 * Apply an inline style (font-family, font-size, color) to the selection.
 * `value` null removes it.
 */
export function applyInlineStyle(editor: Editor, label: string, prop: string, value: string | null): boolean {
	if (flags.marks) return applyStyle(editor, label, prop, value);
	const r = editor.canvas.range;
	if (!r || r.collapsed) {
		editor.announce('Select some text first');
		return false;
	}
	return editor.runText(label, (d, content) => {
		d.execCommand('styleWithCSS', false, 'false');
		d.execCommand('fontName', false, MARKER);
		const spans: HTMLElement[] = [];
		for (const font of Array.from(content.querySelectorAll(`font[face="${MARKER}"]`))) {
			for (const inner of Array.from(font.querySelectorAll<HTMLElement>('[style]'))) {
				inner.style.removeProperty(prop);
				if (!inner.getAttribute('style')) inner.removeAttribute('style');
			}
			// Spans left with no attributes are just noise.
			for (const inner of Array.from(font.querySelectorAll('span:not([class]):not([style]):not([id])'))) {
				inner.replaceWith(...Array.from(inner.childNodes));
			}
			// Styling exactly the text of an existing styled span: merge into it.
			const parent = font.parentElement;
			const alone = parent && parent.tagName === 'SPAN' && parent !== content && Array.from(parent.childNodes).every((n) => n === font || (n.nodeType === 3 && !n.textContent));
			if (alone && parent.hasAttribute('style')) {
				if (value) parent.style.setProperty(prop, value);
				else parent.style.removeProperty(prop);
				font.replaceWith(...Array.from(font.childNodes));
				if (!parent.getAttribute('style')) parent.replaceWith(...Array.from(parent.childNodes));
				else spans.push(parent);
				continue;
			}
			const span = d.createElement('span');
			if (value) span.style.setProperty(prop, value);
			while (font.firstChild) span.appendChild(font.firstChild);
			if (span.getAttribute('style')) {
				font.replaceWith(span);
				spans.push(span);
			} else font.replaceWith(...Array.from(span.childNodes));
		}
		if (spans.length) {
			const range = d.createRange();
			range.setStartBefore(spans[0]);
			range.setEndAfter(spans[spans.length - 1]);
			const sel = d.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(range);
		}
	});
}

export function clearFormatting(editor: Editor): boolean {
	if (flags.marks) return clearMarksCmd(editor);
	return editor.runText('Clear formatting', (d, content) => {
		d.execCommand('removeFormat');
		// removeFormat leaves our styled spans behind in some browsers.
		const r = d.getSelection()?.rangeCount ? d.getSelection()!.getRangeAt(0) : null;
		for (const span of Array.from(content.querySelectorAll('span[style]'))) {
			if (!r || r.intersectsNode(span)) span.replaceWith(...Array.from(span.childNodes));
		}
	});
}
