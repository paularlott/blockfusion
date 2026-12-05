/**
 * The canvas: a same-origin iframe that loads the host's stylesheets and
 * shows the document as real framework markup. Each column's content is a
 * contenteditable region; rows and columns get focusable handles; raw code
 * shows as a placeholder with an optional sandboxed preview.
 */
import { cachedBlock } from '../edit/serialise';
import type { Converter } from '../converters/types';
import { escapeAttr } from '../converters/html';
import type { Editor } from '../editor';
import { spanKeyFor } from '../model/doc';
import { nextHeight, spacerOf, type Spacer } from '../commands/spacer';
import type { Col, Doc, Row } from '../model/types';
import type { ColorMode, SiteTheme } from '../types';
import { CaretNav, NO_TEXT, TYPING_LINE, edgeCaret, ensureCaretBlock, significant, typingLine } from '../edit/nav';
import { colRoot, comparePos, domFromPos, elementAt, readSel, resolveSel, writeSel, type Sel } from '../edit/position';
import { CANVAS_CSS } from './canvas-css';
import { hIn } from './dom';
import { icon } from './icons';

/**
 * The id of the empty page's typing area. It behaves as a column (typing,
 * paste, formatting, the slash menu) and becomes a real row and column as
 * soon as it has content (Editor.startFromPending).
 */
export const PENDING_COL = 'bf-pending';

export interface CanvasConfig {
	stylesheets: string[];
	bodyClass: string;
	canvasCss: string;
	lang: string;
	dir: string;
	title: string;
}

function absolute(url: string): string {
	try {
		return new URL(url, document.baseURI).href;
	} catch {
		return url;
	}
}

export class Canvas {
	readonly iframe: HTMLIFrameElement;
	win!: Window;
	doc!: Document;
	root!: HTMLElement;
	ready: Promise<void>;
	/**
	 * The stored selection: the last selection inside a column, restored
	 * before text commands. Written by selectionchange (read only: nothing
	 * else happens there), by transactions and by the caret placing methods
	 * below. Positions are live-DOM positions (src/edit/position.ts).
	 */
	sel: Sel | null = null;
	/** Caret placement after navigation keys and pointer presses (src/edit/nav.ts). */
	readonly nav: CaretNav;
	private resizeObs?: ResizeObserver;
	private resizeFrame = 0;
	/** The page width layoutControls last placed the controls for. */
	private controlsWidth = -1;
	/** Content elements by column id (checked on use, so a re-render can't leave a stale one). */
	private contentById = new Map<string, HTMLElement>();
	private emptyObs?: MutationObserver;
	private siteTheme: SiteTheme | null = null;
	private colorMode: ColorMode = 'light';
	private skin = 'default';
	private gridStyle!: HTMLStyleElement;

	constructor(
		private editor: Editor,
		host: HTMLElement,
		private config: CanvasConfig,
	) {
		this.iframe = document.createElement('iframe');
		this.iframe.className = 'bf-canvas';
		// The canvas shows the site, not the editor theme: its colour scheme is
		// set here, so a dark editor doesn't turn prefers-color-scheme sites dark.
		this.iframe.style.colorScheme = 'light';
		this.iframe.title = config.title;
		this.iframe.srcdoc = this.srcdoc();
		this.nav = new CaretNav(this);
		host.appendChild(this.iframe);
		this.ready = new Promise((resolve) => {
			this.iframe.addEventListener('load', () => {
				this.init();
				resolve();
			}, { once: true });
		});
	}

	private srcdoc(): string {
		const c = this.config;
		const links = c.stylesheets.map((href) => `<link rel="stylesheet" href="${escapeAttr(absolute(href))}">`).join('');
		return (
			`<!doctype html><html lang="${escapeAttr(c.lang)}" dir="${escapeAttr(c.dir)}"><head><meta charset="utf-8">` +
			`<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeAttr(c.title)}</title>` +
			`<base href="${escapeAttr(document.baseURI)}">${links}<style id="bf-grid-css"></style>` +
			`<style id="bf-canvas-css">${CANVAS_CSS}</style><style id="bf-host-css">${c.canvasCss}</style></head>` +
			`<body class="${escapeAttr(c.bodyClass)}"><div class="bf-root" data-bf-root></div></body></html>`
		);
	}

	private init(): void {
		this.win = this.iframe.contentWindow!;
		this.doc = this.iframe.contentDocument!;
		this.root = this.doc.querySelector('[data-bf-root]') as HTMLElement;
		this.gridStyle = this.doc.getElementById('bf-grid-css') as HTMLStyleElement;
		// The one execCommand left (test/source-layout.test.ts): it changes no content, only what the
		// browser's own Enter makes where it still makes one (the empty page's typing area, Enter
		// while an input method composes, an Android keyboard's Enter before the editor makes it
		// again): a <p>, not a <div>
		try {
			this.doc.execCommand('defaultParagraphSeparator', false, 'p');
		} catch {
			/* not supported */
		}
		const ed = this.editor;
		const d = this.doc;
		d.addEventListener('input', (e) => ed.onCanvasInput(e as InputEvent));
		d.addEventListener('beforeinput', (e) => ed.onCanvasBeforeInput(e as InputEvent));
		d.addEventListener('keydown', (e) => ed.onCanvasKeyDown(e));
		d.addEventListener('selectionchange', () => this.onSelectionChange());
		d.addEventListener('focusin', (e) => {
			// Firefox applies the paragraph separator only once an editing host has focus
			if ((e.target as Element).hasAttribute?.('data-bf-content')) {
				try {
					d.execCommand('defaultParagraphSeparator', false, 'p');
				} catch {
					/* not supported */
				}
			}
			ed.onCanvasFocus(e.target as HTMLElement);
		});
		d.addEventListener('click', (e) => ed.onCanvasClick(e));
		d.addEventListener('paste', (e) => ed.onCanvasPaste(e));
		// On the window, so a plugin's own copy (styled table cells) on the document goes first
		this.win.addEventListener('copy', (e) => ed.onCanvasCopy(e));
		this.win.addEventListener('cut', (e) => ed.onCanvasCopy(e));
		d.addEventListener('dragover', (e) => ed.onCanvasDragOver(e));
		d.addEventListener('dragleave', (e) => {
			(e.target as HTMLElement).closest?.('.bf-drop-target')?.classList.remove('bf-drop-target');
			// Leaving the canvas altogether (relatedTarget is outside it)
			if (!e.relatedTarget) this.hideDropLine();
		});
		d.addEventListener('drop', (e) => ed.onCanvasDrop(e));
		d.addEventListener('dragstart', () => ed.onCanvasDragStart());
		d.addEventListener('dragend', () => ed.onCanvasDragEnd());
		d.addEventListener('pointerdown', (e) => ed.onCanvasPointerDown(e));
		// A caret an arrow key or the pointer leaves between blocks goes into one when the
		// key is released or the press ends (src/edit/nav.ts), never on selectionchange
		// (never while an input method composes: it owns the text and the caret until it ends)
		d.addEventListener('keydown', (e) => !ed.composing && this.nav.keyDown(e), true);
		d.addEventListener('keyup', (e) => !ed.composing && this.nav.keyUp(e));
		d.addEventListener('pointerup', () => !ed.composing && this.nav.pointerUp());
		d.addEventListener('compositionstart', (e) => ed.onCanvasCompositionStart(e));
		d.addEventListener('compositionend', (e) => ed.onCanvasCompositionEnd(e));
		ed.drag.attach(d);
		this.applyTheme();
		this.applySkin();
		// Keep each column's "empty" mark current as its content changes, however it changes
		if (typeof MutationObserver !== 'undefined') {
			this.emptyObs = new MutationObserver((list) => {
				const seen = new Set<HTMLElement>();
				for (const m of list) {
					const node = m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
					const content = node?.closest?.('[data-bf-content]') as HTMLElement | null;
					if (content && !seen.has(content)) {
						seen.add(content);
						markEmpty(content);
						this.balanceEmpty(content);
					}
				}
			});
			this.emptyObs.observe(this.root, { childList: true, characterData: true, subtree: true });
		}
		// Auto height: the iframe grows to fit, so the canvas never scrolls itself. A
		// scrollbar showing for a moment before it grows would change the width, and
		// the content's size with it (a resize loop, and a jump)
		if (this.editor.options.height === 'auto') this.doc.documentElement.style.overflowY = 'hidden';
		if (typeof ResizeObserver !== 'undefined') {
			// Typing fits the height at once, on input, outside any ResizeObserver,
			// so a growing page gets no extra repaint. The observer catches every
			// other change (images loading, a narrower window) in the next frame:
			// changing the iframe inside its callback can resize what it observes
			// again in the same frame (a host page's scrollbar appearing narrows the
			// editor), a loop that WebKit reports as an error.
			this.doc.addEventListener('input', () => this.fitHeight(), true);
			this.resizeObs = new ResizeObserver(() => {
				if (this.resizeFrame) return;
				this.resizeFrame = requestAnimationFrame(() => {
					this.resizeFrame = 0;
					this.fitHeight();
					// The controls depend on the page's width only: a page that just grew
					// taller (a line typed, Enter) keeps them where they are
					if (this.root.clientWidth !== this.controlsWidth) this.layoutControls();
				});
			});
			this.resizeObs.observe(this.root);
			// The page's width (the window resized): controls are placed again. Not
			// when only the height changed (fitHeight growing the iframe as text is typed)
			this.win.addEventListener('resize', () => this.root.clientWidth !== this.controlsWidth && this.layoutControls(), { passive: true });
		}
	}

