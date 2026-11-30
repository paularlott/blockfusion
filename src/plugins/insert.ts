/** Links, images (through the media provider when there is one), dividers and special characters. */
import { insertDivider } from '../commands/divider';
import { linkAtSelection } from '../commands/link';
import type { Plugin } from '../types';
import { imageDialog } from '../ui/dialogs/image';
import { linkDialog } from '../ui/dialogs/link';
import { specialCharDialog } from '../ui/dialogs/specialchar';

export const insertPlugin: Plugin = {
	id: 'insert',
	install(editor) {
		const hasText = () => !!editor.canvas.selectionCol;
		editor.registerCommand({
			id: 'link',
			label: 'Link',
			icon: 'link',
			shortcut: 'Mod+K',
			text: true,
			isEnabled: hasText,
			isActive: (ed) => !!linkAtSelection(ed),
			run: (ed) => linkDialog(ed),
		});
		editor.registerCommand({
			id: 'image',
			label: 'Image',
			icon: 'image',
			text: true,
			isEnabled: hasText,
			isActive: (ed) => !!ed.selectedImage?.isConnected,
			run: (ed, arg) => imageDialog(ed, (arg as { suggest?: boolean } | undefined) ?? {}),
		});
		editor.registerCommand({ id: 'divider', label: 'Divider', icon: 'divider', text: true, isEnabled: hasText, run: (ed) => void insertDivider(ed) });
		editor.registerCommand({ id: 'specialChar', label: 'Special character…', icon: 'omega', text: true, isEnabled: hasText, run: (ed) => void specialCharDialog(ed) });
		editor.addInsertItem({ id: 'divider', label: 'Divider', icon: 'divider', command: 'divider', order: 30 });
		editor.addInsertItem({ id: 'specialChar', label: 'Special character…', icon: 'omega', command: 'specialChar', order: 40 });
		editor.addToolbarItem({ type: 'button', id: 'link', command: 'link', toggle: true });
		editor.addToolbarItem({ type: 'button', id: 'image', command: 'image' });
		editor.addToolbarItem({ type: 'separator', id: 'sep-insert' });
	},
};
