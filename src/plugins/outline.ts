/**
 * The outline: a toolbar button (also Mod+; then O) that opens a side panel
 * listing the page's headings in reading order, indented by level. Choosing
 * one moves the caret to it and scrolls it into view. The list follows the
 * page as it changes; a level that skips (an h4 straight after an h2) is
 * marked, though the indentation stays honest. Escape closes the panel and
 * returns to the text.
 */
import type { Editor } from '../editor';
import { docOutline, type OutlineItem } from '../model/stats';
import type { Plugin } from '../types';
import { h } from '../ui/dom';

const ID = 'outline';

/** Put the caret at the start of an outline item's heading and scroll it into view. */
export function goToHeading(ed: Editor, item: OutlineItem): boolean {
	const content = ed.canvas.content(item.colId);
	const el = content?.querySelectorAll('h1,h2,h3,h4,h5,h6')[item.index];
	if (!content || !el) return ed.canvas.focusCol(item.colId, true);
	ed.canvas.focusElement(item.colId, el);
	// A caret in the heading, not its text selected
	ed.canvas.doc.getSelection()?.collapseToStart();
	ed.canvas.saveSelection();
	return true;
}

export const outlinePlugin: Plugin = {
	id: ID,
	install(editor) {
		let list: HTMLElement | null = null;
		let timer = 0;

		const rebuild = () => {
			if (!list || editor.openPanel !== ID) return;
			const items = docOutline(editor.doc);
			// Keep the place in the list if focus is in it
			const had = list.contains(document.activeElement);
			const at = had ? Array.from(list.querySelectorAll('button')).indexOf(document.activeElement as HTMLButtonElement) : -1;
			list.replaceChildren();
			if (!items.length) {
				list.append(h('p', { className: 'bf-hint bf-outline-empty' }, 'No headings yet. Use Text style to add one.'));
				return;
			}
			const ol = h('ol', { className: 'bf-outline-list' });
			items.forEach((item, i) => {
				const btn = h(
					'button',
					{ type: 'button', className: 'bf-outline-item', tabindex: i === Math.max(at, 0) ? '0' : '-1', 'data-level': String(item.level) },
					h('span', { className: 'bf-outline-level', 'aria-hidden': 'true' }, `H${item.level}`),
					h('span', { className: 'bf-sr-only' }, `Heading level ${item.level}: `),
					h('span', { className: 'bf-outline-text' }, item.text || 'Empty heading'),
				);
				if (!item.text) btn.classList.add('bf-outline-blank');
				if (item.skipped) {
					btn.classList.add('bf-outline-skipped');
					btn.append(h('span', { className: 'bf-sr-only' }, ', skips a level'));
					btn.title = 'This level skips one';
				}
				btn.style.setProperty('--bf-level', String(item.level - 1));
				btn.addEventListener('click', () => {
					goToHeading(editor, item);
					editor.announce(`${item.text || 'Empty heading'}, heading level ${item.level}`);
				});
				ol.append(h('li', {}, btn));
			});
			list.append(ol);
			if (at >= 0) ol.querySelectorAll('button')[Math.min(at, items.length - 1)]?.focus();
		};
		const later = () => {
			clearTimeout(timer);
			timer = window.setTimeout(rebuild, 150);
		};

		editor.addPanel({
			id: ID,
			title: 'Outline',
			render(container) {
				const nav = h('nav', { className: 'bf-outline', 'aria-label': 'Page outline' });
				list = nav;
				container.append(nav);
				nav.addEventListener('keydown', (e) => {
					if (e.key === 'Escape') {
						// Back to the text, not to the toolbar button
						e.preventDefault();
						e.stopPropagation();
						editor.closePanel();
						if (!editor.canvas.restoreSelection()) editor.canvas.focusCol(editor.activeCol ?? editor.doc.rows.flatMap((r) => r.cols).find((c) => c.kind === 'rich')?.id ?? '', true);
						return;
					}
					const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
					if (!keys.includes(e.key)) return;
					const btns = Array.from(nav.querySelectorAll<HTMLButtonElement>('button'));
					const i = btns.indexOf(document.activeElement as HTMLButtonElement);
					if (i < 0) return;
					e.preventDefault();
					const to = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : Math.max(0, Math.min(btns.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
					for (const b of btns) b.tabIndex = -1;
					btns[to].tabIndex = 0;
					btns[to].focus();
				});
			},
			onOpen: () => rebuild(),
		});

		editor.registerCommand({
			id: ID,
			label: 'Outline',
			icon: 'outline',
			chord: 'o',
			isActive: (ed) => ed.openPanel === ID,
			run: (ed) => ed.togglePanel(ID),
		});
		// After Find, before HTML source and the speech tools
		const at = editor.toolbar.firstOf(['source', 'dictate', 'readAloud', 'sep-view']);
		editor.addToolbarItem({ type: 'button', id: ID, command: ID, toggle: true }, at ? { before: at } : undefined);
		const off = editor.on('change', later);
		return () => {
			clearTimeout(timer);
			off();
		};
	},
};
