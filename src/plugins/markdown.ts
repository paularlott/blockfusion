/**
 * Markdown columns. A column tagged as Markdown (column menu, Edit as
 * Markdown) shows its content as usual; clicking or tabbing into it swaps it
 * for a plain text area holding that content as Markdown. Leaving the text
 * area renders the Markdown back into the column as one undo step ("Edit
 * Markdown"); Markdown left as it was keeps the column's HTML exactly.
 *
 * The page only ever holds HTML: the tag is a `<!--bf:md-->` comment at the
 * start of the column, and the Markdown is made from the HTML each time.
 */
import { newTableClasses } from '../commands/table';
import { normaliseBlocks } from '../converters/format';
import type { Editor } from '../editor';
import { markdownToHtml, type MdOptions } from '../markdown/parse';
import { htmlToMarkdown, markdownLink } from '../markdown/write';
import { findCol } from '../model/doc';
import type { ColumnField, Plugin } from '../types';
import { field, input, openDialog } from '../ui/dialog';
import { validateAll, validator } from '../ui/dialogs/validation';
import { hIn, isMac } from '../ui/dom';
import { addsFrames } from './source';

const REASON = 'Not available in a Markdown column';
/** An empty column's HTML. */
const EMPTY = /^(?:<p>(?:<br>)?<\/p>)?$/;
/** Events of the text area that are not the editor's (its typing, undo, clipboard). */
const OWN = ['keydown', 'keyup', 'beforeinput', 'input', 'paste', 'copy', 'cut', 'compositionstart', 'compositionend', 'dragover', 'drop'];

function mdOptions(ed: Editor): MdOptions {
	return { tableClass: newTableClasses(ed.converter, document.createElement('table')).join(' ') };
}

/** Markdown to the column's HTML (neutral classes), made as Edit HTML would. */
export function renderMarkdown(ed: Editor, md: string, before: string): string {
	const o = mdOptions(ed);
	let html = markdownToHtml(md, o);
	// Without code blocks, an iframe from a site that isn't allowed shows as text
	if (!ed.options.codeBlocks && addsFrames(ed, [before], html)) html = markdownToHtml(md, { ...o, noFrames: true });
	return ed.converter.mapHtml(normaliseBlocks(html), 'in');
}

/** A column's HTML as Markdown. */
export function columnMarkdown(ed: Editor, html: string, starts?: number[]): string {
	return htmlToMarkdown(ed.converter.mapHtml(html, 'out'), mdOptions(ed), starts);
}

/** The text area: what the toolbar's text tools do there. */
function tools(ta: HTMLTextAreaElement, changed: () => void, ed: Editor): Record<string, () => void> {
	const put = (text: string, a: number, b: number, mode: SelectionMode = 'select') => {
		ta.setRangeText(text, a, b, mode);
		changed();
	};
	// Wrap the selection in a delimiter, or take it off
	const wrap = (d: string) => () => {
		const { selectionStart: a, selectionEnd: b, value: v } = ta;
		if (v.slice(a - d.length, a) === d && v.slice(b, b + d.length) === d) {
			put(v.slice(a, b), a - d.length, b + d.length);
		} else {
			put(d + v.slice(a, b) + d, a, b, 'end');
			ta.setSelectionRange(a + d.length, b + d.length);
		}
	};
	// Change the prefix of each line the selection touches
	const lines = (fn: (line: string, i: number, all: string[]) => string) => () => {
		const v = ta.value;
		const a = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
		// (A selection ending at the start of a line doesn't take that line)
		let b = v.indexOf('\n', Math.max(a, ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === '\n' ? 1 : 0)));
		if (b < 0) b = v.length;
		const all = v.slice(a, b).split('\n');
		put(all.map((l, i) => fn(l, i, all)).join('\n'), a, b);
	};
	const PREFIX = /^(?:#{1,6} +|> ?|[-*+] +|\d{1,9}[.)] +)/;
	const bare = (l: string) => l.replace(PREFIX, '');
	const every = (re: RegExp, all: string[]) => all.every((l) => !l.trim() || re.test(l));
	const t: Record<string, () => void> = {
		bold: wrap('**'),
		italic: wrap('*'),
		strike: wrap('~~'),
		ul: lines((l, _i, all) => (every(/^[-*+] /, all) ? bare(l) : l.trim() ? '- ' + bare(l) : l)),
		ol: lines((l, i, all) => (every(/^\d{1,9}[.)] /, all) ? bare(l) : l.trim() ? `${i + 1}. ${bare(l)}` : l)),
		quote: lines((l, _i, all) => (every(/^>/, all) ? l.replace(/^> ?/, '') : '> ' + l)),
		'block-p': lines(bare),
		// Fences round the lines, or off when they have them
		'block-pre': () => {
			const v = ta.value;
			const s = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
			let e = v.indexOf('\n', ta.selectionEnd);
			if (e < 0) e = v.length;
			const ps = v.lastIndexOf('\n', s - 2) + 1;
			let ne = v.indexOf('\n', e + 1);
			if (ne < 0) ne = v.length;
			if (s && e < v.length && /^`{3,}/.test(v.slice(ps, s - 1)) && /^`{3,}\s*$/.test(v.slice(e + 1, ne))) put(v.slice(s, e), ps, ne);
			else put('```\n' + v.slice(s, e) + '\n```', s, e);
		},
		link: () => void mdLink(ed, ta, changed),
	};
	for (let n = 1; n <= 6; n++) t[`block-h${n}`] = lines((l) => (l.startsWith('#'.repeat(n) + ' ') ? bare(l) : `${'#'.repeat(n)} ${bare(l)}`));
	return t;
}