	/** Grow the iframe to fit its content when the editor height is 'auto'. */
	fitHeight(): void {
		if (!this.doc || this.editor.options.height !== 'auto') return;
		const h = Math.ceil(this.root.getBoundingClientRect().bottom + (this.win.scrollY || 0)) + 24;
		const min = 0;
		const want = `${Math.max(min, h)}px`;
		if (this.iframe.style.height !== want) this.iframe.style.height = want;
	}

	setGridStylesheet(css: string): void {
		if (this.gridStyle) this.gridStyle.textContent = css;
	}

	setStylesheets(list: string[]): void {
		this.config.stylesheets = list;
		if (!this.doc) return;
		for (const l of Array.from(this.doc.head.querySelectorAll('link[data-bf-host], link[rel="stylesheet"]'))) l.remove();
		const anchor = this.gridStyle;
		for (const href of list) {
			const link = this.doc.createElement('link');
			link.rel = 'stylesheet';
			link.href = absolute(href);
			link.addEventListener('load', () => {
				this.balanceEmpty();
				this.fitHeight();
				this.layoutControls();
				this.editor.refreshSiteTheme();
			});
			this.doc.head.insertBefore(link, anchor);
		}
	}

	/**
	 * A document showing `html` as the canvas shows the site: the canvas's
	 * stylesheets, grid CSS, host CSS, body class and colour mode, without the
	 * editor's own canvas styles. For block previews (shown in a sandbox with
	 * no scripts). `key` changes whenever the look would.
	 */
	previewDoc(html: string): { srcdoc: string; key: string; colorScheme: string } {
		const c = this.config;
		let head = '';
		let htmlAttrs = ` lang="${escapeAttr(c.lang)}" dir="${escapeAttr(c.dir)}"`;
		let bodyAttrs = ` class="${escapeAttr(c.bodyClass)}"`;
		if (this.doc?.head) {
			// As the canvas has them now (stylesheets, the grid's, the site theme's)
			for (const el of Array.from(this.doc.head.children)) {
				if (el.id === 'bf-canvas-css') continue;
				if (el.localName === 'style' || (el.localName === 'link' && /\bstylesheet\b/i.test(el.getAttribute('rel') ?? ''))) head += el.outerHTML;
			}
			const attrs = (el: Element, skip: string[]) =>
				Array.from(el.attributes)
					.filter((a) => !skip.includes(a.name))
					.map((a) => ` ${a.name}="${escapeAttr(a.value)}"`)
					.join('');
			htmlAttrs = attrs(this.doc.documentElement, ['style']);
			bodyAttrs = attrs(this.doc.body, ['style', 'contenteditable']);
		} else {
			head =
				c.stylesheets.map((href) => `<link rel="stylesheet" href="${escapeAttr(absolute(href))}">`).join('') +
				`<style>${c.canvasCss}</style>`;
		}
		const key = `${this.colorMode}|${htmlAttrs}|${bodyAttrs}|${head}`;
		const srcdoc =
			`<!doctype html><html${htmlAttrs}><head><meta charset="utf-8">` +
			`<base href="${escapeAttr(document.baseURI)}">${head}` +
			`<style>html,body{overflow:hidden!important}</style></head>` +
			`<body${bodyAttrs}>${html}</body></html>`;
		return { srcdoc, key, colorScheme: this.colorMode };
	}

	setBodyClass(cls: string): void {
		this.config.bodyClass = cls;
		if (this.doc) this.doc.body.className = cls;
		this.applyTheme();
		this.balanceEmpty();
	}

	/**
	 * The editor's skin, as a bf-skin-<name> class on the canvas root, for the
	 * handles and outlines (only the high contrast skin restyles them).
	 */
	setSkin(skin: string): void {
		this.skin = skin;
		this.applySkin();
	}

	private applySkin(): void {
		if (!this.root) return;
		for (const c of Array.from(this.root.classList)) if (c.startsWith('bf-skin-')) this.root.classList.remove(c);
		if (this.skin !== 'default') this.root.classList.add(`bf-skin-${this.skin}`);
	}

	/* ------------------------------------------------------- colour mode */

	/** Show the site in a colour mode, using the site's own switch. */
	setColorMode(theme: SiteTheme | null, mode: ColorMode): void {
		if (this.doc && this.siteTheme && this.siteTheme !== theme) this.clearTheme(this.siteTheme);
		this.siteTheme = theme;
		this.colorMode = mode;
		this.applyTheme();
	}

