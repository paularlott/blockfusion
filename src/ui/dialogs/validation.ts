/**
 * Inline validation for dialog fields. An invalid field gets aria-invalid,
 * and aria-describedby pointing at a visible message under it (not also
 * aria-errormessage, or some screen readers read it twice), which stays until the value is fixed. Native constraints
 * (required, pattern, min) aren't used: the browser's bubble is gone as soon
 * as it appears and leaves nothing on the field.
 */
import { h, nextId } from '../dom';

/** Controls that have a validator; the dialog's native fallback leaves them alone. */
const validated = new WeakSet<HTMLElement>();
export function hasValidator(control: HTMLElement): boolean {
	return validated.has(control);
}

/** Returns an error message, or null when the value is fine. */
export type Check = () => string | null;

export interface FieldValidator {
	control: HTMLElement;
	/** Run the check, show or clear the message. True when valid. */
	validate(): boolean;
	/** Re-check only if a message is showing (after a value is set from code). */
	refresh(): void;
	/** Show a message from outside the check (e.g. a failed lookup). */
	show(message: string): void;
	clear(): void;
}

function describedBy(control: HTMLElement, id: string, add: boolean): void {
	const ids = (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== id);
	if (add) ids.push(id);
	if (ids.length) control.setAttribute('aria-describedby', ids.join(' '));
	else control.removeAttribute('aria-describedby');
}

/**
 * Validate `control` with `check`. The message goes at the end of the
 * control's field (`.bf-field`), or after the control when it has none, so
 * call this once the field is built. `watch` lists other elements whose
 * changes affect the check (a checkbox that makes a field optional).
 */
export function validator(control: HTMLElement, check: Check, opts: { required?: boolean; watch?: HTMLElement[] } = {}): FieldValidator {
	const error = h('p', { className: 'bf-error', id: nextId('bf-err'), hidden: true });
	let placed = false;
	const place = () => {
		if (placed) return;
		const fieldEl = control.closest('.bf-field');
		if (fieldEl) fieldEl.append(error);
		else control.after(error);
		placed = true;
	};
	validated.add(control);
	if (opts.required) control.setAttribute('aria-required', 'true');

	const show = (message: string) => {
		place();
		error.textContent = message;
		error.hidden = false;
		control.setAttribute('aria-invalid', 'true');
		describedBy(control, error.id, true);
	};
	const clear = () => {
		error.textContent = '';
		error.hidden = true;
		control.removeAttribute('aria-invalid');
		describedBy(control, error.id, false);
	};
	const validate = () => {
		const message = check();
		if (message) show(message);
		else clear();
		return !message;
	};
	const refresh = () => {
		if (!error.hidden) validate();
	};
	for (const el of [control, ...(opts.watch ?? [])]) {
		el.addEventListener('input', refresh);
		el.addEventListener('change', refresh);
	}
	return { control, validate, refresh, show, clear };
}

/**
 * Check every field, show each message and move focus to the first invalid
 * field. True when all are valid. Use in a dialog's onSubmit:
 * `if (!validateAll(fields)) return false;`
 */
export function validateAll(fields: FieldValidator[]): boolean {
	let first: HTMLElement | null = null;
	for (const f of fields) if (!f.validate() && !first) first = f.control;
	first?.focus();
	return !first;
}

/** A whole number in a range, or blank. For optional number fields. */
export function wholeNumberCheck(el: HTMLInputElement, min: number, max: number | null, message: string): Check {
	return () => {
		if (el.validity?.badInput) return message;
		const v = el.value.trim();
		if (v === '') return null;
		const n = Number(v);
		return Number.isInteger(n) && n >= min && (max === null || n <= max) ? null : message;
	};
}
