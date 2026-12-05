/**
 * Rows, columns and raw HTML: the add-row command (with the layout picker),
 * raw code rows, and every action on the row and column handles.
 */
import {
	addColCmd,
	confirmDeleteCol,
	confirmDeleteRow,
	convertColToCode,
	unwrapRawRow,
	wrapRawRow,
	deleteColCmd,
	deleteRowCmd,
	duplicateColCmd,
	duplicateRowCmd,
	insertRaw,
	insertRow,
	moveColBy,
	moveColToRowCmd,
	neighbourGridRow,
	moveRowBy,
	resizeColBy,
	type InsertAt,
} from '../commands/structure';
import { commandKeys } from '../ui/toolbar';
import type { Editor } from '../editor';
import { codeIn, findCol, findRow, spanAt } from '../model/doc';
import type { HandleAction, Plugin } from '../types';
import { checkbox } from '../ui/dialog';
import { codeDialog } from '../ui/dialogs/code';
import { layoutDialog } from '../ui/dialogs/layout';
import { insertSpacer, isSpacerRow, nextHeight, spacerCol, spacerOf, stepSpacer } from '../commands/spacer';
import { settingsDialog } from '../ui/dialogs/settings';

const WIDTHS = [
	{ name: 'Full width', value: '' },
	{ name: 'Large (1200px)', value: '1200px' },
	{ name: 'Medium (992px)', value: '992px' },
	{ name: 'Small (768px)', value: '768px' },
	{ name: 'Phone (375px)', value: '375px' },
];

async function addRowFlow(editor: Editor, where: InsertAt, title?: string): Promise<void> {
	const choice = await layoutDialog(editor, title);
	if (choice === 'spacer') insertSpacer(editor, where);
	else if (choice) insertRow(editor, choice, where);
}

async function addRawFlow(editor: Editor, where: InsertAt): Promise<void> {
	// Code goes in a row and column (following the page grid) unless asked otherwise
	const custom = checkbox('Custom row, without row and column markup');
	const code = await codeDialog(editor, {
		title: 'Add HTML or JavaScript',
		label: 'Code',
		value: '',
		description: 'The code is written to the page exactly as entered. Scripts do not run in the editor; use Preview to try them safely.',
		submitLabel: 'Add',
		after: custom.wrap,
	});
	if (code !== null) insertRaw(editor, code, where, custom.input.checked ? 'custom' : 'grid');
}

/** Where new rows go: after the active row, else at the end. */
function defaultWhere(editor: Editor): InsertAt {
	return editor.activeRow && findRow(editor.doc, editor.activeRow) ? { at: 'after', rowId: editor.activeRow } : { at: 'end' };
}

