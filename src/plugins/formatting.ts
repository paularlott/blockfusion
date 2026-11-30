/** Text formatting: block styles, fonts, inline styles, lists, alignment, colour. */
import { applyInlineStyle, clearFormatting, commandState, currentStyle, inlineState, toggleInline } from '../commands/inline';
import { align, currentAlign, currentBlock, inBlockquote, indent, listActive, listTab, registerBlockInput, setBlock, toggleBlockquote, toggleList } from '../commands/block';
import { exec } from '../commands/text';
import type { Editor } from '../editor';
import { textColorDialog } from '../ui/dialogs/color';
import { openColorGrid } from '../ui/colorgrid';
import { describeShortcut } from '../ui/toolbar';
import type { Command, MenuItem, Plugin } from '../types';

const BLOCKS: Array<{ tag: string; name: string; shortcut?: string }> = [
	{ tag: 'p', name: 'Paragraph', shortcut: 'Mod+Alt+0' },
	{ tag: 'h1', name: 'Heading 1', shortcut: 'Mod+Alt+1' },
	{ tag: 'h2', name: 'Heading 2', shortcut: 'Mod+Alt+2' },
	{ tag: 'h3', name: 'Heading 3', shortcut: 'Mod+Alt+3' },
	{ tag: 'h4', name: 'Heading 4', shortcut: 'Mod+Alt+4' },
	{ tag: 'h5', name: 'Heading 5', shortcut: 'Mod+Alt+5' },
	{ tag: 'h6', name: 'Heading 6', shortcut: 'Mod+Alt+6' },
	{ tag: 'pre', name: 'Preformatted' },
];

const BLOCK_STYLE: Record<string, string> = {
	h1: 'font-size:1.6em;font-weight:700',
	h2: 'font-size:1.4em;font-weight:700',
	h3: 'font-size:1.2em;font-weight:700',
	h4: 'font-size:1.1em;font-weight:700',
	h5: 'font-weight:700',
	h6: 'font-weight:700;font-size:.9em',
	pre: 'font-family:ui-monospace,monospace',
};

const hasText = (ed: Editor) => !!ed.canvas.selectionCol;

