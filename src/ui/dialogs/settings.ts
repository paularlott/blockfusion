/**
 * Row and column settings: class, id, tag, background, inline style,
 * custom attributes, (for rows) the order the columns stack in and (for
 * columns) responsive spans.
 */
import type { Editor } from '../../editor';
import { cleanAttrs, findCol, findRow, normaliseSpan } from '../../model/doc';
import { BREAKPOINT_LABELS, BREAKPOINT_SHORT } from '../../model/types';
import type { Attrs, Span } from '../../model/types';
import { field, input, openDialog } from '../dialog';
import { h, nextId } from '../dom';
import type { FieldValidator } from './validation';
import { validateAll, validator, wholeNumberCheck } from './validation';
import { imagePreview } from './image';
import { choices, type Choices } from './tablestyle';

/** How a background image fills the row or column. */
export type BgFit = 'cover' | 'contain' | 'tile' | 'natural';
export const BG_FITS: Array<[BgFit, string]> = [
	['cover', 'Cover: fill it, cropping the image'],
	['contain', 'Contain: show the whole image'],
	['tile', 'Tile: repeat the image'],
	['natural', 'Natural size, once'],
];
/** Where a background image sits (and what stays in view when it is cropped). */
export const BG_POSITIONS: Array<[string, string]> = [
	['center', 'Centre'],
	['top', 'Top'],
	['bottom', 'Bottom'],
	['left', 'Left'],
	['right', 'Right'],
	['left top', 'Top left'],
	['right top', 'Top right'],
	['left bottom', 'Bottom left'],
	['right bottom', 'Bottom right'],
];

/** A background-position as the browser writes it back, for comparing. */
function normPosition(v: string): string {
	const el = document.createElement('div');
	el.style.backgroundPosition = v;
	return el.style.backgroundPosition;
}

export interface BgStyle {
	color: string;
	image: string;
	fit: BgFit;
	position: string;
	rest: string;
}

/**
 * Split an inline style into the background parts the form edits and the
 * rest. Fit and position are taken only when they are ones the form offers;
 * anything else (background-size: 40%) stays in the rest, untouched.
 */
