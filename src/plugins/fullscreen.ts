/**
 * Full screen (the `fullscreen` option): a toolbar button that makes the
 * editor fill the browser window, with the toolbar at the top and the page
 * scrolling below it. The page behind is made inert while it is on, so
 * focus and screen readers stay in the editor, and it doesn't scroll.
 * Pressed again (or Mod+; then F), it goes back.
 */
import type { Editor } from '../editor';
import type { Plugin } from '../types';

export const fullscreenPlugin: Plugin = {
	id: 'fullscreen',
	install(editor) {
		let on = false;
		let undo: (() => void) | null = null;

		const set = (ed: Editor, want: boolean) => {
			if (want === on) return;
			on = want;
			ed.root.classList.toggle('bf-fullscreen', on);
			if (on) {
				// Everything outside the editor, up to the body, is inert
				const inerted: Element[] = [];
				for (let el: Element = ed.root; el.parentElement && el !== document.body; el = el.parentElement) {
					for (const sib of Array.from(el.parentElement.children)) {
						if (sib === el || sib.hasAttribute('inert') || sib.matches('script, style, link, .bf-toasts')) continue;
						sib.setAttribute('inert', '');
						inerted.push(sib);
					}
				}
				const html = document.documentElement;
				const overflow = html.style.overflow;
				html.style.overflow = 'hidden';
				// A fixed-height canvas fills the window instead
				const frame = ed.canvas.iframe;
				const height = frame.style.height;
				if (ed.options.height !== 'auto') frame.style.height = '100%';
				undo = () => {
					for (const s of inerted) s.removeAttribute('inert');
					html.style.overflow = overflow;
					if (ed.options.height !== 'auto') frame.style.height = height;
				};
			} else {
				undo?.();
				undo = null;
			}
			ed.canvas.fitHeight();
			ed.syncScrollMargin();
			ed.toolbar.update();
			ed.announce(on ? 'Full screen' : 'Full screen off');
		};

		editor.registerCommand({
			id: 'fullscreen',
			label: 'Full screen',
			icon: 'fullscreen',
			chord: 'f',
			isActive: () => on,
			run: (ed) => set(ed, !on),
		});
		editor.addToolbarItem({ type: 'button', id: 'fullscreen', command: 'fullscreen', toggle: true, narrow: 'keep' });
		return () => set(editor, false);
	},
};
