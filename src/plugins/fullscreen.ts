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
				// An ancestor that makes a stacking context or holds fixed elements
				// (containment, a transform or filter, a view-transition-name,
				// isolation, opacity, a blend, mask or clip) would keep the editor
				// under the page's own sticky header: switch those off until full
				// screen ends. The page is inert meanwhile.
				const lifted: Array<{ el: HTMLElement; style: string | null }> = [];
				for (let el = ed.root.parentElement; el && el !== document.documentElement; el = el.parentElement) {
					const cs = getComputedStyle(el);
					const traps =
						(cs.containerType && cs.containerType !== 'normal') ||
						(cs.contain && cs.contain !== 'none') ||
						cs.transform !== 'none' ||
						cs.filter !== 'none' ||
						(cs.perspective && cs.perspective !== 'none') ||
						/transform|filter|perspective|contents|opacity/.test(cs.willChange || '') ||
						(cs.viewTransitionName && cs.viewTransitionName !== 'none') ||
						cs.isolation === 'isolate' ||
						cs.opacity !== '1' ||
						(cs.mixBlendMode && cs.mixBlendMode !== 'normal') ||
						(cs.maskImage && cs.maskImage !== 'none') ||
						(cs.clipPath && cs.clipPath !== 'none') ||
						(cs.backdropFilter && cs.backdropFilter !== 'none');
					const stacks = cs.zIndex !== 'auto';
					if (!traps && !stacks) continue;
					lifted.push({ el, style: el.getAttribute('style') });
					if (traps) {
						el.style.setProperty('container-type', 'normal', 'important');
						el.style.setProperty('contain', 'none', 'important');
						el.style.setProperty('transform', 'none', 'important');
						el.style.setProperty('filter', 'none', 'important');
						el.style.setProperty('perspective', 'none', 'important');
						el.style.setProperty('will-change', 'auto', 'important');
						el.style.setProperty('view-transition-name', 'none', 'important');
						el.style.setProperty('isolation', 'auto', 'important');
						el.style.setProperty('opacity', '1', 'important');
						el.style.setProperty('mix-blend-mode', 'normal', 'important');
						el.style.setProperty('mask', 'none', 'important');
						el.style.setProperty('clip-path', 'none', 'important');
						el.style.setProperty('backdrop-filter', 'none', 'important');
					}
					if (stacks) el.style.setProperty('z-index', '2147482000', 'important');
				}
				const html = document.documentElement;
				const overflow = html.style.overflow;
				html.style.overflow = 'hidden';
				// A fixed-height canvas fills the window instead
				const frame = ed.canvas.iframe;
				const height = frame.style.height;
				if (ed.options.height !== 'auto') frame.style.height = '100%';
				undo = () => {
					for (const { el, style } of lifted) {
						if (style === null) el.removeAttribute('style');
						else el.setAttribute('style', style);
					}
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
		// In the view group after Preview, before Help
		const at = editor.toolbar.firstOf(['sep-help', 'help']);
		editor.addToolbarItem({ type: 'button', id: 'fullscreen', command: 'fullscreen', toggle: true, narrow: 'keep' }, at ? { before: at } : undefined);
		return () => set(editor, false);
	},
};