export const structurePlugin: Plugin = {
	id: 'structure',
	install(editor) {
		editor.registerCommand({
			id: 'spacerStep',
			label: 'Change spacer height',
			run: (ed, arg) => {
				const a = arg as { rowId?: string; dir?: number } | undefined;
				if (a?.rowId) stepSpacer(ed, a.rowId, a.dir && a.dir < 0 ? -1 : 1);
			},
		});
		editor.registerCommand({
			id: 'addSpacer',
			label: 'Add spacer',
			run: (ed) => insertSpacer(ed, defaultWhere(ed)),
		});
		editor.registerCommand({
			id: 'addRow',
			label: 'Add row',
			icon: 'addRow',
			chord: 'r',
			run: (ed, arg) => addRowFlow(ed, (arg as InsertAt) ?? defaultWhere(ed)),
		});
		// Code rows and columns, unless the codeBlocks option is off
		if (editor.options.codeBlocks) {
			editor.registerCommand({
				id: 'addRaw',
				label: 'Add HTML or JavaScript',
				icon: 'code',
				run: (ed, arg) => addRawFlow(ed, (arg as InsertAt) ?? defaultWhere(ed)),
			});
			editor.registerCommand({
				id: 'editRaw',
				label: 'Edit code',
				run: async (ed, arg) => {
					const { rowId, colId } = arg as { rowId: string; colId?: string };
					const current = colId ? findCol(ed.doc, colId)?.col.html : findRow(ed.doc, rowId)?.raw;
					if (current === undefined) return;
					const code = await codeDialog(ed, {
						title: 'Edit HTML or JavaScript',
						label: 'Code',
						value: current,
						description: 'Written to the page exactly as entered. Scripts do not run in the editor.',
					});
					if (code === null || code === current) return;
					// Emptied code leaves nothing to keep: remove the code row or column
					if (!code.trim()) {
						if (colId) deleteColCmd(ed, colId);
						else deleteRowCmd(ed, rowId);
						return;
					}
					ed.apply(
						'Edit code',
						(d) => {
							if (colId) {
								const ref = findCol(d, colId);
								if (!ref) return false;
								ref.col.html = code;
							} else {
								const row = findRow(d, rowId);
								if (!row) return false;
								row.raw = code;
							}
						},
						{ focus: colId ? { kind: 'col-handle', id: colId } : { kind: 'row-handle', id: rowId }, announce: 'Code saved' },
					);
				},
			});
		}
		// Insert: a row, a block or HTML/JavaScript (the order of the "+" menus), after the current row
		const keys = (ed: Editor, id: string) => {
			const c = ed.commands.get(id);
			return (c && commandKeys(ed, c)) ?? undefined;
		};
		editor.addToolbarItem({
			type: 'menu',
			id: 'insert',
			label: 'Insert',
			icon: 'plus',
			text: 'Insert',
			items: (ed) => {
				const blocks = ed.commands.get('blocks');
				const anchor = ed.root.querySelector<HTMLElement>('.bf-toolbar [data-id="insert"]');
				const core = [
					{ label: 'Row…', icon: 'addRow', shortcut: keys(ed, 'addRow'), run: () => ed.exec('addRow') },
					...(blocks && (!blocks.isEnabled || blocks.isEnabled(ed)) ? [{ label: 'Block…', icon: 'blocks', shortcut: keys(ed, 'blocks'), run: () => ed.exec('blocks', { anchor }) }] : []),
					...(ed.commands.has('addRaw') ? [{ label: 'HTML or JavaScript…', icon: 'code', shortcut: keys(ed, 'addRaw'), run: () => ed.exec('addRaw') }] : []),
				];
				// What plugins add (a table, a video, ...), after a divider
				// Shown greyed out while they can't be used (most need the caret in a text column), so
				// they can be found before clicking into the page
				const added = ed.insertItems
					.filter((i) => ed.commands.has(i.command))
					.map((i) => {
						const c = ed.commands.get(i.command)!;
						return { label: i.label, icon: i.icon, shortcut: keys(ed, i.command), disabled: !!c.isEnabled && !c.isEnabled(ed), run: () => ed.exec(i.command, i.arg) };
					});
				return added.length ? [...core, { label: '', separator: true }, ...added] : core;
			},
		}, { after: 'image' }); // with Link and Image

		// Preview: the width to show the page at, and the site's dark mode
		let width = '';
		// The view group: Preview, then Full screen
		editor.addToolbarItem({ type: 'separator', id: 'sep-view' });
		editor.addToolbarItem({
			type: 'menu',
			id: 'preview',
			label: 'Preview',
			icon: 'width',
			items: (ed) => [
				...WIDTHS.map((w) => ({
					label: w.name,
					checked: width === w.value,
					run: () => {
						width = w.value;
						ed.canvas.iframe.style.maxWidth = w.value;
						ed.canvas.iframe.classList.toggle('bf-canvas-narrow', !!w.value);
						ed.canvas.fitHeight();
						ed.announce(`Preview width: ${w.name}`);
					},
				})),
				// When the editor knows how the site switches (see the siteTheme option)
				...(ed.siteTheme && ed.commands.has('colorMode')
					? [{ label: '', separator: true }, { label: 'Dark mode', icon: 'moon', checked: ed.colorMode === 'dark', checkbox: true, run: () => ed.exec('colorMode') }]
					: []),
			],
		});

		const rowAct = (a: Omit<HandleAction, 'kind'>) => editor.addHandleAction({ ...a, kind: 'row' });
		const colAct = (a: Omit<HandleAction, 'kind'>) => editor.addHandleAction({ ...a, kind: 'col' });
		const rowPos = (ed: Editor, id: string) => ed.doc.rows.findIndex((r) => r.id === id);
		const isGrid = (ed: Editor, ref: { rowId: string }) => findRow(ed.doc, ref.rowId)?.kind === 'grid';
		const isRaw = (ed: Editor, ref: { rowId: string }) => findRow(ed.doc, ref.rowId)?.kind === 'raw';
		// Code actions only when code blocks are on
		const code = editor.options.codeBlocks;
		const isCodeRow = (ed: Editor, ref: { rowId: string }) => code && isRaw(ed, ref);

		rowAct({ id: 'row-up', label: 'Move row up', shortcut: 'Alt+ArrowUp', disabled: (ed, r) => rowPos(ed, r.rowId) <= 0, run: (ed, r) => moveRowBy(ed, r.rowId, -1) });
		rowAct({
			id: 'row-down',
			label: 'Move row down',
			shortcut: 'Alt+ArrowDown',
			disabled: (ed, r) => rowPos(ed, r.rowId) >= ed.doc.rows.length - 1,
			run: (ed, r) => moveRowBy(ed, r.rowId, 1),
		});
		rowAct({ id: '---row1', label: '', run: () => {} });
		rowAct({ id: 'row-above', label: 'Insert row above…', run: (ed, r) => addRowFlow(ed, { at: 'before', rowId: r.rowId }, 'Insert row above') });
		rowAct({ id: 'row-below', label: 'Insert row below…', run: (ed, r) => addRowFlow(ed, { at: 'after', rowId: r.rowId }, 'Insert row below') });
		// Copying a row with code in it adds code
		const rowHasCode = (ed: Editor, r: { rowId: string }) => {
			const row = findRow(ed.doc, r.rowId);
			return !!row && codeIn([row]).length > 0;
		};
		rowAct({ id: 'row-dup', label: 'Duplicate row', shortcut: 'Mod+D', visible: (ed, r) => code || !rowHasCode(ed, r), run: (ed, r) => duplicateRowCmd(ed, r.rowId) });
		rowAct({ id: '---row2', label: '', run: () => {} });
		rowAct({ id: 'row-edit-code', label: 'Edit code…', visible: isCodeRow, run: (ed, r) => ed.editRaw(r.rowId) });
		rowAct({ id: 'row-wrap', label: 'Wrap in row and column', visible: isCodeRow, run: (ed, r) => wrapRawRow(ed, r.rowId) });
		const isOneCodeCol = (ed: Editor, r: { rowId: string }) => {
			const row = findRow(ed.doc, r.rowId);
			return code && row?.kind === 'grid' && row.cols.length === 1 && row.cols[0].kind === 'raw';
		};
		rowAct({ id: 'row-unwrap', label: 'Make custom HTML row', visible: isOneCodeCol, run: (ed, r) => unwrapRawRow(ed, r.rowId) });
		rowAct({
			id: 'row-edit-html',
			label: 'Edit HTML…',
			// A grid row (a custom HTML row has Edit code…), from the source plugin when it's installed
			visible: (ed, r) => isGrid(ed, r) && ed.commands.has('rowHtml'),
			run: (ed, r) => void ed.exec('rowHtml', { rowId: r.rowId }),
		});
		// A spacer's height, also on its plus and minus buttons
		const spacerAt = (ed: Editor, rowId: string, dir: 1 | -1) => {
			const col = spacerCol(findRow(ed.doc, rowId));
			const sp = col && spacerOf(col.html);
			return !!sp && nextHeight(sp.height, dir) !== null;
		};
		const isSpacer = (ed: Editor, r: { rowId: string }) => isSpacerRow(findRow(ed.doc, r.rowId));
		rowAct({ id: 'spacer-taller', label: 'Make spacer taller', visible: isSpacer, disabled: (ed, r) => !spacerAt(ed, r.rowId, 1), run: (ed, r) => void stepSpacer(ed, r.rowId, 1) });
		rowAct({ id: 'spacer-shorter', label: 'Make spacer shorter', visible: isSpacer, disabled: (ed, r) => !spacerAt(ed, r.rowId, -1), run: (ed, r) => void stepSpacer(ed, r.rowId, -1) });
		rowAct({ id: 'row-settings', label: 'Row settings…', visible: isGrid, run: (ed, r) => settingsDialog(ed, 'row', r.rowId) });
		rowAct({ id: '---row3', label: '', run: () => {} });
		rowAct({ id: 'row-delete', label: 'Delete row', shortcut: 'Delete', danger: true, run: (ed, r) => confirmDeleteRow(ed, r.rowId) });

		const colPos = (ed: Editor, id?: string) => (id ? findCol(ed.doc, id) : undefined);
		const isRawCol = (ed: Editor, ref: { colId?: string }) => colPos(ed, ref.colId)?.col.kind === 'raw';
		// Moving and resizing mean nothing for the only column in a row
		const hasSiblings = (ed: Editor, ref: { colId?: string }) => (colPos(ed, ref.colId)?.row.cols.length ?? 0) > 1;
		colAct({ id: 'col-left', label: 'Move column left', shortcut: 'Alt+ArrowLeft', visible: hasSiblings, disabled: (ed, r) => (colPos(ed, r.colId)?.colIndex ?? 0) <= 0, run: (ed, r) => moveColBy(ed, r.colId!, -1) });
		colAct({
			id: 'col-right',
			label: 'Move column right',
			shortcut: 'Alt+ArrowRight',
			visible: hasSiblings,
			disabled: (ed, r) => {
				const ref = colPos(ed, r.colId);
				return !ref || ref.colIndex >= ref.row.cols.length - 1;
			},
			run: (ed, r) => moveColBy(ed, r.colId!, 1),
		});
		// Into another row (the keyboard route for dragging a column there)
		const canMoveTo = (ed: Editor, r: { colId?: string }, dir: -1 | 1) => {
			const target = r.colId ? neighbourGridRow(ed.doc, r.colId, dir) : undefined;
			return !!target && target.cols.length < ed.columns;
		};
		colAct({ id: 'col-row-up', label: 'Move to row above', shortcut: 'Alt+ArrowUp', disabled: (ed, r) => !canMoveTo(ed, r, -1), run: (ed, r) => moveColToRowCmd(ed, r.colId!, -1) });
		colAct({ id: 'col-row-down', label: 'Move to row below', shortcut: 'Alt+ArrowDown', disabled: (ed, r) => !canMoveTo(ed, r, 1), run: (ed, r) => moveColToRowCmd(ed, r.colId!, 1) });
		colAct({ id: '---col1', label: '', run: () => {} });
		colAct({
			id: 'col-wider',
			label: 'Make wider',
			shortcut: 'Alt+Shift+ArrowRight',
			visible: hasSiblings,
			disabled: (ed, r) => spanAt(colPos(ed, r.colId)?.col.span ?? { base: ed.columns }, ed.options.breakpoint, ed.columns) >= ed.columns,
			run: (ed, r) => resizeColBy(ed, r.colId!, 1),
		});
		colAct({
			id: 'col-narrower',
			label: 'Make narrower',
			shortcut: 'Alt+Shift+ArrowLeft',
			visible: hasSiblings,
			disabled: (ed, r) => spanAt(colPos(ed, r.colId)?.col.span ?? { base: 1 }, ed.options.breakpoint, ed.columns) <= 1,
			run: (ed, r) => resizeColBy(ed, r.colId!, -1),
		});
		colAct({ id: '---col2', label: '', run: () => {} });
		const full = (ed: Editor, r: { rowId: string }) => (findRow(ed.doc, r.rowId)?.cols.length ?? ed.columns) >= ed.columns;
		colAct({ id: 'col-add-before', label: 'Add column before', disabled: full, run: (ed, r) => addColCmd(ed, r.rowId, r.colId, 'before') });
		colAct({ id: 'col-add', label: 'Add column after', disabled: full, run: (ed, r) => addColCmd(ed, r.rowId, r.colId, 'after') });
		colAct({ id: 'col-dup', label: 'Duplicate column', shortcut: 'Mod+D', visible: (ed, r) => code || !isRawCol(ed, r), run: (ed, r) => duplicateColCmd(ed, r.colId!) });
		colAct({ id: '---col3', label: '', run: () => {} });
		colAct({
			id: 'col-edit-html',
			label: 'Edit HTML…',
			// From the source plugin, when it's installed
			visible: (ed, r) => !isRawCol(ed, r) && ed.commands.has('columnHtml'),
			run: (ed, r) => void ed.exec('columnHtml', { colId: r.colId }),
		});
		colAct({ id: 'col-edit-code', label: 'Edit code…', visible: (ed, r) => code && isRawCol(ed, r), run: (ed, r) => ed.editRaw(r.rowId, r.colId) });
		colAct({
			id: 'col-to-raw',
			label: 'Convert to HTML code',
			visible: (ed, r) => code && !isRawCol(ed, r),
			run: (ed, r) => convertColToCode(ed, r.colId!),
		});
		colAct({ id: 'col-settings', label: 'Column settings…', run: (ed, r) => settingsDialog(ed, 'col', r.colId!) });
		colAct({ id: '---col4', label: '', run: () => {} });
		colAct({ id: 'col-delete', label: 'Delete column', shortcut: 'Delete', danger: true, run: (ed, r) => confirmDeleteCol(ed, r.colId!) });
	},
};
