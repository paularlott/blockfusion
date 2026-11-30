/** The Insert table dialog: columns, rows, header row and an optional caption. */
import { MAX_TABLE_COLS, MAX_TABLE_ROWS, type TableSpec } from '../../commands/table';
import type { Editor } from '../../editor';
import { checkbox, field, input, openDialog } from '../dialog';
import { h } from '../dom';
import { validateAll, validator, wholeNumberCheck } from './validation';

/** Ask for a table's size and headers. Null when cancelled. */
export async function tableDialog(editor: Editor): Promise<TableSpec | null> {
	const cols = input({ inputmode: 'numeric', autocomplete: 'off', value: '3' });
	const rows = input({ inputmode: 'numeric', autocomplete: 'off', value: '3' });
	const header = checkbox('Header row', true);
	const headerColumn = checkbox('Header column');
	const caption = input({ autocomplete: 'off' });

	const number = (el: HTMLInputElement, max: number, what: string) =>
		validator(
			el,
			() => {
				const message = `Enter a whole number of ${what} from 1 to ${max}.`;
				return el.value.trim() === '' ? message : wholeNumberCheck(el, 1, max, message)();
			},
			{ required: true },
		);

	const size = h('div', { className: 'bf-table-size' }, field('Columns', cols), field('Rows', rows, 'Not counting the header row.'));
	const checks = [number(cols, MAX_TABLE_COLS, 'columns'), number(rows, MAX_TABLE_ROWS, 'rows')];
	let spec: TableSpec | null = null;
	const ok = await openDialog(editor.root, {
		title: 'Insert table',
		body: [size, header.wrap, headerColumn.wrap, field('Caption (optional)', caption, 'A title for the table, shown with it and read out by screen readers.')],
		submitLabel: 'Insert table',
		onSubmit: () => {
			if (!validateAll(checks)) return false;
			spec = {
				cols: Number(cols.value.trim()),
				rows: Number(rows.value.trim()),
				header: header.input.checked,
				headerColumn: headerColumn.input.checked,
				caption: caption.value.trim() || undefined,
			};
		},
	});
	return ok ? spec : null;
}