/** Add a link in Markdown: address, text and title, as the rich text link dialog asks. */
async function mdLink(ed: Editor, ta: HTMLTextAreaElement, changed: () => void): Promise<void> {
	const a = ta.selectionStart;
	const b = ta.selectionEnd;
	const href = input({ type: 'text', inputmode: 'url', autocomplete: 'url' });
	const text = input({ value: ta.value.slice(a, b) });
	const title = input();
	const check = validator(
		href,
		() => {
			const url = href.value.trim();
			if (!url) return 'Enter the address to link to.';
			if (/^(javascript|vbscript|data):/i.test(url)) return 'This kind of address is not allowed. Use a web, email or phone address.';
			return null;
		},
		{ required: true },
	);
	await openDialog(ed.root, {
		title: 'Add link',
		body: [field('Address (URL)', href, 'For example https://example.com, /about or mailto:name@example.com'), field('Link text', text), field('Title (optional)', title)],
		submitLabel: 'Add link',
		returnFocus: ta,
		onSubmit: () => {
			if (!validateAll([check])) return false;
			const url = href.value.trim();
			ta.setRangeText(markdownLink(text.value.trim() || url, url, title.value.trim()), a, b, 'end');
			changed();
			ed.announce('Link added');
		},
	});
}

/** Open a Markdown column's text area in place of its content. */
function openField(ed: Editor, colId: string): ColumnField | null {
	const d = ed.canvas.doc;
	const content = ed.canvas.content(colId);
	const colEl = ed.canvas.colEl(colId);
	const col = findCol(ed.doc, colId)?.col;
	if (!content || !colEl || !col) return null;
	const starts: number[] = [];
	const md = columnMarkdown(ed, col.html, starts);
	// The caret: in the block it was in, after the text before it where that can be found
	let at = md.length;
	const sel = d.getSelection();
	let top = sel?.anchorNode ?? null;
	while (top && top.parentNode !== content) top = top.parentNode;
	const i = top ? Array.from(content.children).indexOf(top as Element) : -1;
	if (i >= 0 && starts[i] !== undefined) {
		at = starts[i];
		const r = d.createRange();
		r.setStart(top!, 0);
		r.setEnd(sel!.anchorNode!, sel!.anchorOffset);
		const tail = r.toString().slice(-12);
		const found = tail ? md.indexOf(tail, at) : -1;
		if (found >= 0 && found < (starts[i + 1] ?? md.length)) at = found + tail.length;
	}
	sel?.removeAllRanges();
	ed.canvas.clearSavedSelection();

	const ta = hIn(d, 'textarea', {
		className: 'bf-md-input',
		'aria-label': `${content.getAttribute('aria-label')}, Markdown`,
		spellcheck: 'true',
		rows: '3',
	}) as HTMLTextAreaElement;
	ta.value = md;
	const fit = () => {
		ta.style.height = 'auto';
		ta.style.height = `${ta.scrollHeight + 2}px`;
		ed.canvas.fitHeight();
	};
	let timer = 0;
	const changed = () => {
		fit();
		// Drafts and the form's textarea follow what is typed (getHTML renders it)
		clearTimeout(timer);
		timer = window.setTimeout(() => {
			ed.emit('change');
			ed.syncTextarea();
		}, 300);
	};
	const actions = tools(ta, changed, ed);
	let open = true;
	const f: ColumnField = {
		col: colId,
		reason: REASON,
		html: () => (ta.value === md ? col.html : renderMarkdown(ed, ta.value, col.html)),
		focus: () => ta.focus({ preventScroll: true }),
		can: (id) => id === 'block' || id in actions,
		run: (id) => {
			const fn = actions[id];
			if (!fn) return false;
			ta.focus({ preventScroll: true });
			fn();
			return true;
		},
		end: () => {
			if (!open) return;
			open = false;
			clearTimeout(timer);
			if (ed.field === f) ed.field = null;
			const value = ta.value;
			const had = d.activeElement === ta;
			ta.remove();
			colEl.classList.remove('bf-md-editing');
			// Unchanged Markdown: the HTML stays exactly as it was
			const now = findCol(ed.doc, colId)?.col;
			if (now && value !== md) ed.setColumnHtml(colId, renderMarkdown(ed, value, now.html), 'Edit Markdown');
			else ed.toolbar.update();
			// Focus was still here (a structural change, undo): on the column's handle, so it isn't lost
			if (had) ed.canvas.focusHandle('col', colId);
		},
	};
	// Leaving: anywhere but the text area, the toolbar or what it opened ends it
	const check = () =>
		setTimeout(() => {
			if (!open) return;
			if (!ta.isConnected) return f.end();
			const host = document.activeElement;
			if (d.activeElement === ta && (host === ed.canvas.iframe || !document.hasFocus())) return;
			if (host && host !== ed.canvas.iframe && host.closest('.bf-toolbar, .bf-dialog, .bf-menu, .bf-tip, .bf-colorgrid')) return;
			f.end();
		});
	ta.addEventListener('blur', check);
	for (const t of OWN)
		ta.addEventListener(t, (e) => {
			e.stopPropagation();
			// Text drags in and out are the text area's; a dropped file is ignored rather than opened
			if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault();
		});
	ta.addEventListener('input', changed);
	ta.addEventListener('keydown', (e) => {
		if (e.isComposing) return;
		const mod = isMac ? e.metaKey : e.ctrlKey;
		if (e.key === 'Escape') {
			// As in a text column: out to the column's handle
			e.preventDefault();
			f.end();
			ed.canvas.focusHandle('col', colId);
		} else if (mod && !e.altKey && (e.code === 'KeyZ' || (!isMac && e.code === 'KeyY'))) {
			// The text area's own undo; with nothing typed yet, the editor's
			if (ta.value === md && e.code === 'KeyZ' && !e.shiftKey) {
				e.preventDefault();
				ed.undo();
			}
		} else ed.runShortcut(e);
	});
	ed.field = f;
	colEl.classList.add('bf-md-editing');
	content.after(ta);
	fit();
	ta.focus({ preventScroll: true });
	ta.setSelectionRange(at, at);
	ed.toolbar.update();
	return f;
}