	private themeTarget(on?: 'html' | 'body'): HTMLElement {
		return on === 'body' ? this.doc.body : this.doc.documentElement;
	}

	private applyTheme(): void {
		const mode = this.colorMode;
		// Drives prefers-color-scheme and light-dark() inside the canvas
		this.iframe.style.colorScheme = mode;
		// The editor's own placeholders and buttons follow the preview
		this.doc?.documentElement.classList.toggle('bf-canvas-dark', mode === 'dark');
		const t = this.siteTheme;
		if (!this.doc || !t || t === 'media') return;
		if (typeof t === 'function') t(this.doc, mode);
		else if ('attribute' in t) {
			const el = this.themeTarget(t.on);
			const v = mode === 'dark' ? (t.dark ?? 'dark') : t.light;
			if (v === undefined) el.removeAttribute(t.attribute);
			else el.setAttribute(t.attribute, v);
		} else {
			const el = this.themeTarget(t.on);
			el.classList.toggle(t.className, mode === 'dark');
			if (t.lightClassName) el.classList.toggle(t.lightClassName, mode === 'light');
		}
	}

	private clearTheme(t: SiteTheme): void {
		if (typeof t === 'function') t(this.doc, 'light');
		else if (t !== 'media' && 'attribute' in t) this.themeTarget(t.on).removeAttribute(t.attribute);
		else if (t !== 'media') {
			this.themeTarget(t.on).classList.remove(t.className);
			if (t.lightClassName) this.themeTarget(t.on).classList.remove(t.lightClassName);
		}
	}

