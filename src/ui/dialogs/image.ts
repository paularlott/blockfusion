/** Insert or edit an image: media provider, upload, or URL and alt text. */
import { applyImage, clampPercent, classNameProblem, customClassesOf, customStyleOf, imageSizeOf, managedClassProblem, parseClassList, styleProblem, naturalSize, replaceImageSrc, MAX_PERCENT, MIN_PERCENT, type Natural } from '../../commands/image';
import type { Editor } from '../../editor';
import type { ImageDialogAddition } from '../../types';
import { checkbox, field, input, openDialog } from '../dialog';
import { h } from '../dom';
import { validateAll, validator, wholeNumberCheck } from './validation';

export interface ImageDialogOptions {
	/** Start Suggest a description as soon as the dialog opens. */
	suggest?: boolean;
	/** The field to start in: the size, or the address (to replace the image). */
	focus?: 'size' | 'src';
}

export async function imageDialog(editor: Editor, opts: ImageDialogOptions = {}): Promise<void> {
	if (!editor.canvas.selectionCol) {
		editor.announce('Place the cursor in a text column first');
		return;
	}
	const existing = editor.selectedImage?.isConnected ? editor.selectedImage : null;

	// A host file manager picks a new image first; the dialog then opens with
	// it filled in, so the image gets alt text (or is marked decorative).
	let picked: { src: string; alt?: string; width?: number; height?: number } | null = null;
	if (!existing && editor.media?.pickImage) {
		picked = await editor.media.pickImage({});
		if (!picked) return;
	}

	const src = input({ inputmode: 'url', value: existing?.getAttribute('src') ?? picked?.src ?? '' });
	const alt = input({ value: existing?.getAttribute('alt') ?? picked?.alt ?? '' });
	const decorative = checkbox('Decorative image (no alt text)', existing ? existing.getAttribute('alt') === '' : false);
	// Size: a share of the column (width: N%) or pixels; blank is the image's own size
	const current = existing ? imageSizeOf(existing) : null;
	const width = input({
		inputmode: 'numeric',
		value: current ? String('percent' in current ? current.percent : current.px) : '',
	});
	const unit = h(
		'select',
		{ className: 'bf-input bf-size-unit', 'aria-label': 'Width unit' },
		h('option', { value: '%' }, '% of the column'),
		h('option', { value: 'px' }, 'pixels'),
	) as HTMLSelectElement;
	unit.value = current && 'px' in current ? 'px' : '%';
	// The author's own classes; alignment and fit stay the editor's
	const classes = input({
		value: existing ? customClassesOf(existing, editor.converter).join(' ') : '',
		autocomplete: 'off',
		autocapitalize: 'off',
		spellcheck: 'false',
	});
	// The author's own inline style; the size and alignment style stay the editor's
	const style = input({
		value: existing ? customStyleOf(existing, editor.converter) : '',
		autocomplete: 'off',
		autocapitalize: 'off',
		spellcheck: 'false',
	});
	const sync = () => {
		alt.disabled = decorative.input.checked;
		if (alt.disabled) alt.removeAttribute('aria-required');
		else alt.setAttribute('aria-required', 'true');
	};
	decorative.input.addEventListener('change', sync);
	sync();

	const body: HTMLElement[] = [field('Image address (URL)', src)];
	const preview = imagePreview(src);
	body.push(preview.el);
	const tools = h('div', { className: 'bf-field bf-row-buttons' });
	if (editor.media?.pickImage) {
		tools.append(
			h('button', {
				type: 'button',
				className: 'bf-btn',
				onclick: async () => {
					const res = await editor.media!.pickImage!({ current: { src: src.value, alt: alt.value } });
					if (res) {
						src.value = res.src;
						if (res.alt) alt.value = res.alt;
						checks.forEach((c) => c.refresh());
						preview.update();
					}
					src.focus();
				},
			}, editor.media.pickImageLabel ?? 'Browse images…'),
		);
	}
	if (editor.media?.upload) {
		const file = h('input', { type: 'file', accept: 'image/*', className: 'bf-file', id: 'bf-upload-' + Date.now() });
		file.addEventListener('change', async () => {
			const f = file.files?.[0];
			if (!f) return;
			setStatus(`Uploading ${f.name}…`);
			try {
				const res = await editor.media!.upload!(f);
				src.value = res.src;
				if (res.alt && !alt.value) alt.value = res.alt;
				checks.forEach((c) => c.refresh());
				preview.update();
				setStatus(`Uploaded ${f.name}. Its address is filled in above.`);
			} catch {
				setStatus(`Could not upload ${f.name}. Try again, or enter the image address.`, true);
			}
		});
		tools.append(h('label', { for: file.id, className: 'bf-label' }, 'Upload a file'), file);
	}
	if (tools.childNodes.length) body.push(tools);
	// Upload progress, shown and announced inside the dialog: the editor's
	// own live region is outside the modal, so screen readers can't hear it.
	const uploadStatus = h('p', { className: 'bf-hint bf-upload-status', role: 'status' });
	const setStatus = (message: string, failed = false) => {
		uploadStatus.textContent = message;
		uploadStatus.className = failed ? 'bf-error bf-upload-status' : 'bf-hint bf-upload-status';
	};
	if (editor.media?.upload) body.push(uploadStatus);
	const altField = field('Alternative text', alt, 'Describe the image for people who cannot see it.');
	body.push(altField);
	// Plugins add their own fields (the assistant's Suggest a description)
	const hooks = editor.imageDialogHooks
		.map((hook) =>
			hook({
				editor,
				src,
				alt,
				setDescribed: () => {
					decorative.input.checked = false;
					sync();
					checks.forEach((c) => c.refresh());
				},
			}),
		)
		.filter((x): x is ImageDialogAddition => !!x);
	for (const x of hooks) if (x.field) body.push(x.field);
	const sizeField = field('Width (optional)', width, 'A share of the column scales with the page. Leave it blank for the image’s own size.');
	width.after(unit);
	const line = h('div', { className: 'bf-input-line' });
	width.before(line);
	line.append(width, unit);
	const classesField = field('CSS classes', classes, 'Separate classes with spaces. Alignment is set with Align in the image bar.');
	const styleField = field('Inline style', style, 'For example: border-radius: 8px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.2)');
	// Folded away, open when they hold something (or the size was asked for)
	const more = h(
		'details',
		{ className: 'bf-more-settings', open: !!(width.value.trim() || classes.value.trim() || style.value.trim() || opts.focus === 'size') },
		h('summary', {}, 'Size and style'),
		sizeField,
		classesField,
		styleField,
	) as HTMLDetailsElement;
	body.push(decorative.wrap, more);
	const checks = [
		validator(src, () => (src.value.trim() ? null : 'Enter the image address.'), { required: true }),
		validator(alt, () => (decorative.input.checked || alt.value.trim() ? null : 'Describe the image, or tick ‘Decorative image’ if it adds nothing.'), {
			watch: [decorative.input],
		}),
		validator(
			width,
			() =>
				unit.value === '%'
					? wholeNumberCheck(width, MIN_PERCENT, MAX_PERCENT, `Enter a whole number from ${MIN_PERCENT} to ${MAX_PERCENT}, or leave it blank.`)()
					: wholeNumberCheck(width, 1, null, 'Enter a whole number of pixels, or leave it blank.')(),
			{ watch: [unit] },
		),
		validator(classes, () => {
			const names = parseClassList(classes.value);
			for (const name of names) {
				const problem = classNameProblem(name);
				if (problem) return problem;
			}
			return managedClassProblem(names, editor.converter);
		}),
		validator(style, () => styleProblem(style.value)),
	];

	const replacing = !!existing && opts.focus === 'src';
	const done = openDialog(editor.root, {
		title: replacing ? 'Replace image' : existing ? 'Edit image' : 'Add image',
		body,
		submitLabel: existing ? 'Save image' : 'Add image',
		// A picked image only needs describing
		initialFocus: opts.focus === 'size' ? width : opts.focus === 'src' ? src : picked ? alt : null,
		onSubmit: () => {
			// An error in a folded field must be seen: open Size and style first
			if (checks.some((c) => more.contains(c.control) && !c.validate())) more.open = true;
			if (!validateAll(checks)) return false;
			const n = Number(width.value);
			const url = src.value.trim();
			// The image's own size: from the preview, or the picker while its image is kept
			const natural = preview.natural(url) ?? (picked && url === picked.src && picked.width && picked.height ? { width: picked.width, height: picked.height } : null);
			applyImage(
				editor,
				{
					src: url,
					alt: decorative.input.checked ? '' : alt.value.trim(),
					size: !width.value.trim() ? null : unit.value === '%' ? { percent: clampPercent(n) } : { px: n },
					natural: natural ?? (existing && url === existing.getAttribute('src') ? naturalSize(existing) : null),
					classes: parseClassList(classes.value),
					style: style.value.trim(),
				},
				existing,
			);
			editor.announce(replacing ? 'Image replaced' : existing ? 'Image updated' : 'Image added');
		},
	});
	if (opts.focus === 'src') src.select();
	if (opts.suggest) for (const x of hooks) x.start?.();
	await done;
	for (const x of hooks) x.close?.();
	preview.destroy();
}