export function splitStyle(style = ''): BgStyle {
	const el = document.createElement('div');
	el.setAttribute('style', style);
	const color = el.style.backgroundColor;
	const imgMatch = /url\((['"]?)(.*?)\1\)/.exec(el.style.backgroundImage);
	const image = imgMatch?.[2] ?? '';
	const size = el.style.backgroundSize;
	const repeat = el.style.backgroundRepeat;
	const pos = el.style.backgroundPosition;
	let fit: BgFit = 'cover';
	let fitKnown = true;
	if (size === 'cover') fit = 'cover';
	else if (size === 'contain') fit = 'contain';
	else if ((size === '' || size === 'auto') && /^no-repeat/.test(repeat)) fit = 'natural';
	// Nothing set: cover, the usual choice; an explicit repeat is tiling
	else if (size === '' && repeat === '') fit = 'cover';
	else if ((size === '' || size === 'auto') && (repeat === '' || repeat === 'repeat')) fit = 'tile';
	else fitKnown = false;
	const known = BG_POSITIONS.find(([v]) => normPosition(v) === pos);
	// Only the parts the form edits (clearing the background shorthand would take the rest too)
	el.style.removeProperty('background-color');
	el.style.removeProperty('background-image');
	if (fitKnown) {
		el.style.removeProperty('background-size');
		el.style.removeProperty('background-repeat');
	}
	if (known) el.style.removeProperty('background-position');
	return { color, image, fit, position: known ? known[0] : 'center', rest: el.getAttribute('style') ?? '' };
}

export function joinStyle(bg: BgStyle): string {
	const el = document.createElement('div');
	el.setAttribute('style', bg.rest);
	if (bg.color.trim()) el.style.backgroundColor = bg.color.trim();
	if (bg.image.trim()) {
		el.style.backgroundImage = `url("${bg.image.trim().replace(/"/g, '%22')}")`;
		// A size or repeat typed in Other inline style wins over the Fit choice
		if (!el.style.backgroundSize && !el.style.backgroundRepeat) {
			if (bg.fit === 'cover' || bg.fit === 'contain') {
				el.style.backgroundSize = bg.fit;
				el.style.backgroundRepeat = 'no-repeat';
			} else if (bg.fit === 'natural') el.style.backgroundRepeat = 'no-repeat';
			else el.style.backgroundRepeat = 'repeat';
		}
		if (!el.style.backgroundPosition) el.style.backgroundPosition = bg.position;
	}
	return (el.getAttribute('style') ?? '').trim();
}

function attrsToText(extra?: Record<string, string>): string {
	return Object.entries(extra ?? {})
		.map(([k, v]) => `${k}="${v.replace(/"/g, '&quot;')}"`)
		.join('\n');
}

/** Parse `name="value"` lines. Returns null and a message when invalid. */
export function parseAttrText(text: string): { extra: Record<string, string> } | { error: string } {
	const extra: Record<string, string> = {};
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		const m = /^([^\s"'>/=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?$/.exec(line);
		if (!m) return { error: `Could not read "${line}". Use name="value".` };
		const name = m[1].toLowerCase();
		if (['class', 'id', 'style'].includes(name)) return { error: `Use the ${name} field above instead of an attribute line.` };
		if (/^on/.test(name)) return { error: 'Event handler attributes are not allowed. Use an HTML block for scripts.' };
		extra[name] = (m[2] ?? m[3] ?? m[4] ?? '').replace(/&quot;/g, '"');
	}
	return { extra };
}

export async function settingsDialog(editor: Editor, kind: 'row' | 'col', id: string): Promise<void> {
	const row = kind === 'row' ? findRow(editor.doc, id) : findCol(editor.doc, id)?.row;
	const col = kind === 'col' ? findCol(editor.doc, id)?.col : undefined;
	const item = kind === 'row' ? row : col;
	if (!item) return;
	const attrs: Attrs = item.attrs ?? {};
	const style = splitStyle(attrs.style);

	const cls = input({ value: attrs.className ?? '', autocomplete: 'off', spellcheck: 'false' });
	const elId = input({ value: attrs.id ?? '', autocomplete: 'off', spellcheck: 'false' });
	const tag = h('select', { className: 'bf-input' });
	for (const t of kind === 'row' ? ['div', 'section', 'header', 'footer', 'article', 'aside', 'main'] : ['div', 'section', 'article', 'aside']) {
		tag.append(h('option', { value: t, selected: (attrs.tag ?? 'div') === t }, `<${t}>`));
	}
	const bgColor = input({ value: style.color, autocomplete: 'off' });
	const picker = h('input', { type: 'color', className: 'bf-color', 'aria-label': 'Pick background colour', value: toHexColor(style.color) ?? '#ffffff' });
	picker.addEventListener('input', () => (bgColor.value = picker.value));
	// Keep the picker in step with a typed hex colour
	bgColor.addEventListener('input', () => {
		const hex = toHexColor(bgColor.value);
		if (hex) picker.value = hex;
	});
	const bgImage = input({ value: style.image, inputmode: 'url', autocomplete: 'off', spellcheck: 'false' });
	const fit = h('select', { className: 'bf-input' }) as HTMLSelectElement;
	for (const [v, label] of BG_FITS) fit.append(h('option', { value: v, selected: style.fit === v }, label));
	const position = h('select', { className: 'bf-input' }) as HTMLSelectElement;
	for (const [v, label] of BG_POSITIONS) position.append(h('option', { value: v, selected: style.position === v }, label));
	const rest = input({ value: style.rest, autocomplete: 'off', spellcheck: 'false' });
	const extra = h('textarea', { className: 'bf-input', rows: '3', spellcheck: 'false' }) as HTMLTextAreaElement;
	extra.value = attrsToText(attrs.extra);

	const body: HTMLElement[] = [];
	let spanInputs: Record<keyof Span, HTMLInputElement> | null = null;
	if (kind === 'col' && col) {
		const inputs = {} as Record<keyof Span, HTMLInputElement>;
		spanInputs = inputs;
		const grid = h('div', { className: 'bf-span-grid' });
		const cols = String(editor.columns);
		const bps = editor.converter.breakpoints ?? (['base', 'sm', 'md', 'lg'] as const);
		for (const bp of bps) {
			const inp = input({ inputmode: 'numeric', value: col.span[bp] !== undefined ? String(col.span[bp]) : '', placeholder: bp === 'base' ? cols : 'inherit' });
			inputs[bp] = inp;
			// Short visible label (one line, six fit across); the full name for screen readers starts with it
			inp.id = inp.id || nextId('bf-span');
			const label = h('label', { for: inp.id, className: 'bf-label', title: BREAKPOINT_LABELS[bp] }, BREAKPOINT_SHORT[bp], h('span', { className: 'bf-sr-only' }, `, ${BREAKPOINT_LABELS[bp].toLowerCase()}`));
			grid.append(h('div', { className: 'bf-field' }, label, inp));
		}
		body.push(
			h(
				'fieldset',
				{ className: 'bf-fieldset' },
				h('legend', { className: 'bf-label' }, `Width in columns, out of ${cols}`),
				h(
					'p',
					{ className: 'bf-hint' },
					`Each applies from that screen width up (${bps
						.filter((b) => b !== 'base')
						.map((b) => `${BREAKPOINT_SHORT[b]} ${BREAKPOINT_LABELS[b].replace(/ and up$/, '').toLowerCase()}`)
						.join(', ')}). Leave one blank to keep the size below it.`,
				),
				grid,
			),
		);
	}
	// Rows of columns: which one goes on top when they stack on narrow screens
	let order: Choices | null = null;
	if (kind === 'row' && row?.kind === 'grid' && row.cols.length > 1) {
		order = choices(
			'When the columns stack',
			[
				['', 'First column on top'],
				['reverse', 'Last column on top'],
			],
			row.reverse ? 'reverse' : '',
		);
		const below = editor.converter.reverseAt?.(row);
		order.el.append(
			h(
				'p',
				{ className: 'bf-hint' },
				below
					? `The columns stack one above the other on screens narrower than ${BREAKPOINT_LABELS[below].replace(/ and up$/, '').toLowerCase()}.`
					: editor.converter.reverseAt
						? 'In this layout the columns don’t stack, so this has no effect until they do.'
						: 'This framework can’t change the order, so the first column stays on top.',
			),
		);
		order.el.classList.add('bf-settings-group');
		body.push(order.el);
	}
	// Background: colour, then an image with its fit and position
	const preview = imagePreview(bgImage);
	const placing = h('div', { className: 'bf-inline-fields' }, field('Fit', fit), field('Position', position));
	const showPlacing = () => (placing.hidden = !bgImage.value.trim());
	bgImage.addEventListener('input', showPlacing);
	bgImage.addEventListener('change', showPlacing);
	showPlacing();
	const uploadStatus = h('p', { className: 'bf-hint bf-upload-status', role: 'status' });
	const setStatus = (message: string, failed = false) => {
		uploadStatus.textContent = message;
		uploadStatus.className = failed ? 'bf-error bf-upload-status' : 'bf-hint bf-upload-status';
	};
	const useImage = (src: string) => {
		bgImage.value = src;
		preview.update();
		showPlacing();
	};
	const tools = h('div', { className: 'bf-field bf-row-buttons' });
	if (editor.media?.pickImage) {
		tools.append(
			h(
				'button',
				{
					type: 'button',
					className: 'bf-btn',
					onclick: async () => {
						const res = await editor.media!.pickImage!({ current: { src: bgImage.value, alt: '' } });
						if (res) useImage(res.src);
						bgImage.focus();
					},
				},
				editor.media.pickImageLabel ?? 'Browse images…',
			),
		);
	}
	if (editor.media?.upload) {
		const file = h('input', { type: 'file', accept: 'image/*', className: 'bf-file', id: nextId('bf-bg-upload') }) as HTMLInputElement;
		file.addEventListener('change', async () => {
			const f = file.files?.[0];
			if (!f) return;
			setStatus(`Uploading ${f.name}…`);
			try {
				useImage((await editor.media!.upload!(f)).src);
				setStatus(`Uploaded ${f.name}. Its address is filled in above.`);
			} catch {
				setStatus(`Could not upload ${f.name}. Try again, or enter the image address.`, true);
			}
		});
		tools.append(h('label', { for: file.id, className: 'bf-label' }, 'Upload a file'), file);
	}
	body.push(
		h(
			'fieldset',
			{ className: 'bf-fieldset bf-settings-group' },
			h('legend', { className: 'bf-label' }, 'Background'),
			colorField(bgColor, picker, 'Colour'),
			field('Image address (URL)', bgImage),
			...(tools.childNodes.length ? [tools] : []),
			...(editor.media?.upload ? [uploadStatus] : []),
			preview.el,
			placing,
		),
		h(
			'fieldset',
			{ className: 'bf-fieldset bf-settings-group' },
			h('legend', { className: 'bf-label' }, 'Element'),
			field('HTML element', tag, 'Use section, header or footer to mark parts of the page for screen readers.'),
			field('Id', elId),
			field('CSS classes', cls, 'Separate classes with spaces. Grid classes are managed for you.'),
		),
	);
	// Rarely needed: folded away, open when they hold something
	const more = h(
		'details',
		{ className: 'bf-more-settings', open: !!(rest.value.trim() || extra.value.trim()) },
		h('summary', {}, 'More'),
		field('Other inline style', rest, 'For example: padding: 2rem 0'),
		field('Custom attributes', extra, 'One per line, e.g. data-section="intro" or aria-label="Intro"'),
	) as HTMLDetailsElement;
	body.push(more);
	const checks: FieldValidator[] = [];
	if (spanInputs) {
		const inputs: Record<string, HTMLInputElement> = spanInputs;
		const max = editor.columns;
		for (const inp of Object.values(inputs)) checks.push(validator(inp, wholeNumberCheck(inp, 1, max, `1–${max} or blank`)));
	}
	checks.push(
		validator(elId, () => (/\s/.test(elId.value.trim()) ? 'An id can’t contain spaces.' : null)),
		validator(extra, () => {
			const parsed = parseAttrText(extra.value);
			return 'error' in parsed ? parsed.error : null;
		}),
	);

	const where = kind === 'row' ? `Row ${editor.doc.rows.indexOf(row!) + 1}` : `Column ${row!.cols.indexOf(col!) + 1} of row ${editor.doc.rows.indexOf(row!) + 1}`;
	try {
		await openDialog(editor.root, {
			title: `${where} settings`,
			body,
			submitLabel: 'Save settings',
			onSubmit: () => {
				// An error in a folded field must be seen: open More first
				if (checks.some((c) => more.contains(c.control) && !c.validate())) more.open = true;
				if (!validateAll(checks)) return false;
				const parsed = parseAttrText(extra.value);
				if ('error' in parsed) return false;
				const next = cleanAttrs({
					className: cls.value,
					id: elId.value.trim(),
					tag: tag.value,
					style: joinStyle({ color: bgColor.value, image: bgImage.value, fit: fit.value as BgFit, position: position.value, rest: rest.value }),
					extra: parsed.extra,
				});
				let span: Span | null = null;
				const inputs = spanInputs;
				if (inputs) {
					const max = editor.columns;
					const read = (bp: keyof Span) => {
						const el = inputs[bp];
						const n = Number(el?.value);
						return el && el.value.trim() && n >= 1 && n <= max ? Math.round(n) : undefined;
					};
					span = normaliseSpan({ base: read('base') ?? max, sm: read('sm'), md: read('md'), lg: read('lg'), xl: read('xl'), xxl: read('xxl') }, max);
				}
				editor.apply(
					kind === 'row' ? 'Row settings' : 'Column settings',
					(d) => {
						const target = kind === 'row' ? findRow(d, id) : findCol(d, id)?.col;
						if (!target) return false;
						target.attrs = next;
						if (span && 'span' in target) target.span = span;
						if (order && 'cols' in target) {
							if (order.value === 'reverse') target.reverse = true;
							else delete target.reverse;
						}
					},
					{ focus: { kind: kind === 'row' ? 'row-handle' : 'col-handle', id }, announce: `${where} settings saved` },
				);
			},
		});
	} finally {
		preview.destroy();
	}
}

/** A colour field: the text box and the picker on one line, the hint under both. */
export function colorField(text: HTMLInputElement, picker: HTMLInputElement, label = 'Background colour', hint = 'Any CSS colour, e.g. #f5f7fa'): HTMLElement {
	const f = field(label, text, hint);
	const line = h('div', { className: 'bf-input-line' });
	text.replaceWith(line);
	line.append(text, picker);
	return f;
}

let colorCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Any CSS colour (#rgb, rgb(), hsl(), a name, ...) as #rrggbb for the colour
 * picker, or null when it isn't a colour. The browser does the parsing: a
 * canvas context reports a valid fillStyle back in hex. Alpha is dropped, as
 * the picker can't show it.
 */
export function toHexColor(value: string): string | null {
	const v = value.trim();
	if (v === '') return null;
	if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
	if (colorCtx === undefined) colorCtx = document.createElement('canvas').getContext('2d');
	if (!colorCtx) return null;
	// Set two different sentinels first: an invalid value leaves each unchanged
	colorCtx.fillStyle = '#000000';
	colorCtx.fillStyle = v;
	const a = String(colorCtx.fillStyle);
	colorCtx.fillStyle = '#ffffff';
	colorCtx.fillStyle = v;
	const b = String(colorCtx.fillStyle);
	if (a !== b) return null;
	if (/^#[0-9a-f]{6}$/i.test(a)) return a.toLowerCase();
	// Translucent colours come back as rgba(): keep the colour, drop the alpha
	const m = a.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
	return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : null;
}
