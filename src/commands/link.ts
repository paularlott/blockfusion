/**
 * Links on the canvas selection: insert, edit and remove. With the `marks`
 * flag on, through the inline model (src/edit/runs.ts `addLink`,
 * `removeLinks`) in a transaction: a link is never split or left empty, and
 * marks split around it rather than it around them. The execCommand code
 * runs only with the flag off (removed in P8).
 */
import { escapeHtml } from '../converters/html';
import type { Editor } from '../editor';
import { flags } from '../edit/flags';
import { holderAt, spansOf, trackSel } from '../edit/marks';
import { isCollapsed, posFromDom, selRange } from '../edit/position';
import { addLink, insertText, removeLinks, renderInto, toRuns } from '../edit/runs';
import type { Tr } from '../edit/transaction';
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

/** The attributes a new link gets for a spec. */
function linkAttrs(doc: Document, spec: LinkSpec): Array<[string, string]> {
	const a = doc.createElement('a');
	setLinkAttrs(a, spec);
	return Array.from(a.attributes, (x) => [x.name, x.value] as [string, string]);
}

/** Edit a link's attributes (and its text), or make one: the text typed in at a caret, or over the selected text. */
function editLink(tr: Tr, spec: LinkSpec, existing: HTMLAnchorElement | null): void | false {
	if (existing && tr.root.contains(existing)) {
		setLinkAttrs(existing, spec);
		tr.touch(existing);
		if (spec.text && spec.text !== existing.textContent) {
			existing.textContent = spec.text;
			const end = posFromDom(tr.root, existing, existing.childNodes.length);
			if (end) tr.setSel({ col: tr.col, anchor: end, focus: end });
		}
		return;
	}
	const attrs = linkAttrs(tr.doc, spec);
	if (isCollapsed(tr.sel)) {
		const pos = tr.sel.focus;
		const el = holderAt(tr.root, pos);
		const text = spec.text || spec.href;
		if (!el || !text) return false;
		renderInto(el, addLink(insertText(toRuns(el), pos.offset, text, pos.side ?? -1), pos.offset, pos.offset + text.length, attrs));
		tr.touch(el);
		// After the link, not in it: typing on is plain text
		const after = { block: pos.block.slice(), offset: pos.offset + text.length, side: 1 as const };
		tr.setSel({ col: tr.col, anchor: after, focus: after });
		return;
	}
	const spans = spansOf(tr.root, tr.sel);
	if (!spans.length) return false;
	const sel = trackSel(tr.root, tr.sel);
	for (const s of spans) {
		renderInto(s.el, addLink(s.runs, s.from, s.to, attrs));
		tr.touch(s.el);
	}
	const { from, to } = selRange(sel());
	tr.setSel({ col: tr.col, anchor: { ...from, side: 1 }, focus: to.offset > 0 ? { ...to, side: -1 } : to });
}

export function applyLink(editor: Editor, spec: LinkSpec, existing: HTMLAnchorElement | null): boolean {
	if (flags.marks) return editor.edit(existing ? 'Edit link' : 'Insert link', (tr) => editLink(tr, spec, existing), { inserting: true });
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
	if (flags.marks) {
		return editor.edit('Remove link', (tr) => {
			if (existing && tr.root.contains(existing)) {
				const parent = existing.parentElement!;
				const sel = trackSel(tr.root, tr.sel);
				existing.replaceWith(...Array.from(existing.childNodes));
				tr.touch(parent);
				tr.setSel(sel());
				return;
			}
			const spans = isCollapsed(tr.sel) ? [] : spansOf(tr.root, tr.sel);
			if (!spans.length) return false;
			const sel = trackSel(tr.root, tr.sel);
			for (const s of spans) {
				renderInto(s.el, removeLinks(s.runs, s.from, s.to));
				tr.touch(s.el);
			}
			tr.setSel(sel());
		});
	}
	return editor.runText('Remove link', (d, content) => {
		if (existing && content.contains(existing)) existing.replaceWith(...Array.from(existing.childNodes));
		else d.execCommand('unlink');
	});
}