export const markdownPlugin: Plugin = {
	id: 'markdown',
	install(editor) {
		const colOf = (ed: Editor, r: { colId?: string }) => (r.colId ? findCol(ed.doc, r.colId)?.col : undefined);
		const tag = (ed: Editor, colId: string, on: boolean) =>
			ed.apply(
				on ? 'Edit as Markdown' : 'Edit as rich text',
				(d) => {
					const col = findCol(d, colId)?.col;
					if (!col || col.kind !== 'rich' || !!col.markdown === on) return false;
					if (on) col.markdown = true;
					else delete col.markdown;
				},
				{ focus: { kind: 'col-handle', id: colId }, announce: on ? 'This column is now edited as Markdown' : 'This column is now edited as rich text' },
			);
		editor.addHandleAction({ id: 'col-markdown', kind: 'col', label: 'Edit as Markdown', visible: (ed, r) => colOf(ed, r)?.kind === 'rich' && !colOf(ed, r)?.markdown, run: (ed, r) => tag(ed, r.colId!, true) });
		editor.addHandleAction({ id: 'col-rich', kind: 'col', label: 'Edit as rich text', visible: (ed, r) => !!colOf(ed, r)?.markdown, run: (ed, r) => tag(ed, r.colId!, false) });
		// In the column menu beside Edit HTML…, before Column settings…
		const acts = editor.handleActions;
		const mine = acts.filter((a) => a.id === 'col-markdown' || a.id === 'col-rich');
		acts.splice(0, acts.length, ...acts.filter((a) => !mine.includes(a)));
		const at = acts.findIndex((a) => a.id === 'col-settings');
		// A divider after them, so they read as their own group
		acts.splice(at < 0 ? acts.length : at, 0, ...mine, { id: '---markdown', kind: 'col', label: '', run: () => {} });

		// New empty columns start as Markdown columns (a block's own content stays rich text)
		editor.applyHooks.push((draft, before) => {
			if (!editor.options.markdownColumns) return;
			const had = new Set(before.rows.flatMap((r) => r.cols.map((c) => c.id)));
			for (const r of draft.rows) for (const c of r.cols) if (!had.has(c.id) && c.kind === 'rich' && EMPTY.test(c.html.trim())) c.markdown = true;
		});

		// Focus in a Markdown column's content opens its text area (after the focus
		// call that moved it there has placed its caret)
		let off = () => {};
		let gone = false;
		void editor.canvas.ready.then(() => {
			const d = editor.canvas.doc;
			if (gone || !d) return;
			const onFocus = (e: FocusEvent) => {
				const t = e.target as HTMLElement;
				const id = t.getAttribute?.('data-bf-content');
				if (!id || editor.locked || editor.composing || !findCol(editor.doc, id)?.col.markdown) return;
				queueMicrotask(() => {
					if (d.activeElement !== t || editor.field?.col === id) return;
					editor.field?.end();
					openField(editor, id);
				});
			};
			d.addEventListener('focusin', onFocus);
			off = () => d.removeEventListener('focusin', onFocus);
		});
		const offSel = editor.on('selectionchange', (s) => {
			// Deselected (a click outside the rows or the editor)
			if (!(s as { colId: string | null } | undefined)?.colId) editor.field?.end();
		});
		return () => {
			gone = true;
			off();
			offSel();
			editor.field?.end();
		};
	},
};
