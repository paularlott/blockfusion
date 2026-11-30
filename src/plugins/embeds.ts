/**
 * Videos and other embeds from allowed sites: Insert › Video or embed…, a
 * pasted video link alone on an empty line, and the embed tools in the canvas
 * (ui/embedbar.ts). Only addresses a provider accepts are embedded (YouTube
 * and Vimeo built in, more from the `embeds` option); any other iframe is
 * code, for an HTML code block. Embeds are allowed whatever `codeBlocks` says.
 */
import { BUILTIN_PROVIDERS, buildEmbed, kindOf, resolveEmbed, setFrame } from '../commands/embed';
import { EMBED_RATIOS, neutralRatioClass } from '../converters/embed';
import { fragment } from '../converters/html';
import type { EmbedOptions, EmbedProvider, Plugin } from '../types';
import { isEmptyContent } from '../ui/canvas';
import { embedDialog } from '../ui/dialogs/embed';
import { EmbedTools, frameOf } from '../ui/embedbar';

/**
 * `false` (or no providers) still makes embeds already in the page units
 * that can be selected, resized and removed; nothing can be added or edited.
 */
/** The providers an editor allows: the host's, then the built-in ones (none with `embeds: false`). */
export function embedProviders(options: EmbedOptions | false | undefined): EmbedProvider[] {
	if (options === false) return [];
	const opts = options ?? {};
	return [...(opts.providers ?? []), ...(opts.builtin === false ? [] : BUILTIN_PROVIDERS)];
}

export function embedsPlugin(options: EmbedOptions | false = {}): Plugin {
	const opts = options || {};
	return {
		id: 'embeds',
		install(editor) {
			const providers = embedProviders(options);

			/** Add an embed at the caret, or edit `unit`. */
			const edit = async (unit: HTMLElement | null) => {
				if (!unit && !editor.canvas.selectionCol) return editor.announce('Place the cursor in a text column first');
				const frame = unit && frameOf(unit);
				const spec = await embedDialog(editor, providers, frame ? { src: frame.getAttribute('src') ?? '', title: frame.getAttribute('title') ?? '', ratio: tools.ratioOf(unit!) } : undefined);
				if (!spec) return;
				const what = `${spec.provider ? spec.provider.name + ' ' : ''}${kindOf(spec.provider)}`;
				if (!unit) {
					if (tools.insert(spec)) editor.announce(`${what} added: ${spec.title}`);
					return;
				}
				if (!unit.isConnected) return;
				tools.change(
					unit,
					`Edit ${kindOf(spec.provider)}`,
					(n) => {
						const wrap = n.tagName === 'IFRAME' ? buildEmbed(n.ownerDocument, spec) : n;
						if (wrap !== n) wrap.replaceChildren(n);
						setFrame(frameOf(wrap), spec);
						for (const r of EMBED_RATIOS) wrap.classList.remove(neutralRatioClass(r));
						wrap.classList.add(neutralRatioClass(spec.ratio));
						return wrap;
					},
					`Saved: ${spec.title}`,
				);
			};
			const tools = new EmbedTools(editor, providers, providers.length ? (u) => void edit(u) : null);
			if (!providers.length) return () => tools.destroy();

			editor.registerCommand({
				id: 'embed',
				label: 'Video or embed',
				icon: 'video',
				text: true,
				isEnabled: (ed) => !!ed.canvas.selectionCol,
				run: () => edit(tools.unit),
			});
			editor.addInsertItem({ id: 'embed', label: 'Video or embed…', icon: 'video', command: 'embed', order: 20 });

			// A video link pasted alone on an empty line becomes the video: the
			// paste is one undo step and the embed another, so undo gives the link back
			let off = () => {};
			if (opts.paste !== false)
				void editor.canvas.ready.then(() => {
					const win = editor.canvas.win;
					if (!win) return;
					const onPaste = (e: ClipboardEvent) => {
						const data = e.clipboardData;
						const text = data?.getData('text/plain').trim() ?? '';
						const html = data?.getData('text/html');
						if (!text || /\s/.test(text) || data?.files?.length || (html && fragment(html).textContent?.trim() !== text)) return;
						const match = resolveEmbed(text, providers);
						const block = match && blockAtCaret(editor.canvas.doc);
						if (!match || !block || !isEmptyContent(block)) return;
						setTimeout(() => {
							const now = blockAtCaret(editor.canvas.doc);
							if (!now || now.textContent?.trim() !== text) return;
							editor.canvas.saveSelection();
							const what = `${match.provider.name} ${kindOf(match.provider)}`;
							const spec = { ...match, title: match.title ?? what };
							if (tools.insert(spec, `Embed ${kindOf(match.provider)}`, now))
								editor.announce(`The pasted link is now a ${what}. Undo to keep the link. Press Alt+F10, then Edit…, to give it a title.`);
						});
					};
					win.addEventListener('paste', onPaste, true);
					off = () => win.removeEventListener('paste', onPaste, true);
				});
			return () => {
				off();
				tools.destroy();
			};
		},
	};
}

/** The top-level block of a column holding a collapsed caret. */
function blockAtCaret(doc: Document): Element | null {
	const s = doc.getSelection();
	if (!s?.rangeCount || !s.isCollapsed) return null;
	let el = s.focusNode?.nodeType === 1 ? (s.focusNode as Element) : (s.focusNode?.parentElement ?? null);
	while (el && el.parentElement && !el.parentElement.hasAttribute('data-bf-content')) el = el.parentElement;
	return el?.parentElement && el.matches('p, div, h1, h2, h3, h4, h5, h6') ? el : null;
}
