/** Column layout picker for new rows. */
import type { Editor } from '../../editor';
import { h, nextId } from '../dom';
import { openDialog } from '../dialog';

/** Preset layouts, in twelfths; scaled to the grid and offered when they divide exactly. */
export const LAYOUTS: Array<{ name: string; spans: number[] }> = [
	{ name: 'One column', spans: [12] },
	{ name: 'Two halves', spans: [6, 6] },
	{ name: 'Three thirds', spans: [4, 4, 4] },
	{ name: 'Four quarters', spans: [3, 3, 3, 3] },
	{ name: 'Two thirds and one third', spans: [8, 4] },
	{ name: 'One third and two thirds', spans: [4, 8] },
	{ name: 'Three quarters and one quarter', spans: [9, 3] },
	{ name: 'One quarter and three quarters', spans: [3, 9] },
	{ name: 'Wide centre, narrow sides', spans: [3, 6, 3] },
	{ name: 'Half and two quarters', spans: [6, 3, 3] },
	{ name: 'Two quarters and half', spans: [3, 3, 6] },
];

/** A small picture of a layout: one box per column, sized by span. */
export function layoutPreview(spans: number[]): HTMLElement {
	const box = h('span', { className: 'bf-layout-preview', 'aria-hidden': 'true' });
	for (const s of spans) box.append(h('span', { style: `flex:${s} 1 0` }));
	return box;
}

/** The presets that fit a grid of `columns`, with spans in that grid. */
export function layoutsFor(columns: number): Array<{ name: string; spans: number[] }> {
	return LAYOUTS.filter((l) => l.spans.every((s) => (s * columns) % 12 === 0)).map((l) => ({
		name: l.name,
		spans: l.spans.map((s) => (s * columns) / 12),
	}));
}

/** What the Add row dialog chose: a layout's spans, or a spacer row. */
export type RowChoice = number[] | 'spacer';

export function layoutDialog(editor: Editor, title = 'Add row'): Promise<RowChoice | null> {
	const name = nextId('bf-layout');
	const columns = editor.columns;
	const layouts = layoutsFor(columns);
	let result: RowChoice | null = null;
	const radios: HTMLInputElement[] = [];
	let submitting = false;
	const list = h('div', { className: 'bf-layouts' });
	const choices: Array<{ name: string; preview: HTMLElement; value: RowChoice }> = [
		...layouts.map((l) => ({ name: l.name, preview: layoutPreview(l.spans), value: l.spans })),
		// Empty space between rows, its height set on the canvas
		{ name: 'Spacer', preview: h('span', { className: 'bf-layout-preview bf-layout-spacer', 'aria-hidden': 'true' }), value: 'spacer' as const },
	];
	choices.forEach((l, i) => {
		const id = `${name}-${i}`;
		const r = h('input', { type: 'radio', name, id, value: String(i), className: 'bf-radio', checked: i === 0 });
		radios.push(r);
		const label = h('label', { for: id, className: 'bf-layout' }, r, l.preview, h('span', {}, l.name));
		// Double-click adds it straight away (the clicks before it have selected it)
		label.addEventListener('dblclick', (e) => {
			e.preventDefault();
			r.checked = true;
			if (submitting) return;
			submitting = true;
			label.closest('form')?.requestSubmit();
		});
		list.append(label);
	});
	const fieldset = h('fieldset', { className: 'bf-fieldset' }, h('legend', { className: 'bf-label' }, 'Columns'), list);
	const hint = h('p', { className: 'bf-hint' }, 'Double-click a layout to add it straight away. Columns can be added, removed and resized afterwards. A spacer is empty space between rows; set its height with its plus and minus buttons.');

	return openDialog(editor.root, {
		title,
		body: [fieldset, hint],
		submitLabel: 'Add row',
		initialFocus: radios[0],
		onSubmit: () => {
			const chosen = radios.find((r) => r.checked) ?? radios[0];
			result = choices[Number(chosen.value)].value;
		},
	}).then((ok) => (ok ? result : null));
}
