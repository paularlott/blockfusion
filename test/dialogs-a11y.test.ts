import { afterEach, describe, expect, it } from 'vitest';
import { checkbox, field, input, openDialog } from '../src/ui/dialog';
import { validateAll, validator, wholeNumberCheck } from '../src/ui/dialogs/validation';

afterEach(() => {
	document.body.innerHTML = '';
});

function type(el: HTMLInputElement, value: string) {
	el.value = value;
	el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('dialog field validation', () => {
	it('marks an invalid field and points it at a visible message', () => {
		const el = input();
		const wrap = field('Address', el, 'A hint');
		document.body.append(wrap);
		const hintId = el.getAttribute('aria-describedby')!;
		const v = validator(el, () => (el.value ? null : 'Enter the address.'), { required: true });

		expect(el.getAttribute('aria-required')).toBe('true');
		expect(el.hasAttribute('required')).toBe(false);
		expect(validateAll([v])).toBe(false);

		expect(el.hasAttribute('aria-errormessage')).toBe(false);
		const msg = wrap.querySelector<HTMLElement>('.bf-error')!;
		const errId = msg.id;
		expect(el.getAttribute('aria-invalid')).toBe('true');
		expect(msg.textContent).toBe('Enter the address.');
		expect(msg.hidden).toBe(false);
		expect(wrap.contains(msg)).toBe(true);
		expect(el.getAttribute('aria-describedby')).toBe(`${hintId} ${errId}`);
		expect(document.activeElement).toBe(el);
	});

	it('clears the message once the value is fixed', () => {
		const el = input();
		const wrap = field('Address', el, 'A hint');
		document.body.append(wrap);
		const hintId = el.getAttribute('aria-describedby');
		const v = validator(el, () => (el.value ? null : 'Enter the address.'));
		validateAll([v]);
		type(el, '/about');
		expect(el.hasAttribute('aria-invalid')).toBe(false);
		expect(el.getAttribute('aria-describedby')).toBe(hintId);
		expect(wrap.querySelector<HTMLElement>('.bf-error')!.hidden).toBe(true);
	});

	it('does not show a message before the first submit', () => {
		const el = input();
		document.body.append(field('Address', el));
		validator(el, () => 'Always wrong');
		type(el, 'x');
		expect(el.hasAttribute('aria-invalid')).toBe(false);
	});

	it('re-checks when a watched control changes (Decorative image)', () => {
		const alt = input();
		const deco = checkbox('Decorative image (no alt text)');
		document.body.append(field('Alternative text', alt), deco.wrap);
		const v = validator(alt, () => (deco.input.checked || alt.value ? null : 'Describe the image, or tick ‘Decorative image’ if it adds nothing.'), {
			watch: [deco.input],
		});
		expect(validateAll([v])).toBe(false);
		deco.input.checked = true;
		deco.input.dispatchEvent(new Event('change'));
		expect(alt.hasAttribute('aria-invalid')).toBe(false);
	});

	it('focuses the first invalid field of several', () => {
		const a = input();
		const b = input();
		document.body.append(field('A', a), field('B', b));
		const ok = validateAll([validator(a, () => null), validator(b, () => 'Wrong'), validator(input(), () => 'Also wrong')]);
		expect(ok).toBe(false);
		expect(document.activeElement).toBe(b);
	});

	it('checks optional whole numbers', () => {
		const el = input();
		const check = wholeNumberCheck(el, 1, 12, 'bad');
		for (const [v, r] of [['', null], ['3', null], ['12', null], ['0', 'bad'], ['13', 'bad'], ['2.5', 'bad']] as const) {
			el.value = v;
			expect(check()).toBe(r);
		}
	});
});

describe('dialogs keep invalid input open with an inline error', () => {
	it('shows the message in the dialog and does not close', async () => {
		const host = document.createElement('div');
		document.body.append(host);
		const el = input();
		const v = validator(el, () => (el.value.trim() ? null : 'Enter a colour.'), { required: true });
		let closed = false;
		const done = openDialog(host, {
			title: 'Test',
			body: field('Colour', el),
			onSubmit: () => (validateAll([v]) ? undefined : false),
		}).then(() => (closed = true));
		const form = host.querySelector('form')!;
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await Promise.resolve();
		await Promise.resolve();
		expect(closed).toBe(false);
		expect(el.getAttribute('aria-invalid')).toBe('true');
		expect(host.querySelector('dialog')!.contains(document.getElementById(el.getAttribute('aria-describedby')!))).toBe(true);
		expect(document.activeElement).toBe(el);

		type(el, 'red');
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await done;
		expect(closed).toBe(true);
	});
});

describe('native fallback in openDialog', () => {
	it('leaves fields with their own validator to onSubmit, and shows one message', async () => {
		const host = document.createElement('div');
		document.body.append(host);
		const el = input({ type: 'number' });
		el.value = '0';
		el.min = '1';
		let submitted = 0;
		const v = validator(el, wholeNumberCheck(el, 1, null, 'Enter a whole number.'));
		openDialog(host, {
			title: 'Test',
			body: field('Width', el),
			onSubmit: () => (submitted++, validateAll([v]) ? undefined : false),
		});
		const form = host.querySelector('form')!;
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await Promise.resolve();
		await Promise.resolve();
		expect(submitted).toBe(1);
		const shown = () => Array.from(host.querySelectorAll<HTMLElement>('.bf-error')).filter((e) => !e.hidden);
		expect(shown().map((e) => e.textContent)).toEqual(['Enter a whole number.']);
		type(el, '5');
		expect(shown()).toEqual([]);
		expect(el.hasAttribute('aria-invalid')).toBe(false);
	});

	it('gives a plain native-invalid field an inline message instead of a bubble', async () => {
		const host = document.createElement('div');
		document.body.append(host);
		const el = input({ required: true });
		let submitted = false;
		openDialog(host, { title: 'Test', body: field('Name', el), onSubmit: () => void (submitted = true) });
		host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
		await Promise.resolve();
		expect(submitted).toBe(false);
		expect(el.getAttribute('aria-invalid')).toBe('true');
		type(el, 'x');
		expect(el.hasAttribute('aria-invalid')).toBe(false);
	});
});
