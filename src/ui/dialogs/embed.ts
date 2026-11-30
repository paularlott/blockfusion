/**
 * Add or edit a video or other embed: the address (from an allowed site),
 * a title (an iframe needs one for screen readers) and its shape.
 */
import { addressIn, kindOf, resolveEmbed, type EmbedSpec } from '../../commands/embed';
import { EMBED_RATIOS, type EmbedRatio } from '../../converters/embed';
import type { Editor } from '../../editor';
import type { EmbedProvider } from '../../types';
import { field, input, openDialog } from '../dialog';
import { h } from '../dom';
import { RATIO_LABEL } from '../embedbar';
import { validateAll, validator } from './validation';

/** "A, B or C" */
export function orList(names: string[]): string {
	return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/** Why an address can't be embedded, naming the sites that can. */
export function refusal(editor: Editor, providers: EmbedProvider[]): string {
	const names = orList(Array.from(new Set(providers.map((p) => p.name))));
	return `This address can’t be embedded. Use a link from ${names}.${editor.options.codeBlocks ? ' Anything else needs an HTML code block.' : ''}`;
}

export interface EmbedCurrent {
	src: string;
	title: string;
	ratio: EmbedRatio | null;
}

/**
 * Ask for an embed. Resolves with what to embed, or null when cancelled.
 * Editing keeps an unchanged address as it is (it may not be from a listed site).
 */
export async function embedDialog(editor: Editor, providers: EmbedProvider[], current?: EmbedCurrent): Promise<EmbedSpec | null> {
	const names = orList(Array.from(new Set(providers.map((p) => p.name))));
	const url = input({ inputmode: 'url', autocomplete: 'off', spellcheck: 'false', value: current?.src ?? '' });
	const title = input({ value: current?.title ?? '' });
	const ratio = h('select', { className: 'bf-input' }, ...EMBED_RATIOS.map((r) => h('option', { value: r }, RATIO_LABEL[r]))) as HTMLSelectElement;
	ratio.value = current?.ratio ?? '16x9';
	const status = h('p', { className: 'bf-hint', role: 'status' });
	let ratioChosen = !!current;
	let prefilled = '';
	ratio.addEventListener('change', () => (ratioChosen = true));

	const found = () => {
		const a = addressIn(url.value);
		return { ...a, match: resolveEmbed(a.url, providers) };
	};
	const unchanged = () => !!current && url.value.trim() === current.src;
	// Say what the address is as it's typed, and take the shape and title it suggests
	const update = () => {
		const { match, title: t } = found();
		status.textContent = match ? `${match.provider.name} ${kindOf(match.provider)}.` : '';
		if (!match) return;
		if (!ratioChosen) ratio.value = match.ratio;
		const suggest = match.title ?? t;
		if (suggest && (!title.value.trim() || title.value === prefilled)) title.value = prefilled = suggest;
	};
	url.addEventListener('input', update);
	update();

	const body = [
		field('Address (URL)', url, `A link to a video or page on ${names}.`),
		status,
		field('Title', title, 'Says what it is, for people using screen readers. For example: Product tour video.'),
		field('Aspect ratio', ratio),
	];
	const checks = [
		validator(url, () => (!url.value.trim() ? 'Enter the address to embed.' : unchanged() || found().match ? null : refusal(editor, providers)), { required: true }),
		validator(title, () => (title.value.trim() ? null : 'Enter a title that says what it is.'), { required: true }),
	];
	let spec: EmbedSpec | null = null;
	const ok = await openDialog(editor.root, {
		title: current ? 'Edit video or embed' : 'Add a video or embed',
		body,
		submitLabel: current ? 'Save' : 'Add',
		onSubmit: () => {
			if (!validateAll(checks)) return false;
			const { match } = found();
			const src = unchanged() || !match ? current!.src : match.src;
			spec = { src, title: title.value.trim(), ratio: ratio.value as EmbedRatio, provider: unchanged() ? undefined : match?.provider };
		},
	});
	return ok ? spec : null;
}