/**
 * A small preview of the image address as it is typed, picked or uploaded,
 * so it is clear the address works. Whether it loaded is said in a status
 * line inside the dialog (the editor's live region is outside the modal).
 */
export function imagePreview(src: HTMLInputElement) {
	const img = h('img', { className: 'bf-img-preview-img', alt: '', hidden: true }) as HTMLImageElement;
	const status = h('p', { className: 'bf-hint', role: 'status' });
	const el = h('div', { className: 'bf-img-preview' }, img, status);
	let timer = 0;
	let loaded: { url: string; size: Natural } | null = null;
	let shown = '';
	const say = (text: string, failed = false) => {
		status.textContent = text;
		status.className = failed ? 'bf-error' : 'bf-hint';
	};
	const update = () => {
		clearTimeout(timer);
		const url = src.value.trim();
		if (url === shown) return;
		shown = url;
		loaded = null;
		img.hidden = true;
		img.removeAttribute('src');
		if (!url) return say('');
		say('Loading preview…');
		img.onload = () => {
			if (shown !== url) return;
			loaded = { url, size: { width: img.naturalWidth, height: img.naturalHeight } };
			img.hidden = false;
			say(`Preview: ${img.naturalWidth} × ${img.naturalHeight} pixels.`);
		};
		img.onerror = () => {
			if (shown !== url) return;
			say('No image could be loaded from this address. Check it, or choose another file.', true);
		};
		img.src = url;
	};
	// While typing, wait for a pause; a paste or pick shows at once
	src.addEventListener('input', () => {
		clearTimeout(timer);
		timer = window.setTimeout(update, 600);
	});
	src.addEventListener('change', update);
	update();
	return {
		el,
		update,
		/** The size of the image at `url`, once its preview has loaded. */
		natural: (url: string) => (loaded && loaded.url === url ? loaded.size : null),
		destroy: () => clearTimeout(timer),
	};
}
