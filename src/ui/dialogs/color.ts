/**
 * Custom text or highlight colour: any CSS colour, typed or picked, with a
 * live preview and its contrast ratio. For text, the colour is measured on
 * the background behind the selection; for a highlight, the text's own
 * colour is measured on the new highlight. Resolves with the colour applied,
 * or null.
 */
import { backgroundsBehind, formatRatio, isLargeText, requiredRatio, toRGBA, worstContrast } from '../../a11y/contrast';
import { applyInlineStyle, currentStyle } from '../../commands/inline';
import type { Editor } from '../../editor';
import { input, openDialog } from '../dialog';
import { h } from '../dom';
import { colorField, toHexColor } from './settings';
import { validateAll, validator } from './validation';

export async function textColorDialog(editor: Editor, kind: 'text' | 'highlight' = 'text'): Promise<string | null> {
	const highlight = kind === 'highlight';
	const prop = highlight ? 'background-color' : 'color';
	const range = editor.canvas.range;
	if (!range || range.collapsed) {
		editor.announce('Select some text first');
		return null;
	}
	const start = range.startContainer;
	const anchor = (start.nodeType === 1 ? start : start.parentElement) as Element | null;
	const win = editor.canvas.doc.defaultView!;
	// Every colour behind the selection (a gradient gives several)
	const bgs = anchor ? backgroundsBehind(anchor) : null;
	const gradient = !!bgs && bgs.length > 1;
	const cs = anchor ? win.getComputedStyle(anchor) : null;
	const large = cs ? isLargeText(parseFloat(cs.fontSize) || 16, parseInt(cs.fontWeight, 10) || 400) : false;
	const need = requiredRatio(large);

	const initial = currentStyle(editor, prop) ?? (highlight ? '#fbefb7' : cs ? cs.color : '');
	const text = input({ value: currentStyle(editor, prop) ?? '', autocomplete: 'off', spellcheck: 'false' });
	const picker = h('input', { type: 'color', className: 'bf-color', 'aria-label': highlight ? 'Pick highlight colour' : 'Pick text colour', value: toHexColor(initial) ?? '#000000' }) as HTMLInputElement;
	// For a highlight, the text keeps its own colour
	const ink = cs ? toRGBA(cs.color) : null;

	const sample = h('p', { className: 'bf-color-sample', 'aria-hidden': 'true' }, 'Sample text');
	const showOn = (bg: number[]) => (sample.style.backgroundColor = `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`);
	if (bgs) showOn(bgs[0]);
	if (cs) {
		sample.style.fontSize = cs.fontSize;
		sample.style.fontWeight = cs.fontWeight;
		sample.style.fontFamily = cs.fontFamily;
	}
	const status = h('p', { className: 'bf-hint bf-contrast', 'aria-live': 'polite' });

	const update = () => {
		const v = text.value.trim();
		const c = v ? toRGBA(v) : null;
		const valid = !!v && !!toHexColor(v);
		if (highlight) {
			sample.style.backgroundColor = valid ? v : '';
			if (cs) sample.style.color = cs.color;
		} else sample.style.color = valid ? v : '';
		if (!valid || !c) {
			status.textContent = v ? 'Not a colour the browser understands.' : '';
			status.dataset.state = v ? 'bad' : '';
			return;
		}
		if (highlight) {
			if (!ink) {
				status.textContent = '';
				return;
			}
			const { ratio } = worstContrast(ink, [c]);
			const ok = ratio >= need;
			status.textContent = `Contrast ${formatRatio(ratio)} with the text: ${ok ? 'passes' : 'too low'} (${large ? 'large' : 'normal'} text needs ${need}:1).`;
			status.dataset.state = ok ? 'ok' : 'bad';
			return;
		}
		if (!bgs) {
			status.textContent = 'The background here is an image, so contrast can’t be measured. Check it by eye.';
			status.dataset.state = 'warn';
			return;
		}
		// The sample shows the colour on the part of the background where it is hardest to read
		const { ratio, bg } = worstContrast(c, bgs);
		showOn(bg);
		const ok = ratio >= need;
		const where = gradient ? 'the background gradient, at its lowest' : 'the background';
		status.textContent = `Contrast ${formatRatio(ratio)} with ${where}: ${ok ? 'passes' : 'too low'} (${large ? 'large' : 'normal'} text needs ${need}:1).`;
		status.dataset.state = ok ? 'ok' : 'bad';
	};
	picker.addEventListener('input', () => {
		text.value = picker.value;
		update();
	});
	text.addEventListener('input', () => {
		const hex = toHexColor(text.value);
		if (hex) picker.value = hex;
		update();
	});
	update();

	const colour = colorField(text, picker, 'Colour', 'Any CSS colour, e.g. #1a5f7a or rgb(26 95 122)');
	const textCheck = validator(
		text,
		() => {
			const v = text.value.trim();
			if (!v) return 'Enter a colour.';
			return toHexColor(v) ? null : 'Enter a colour the browser understands, e.g. #1a5f7a.';
		},
		{ required: true },
	);
	picker.addEventListener('input', textCheck.refresh);

	let applied: string | null = null;
	await openDialog(editor.root, {
		title: highlight ? 'Custom highlight colour' : 'Custom text colour',
		body: [colour, sample, status],
		submitLabel: highlight ? 'Apply highlight' : 'Apply colour',
		initialFocus: text,
		onSubmit: () => {
			if (!validateAll([textCheck])) return false;
			const v = text.value.trim();
			if (applyInlineStyle(editor, `${highlight ? 'Highlight' : 'Colour'}: ${v}`, prop, v)) applied = v;
		},
	});
	return applied;
}
