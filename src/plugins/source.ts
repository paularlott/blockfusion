/**
 * HTML source view of the whole document, as the active converter writes it,
 * and of one text column (from its handle menu).
 */
import type { Editor } from '../editor';
import { formatBlocks, normaliseBlocks } from '../converters/format';
import { SCRIPTY } from '../converters/html';
import { findCol } from '../model/doc';
import type { Plugin } from '../types';
import { codeDialog } from '../ui/dialogs/code';

/** Edit one text column's content as HTML; applied as one undo step, focus back on its handle. */
export async function editColumnHtml(ed: Editor, colId: string): Promise<void> {
	const ref = findCol(ed.doc, colId);
	if (!ref || ref.col.kind !== 'rich') return;
	const current = formatBlocks(ed.converter.mapHtml(ref.col.html, 'out'));
	const code = await codeDialog(ed, {
		title: 'Edit HTML',
		label: `Column HTML (${ed.converter.name})`,
		value: current,
		description: 'Edit this column as HTML. Scripts and styles make it an HTML code column.',
		submitLabel: 'Apply',
		full: true,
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
				});
				if (code !== null && code !== current) {
					ed.setHTML(code, { label: 'Edit HTML source' });
					ed.announce('HTML source applied');
				}
			},
		});
		editor.addToolbarItem({ type: 'separator', id: 'sep-tools' });
		editor.addToolbarItem({ type: 'button', id: 'source', command: 'source' });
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