	/**
	 * Whether the canvas stylesheets have a dark theme that follows the
	 * colour scheme: prefers-color-scheme rules that change colours (not
	 * just show or hide things, as Foundation's show-for-dark-mode does), or
	 * colours written with light-dark(). Sheets from another origin can't be
	 * read and are skipped.
	 */
	usesColorSchemeMedia(): boolean {
		if (!this.doc) return false;
		const COLOURISH = /^(--|color$|color-scheme$|background|border(-\w+)*-color$|border$|outline-color$|fill$|stroke$|box-shadow$|text-decoration-color$|caret-color$|accent-color$)/;
		const changesColour = (rules: CSSRuleList): boolean => {
			for (const r of Array.from(rules)) {
				const style = (r as CSSStyleRule).style;
				if (style) for (let i = 0; i < style.length; i++) if (COLOURISH.test(style[i])) return true;
				const inner = (r as CSSGroupingRule).cssRules;
				if (inner && changesColour(inner)) return true;
			}
			return false;
		};
		const scan = (rules: CSSRuleList): boolean => {
			for (const r of Array.from(rules)) {
				const media = (r as CSSMediaRule).media;
				const inner = (r as CSSGroupingRule).cssRules;
				if (media && /prefers-color-scheme/.test(media.mediaText) && inner && changesColour(inner)) return true;
				if ((r as CSSStyleRule).style && /light-dark\(/.test((r as CSSStyleRule).style.cssText)) return true;
				if (inner && scan(inner)) return true;
			}
			return false;
		};
		for (const sheet of Array.from(this.doc.styleSheets)) {
			if ((sheet.ownerNode as Element | null)?.id === 'bf-canvas-css') continue;
			try {
				if (scan(sheet.cssRules)) return true;
			} catch {
				/* cross-origin */
			}
		}
		return false;
	}

	/* --------------------------------------------------------- rendering */

	render(model: Doc, conv: Converter): void {
		if (!this.doc) return;
		this.root.textContent = '';
		const n = model.rows.length;
		// An empty page has no row handles, so no gutter for them
		this.root.classList.toggle('bf-root-empty', !n);
		// An empty page is a place to type straight away
		if (!n) this.root.appendChild(this.renderPending());
		model.rows.forEach((row, i) => this.root.appendChild(this.renderRow(row, i, n, conv)));
		// An empty page offers what to add; once there are rows, the "+" on
		// each row's edges adds the next one
		if (!n) this.root.appendChild(this.renderAddBar(false));
		this.sel = null;
		this.balanceEmpty();
		requestAnimationFrame(() => {
			this.fitHeight();
			this.layoutControls();
		});
	}

	/**
	 * Space an empty column's typing line evenly in its row: the larger of its
	 * block's top and bottom margins, above and below (as --bf-empty-gap). Most
	 * frameworks give a paragraph no top margin, so an empty column's box sat
	 * against the top of its row with the margin only below. The editor's view
	 * only: the column's content and the page are unchanged. With no argument,
	 * every column (after a render, or when the stylesheets change).
	 */
	balanceEmpty(content?: HTMLElement): void {
		if (!this.doc || !this.win) return;
		const list = content ? [content] : Array.from(this.root.querySelectorAll<HTMLElement>('[data-bf-col] > [data-bf-content], [data-bf-col] > .bf-spacer-content'));
		for (const el of list) {
			// After a render or a stylesheet load: whether it is empty can depend on the layout (hasSizedBox)
			if (!content) markEmpty(el);
			const first = el.firstElementChild;
			const last = el.lastElementChild;
			if (!el.classList.contains('bf-is-empty') || el.getAttribute('data-bf-content') === PENDING_COL || !first || !last || !el.isConnected) {
				el.style.removeProperty('--bf-empty-gap');
				continue;
			}
			let gap = Math.max(parseFloat(this.win.getComputedStyle(first).marginTop) || 0, parseFloat(this.win.getComputedStyle(last).marginBottom) || 0);
			// Empty wrappers with no margins of their own (an imported page's nested
			// rows and columns): a paragraph's spacing in this column, so the prompt
			// still has room around it
			if (!gap) gap = this.paragraphGap(el);
			if (gap > 0) el.style.setProperty('--bf-empty-gap', `${gap}px`);
			else el.style.removeProperty('--bf-empty-gap');
		}
	}

	/**
	 * The larger of a paragraph's top and bottom margins in a column, measured
	 * with a hidden paragraph put next to its content for a moment (outside the
	 * content, so nothing of it is edited or saved).
	 */
	private paragraphGap(content: HTMLElement): number {
		const col = content.parentElement;
		if (!col || !this.win) return 0;
		const p = hIn(this.doc!, 'p', { 'aria-hidden': 'true' });
		p.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
		col.appendChild(p);
		const cs = this.win.getComputedStyle(p);
		const gap = Math.max(parseFloat(cs.marginTop) || 0, parseFloat(cs.marginBottom) || 0);
		p.remove();
		return gap;
	}

	/**
	 * The empty page's typing area: a plain line with a prompt, not a row, so
	 * the page can start with any layout from the add buttons. It is not in
	 * the document until something is typed, pasted or dropped into it; then
	 * it becomes a full-width row. Focusing or clicking it adds nothing.
	 */
	private renderPending(): HTMLElement {
		const d = this.doc;
		const prompt = 'Start typing, or choose what to add';
		// No grid classes: it must not look like a one-column row
		const row = hIn(d, 'div', { className: 'bf-pending-row' });
		const col = hIn(d, 'div', { 'data-bf-col': PENDING_COL });
		const content = hIn(d, 'div', {
			className: 'bf-col-content',
			contenteditable: 'true',
			role: 'textbox',
			'aria-multiline': 'true',
			'aria-label': 'Page text',
			'aria-placeholder': prompt,
			'data-placeholder': prompt,
			'data-bf-content': PENDING_COL,
		});
		content.innerHTML = '<p><br></p>';
		markEmpty(content);
		col.append(content);
		row.append(col);
		return row;
	}

	private handle(kind: 'row' | 'col', label: string, rowId: string, colId?: string): HTMLElement {
		const b = hIn(this.doc, 'button', {
			type: 'button',
			className: `bf-handle bf-${kind}-handle bf-ui-control`,
			contenteditable: 'false',
			'aria-haspopup': 'menu',
			'aria-expanded': 'false',
			'aria-label': label,
			'aria-keyshortcuts': kind === 'row' ? 'Alt+ArrowUp Alt+ArrowDown Delete' : 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Delete',
			'data-bf-handle': kind,
			'data-bf-for-row': rowId,
			'data-bf-for-col': colId,
		});
		b.innerHTML = icon('handle');
		b.addEventListener('click', (e) => {
			e.preventDefault();
			this.editor.openHandleMenu(kind, rowId, colId, b);
		});
		b.addEventListener('keydown', (e) => this.editor.onHandleKey(e, kind, rowId, colId));
		return b;
	}

	/**
	 * A "+" in the middle of a row's top or bottom edge, to add a row or block
	 * above or below it. They show for a hovered or active row; keyboard
	 * users have Insert row above/below in the row menu, so they are out of
	 * the tab order.
	 */
	private gapButtons(rowId: string, i: number): HTMLElement[] {
		return (['before', 'after'] as const).map((side) => {
			const b = hIn(this.doc, 'button', {
				type: 'button',
				className: `bf-gap-add bf-gap-${side === 'before' ? 'top' : 'bottom'} bf-ui-control`,
				contenteditable: 'false',
				tabindex: '-1',
				'aria-haspopup': 'menu',
				'aria-expanded': 'false',
				'aria-label': `Add ${side === 'before' ? 'above' : 'below'} row ${i + 1}`,
				'data-bf-gap': rowId,
				'data-bf-side': side,
			});
			b.innerHTML = icon('plus');
			b.addEventListener('click', (e) => {
				e.preventDefault();
				this.editor.openInsertMenu(rowId, b, side);
			});
			return b;
		});
	}

	private renderRow(row: Row, i: number, n: number, conv: Converter): HTMLElement {
		const d = this.doc;
		const label = `Row ${i + 1} of ${n}`;
		if (row.kind === 'raw') {
			const el = hIn(d, 'div', { 'data-bf-row': row.id, className: 'bf-raw-row' });
			el.append(this.handle('row', `${label}, HTML code: actions`, row.id), ...this.gapButtons(row.id, i));
			el.append(this.rawBox(row.raw ?? '', `${label}: HTML/JavaScript`, row.id));
			return el;
		}
		const tag = row.attrs?.tag || 'div';
		const el = hIn(d, tag, { 'data-bf-row': row.id, className: conv.rowClass(row) });
		this.applyAttrs(el, row.attrs);
		// Stacked last first: the breakpoint below which it applies (float grids show it with canvasCss)
		const below = row.reverse ? conv.reverseAt?.(row) : null;
		if (below) el.setAttribute('data-bf-reverse', below);
		el.append(this.handle('row', `${label}: actions`, row.id), ...this.gapButtons(row.id, i));
		const m = row.cols.length;
		row.cols.forEach((col, j) => el.append(this.renderCol(row, col, i, j, m, conv)));
		return el;
	}

	private renderCol(row: Row, col: Col, i: number, j: number, m: number, conv: Converter): HTMLElement {
		const d = this.doc;
		const tag = col.attrs?.tag || 'div';
		const el = hIn(d, tag, { 'data-bf-col': col.id, className: conv.colClass(col) });
		this.applyAttrs(el, col.attrs);
		const name = `Row ${i + 1}, column ${j + 1} of ${m}`;
		el.append(this.handle('col', `${name}: actions`, row.id, col.id));
		// A grip on the boundary with the next column, for resizing by mouse or touch
		// (keyboard: Make wider/narrower, Alt+Shift+arrows on the handle)
		if (j < m - 1) el.append(hIn(d, 'div', { className: 'bf-col-grip bf-ui-control', 'aria-hidden': 'true', contenteditable: 'false' }));
		const spacer = row.kind === 'grid' && m === 1 && col.kind === 'rich' ? spacerOf(col.html) : null;
		if (col.kind === 'raw') {
			el.append(this.rawBox(col.html, `${name}: HTML/JavaScript`, row.id, col.id));
		} else if (spacer) {
			el.append(...this.spacerBox(row.id, col, spacer, `Row ${i + 1}`, conv));
		} else {
			const content = hIn(d, 'div', {
				className: 'bf-col-content',
				contenteditable: 'true',
				role: 'textbox',
				'aria-multiline': 'true',
				'aria-label': name,
				'data-placeholder': 'Type here…',
				'data-bf-content': col.id,
			});
			content.innerHTML = conv.mapHtml(col.html, 'out') || '<p><br></p>';
			markEmpty(content);
			el.append(content);
		}
		return el;
	}

	/**
	 * A spacer row's column: the spacer at its height (not editable as text,
	 * so a stray click can't type into it), and its height between a minus and
	 * a plus button. The buttons sit beside the content, so they are never
	 * saved with it.
	 */
	private spacerBox(rowId: string, col: Col, sp: Spacer, row: string, conv: Converter): HTMLElement[] {
		const d = this.doc;
		const content = hIn(d, 'div', {
			className: 'bf-col-content bf-is-spacer bf-spacer-content',
			role: 'group',
			'aria-label': `${row}: spacer, ${sp.height} pixels high`,
		});
		content.innerHTML = conv.mapHtml(col.html, 'out');
		const bar = hIn(d, 'div', { className: 'bf-spacer-bar bf-ui-control', contenteditable: 'false' });
		const step = (dir: 1 | -1) => {
			const b = <HTMLButtonElement>hIn(d, 'button', {
				type: 'button',
				className: 'bf-spacer-step',
				'data-bf-spacer-step': dir > 0 ? 'up' : 'down',
				'aria-label': `${dir > 0 ? 'Make spacer taller' : 'Make spacer shorter'}, now ${sp.height} pixels`,
			});
			b.innerHTML = icon(dir > 0 ? 'plus' : 'minus');
			if (nextHeight(sp.height, dir) === null) b.disabled = true;
			b.addEventListener('click', (e) => {
				e.preventDefault();
				this.editor.exec('spacerStep', { rowId, dir });
			});
			return b;
		};
		bar.append(step(-1), hIn(d, 'span', { className: 'bf-spacer-size', 'aria-hidden': 'true' }, `${sp.height}px`), step(1));
		return [content, bar];
	}

	private applyAttrs(el: HTMLElement, attrs?: Row['attrs']): void {
		if (!attrs) return;
		if (attrs.id) el.id = attrs.id;
		if (attrs.style) el.setAttribute('style', attrs.style);
		for (const [k, v] of Object.entries(attrs.extra ?? {})) {
			// Event handler attributes would run in the canvas; skip them.
			if (/^on/i.test(k)) continue;
			try {
				el.setAttribute(k, v);
			} catch {
				/* invalid attribute name */
			}
		}
	}

	private rawBox(code: string, label: string, rowId: string, colId?: string): HTMLElement {
		const d = this.doc;
		const box = hIn(d, 'div', { className: 'bf-raw-box', role: 'group', 'aria-label': label });
		const summary = code.trim().replace(/\s+/g, ' ').slice(0, 160) || '(empty)';
		const edit = hIn(d, 'button', { type: 'button', className: 'bf-cbtn', 'data-bf-raw-edit': '' });
		edit.innerHTML = icon('code');
		edit.append('Edit code');
		edit.addEventListener('click', () => this.editor.editRaw(rowId, colId));
		const toggle = hIn(d, 'button', { type: 'button', className: 'bf-cbtn', 'aria-pressed': 'false' }, 'Preview');
		let frame: HTMLIFrameElement | null = null;
		toggle.addEventListener('click', () => {
			const on = toggle.getAttribute('aria-pressed') !== 'true';
			toggle.setAttribute('aria-pressed', String(on));
			if (on) {
				// Scripts run only in a sandbox with no access to the editor or the site.
				frame = hIn(d, 'iframe', { className: 'bf-raw-preview', sandbox: 'allow-scripts', title: `Preview of ${label}` }) as HTMLIFrameElement;
				const links = this.config.stylesheets.map((h) => `<link rel="stylesheet" href="${escapeAttr(absolute(h))}">`).join('');
				frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8">${links}</head><body class="${escapeAttr(this.config.bodyClass)}">${code}</body></html>`;
				box.append(frame);
			} else {
				frame?.remove();
				frame = null;
			}
			this.fitHeight();
		});
		box.append(
			hIn(d, 'span', { className: 'bf-raw-title' }, 'HTML / JavaScript'),
			hIn(d, 'code', { className: 'bf-raw-code' }, summary),
			// Without code blocks, code already in the page can be previewed, not edited
			hIn(d, 'div', { className: 'bf-raw-actions' }, ...(this.editor.commands.has('editRaw') ? [edit] : []), toggle),
		);
		return box;
	}

	private renderAddBar(end = this.editor.doc.rows.length > 0): HTMLElement {
		const d = this.doc;
		const mk = (label: string, fn: () => void) => {
			const b = hIn(d, 'button', { type: 'button', className: 'bf-cbtn' });
			b.innerHTML = icon('plus');
			b.append(label);
			b.addEventListener('click', fn);
			return b;
		};
		const mkAt = (label: string, fn: (b: HTMLElement) => void) => {
			const b = mk(label, () => fn(b));
			b.setAttribute('aria-haspopup', 'dialog');
			b.setAttribute('aria-expanded', 'false');
			return b;
		};
		return hIn(
			d,
			'div',
			{ className: end ? 'bf-addbar bf-addbar-end' : 'bf-addbar', role: 'group', 'aria-label': end ? 'Add at the end of the page' : 'Start the page' },
			mk('Add row', () => this.editor.exec('addRow', { at: 'end' })),
			// Only when the page has blocks set up (the Blocks command says so)
			this.editor.commands.get('blocks')?.isEnabled?.(this.editor) ? mkAt('Add block', (b) => this.editor.exec('blocks', { anchor: b, where: { at: 'end' } })) : null,
			this.editor.commands.has('addRaw') ? mk('Add HTML', () => this.editor.exec('addRaw', { at: 'end' })) : null,
		);
	}

	/** Redraw the add bar (the block library came or went). */
	updateAddBar(): void {
		const bar = this.root?.querySelector(':scope > .bf-addbar');
		if (bar) bar.replaceWith(this.renderAddBar());
	}

	/**
	 * Replace one column's content without re-rendering (undo of typing).
	 * Only the top-level nodes that differ are replaced: the blocks undo
	 * doesn't change stay the same elements (their saved HTML stays cached,
	 * and a long column isn't rebuilt).
	 */
	setColContent(colId: string, html: string, conv: Converter): boolean {
		const el = this.content(colId);
		if (!el) return false;
		const t = el.ownerDocument.createElement('template');
		t.innerHTML = conv.mapHtml(html, 'out') || '<p><br></p>';
		const fresh = Array.from(t.content.childNodes);
		const live = Array.from(el.childNodes);
		// The same node, or a block whose saved HTML (cached, editor-only attributes off) is this one's
		const plain = el.ownerDocument.createElement('template');
		plain.innerHTML = html;
		const saved = Array.from(plain.content.childNodes).map((n) => (n.nodeType === 1 ? (n as Element).outerHTML : null));
		const same = (i: number, n: Node) => fresh[i].isEqualNode(n) || (saved.length === fresh.length && n.nodeType === 1 && saved[i] !== null && cachedBlock(n as Element) === saved[i]);
		let a = 0;
		while (a < fresh.length && a < live.length && same(a, live[a])) a++;
		let z = 0;
		while (z < fresh.length - a && z < live.length - a && same(fresh.length - 1 - z, live[live.length - 1 - z])) z++;
		const gone = live.slice(a, live.length - z);
		const next = live[live.length - z] ?? null;
		for (const n of gone) n.remove();
		const frag = el.ownerDocument.createDocumentFragment();
		frag.append(...fresh.slice(a, fresh.length - z));
		el.insertBefore(frag, next);
		return true;
	}

	/* --------------------------------------------------------- lookups */

	content(colId: string): HTMLElement | null {
		if (!this.doc) return null;
		// Looked up on every key: a query over the whole page costs more the longer the page
		const known = this.contentById.get(colId);
		if (known && known.isConnected && known.ownerDocument === this.doc && known.getAttribute('data-bf-content') === colId) return known;
		const el = this.doc.querySelector<HTMLElement>(`[data-bf-content="${CSS.escape(colId)}"]`);
		if (el) this.contentById.set(colId, el);
		else this.contentById.delete(colId);
		return el;
	}

	colEl(colId: string): HTMLElement | null {
		return this.doc?.querySelector(`[data-bf-col="${CSS.escape(colId)}"]`) ?? null;
	}

	rowEl(rowId: string): HTMLElement | null {
		return this.doc?.querySelector(`[data-bf-row="${CSS.escape(rowId)}"]`) ?? null;
	}

	handleEl(kind: 'row' | 'col', id: string): HTMLElement | null {
		const attr = kind === 'row' ? 'data-bf-for-row' : 'data-bf-for-col';
		return this.doc?.querySelector(`[data-bf-handle="${kind}"][${attr}="${CSS.escape(id)}"]`) ?? null;
	}

	/** The column id whose content contains a node. */
	colOf(node: Node | null): string | null {
		const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
		return el?.closest('[data-bf-content]')?.getAttribute('data-bf-content') ?? null;
	}

	rowOf(node: Node | null): string | null {
		const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
		return el?.closest('[data-bf-row]')?.getAttribute('data-bf-row') ?? null;
	}

	/* --------------------------------------------------------- selection */

	/** selectionchange: record where the selection is. Nothing else; never a DOM change. */
	private onSelectionChange(): void {
		if (this.editor.locked) return;
		this.saveSelection();
		this.editor.onCanvasSelection();
	}

	/** Whether the canvas has focus in a column's text now (its live selection is the current one). */
	private liveInCol(): boolean {
		return !!this.doc && this.iframe.ownerDocument.activeElement === this.iframe && !!this.doc.activeElement?.hasAttribute('data-bf-content');
	}

	/** Record the live selection as the stored one (selectionchange comes later) when it is in a column. */
	saveSelection(): void {
		const s = this.doc ? readSel(this.doc) : null;
		if (s) this.sel = s;
	}

	/**
	 * The current selection: the live one when the canvas has focus in a
	 * column (selectionchange comes later, so a command run straight after a
	 * key or a click would find an old stored one), otherwise the stored one
	 * while its column is still there. Reads only.
	 */
	currentSel(): Sel | null {
		if (this.liveInCol()) {
			const live = readSel(this.doc);
			if (live) return live;
		}
		return this.storedSel();
	}

	/** The stored selection while its column is there and its paths still fit. */
	private storedSel(): Sel | null {
		const s = this.sel;
		const root = s && this.content(s.col);
		return root && elementAt(root, s.anchor.block) && elementAt(root, s.focus.block) ? s : null;
	}

	/** The current selection as a DOM range (see currentSel), or null. */
	get range(): Range | null {
		if (this.liveInCol()) {
			const ds = this.doc.getSelection();
			if (ds?.rangeCount && this.colOf(ds.getRangeAt(0).commonAncestorContainer)) return ds.getRangeAt(0).cloneRange();
		}
		const s = this.storedSel();
		const root = s && this.content(s.col);
		if (!s || !root) return null;
		const [from, to] = comparePos(s.anchor, s.focus, root) <= 0 ? [s.anchor, s.focus] : [s.focus, s.anchor];
		const a = domFromPos(root, from);
		const b = domFromPos(root, to);
		if (!a || !b) return null;
		const r = this.doc.createRange();
		r.setStart(a.node, a.offset);
		r.setEnd(b.node, b.offset);
		return r;
	}

	/** Column holding the current selection (see currentSel), if it is still in the canvas. Reads only. */
	get selectionCol(): string | null {
		if (this.liveInCol()) {
			const ds = this.doc.getSelection();
			const col = ds?.rangeCount ? this.colOf(ds.anchorNode) : null;
			if (col) return col;
		}
		return this.storedSel()?.col ?? null;
	}

	/**
	 * Put focus and the current selection back into the canvas so a toolbar
	 * command applies where the user left the caret. Returns the column id.
	 * A selection already there is left alone.
	 */
	restoreSelection(): string | null {
		const s = this.currentSel();
		if (!s) return null;
		const el = this.content(s.col)!;
		// The iframe keeps its active element while focus is outside it (the
		// toolbar, a dialog): focus again unless the canvas really has focus
		if (this.doc.activeElement !== el || !this.doc.hasFocus()) el.focus({ preventScroll: true });
		writeSel(this.doc, s);
		this.sel = s;
		return s.col;
	}

	/** Place the caret in a column: at the end by default, or the start, or after `offset` characters of its text. */
	focusCol(colId: string, atStart = false, offset?: number): boolean {
		const el = this.content(colId);
		if (!el) return false;
		el.focus({ preventScroll: true });
		const r = offset !== undefined ? rangeAtTextOffset(el, offset) : edgeCaret(el, atStart);
		const sel = this.doc.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		this.saveSelection();
		el.scrollIntoView({ block: 'nearest' });
		return true;
	}

	/** The live selection when it is in a column (anchor and focus), or null. */
	selIn(colId: string): Sel | null {
		const s = this.doc ? readSel(this.doc) : null;
		return s && s.col === colId ? s : null;
	}

	/**
	 * Put a selection back (undo, redo): focus its column, resolve both ends
	 * (a caret between blocks goes into one, or a typing line when there is
	 * none: ensureCaretBlock), write it once and keep it as the stored one.
	 */
	placeSel(sel: Sel): boolean {
		const el = colRoot(this.doc, sel.col) as HTMLElement | null;
		if (!el) return false;
		el.focus({ preventScroll: true });
		// Both ends beside one block: a node selection (an embed may not be marked as one yet), kept as it is
		const a = sel.anchor;
		const f = sel.focus;
		const node = a.gap && f.gap && a.block.length === f.block.length && a.block.every((x, i) => x === f.block[i]) && Math.abs(a.offset - f.offset) === 1;
		let s = node ? sel : resolveSel(el, sel);
		if (s.anchor.gap && s.focus.gap && comparePos(s.anchor, s.focus) === 0) {
			const p = ensureCaretBlock(el, s.anchor);
			s = { col: s.col, anchor: p, focus: p };
		}
		if (!writeSel(this.doc, s)) return false;
		this.sel = s;
		const ds = this.doc.getSelection();
		const n = ds?.focusNode;
		const box = n ? (n.nodeType === 1 ? (n as Element) : n.parentElement) : null;
		(box ?? el).scrollIntoView({ block: 'nearest' });
		return true;
	}

	/**
	 * Select an element inside a column (its text, or the element itself when
	 * it has none, such as an image), scroll it into view and outline it
	 * briefly so it is easy to spot.
	 */
	focusElement(colId: string, target: Element): boolean {
		const content = this.content(colId);
		if (!content || !content.contains(target)) return this.focusCol(colId, true);
		content.focus({ preventScroll: true });
		const r = this.doc.createRange();
		if (target.textContent?.trim()) r.selectNodeContents(target);
		else r.selectNode(target);
		const sel = this.doc.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		this.saveSelection();
		target.scrollIntoView({ block: 'center' });
		this.flash(target);
		return true;
	}

	private flashEl: HTMLElement | null = null;
	private flashTimer = 0;

	/**
	 * What to add to a viewport position to place an absolute overlay in the
	 * body: the scroll, or the body's own offset when the site positions it.
	 */
	private overlayOffset(): { ox: number; oy: number } {
		const win = this.doc.defaultView!;
		if (win.getComputedStyle(this.doc.body).position === 'static') return { ox: win.scrollX, oy: win.scrollY };
		const b = this.doc.body.getBoundingClientRect();
		return { ox: -b.left + this.doc.body.clientLeft, oy: -b.top + this.doc.body.clientTop };
	}

	/** Outline an element for a moment, using an overlay outside the content. */
	private flash(target: Element): void {
		const win = this.doc.defaultView!;
		this.flashEl?.remove();
		win.clearTimeout(this.flashTimer);
		const box = target.getBoundingClientRect();
		const { ox, oy } = this.overlayOffset();
		const el = this.doc.createElement('div');
		el.className = 'bf-flash';
		el.setAttribute('aria-hidden', 'true');
		el.style.cssText = `top:${box.top + oy - 4}px;left:${box.left + ox - 4}px;width:${box.width + 8}px;height:${box.height + 8}px`;
		this.doc.body.append(el);
		this.flashEl = el;
		const clear = () => {
			el.remove();
			if (this.flashEl === el) this.flashEl = null;
		};
		this.flashTimer = win.setTimeout(clear, 2500);
		this.doc.addEventListener('keydown', clear, { once: true });
		this.doc.addEventListener('pointerdown', clear, { once: true });
	}

	/* ------------------------------------------------------ block drops */

	private dropLine: HTMLElement | null = null;

	/**
	 * Where a block dropped at viewport y (canvas coordinates) goes: before
	 * the row under the pointer when in its top half, otherwise after it.
	 * Below the last row, or on the empty canvas, it goes at the end.
	 */
	dropIndexAt(y: number): number {
		const rows = Array.from(this.root.querySelectorAll<HTMLElement>(':scope > [data-bf-row]'));
		for (let i = 0; i < rows.length; i++) {
			const r = rows[i].getBoundingClientRect();
			if (y < r.top + r.height / 2) return i;
		}
		return rows.length;
	}

	/** A line between rows showing where a dragged block will go. */
	showDropLine(index: number): void {
		if (!this.doc) return;
		const rows = Array.from(this.root.querySelectorAll<HTMLElement>(':scope > [data-bf-row]'));
		const { ox, oy } = this.overlayOffset();
		let y: number;
		if (!rows.length) y = this.root.getBoundingClientRect().top + 12;
		else if (index < rows.length) {
			const r = rows[index].getBoundingClientRect();
			const prev = index > 0 ? rows[index - 1].getBoundingClientRect().bottom : r.top - 8;
			y = (prev + r.top) / 2;
		} else y = rows[rows.length - 1].getBoundingClientRect().bottom + 4;
		const box = this.root.getBoundingClientRect();
		if (!this.dropLine) {
			this.dropLine = this.doc.createElement('div');
			this.dropLine.className = 'bf-drop-line';
			this.dropLine.setAttribute('aria-hidden', 'true');
			this.doc.body.append(this.dropLine);
		}
		const left = box.left + 40;
		this.dropLine.style.cssText = `top:${y + oy - 3}px;left:${left + ox}px;width:${box.right - left}px`;
	}

	hideDropLine(): void {
		this.dropLine?.remove();
		this.dropLine = null;
	}

	private overlays = new Map<string, HTMLElement>();

	/**
	 * An editor-only mark over the content (a drop bar, a size label), placed
	 * at a box in canvas viewport coordinates. It lives in the body, outside
	 * the rows, so it is never part of the content.
	 */
	placeOverlay(name: string, className: string, box: { top: number; left: number; width?: number; height?: number }): HTMLElement {
		let el = this.overlays.get(name);
		if (!el || !el.isConnected) {
			el = this.doc.createElement('div');
			el.setAttribute('aria-hidden', 'true');
			this.doc.body.append(el);
			this.overlays.set(name, el);
		}
		el.className = className;
		const { ox, oy } = this.overlayOffset();
		el.style.top = `${box.top + oy}px`;
		el.style.left = `${box.left + ox}px`;
		el.style.width = box.width !== undefined ? `${box.width}px` : '';
		el.style.height = box.height !== undefined ? `${box.height}px` : '';
		return el;
	}

	removeOverlay(name: string): void {
		this.overlays.get(name)?.remove();
		this.overlays.delete(name);
	}

	/** Show two neighbouring columns at new spans while their boundary is dragged (not saved). */
	previewPair(leftId: string, rightId: string, left: number, right: number): void {
		const conv = this.editor.converter;
		const bp = this.editor.options.breakpoint;
		const pairs: Array<[string, number]> = [
			[leftId, left],
			[rightId, right],
		];
		for (const [id, n] of pairs) {
			const el = this.colEl(id);
			const col = this.editor.doc.rows.flatMap((r) => r.cols).find((c) => c.id === id);
			if (!el || !col) continue;
			const active = el.classList.contains('bf-active');
			el.className = conv.colClass({ ...col, span: { ...col.span, [spanKeyFor(col.span, bp)]: n } });
			if (active) el.classList.add('bf-active');
		}
	}

	/**
	 * Keep each "+" near the middle of its edge but clear of the column
	 * handles on that edge (a column boundary near the middle would put a
	 * handle under it): slide it sideways by the least that clears them.
	 */
	/**
	 * The "+" buttons stay centred on their row's edges. A column handle on
	 * the top edge that would sit under the top "+" (a column boundary near
	 * the middle of the row) moves left, clear of it. Returned as three steps
	 * (clear, measure, place) for layoutControls to run around its own reads.
	 */
	private layoutGaps(): Array<() => void> {
		const writes: Array<() => void> = [];
		const rows: Array<{ row: HTMLElement; top: boolean; handles: HTMLElement[] }> = [];
		for (const row of Array.from(this.root.querySelectorAll<HTMLElement>(':scope > [data-bf-row]'))) {
			rows.push({ row, top: !!row.querySelector(':scope > .bf-gap-top'), handles: Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-bf-col] > .bf-col-handle')) });
		}
		// Reads after the handles are back in place, writes after every read: one layout, not one a row
		return [
			() => {
				for (const { handles } of rows) for (const h of handles) h.style.removeProperty('--bf-nudge');
			},
			() => {
				for (const { row, top, handles } of rows) {
					if (!top) continue;
					const r = row.getBoundingClientRect();
					const centre = r.left + r.width / 2;
					// The "+" with a little space either side
					const [a, z] = [centre - 12 - 6, centre + 12 + 6];
					for (const h of handles) {
						const hr = h.getBoundingClientRect();
						if (hr.width && hr.right > a && hr.left < z) writes.push(() => h.style.setProperty('--bf-nudge', `${Math.ceil(hr.right - a)}px`));
					}
				}
			},
			() => {
				for (const w of writes) w();
			},
		];
	}

	/**
	 * Show a resize grip only where its column and the next sit side by side
	 * (not where the grid stacks them at this width).
	 */
	layoutControls(): void {
		if (!this.doc) return;
		const [unnudge, measure, nudge] = this.layoutGaps();
		unnudge();
		const grips: Array<[HTMLElement, boolean, number]> = [];
		for (const grip of Array.from(this.root.querySelectorAll<HTMLElement>('.bf-col-grip'))) {
			const col = grip.parentElement!;
			let next = col.nextElementSibling;
			while (next && !next.hasAttribute('data-bf-col')) next = next.nextElementSibling;
			let beside = false;
			let gap = 0;
			if (next) {
				const a = col.getBoundingClientRect();
				const b = next.getBoundingClientRect();
				beside = a.width > 0 && b.width > 0 && Math.abs(a.top - b.top) < 2 && b.left >= a.right - 2;
				// Frameworks that space columns with a CSS gap (Bootstrap 6, Tailwind, CSS grid) leave
				// space between the boxes: the grip goes in the middle of it, not on this column's edge
				if (beside) gap = Math.max(0, b.left - a.right);
			}
			grips.push([grip, beside, gap]);
		}
		measure();
		this.controlsWidth = this.root.clientWidth;
		for (const [grip, beside, gap] of grips) {
			grip.classList.toggle('bf-grip-off', !beside);
			if (gap) grip.style.setProperty('--bf-grip-gap', `${gap / 2}px`);
			else grip.style.removeProperty('--bf-grip-gap');
		}
		nudge();
	}

	/** Forget the remembered caret (after deselecting). */
	clearSavedSelection(): void {
		this.sel = null;
	}

	focusHandle(kind: 'row' | 'col', id: string): boolean {
		const el = this.handleEl(kind, id);
		if (!el) return false;
		el.focus({ preventScroll: true });
		el.scrollIntoView({ block: 'nearest' });
		return true;
	}

	/** Mark the row and column containing focus so their handles show. */
	setActive(rowId: string | null, colId: string | null): void {
		if (!this.doc) return;
		for (const el of Array.from(this.doc.querySelectorAll('.bf-active'))) el.classList.remove('bf-active');
		if (rowId) this.rowEl(rowId)?.classList.add('bf-active');
		if (colId) this.doc.querySelector(`[data-bf-col="${CSS.escape(colId)}"]`)?.classList.add('bf-active');
	}

	destroy(): void {
		this.resizeObs?.disconnect();
		cancelAnimationFrame(this.resizeFrame);
		this.emptyObs?.disconnect();
		this.iframe.remove();
	}
}

/**
 * Attributes the editor puts on content elements in the canvas (an embed's
 * contenteditable and inert) are named in data-bf-ui, and taken off when the
 * content is read back.
 */
export function stripUiAttrs(root: Element): void {
	for (const el of Array.from(root.querySelectorAll('[data-bf-ui]'))) {
		for (const a of el.getAttribute('data-bf-ui')!.split(' ')) if (a) el.removeAttribute(a);
		el.removeAttribute('data-bf-ui');
	}
}

/** Content that shows nothing: no text and no image, media or table. Dictation in progress counts as content. */
const VISIBLE = 'img, video, audio, iframe, picture, svg, canvas, embed, object, table, hr, input, select, textarea, button, .bf-dictation';

/** Whether content shows nothing (see VISIBLE). */
export function isEmptyContent(content: Element): boolean {
	return !(content.textContent ?? '').trim() && !content.querySelector(VISIBLE);
}

function markEmpty(content: HTMLElement): void {
	const empty = isEmptyContent(content);
	const sized = empty && hasSizedBox(content);
	content.classList.toggle('bf-is-empty', empty && !sized);
	// Only a spacer: shown at its own height, outlined and shaded so the row can be seen and picked
	content.classList.toggle('bf-is-spacer', sized);
	content.classList.toggle('bf-is-thin', !(empty && !sized) && isThin(content));
}

/** The smallest height a column is given in the editor (WCAG 2.5.8, target size). */
const MIN_TARGET = 24;

/**
 * Whether a column with no text is shorter than a pointer target: whatever it
 * holds (a spacer, a rule, an empty box with a border, a small icon), it would
 * be hard to see and to pick. The editor gives it MIN_TARGET's height, an
 * outline and shading (the one place the canvas is taller than the page).
 * Measured from its children's boxes, so the editor's own minimum height
 * doesn't count.
 */
function isThin(content: HTMLElement): boolean {
	if (!content.isConnected || (content.textContent ?? '').trim()) return false;
	const kids = Array.from(content.children);
	if (!kids.length) return false;
	let top = Infinity;
	let bottom = -Infinity;
	for (const k of kids) {
		const r = k.getBoundingClientRect();
		top = Math.min(top, r.top);
		bottom = Math.max(bottom, r.bottom);
	}
	return bottom - top < MIN_TARGET;
}

/**
 * Whether a column with no text holds an element the page's stylesheets give
 * a height of its own, with nothing inside it: an old spacer
 * (`<div class="spacer height-20">`). That is the author's content, so the
 * column shows as it will on the page, without the empty column's prompt and
 * spacing. Read from the layout, so it is checked again when stylesheets load
 * (balanceEmpty); a grid column's 1px minimum height doesn't count.
 */
function hasSizedBox(content: HTMLElement): boolean {
	if (!content.isConnected) return false;
	for (const el of Array.from(content.querySelectorAll<HTMLElement>('*'))) {
		if (el.firstElementChild || el.tagName === 'BR' || (el.textContent ?? '').trim()) continue;
		if (el.offsetHeight > 1) return true;
	}
	return false;
}

/** Characters of text before a point in an element (the caret's place in its text). */
export function textOffsetOf(root: Node, node: Node, offset: number): number {
	const r = root.ownerDocument!.createRange();
	r.selectNodeContents(root);
	try {
		r.setEnd(node, offset);
	} catch {
		return (root.textContent ?? '').length;
	}
	return r.toString().length;
}

/** A collapsed range after `offset` characters of an element's text (at the end when it is shorter). */
export function rangeAtTextOffset(root: Node, offset: number): Range {
	const doc = root.ownerDocument!;
	const r = doc.createRange();
	const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
	let left = Math.max(0, offset);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const len = (n as Text).length;
		if (left <= len) {
			r.setStart(n, left);
			r.collapse(true);
			return r;
		}
		left -= len;
	}
	r.selectNodeContents(root);
	r.collapse(false);
	return r;
}

/** The last block of a column when it holds no text (a table, a rule, an embed), else null. */
export function endsWithoutText(content: Element): Element | null {
	const last = Array.from(content.childNodes).filter(significant).pop();
	return last?.nodeType === 1 && (last as Element).matches(NO_TEXT) ? (last as Element) : null;
}

export { TYPING_LINE, edgeCaret, typingLine };

/** Take out the typing lines still empty (for saving), wherever they are. */
export function dropTypingLines(root: Element): void {
	for (const el of Array.from(root.querySelectorAll(`[${TYPING_LINE}]`))) if (isEmptyContent(el)) el.remove();
}
