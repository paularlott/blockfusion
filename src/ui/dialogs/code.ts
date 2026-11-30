/** Raw HTML/JavaScript editing, and the whole-document source view. */
import type { Editor } from '../../editor';
import { h, nextId } from '../dom';
import { openDialog } from '../dialog';

export interface CodeDialogOptions {
	title: string;
	label: string;
	value: string;
	description?: string;
	submitLabel?: string;
	/** An extra field shown under the code (e.g. an option). */
	after?: HTMLElement;
	/** Nearly the whole window, the code editor filling it (the source view). */
	full?: boolean;
	/** Checks the code on submit: a message keeps the dialog open and shows it. */
	check?: (code: string) => string | null;
}

/** Edit code with the configured code editor. Resolves with the new code, or null. */
export function codeDialog(editor: Editor, opts: CodeDialogOptions): Promise<string | null> {
	const labelId = nextId('bf-code-label');
	const host = h('div', { className: 'bf-code-host' });
	const wrap = h('div', { className: 'bf-field bf-code-field' }, h('label', { id: labelId, className: 'bf-label' }, opts.label), host);
	const instance = editor.codeEditor(host, { value: opts.value, mode: 'html', label: opts.label, labelId });
	// A failed check's message, read out when it appears
	const error = h('p', { className: 'bf-error', role: 'alert', hidden: true });
	wrap.append(error);
	// Clicking the label focuses the editor, whatever it is.
	wrap.querySelector('label')!.addEventListener('click', () => instance.focus());
	let value: string | null = null;
	const done = openDialog(editor.root, {
		title: opts.title,
		description: opts.description,
		body: opts.after ? [wrap, opts.after] : wrap,
		wide: true,
		full: opts.full,
		submitLabel: opts.submitLabel ?? 'Save',
		onSubmit: () => {
			const code = instance.getValue();
			const problem = opts.check?.(code) ?? null;
			error.textContent = problem ?? '';
			error.hidden = !problem;
			if (problem) {
				instance.focus();
				return false;
			}
			value = code;
		},
	}).then((ok) => {
		instance.destroy?.();
		return ok ? value : null;
	});
	instance.focus();
	return done;
}
