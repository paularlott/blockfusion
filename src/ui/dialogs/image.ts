/** Insert or edit an image: media provider, upload, or URL and alt text. */
import { clampPercent, imageSizeOf, naturalSize, replaceImageSrc, MAX_PERCENT, MIN_PERCENT, type Natural } from '../../commands/image';
import { applyImage } from '../../commands/text';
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
	body.push(decorative.wrap, sizeField);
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
	];

	const replacing = !!existing && opts.focus === 'src';
	const done = openDialog(editor.root, {
		title: replacing ? 'Replace image' : existing ? 'Edit image' : 'Add image',
		body,
		submitLabel: existing ? 'Save image' : 'Add image',
		// A picked image only needs describing
		initialFocus: opts.focus === 'size' ? width : opts.focus === 'src' ? src : picked ? alt : null,
		onSubmit: () => {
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
 * Replace the selected image's file. With a file manager, its picker opens
 * and the new file goes straight in, keeping the alt text, alignment and
 * size; otherwise the image dialog opens at the address.
 */
export async function replaceImage(editor: Editor, img: HTMLImageElement): Promise<void> {
	if (!editor.media?.pickImage) return imageDialog(editor, { focus: 'src' });
	const res = await editor.media.pickImage({ current: { src: img.getAttribute('src') ?? '', alt: img.getAttribute('alt') ?? '' } });
	if (!res || !img.isConnected) return;
	const natural = res.width && res.height ? { width: res.width, height: res.height } : null;
	if (!editor.runText('Replace image', () => replaceImageSrc(img, res.src, natural))) return;
	editor.announce(img.getAttribute('alt') ? 'Image replaced. Check that its alt text still describes it.' : 'Image replaced');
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