export const formattingPlugin: Plugin = {
	id: 'formatting',
	install(editor) {
		const add = (cmd: Command, toggle = true) => {
			editor.registerCommand({ text: true, isEnabled: hasText, ...cmd });
			editor.addToolbarItem({ type: 'button', id: cmd.id, command: cmd.id, toggle });
		};
		const simple = (id: string, label: string, icon: string, native: string, shortcut?: string, toggle = true) =>
			add({ id, label, icon, shortcut, run: (ed) => void toggleInline(ed, label, native), isActive: (ed) => inlineState(ed, native) }, toggle);

		// Block format menu and its shortcuts.
		for (const b of BLOCKS) {
			editor.registerCommand({
				id: `block-${b.tag}`,
				label: b.name,
				shortcut: b.shortcut,
				text: true,
				isEnabled: hasText,
				run: (ed) => void setBlock(ed, b.tag, b.name),
				isActive: (ed) => currentBlock(ed) === b.tag,
			});
		}
		editor.addToolbarItem({
			type: 'menu',
			id: 'block',
			label: 'Text style',
			minWidth: '9.5rem',
			isEnabled: hasText,
			value: (ed) => BLOCKS.find((b) => b.tag === currentBlock(ed))?.name ?? 'Paragraph',
			items: (ed) => {
				const cur = currentBlock(ed);
				return BLOCKS.map<MenuItem>((b) => ({
					label: b.name,
					checked: cur === b.tag,
					style: BLOCK_STYLE[b.tag],
					run: () => ed.exec(`block-${b.tag}`),
				}));
			},
		});

		const styleMenu = (id: string, label: string, prop: string, list: () => Array<{ name: string; value: string }>, preview: (v: string) => string) => {
			editor.addToolbarItem({
				type: 'menu',
				id,
				label,
				minWidth: '7.5rem',
				isEnabled: hasText,
				value: (ed) => {
					const cur = currentStyle(ed, prop);
					// "Default font", not just "Default": the two menus side by side need telling apart
					return (cur && list().find((f) => f.value.replace(/\s/g, '') === cur.replace(/\s/g, ''))?.name) || (cur ? `Custom ${label.toLowerCase()}` : `Default ${label.toLowerCase()}`);
				},
				items: (ed) => {
					const cur = currentStyle(ed, prop)?.replace(/\s/g, '');
					return [
						{ label: 'Default', checked: !cur, run: () => void applyInlineStyle(ed, `Default ${label.toLowerCase()}`, prop, null) },
						...list().map<MenuItem>((f) => ({
							label: f.name,
							checked: cur === f.value.replace(/\s/g, ''),
							style: preview(f.value),
							run: () => void applyInlineStyle(ed, `${label}: ${f.name}`, prop, f.value),
						})),
					];
				},
			});
		};
		styleMenu('font', 'Font', 'font-family', () => editor.options.fonts, (v) => `font-family:${v}`);
		styleMenu('size', 'Size', 'font-size', () => editor.options.fontSizes, (v) => `font-size:${v}`);
		editor.addToolbarItem({ type: 'separator', id: 'sep-style' });

		simple('bold', 'Bold', 'bold', 'bold', 'Mod+B');
		simple('italic', 'Italic', 'italic', 'italic', 'Mod+I');
		simple('underline', 'Underline', 'underline', 'underline', 'Mod+U');
		// Rarely used styles share one menu beside Bold, Italic and Underline;
		// their commands and shortcuts stay
		const LESS = [
			{ id: 'strike', label: 'Strikethrough', icon: 'strike', native: 'strikeThrough', shortcut: 'Mod+Shift+X' },
			{ id: 'subscript', label: 'Subscript', icon: 'sub', native: 'subscript', shortcut: 'Mod+,' },
			{ id: 'superscript', label: 'Superscript', icon: 'sup', native: 'superscript', shortcut: 'Mod+.' },
		] as const;
		for (const a of LESS) {
			editor.registerCommand({ id: a.id, label: a.label, icon: a.icon, shortcut: a.shortcut, text: true, isEnabled: hasText, run: (ed) => void toggleInline(ed, a.label, a.native), isActive: (ed) => inlineState(ed, a.native) });
		}
		// Letter case, as an inline text-transform (the text itself is unchanged)
		const CASES = [
			{ id: 'capitalise', label: 'Capitalise', value: 'capitalize', style: 'text-transform:capitalize' },
			{ id: 'uppercase', label: 'Uppercase', value: 'uppercase', style: 'text-transform:uppercase' },
			{ id: 'lowercase', label: 'Lowercase', value: 'lowercase', style: 'text-transform:lowercase' },
		] as const;
		for (const c of CASES) {
			editor.registerCommand({
				id: c.id,
				label: c.label,
				text: true,
				isEnabled: hasText,
				isActive: (ed) => currentStyle(ed, 'text-transform') === c.value,
				// Again on text that has it: back to the text as typed
				run: (ed) => {
					const on = currentStyle(ed, 'text-transform') === c.value;
					applyInlineStyle(ed, on ? 'Normal case' : c.label, 'text-transform', on ? null : c.value);
				},
			});
		}
		editor.addToolbarItem({
			type: 'menu',
			id: 'textStyles',
			label: 'More text styles',
			icon: 'textStyles',
			isEnabled: hasText,
			items: (ed) => [
				...LESS.map<MenuItem>((a) => ({ label: a.label, icon: a.icon, checked: inlineState(ed, a.native), checkbox: true, shortcut: describeShortcut(a.shortcut).text, run: () => ed.exec(a.id) })),
				{ label: '', separator: true },
				...CASES.map<MenuItem>((c) => ({ label: c.label, style: c.style, checked: currentStyle(ed, 'text-transform') === c.value, checkbox: true, run: () => ed.exec(c.id) })),
			],
		});

		// Text colour and highlight: a click applies the colour last used (shown
		// in the icon's bar); the arrow opens the palette
		const colorButton = (o: { id: string; prop: 'color' | 'background-color'; label: string; icon: string; first: string; remove: string; verb: string }) => {
			let last = o.first;
			const recent: string[] = [];
			const apply = (ed: Editor, value: string | null) => {
				const name = value === null ? o.remove : (ed.options.colors.find((c) => c.value === value)?.name ?? value);
				if (applyInlineStyle(ed, value === null ? o.remove : `${o.verb}: ${name}`, o.prop, value) && value !== null) last = value;
				ed.toolbar.update();
			};
			editor.registerCommand({ id: o.id, label: o.label, icon: o.icon, text: true, isEnabled: hasText, run: (ed) => apply(ed, last) });
			editor.addToolbarItem({
				type: 'split',
				id: o.id,
				command: o.id,
				label: o.label,
				icon: o.icon,
				menuLabel: `${o.label} choices`,
				items: () => [],
				isEnabled: hasText,
				swatch: () => last,
				open: (ed, anchor) => {
					anchor.setAttribute('aria-expanded', 'true');
					openColorGrid(ed.root, {
						label: o.label,
						colors: ed.options.colors,
						current: currentStyle(ed, o.prop),
						recent,
						removeLabel: o.remove,
						anchor: anchor.getBoundingClientRect(),
						returnFocus: anchor,
						onClose: () => anchor.setAttribute('aria-expanded', 'false'),
						onPick: (v) => apply(ed, v),
						onCustom: async () => {
							const v = await textColorDialog(ed, o.prop === 'color' ? 'text' : 'highlight');
							if (!v) return;
							last = v;
							const i = recent.indexOf(v);
							if (i >= 0) recent.splice(i, 1);
							recent.unshift(v);
							recent.length = Math.min(recent.length, 5);
							ed.toolbar.update();
						},
					});
				},
			});
		};
		colorButton({ id: 'color', prop: 'color', label: 'Text colour', icon: 'color', first: '#d93a2b', remove: 'Default colour', verb: 'Colour' });
		colorButton({ id: 'highlight', prop: 'background-color', label: 'Highlight', icon: 'highlight', first: '#fbefb7', remove: 'No highlight', verb: 'Highlight' });
		add({ id: 'clear', label: 'Clear formatting', icon: 'clear', shortcut: 'Mod+\\', run: (ed) => void clearFormatting(ed) }, false);
		editor.addToolbarItem({ type: 'separator', id: 'sep-inline' });

		add({ id: 'ul', label: 'Bulleted list', icon: 'ul', shortcut: 'Mod+Shift+8', run: (ed) => void toggleList(ed, 'ul'), isActive: (ed) => listActive(ed, 'ul') });
		add({ id: 'ol', label: 'Numbered list', icon: 'ol', shortcut: 'Mod+Shift+7', run: (ed) => void toggleList(ed, 'ol'), isActive: (ed) => listActive(ed, 'ol') });
		add({ id: 'outdent', label: 'Decrease indent', icon: 'outdent', shortcut: 'Mod+[', run: (ed) => void indent(ed, -1) }, false);
		add({ id: 'indent', label: 'Increase indent', icon: 'indent', shortcut: 'Mod+]', run: (ed) => void indent(ed, 1) }, false);
		add({ id: 'quote', label: 'Quote', icon: 'quote', shortcut: 'Mod+Shift+9', run: (ed) => void toggleBlockquote(ed), isActive: inBlockquote });
		editor.addToolbarItem({ type: 'separator', id: 'sep-lists' });

		// Alignment: one menu, its icon the current alignment (rarely changed, so
		// not four buttons); the commands and shortcuts stay
		const ALIGNS = [
			{ id: 'alignLeft', label: 'Align left', name: 'Left', native: 'justifyLeft', value: 'left', shortcut: 'Mod+Shift+L' },
			{ id: 'alignCenter', label: 'Align centre', name: 'Centre', native: 'justifyCenter', value: 'center', shortcut: 'Mod+Shift+E' },
			{ id: 'alignRight', label: 'Align right', name: 'Right', native: 'justifyRight', value: 'right', shortcut: 'Mod+Shift+R' },
			{ id: 'alignJustify', label: 'Justify', name: 'Justify', native: 'justifyFull', value: 'justify', shortcut: 'Mod+Shift+J' },
		] as const;
		for (const a of ALIGNS) {
			editor.registerCommand({ id: a.id, label: a.label, icon: a.id, shortcut: a.shortcut, text: true, isEnabled: hasText, run: (ed) => void align(ed, a.label, a.value), isActive: (ed) => currentAlign(ed) === a.value });
		}
		const alignItem = (ed: Editor) => ALIGNS.find((a) => a.id !== 'alignLeft' && currentAlign(ed) === a.value) ?? ALIGNS[0];
		editor.addToolbarItem({
			type: 'menu',
			id: 'align',
			label: 'Align',
			icon: 'alignLeft',
			isEnabled: hasText,
			iconOf: (ed) => alignItem(ed).id,
			value: (ed) => alignItem(ed).name,
			valueHidden: true,
			items: (ed) => {
				const cur = alignItem(ed).id;
				return ALIGNS.map<MenuItem>((a) => ({ label: a.name, icon: a.id, checked: a.id === cur, shortcut: describeShortcut(a.shortcut).text, run: () => ed.exec(a.id) }));
			},
		});
		editor.addToolbarItem({ type: 'separator', id: 'sep-align' });

		// Block commands sent as input events, and Tab in list items (flag `blocks`)
		const offInput = registerBlockInput(editor);
		let off = () => {};
		let gone = false;
		void editor.canvas.ready.then(() => {
			const doc = editor.canvas.doc;
			if (gone || !doc) return;
			const key = (e: KeyboardEvent) => void listTab(editor, e);
			doc.addEventListener('keydown', key);
			off = () => doc.removeEventListener('keydown', key);
		});
		return () => {
			gone = true;
			off();
			offInput();
		};
	},
};
