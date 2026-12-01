/**
 * HTML source view of the whole document, as the active converter writes it,
 * and of one text column (from its handle menu).
 */
import type { Editor } from '../editor';
import { formatBlocks, normaliseBlocks } from '../converters/format';
import { SCRIPTY } from '../converters/html';
import { loadHTML } from '../converters/convert';
import { codeIn, findCol } from '../model/doc';
import type { Row } from '../model/types';
import { providerOf } from '../commands/embed';
import { embedProviders } from './embeds';
import type { Plugin } from '../types';
import { codeDialog } from '../ui/dialogs/code';

/** What the editor says when the page may not have new code (the codeBlocks option is off). */
export const NO_CODE = 'This editor doesn’t allow HTML or JavaScript code. Remove the script, style, embedded object or iframe to apply the HTML.';

/**
 * Without code blocks: whether `html` adds code the page doesn't have yet.
 * Code already in the page may stay (and move), so each piece is matched
 * against what's there.
 */
/** The iframe addresses in some HTML. */
function frameSources(html: string): string[] {
	const t = document.createElement('template');
	t.innerHTML = html;
	return Array.from(t.content.querySelectorAll('iframe'), (f) => f.getAttribute('src') ?? '');
}

/**
 * Without code blocks: whether `html` adds an iframe the page doesn't have
 * from a site that isn't allowed (an allowed video is fine: that's what the
 * Video or embed dialog makes).
 */
export function addsFrames(ed: Editor, before: string[], after: string): boolean {
	const providers = embedProviders(ed.options.embeds);
	const have = before.flatMap(frameSources);
	for (const src of frameSources(after)) {
		const i = have.indexOf(src);
		if (i >= 0) {
			have.splice(i, 1);
			continue;
		}
		if (!src || !providerOf(src, providers)) return true;
	}
	return false;
}

export function addsCode(ed: Editor, html: string): boolean {
	if (ed.options.codeBlocks) return false;
	const rich = (rows: Row[]) => rows.flatMap((r) => r.cols.filter((c) => c.kind === 'rich').map((c) => c.html));
	if (addsFrames(ed, rich(ed.doc.rows), rich(loadHTML(html, ed.converter).rows).join(''))) return true;
	const have = codeIn(ed.doc.rows).map((c) => c.trim());
	for (const c of codeIn(loadHTML(html, ed.converter).rows)) {
		const i = have.indexOf(c.trim());
		if (i < 0) return true;
		have.splice(i, 1);
	}
	return false;
}

/** Edit one text column's content as HTML; applied as one undo step, focus back on its handle. */
export async function editColumnHtml(ed: Editor, colId: string): Promise<void> {
	const ref = findCol(ed.doc, colId);
	if (!ref || ref.col.kind !== 'rich') return;
	const current = formatBlocks(ed.converter.mapHtml(ref.col.html, 'out'));
	const code = await codeDialog(ed, {
		title: 'Edit HTML',
		label: `Column HTML (${ed.converter.name})`,
		value: current,
		description: ed.options.codeBlocks ? 'Edit this column as HTML. Scripts and styles make it an HTML code column.' : 'Edit this column as HTML.',
		submitLabel: 'Apply',
		full: true,
		check: (code) => (!ed.options.codeBlocks && (SCRIPTY.test(code) || addsFrames(ed, [ref.col.html], code)) ? NO_CODE : null),
	});
	if (code === null || code === current) {
		ed.canvas.focusHandle('col', colId);
		return;
	}
	const trimmed = code.trim();
	ed.apply(
		'Edit column HTML',
		(d) => {
			const col = findCol(d, colId)?.col;
			if (!col) return false;
			// Code the editor can't hold as text becomes a code column, as when loading a page
			if (SCRIPTY.test(trimmed)) {
				col.kind = 'raw';
				col.html = trimmed;
			} else col.html = ed.converter.mapHtml(normaliseBlocks(trimmed), 'in');
		},
		{ focus: { kind: 'col-handle', id: colId }, announce: 'Column HTML applied' },
	);
}

export const sourcePlugin: Plugin = {
	id: 'source',
	install(editor) {
		editor.registerCommand({
			id: 'source',
			label: 'HTML source',
			icon: 'source',
			chord: 'h',
			run: async (ed) => {
				const current = ed.getHTML();
				const code = await codeDialog(ed, {
					title: 'HTML source',
					label: `HTML (${ed.converter.name})`,
					value: current,
					description: 'Edit the page as HTML. Markup for any supported framework is converted when you apply it.',
					submitLabel: 'Apply',
					full: true,
					check: (code) => (code !== current && addsCode(ed, code) ? NO_CODE : null),
				});
				if (code !== null && code !== current) {
					ed.setHTML(code, { label: 'Edit HTML source' });
					ed.announce('HTML source applied');
				}
			},
		});
		// In the tools group, before the speech tools and the view group
		const at = editor.toolbar.firstOf(['dictate', 'readAloud', 'sep-view']);
		editor.addToolbarItem({ type: 'button', id: 'source', command: 'source' }, at ? { before: at } : undefined);
		// One text column as HTML: "Edit HTML…" in the column handle menu (structure plugin)
		editor.registerCommand({
			id: 'columnHtml',
			label: 'Edit column HTML',
			run: (ed, arg) => {
				const colId = (arg as { colId?: string } | undefined)?.colId ?? ed.activeCol;
				if (colId) return editColumnHtml(ed, colId);
			},
		});
	},
};
