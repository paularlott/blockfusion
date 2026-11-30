/** Links on the canvas selection: insert, edit and remove. Moved from text.ts unchanged. */
import { escapeHtml } from '../converters/html';
import type { Editor } from '../editor';
import type { NamedValue } from '../types';
import { setLinkStyle } from './linkstyle';
import { elementOf } from './text';

const LINK_MARKER = 'https://bf-link-marker.invalid/';

export function linkAtSelection(editor: Editor): HTMLAnchorElement | null {
	const r = editor.canvas.range;
	if (!r || !editor.canvas.selectionCol) return null;
	const a = elementOf(r.commonAncestorContainer)?.closest('a') ?? elementOf(r.startContainer)?.closest('a');
	return a && a.closest('[data-bf-content]') ? (a as HTMLAnchorElement) : null;
}

export interface LinkSpec {
	href: string;
	text?: string;
	newTab?: boolean;
	title?: string;
	/**
	 * A link style to put on (null: plain). Left out, the link's classes stay as
	 * they are. `styles` is the whole list, so the old style's classes come off.
	 */
	style?: { styles: NamedValue[]; value: NamedValue | null };
}

function setLinkAttrs(a: HTMLAnchorElement, spec: LinkSpec): void {
	a.setAttribute('href', spec.href);
	if (spec.newTab) {
		a.target = '_blank';
		a.rel = 'noopener';
	} else {
		a.removeAttribute('target');
		if (a.rel === 'noopener') a.removeAttribute('rel');
	}
	if (spec.title) a.title = spec.title;
	else a.removeAttribute('title');
	if (spec.style) setLinkStyle(a, spec.style.styles, spec.style.value);
}

export function applyLink(editor: Editor, spec: LinkSpec, existing: HTMLAnchorElement | null): boolean {
	return editor.runText(existing ? 'Edit link' : 'Insert link', (d, content) => {
		if (existing && content.contains(existing)) {
			setLinkAttrs(existing, spec);
			if (spec.text && spec.text !== existing.textContent) existing.textContent = spec.text;
			return;
		}
		const sel = d.getSelection()!;
		if (sel.isCollapsed) {
			d.execCommand('insertHTML', false, `<a href="${LINK_MARKER}">${escapeHtml(spec.text || spec.href)}</a>`);
		} else d.execCommand('createLink', false, LINK_MARKER);
		for (const a of Array.from(content.querySelectorAll<HTMLAnchorElement>(`a[href="${LINK_MARKER}"]`))) {
			// Some browsers copy the text's computed style onto a link they insert
			a.removeAttribute('style');
			setLinkAttrs(a, spec);
		}
	});
}

export function removeLink(editor: Editor, existing: HTMLAnchorElement | null): boolean {
	return editor.runText('Remove link', (d, content) => {
		if (existing && content.contains(existing)) existing.replaceWith(...Array.from(existing.childNodes));
		else d.execCommand('unlink');
	});
}
