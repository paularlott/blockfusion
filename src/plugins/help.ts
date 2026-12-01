/** Keyboard help: lists shortcuts and how to edit structure from the keyboard. */
import type { Plugin } from '../types';
import { openDialog } from '../ui/dialog';
import { h } from '../ui/dom';
import { commandKeys, describeShortcut } from '../ui/toolbar';
import { DICTATION_COMMANDS } from './dictation';

export const helpPlugin: Plugin = {
	id: 'help',
	install(editor) {
		editor.registerCommand({
			id: 'help',
			label: 'Keyboard help',
			icon: 'help',
			shortcut: 'Mod+/',
			run: (ed) => {
				const rows: Array<[string, string]> = [
					['Move to the toolbar', 'Alt+F10'],
					['Image tools, with an image selected (Escape goes back)', 'Alt+F10'],
					['Leave text for the column handle, and back again', 'Escape'],
					['Open a handle menu', 'Enter, Space or Down arrow'],
					['Move a row', 'Alt+Up / Alt+Down on its handle'],
					['Move a column', 'Alt+Left / Alt+Right on its handle'],
					['Resize a column', 'Alt+Shift+Left / Right on its handle'],
					['Delete a row or column', 'Delete on its handle'],
				];
				if (ed.commands.has('indent')) rows.push(['Nest a list item under the one before, or take it out a level', 'Tab / Shift+Tab']);
				if (ed.commands.has('find')) rows.push(['Next or previous match, in the find bar', 'Enter / Shift+Enter'], ['Replace all, in the Replace with field', describeShortcut('Mod+Enter').text]);
				for (const cmd of ed.commands.values()) {
					const keys = commandKeys(ed, cmd);
					if (keys) rows.push([cmd.label, keys]);
				}
				const table = h(
					'table',
					{ className: 'bf-keys' },
					h('caption', { className: 'bf-sr-only' }, 'Keyboard shortcuts'),
					h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Action'), h('th', { scope: 'col' }, 'Keys'))),
					h('tbody', {}, ...rows.map(([a, k]) => h('tr', {}, h('td', {}, a), h('td', {}, h('kbd', {}, k))))),
				);
				const body: HTMLElement[] = [h('div', { className: 'bf-keys-wrap', tabindex: '0', role: 'region', 'aria-label': 'Shortcut list' }, table)];
				if (ed.commands.has('dictate')) {
					body.push(
						h('h3', { className: 'bf-keys-title' }, 'Spoken commands while dictating'),
						h(
							'table',
							{ className: 'bf-keys' },
							h('caption', { className: 'bf-sr-only' }, 'Spoken commands while dictating'),
							h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Say'), h('th', { scope: 'col' }, 'Does'))),
							h('tbody', {}, ...DICTATION_COMMANDS.map((c) => h('tr', {}, h('td', {}, `“${c.say}”`), h('td', {}, c.does)))),
						),
						h('p', { className: 'bf-hint' }, 'Stop dictating with the Dictate button or Escape. Punctuation depends on the browser: Edge adds it, Chrome and Safari mostly don’t.'),
					);
				}
				void openDialog(ed.root, { title: 'Keyboard help', body, submitLabel: null, wide: true });
			},
		});
		// Last, in its own group (the assistant places itself before Help)
		editor.addToolbarItem({ type: 'separator', id: 'sep-help' });
		editor.addToolbarItem({
			type: 'menu',
			id: 'help',
			label: 'Help',
			icon: 'help',
			items: (ed) => [
				{ label: 'Keyboard help', icon: 'help', shortcut: commandKeys(ed, ed.commands.get('help')!) ?? undefined, run: () => ed.exec('help') },
				...(ed.commands.has('check') ? [{ label: 'Check page…', icon: 'audit', shortcut: commandKeys(ed, ed.commands.get('check')!) ?? undefined, run: () => ed.exec('check') }] : []),
			],
		});
	},
};
