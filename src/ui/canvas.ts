/**
 * The canvas: a same-origin iframe that loads the host's stylesheets and
 * shows the document as real framework markup. Each column's content is a
 * contenteditable region; rows and columns get focusable handles; raw code
 * shows as a placeholder with an optional sandboxed preview.
 */
import type { Converter } from '../converters/types';
import { escapeAttr } from '../converters/html';
import type { Editor } from '../editor';
import { spanKeyFor } from '../model/doc';
import type { Col, Doc, Row } from '../model/types';
import type { ColorMode, SiteTheme } from '../types';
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
	/** Last selection inside a column, restored before text commands. */
	private savedRange: Range | null = null;
	private resizeObs?: ResizeObserver;
	private resizeFrame = 0;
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
		try {
			this.doc.execCommand('defaultParagraphSeparator', false, 'p');
			this.doc.execCommand('styleWithCSS', false, 'false');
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
		// A caret the pointer leaves between blocks goes into one when the press ends
		d.addEventListener('pointerdown', () => (this.pointerHeld = true), true);
		// Only a caret the author moved (arrow keys and the like) is put into a block on
		// selectionchange, never one a command leaves for a moment (see caretIntoBlock)
		d.addEventListener(
			'keydown',
			(e) => {
				// The last ArrowDown's check first, so a key typed straight after goes where it left the caret
				this.pendingDown?.();
				this.navKey = /^(Arrow|Page|Home$|End$)/.test(e.key);
				if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) this.downPastBlocks();
			},
			true,
		);
		d.addEventListener('pointerup', () => {
			this.pointerHeld = false;
			this.caretIntoBlock();
		});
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
					this.layoutControls();
				});
			});
			this.resizeObs.observe(this.root);
			// The page's width (the window resized): controls are placed again
			this.win.addEventListener('resize', () => this.layoutControls(), { passive: true });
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
				this.fitHeight();
				this.layoutControls();
				this.editor.refreshSiteTheme();
			});
			this.doc.head.insertBefore(link, anchor);
		}
	}

	setBodyClass(cls: string): void {
		this.config.bodyClass = cls;
		if (this.doc) this.doc.body.className = cls;
		this.applyTheme();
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
		this.savedRange = null;
		requestAnimationFrame(() => {
			this.fitHeight();
			this.layoutControls();
		});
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
		if (col.kind === 'raw') {
			el.append(this.rawBox(col.html, `${name}: HTML/JavaScript`, row.id, col.id));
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

	/** Replace one column's content without re-rendering (undo of typing). */
	setColContent(colId: string, html: string, conv: Converter): boolean {
		const el = this.content(colId);
		if (!el) return false;
		el.innerHTML = conv.mapHtml(html, 'out') || '<p><br></p>';
		return true;
	}

	/* --------------------------------------------------------- lookups */

	content(colId: string): HTMLElement | null {
		return this.doc?.querySelector(`[data-bf-content="${CSS.escape(colId)}"]`) ?? null;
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

	private pointerHeld = false;
	private navKey = false;

	private onSelectionChange(): void {
		if (this.navKey && !this.pointerHeld) {
			this.navKey = false;
			this.caretIntoBlock();
		}
		this.saveSelection();
		this.editor.onCanvasSelection();
	}

	/**
	 * A caret between blocks (beside a table or a rule, after a click in the
	 * space around one or an arrow key out of one) would make typing land as
	 * bare text in the column: move it into the block before or after. After a
	 * table, rule or embed that ends the column, it goes into a typing line (an
	 * empty paragraph that isn't saved until it's typed in). Between two such
	 * blocks, or before one that starts the column, nothing changes until the
	 * author types (`typing`): only then is a typing line made there, so a click
	 * or an arrow key never moves the content.
	 */
	caretIntoBlock(typing = false): false | 'moved' | 'line' {
		const sel = this.doc?.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return false;
		const r = sel.getRangeAt(0);
		let content = r.startContainer as Element;
		let at = r.startOffset;
		// Inside an embed (Firefox, an arrow key onto one): typing there is lost. After it instead.
		const unit = (content.nodeType === 1 ? content : content.parentElement)?.closest?.('[data-bf-embed]');
		if (unit?.parentElement && this.colOf(unit)) {
			at = Array.prototype.indexOf.call(unit.parentElement.childNodes, unit) + 1;
			content = unit.parentElement;
			if (!content.hasAttribute('data-bf-content')) {
				const after = this.doc.createRange();
				after.setStart(content, at);
				sel.removeAllRanges();
				sel.addRange(after);
				this.savedRange = after.cloneRange();
				return 'moved';
			}
		}
		// In the white space between two blocks (Firefox, and Chrome after a table),
		// in a table but outside its cells (Firefox, an arrow key out of the last row),
		// or in a rule (Firefox, a click just above one)
		while ((content.nodeType === 3 ? !significant(content) : content.matches('table,thead,tbody,tfoot,tr,colgroup,hr')) && content.parentElement) {
			const end = content.nodeType === 1 && content.childNodes.length > 0 && at >= content.childNodes.length;
			at = Array.prototype.indexOf.call(content.parentElement.childNodes, content) + (end ? 1 : 0);
			content = content.parentElement;
		}
		if (content.nodeType !== 1 || !content.hasAttribute('data-bf-content') || content.getAttribute('data-bf-content') === PENDING_COL) return false;
		const kids = Array.from(content.childNodes);
		let before: Node | undefined;
		for (let i = at - 1; i >= 0 && !before; i--) if (significant(kids[i])) before = kids[i];
		let after: Node | undefined;
		for (let i = at; i < kids.length && !after; i++) if (significant(kids[i])) after = kids[i];
		// Bare text already there, or an empty column: leave it to the browser
		if (before?.nodeType === 3 || after?.nodeType === 3 || (!before && !after)) return false;
		const prev = before as Element | undefined;
		const next = after as Element | undefined;
		let to = prev && !prev.matches(NO_TEXT) ? edgeSpot(prev, false) : null;
		if (!to && next && !next.matches(NO_TEXT)) to = edgeSpot(next, true);
		let made = false;
		if (!to) {
			if (next && !typing) return false;
			const p = typingLine(this.doc);
			if (prev) prev.after(p);
			else next!.before(p);
			to = this.doc.createRange();
			to.setStart(p, 0);
			made = true;
		}
		sel.removeAllRanges();
		sel.addRange(to);
		this.savedRange = to.cloneRange();
		return made ? 'line' : 'moved';
	}

	/**
	 * ArrowDown from the last line before a table, rule or embed: browsers
	 * can't always go past one (Chrome stays on the line when it ends the
	 * column, Firefox goes into an embed). When the caret hasn't left the line,
	 * it goes on to the text after them, or a typing line when they end the
	 * column.
	 */
	private downPastBlocks(): void {
		const sel = this.doc.getSelection();
		if (!sel?.rangeCount || !sel.isCollapsed) return;
		const r = sel.getRangeAt(0);
		const colId = this.colOf(r.startContainer);
		const content = colId ? this.content(colId) : null;
		if (!content || colId === PENDING_COL) return;
		let block: Node | null = r.startContainer;
		while (block && block.parentNode !== content) block = block.parentNode;
		if (!block || block.nodeType !== 1 || (block as Element).matches(NO_TEXT)) return;
		let next = block.nextSibling;
		while (next && !significant(next)) next = next.nextSibling;
		if (!next || next.nodeType !== 1 || !(next as Element).matches(NO_TEXT)) return;
		const node = r.startContainer;
		const offset = r.startOffset;
		const top = r.getBoundingClientRect().top;
		const check = () => {
			this.pendingDown = null;
			const now = this.doc.getSelection();
			if (!now?.rangeCount || !now.isCollapsed) return;
			const nr = now.getRangeAt(0);
			const same = nr.startContainer === node && nr.startOffset === offset;
			const inBlock = (block as Element).contains(nr.startContainer);
			const sameLine = inBlock && Math.abs(nr.getBoundingClientRect().top - top) < 2;
			// Where it went: into the blocks with no text, or between blocks, is stuck too
			let at: Node | null = nr.startContainer;
			while (at && at.parentNode !== content) at = at.parentNode;
			const stuck = nr.startContainer === content || !at || (at.nodeType === 1 ? (at as Element).matches(NO_TEXT) && !(at as Element).matches('table') : !significant(at));
			if (!same && !sameLine && !stuck) return;
			// The first text after the blocks with none, else a typing line at the end
			let n: Node | null = next;
			while (n && (!significant(n) || (n.nodeType === 1 && (n as Element).matches(NO_TEXT) && !(n as Element).matches('table')))) n = n.nextSibling;
			const to = n && n.nodeType === 1 ? edgeSpot(n as Element, true) : null;
			const range = to ?? edgeCaret(content, false);
			now.removeAllRanges();
			now.addRange(range);
			this.savedRange = range.cloneRange();
		};
		this.pendingDown = check;
		this.win.setTimeout(() => this.pendingDown === check && check(), 0);
	}

	/** A check from downPastBlocks still to run (the next key runs it first). */
	private pendingDown: (() => void) | null = null;

	/**
	 * The author is about to type (a key, Enter, a paste): make sure it goes
	 * into a block. A selected rule is replaced by a typing line (typing over it
	 * like over selected text), and a caret between blocks gets one (see
	 * caretIntoBlock). Says whether the caret moved into a block or a new line.
	 */
	typingSpot(): false | 'moved' | 'line' {
		const sel = this.doc?.getSelection();
		if (!sel?.rangeCount) return false;
		const r = sel.getRangeAt(0);
		if (r.collapsed) return this.caretIntoBlock(true);
		const hr = r.startContainer === r.endContainer && r.endOffset - r.startOffset === 1 ? r.startContainer.childNodes[r.startOffset] : null;
		if (hr?.nodeName !== 'HR' || !this.colOf(hr)) return false;
		const p = typingLine(this.doc);
		(hr as Element).replaceWith(p);
		const to = this.doc.createRange();
		to.setStart(p, 0);
		sel.removeAllRanges();
		sel.addRange(to);
		this.savedRange = to.cloneRange();
		return 'line';
	}

	/** Remember the selection now (selectionchange comes later) when it's in a column. */
	saveSelection(): void {
		const sel = this.doc?.getSelection();
		if (sel && sel.rangeCount) {
			const range = sel.getRangeAt(0);
			if (this.colOf(range.commonAncestorContainer)) this.savedRange = range.cloneRange();
		}
	}

	get range(): Range | null {
		return this.savedRange;
	}

	/** Column holding the saved selection, if it is still in the canvas. */
	get selectionCol(): string | null {
		// With the caret in a column now, its live selection is the one to use: selectionchange
		// comes later, so a command run straight after a key or a click would find an old one
		if (this.doc && this.iframe.ownerDocument.activeElement === this.iframe && this.doc.activeElement?.hasAttribute('data-bf-content')) this.saveSelection();
		const r = this.savedRange;
		if (!r || !r.commonAncestorContainer.isConnected) return null;
		return this.colOf(r.commonAncestorContainer);
	}

	/**
	 * Put focus and the saved selection back into the canvas so a toolbar
	 * command applies where the user left the caret. Returns the column id.
	 */
	restoreSelection(): string | null {
		const colId = this.selectionCol;
		if (!colId) return null;
		const el = this.content(colId)!;
		const sel = this.doc.getSelection()!;
		const r = this.savedRange!;
		// The iframe keeps its active element while focus is outside it (the
		// toolbar, a dialog): focus again unless the canvas really has focus
		if (this.doc.activeElement !== el || !this.doc.hasFocus()) el.focus({ preventScroll: true });
		sel.removeAllRanges();
		sel.addRange(r);
		return colId;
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
		this.savedRange = r.cloneRange();
		el.scrollIntoView({ block: 'nearest' });
		return true;
	}

	/** Where the caret is in a column, to put it back after its content is replaced (undo, redo). */
	caretPos(colId: string): CaretPos | null {
		const el = this.content(colId);
		const sel = this.doc?.getSelection();
		if (!el || !sel?.rangeCount || !sel.focusNode || !el.contains(sel.focusNode)) return null;
		return caretPosOf(el, sel.focusNode, sel.focusOffset);
	}

	/** Put the caret back at a place from caretPos(). */
	placeCaret(colId: string, pos: CaretPos): boolean {
		const el = this.content(colId);
		if (!el) return false;
		el.focus({ preventScroll: true });
		const r = rangeAtCaretPos(el, pos);
		const sel = this.doc.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		this.savedRange = r.cloneRange();
		const box = r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement;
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
		this.savedRange = r.cloneRange();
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
	 * the middle of the row) moves left, clear of it.
	 */
	private layoutGaps(): void {
		for (const row of Array.from(this.root.querySelectorAll<HTMLElement>(':scope > [data-bf-row]'))) {
			const top = row.querySelector<HTMLElement>(':scope > .bf-gap-top');
			const handles = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-bf-col] > .bf-col-handle'));
			for (const h of handles) h.style.removeProperty('--bf-nudge');
			if (!top) continue;
			const r = row.getBoundingClientRect();
			const centre = r.left + r.width / 2;
			// The "+" with a little space either side
			const [a, z] = [centre - 12 - 6, centre + 12 + 6];
			for (const h of handles) {
				const hr = h.getBoundingClientRect();
				if (hr.width && hr.right > a && hr.left < z) h.style.setProperty('--bf-nudge', `${Math.ceil(hr.right - a)}px`);
			}
		}
	}

	/**
	 * Show a resize grip only where its column and the next sit side by side
	 * (not where the grid stacks them at this width).
	 */
	layoutControls(): void {
		if (!this.doc) return;
		for (const grip of Array.from(this.root.querySelectorAll<HTMLElement>('.bf-col-grip'))) {
			const col = grip.parentElement!;
			let next = col.nextElementSibling;
			while (next && !next.hasAttribute('data-bf-col')) next = next.nextElementSibling;
			let beside = false;
			if (next) {
				const a = col.getBoundingClientRect();
				const b = next.getBoundingClientRect();
				beside = a.width > 0 && b.width > 0 && Math.abs(a.top - b.top) < 2 && b.left >= a.right - 2;
			}
			grip.classList.toggle('bf-grip-off', !beside);
		}
		this.layoutGaps();
	}

	/** Forget the remembered caret (after deselecting). */
	clearSavedSelection(): void {
		this.savedRange = null;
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
	content.classList.toggle('bf-is-empty', isEmptyContent(content));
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

/** Blocks that hold text directly; a caret's place is kept as one of these and an offset in its text. */
const TEXT_HOLDER = 'p,h1,h2,h3,h4,h5,h6,li,td,th,caption,dt,dd,figcaption,pre,blockquote,summary,address,div';

/** Blocks with no place for the caret beside them in the same line: a caret at the column's edge next to one gets a paragraph. */
const NO_TEXT = 'table,hr,[data-bf-embed],iframe,video,audio,object,embed,picture,img';

/** A caret's place in a column: the text block it is in (by order) and the characters before it there. */
export interface CaretPos {
	/** Index of the text block among the column's text blocks, or -1 when it's in none. */
	block: number;
	/** Characters before the caret in that block (or in the column when block is -1). */
	offset: number;
	/** Characters before the caret in the whole column, used when the caret is in no block (-1 otherwise). */
	text: number;
}

export function caretPosOf(root: Element, node: Node, offset: number): CaretPos {
	const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
	const holder = el?.closest(TEXT_HOLDER);
	if (!holder || holder === root || !root.contains(holder)) {
		const text = textOffsetOf(root, node, offset);
		return { block: -1, offset: text, text };
	}
	const block = Array.from(root.querySelectorAll(TEXT_HOLDER)).indexOf(holder);
	// The column's text up to the caret is only needed when the blocks change, and costs a
	// long column's whole text each keystroke: left out (-1, the end) inside a block
	return { block, offset: textOffsetOf(holder, node, offset), text: -1 };
}

export function rangeAtCaretPos(root: Element, pos: CaretPos): Range {
	const holder = pos.block >= 0 ? root.querySelectorAll(TEXT_HOLDER)[pos.block] : null;
	if (!holder) {
		if (pos.text >= 0) return rangeAtTextOffset(root, pos.text);
		const r = root.ownerDocument!.createRange();
		r.selectNodeContents(root);
		r.collapse(false);
		return r;
	}
	// An empty block (a new line): the caret goes inside it, before its <br>
	if (!(holder.textContent ?? '').length) {
		const r = root.ownerDocument!.createRange();
		let inner: Element = holder;
		while (inner.firstElementChild && !inner.firstElementChild.matches('br,' + NO_TEXT)) inner = inner.firstElementChild;
		r.setStart(inner, 0);
		r.collapse(true);
		return r;
	}
	return rangeAtTextOffset(holder, pos.offset);
}

/** The last block of a column when it holds no text (a table, a rule, an embed), else null. */
export function endsWithoutText(content: Element): Element | null {
	const last = Array.from(content.childNodes).filter(significant).pop();
	return last?.nodeType === 1 && (last as Element).matches(NO_TEXT) ? (last as Element) : null;
}

function significant(n: Node): boolean {
	return n.nodeType === 1 || (n.nodeType === 3 && !!n.textContent?.trim());
}

/**
 * A collapsed range at the start or end of a column's text, always inside a
 * block: at the edge of the first or last text (past a rule or an embed that
 * starts the column), inside the first or last table cell, or, when the column
 * ends with something that holds no text (a table, a rule, an embed), in a
 * typing line after it. A caret left between blocks would make typing land as
 * bare text in the column.
 */
export function edgeCaret(content: Element, atStart: boolean): Range {
	const doc = content.ownerDocument!;
	const r = doc.createRange();
	const kids = Array.from(content.childNodes).filter(significant);
	if (!kids.length) {
		r.selectNodeContents(content);
		r.collapse(atStart);
		return r;
	}
	if (atStart) {
		// The first text, past rules and embeds (a table's first cell counts)
		for (const k of kids) {
			if (k.nodeType === 3) {
				r.setStart(k, 0);
				return r;
			}
			const el = k as Element;
			if (el.matches(NO_TEXT) && !el.matches('table')) continue;
			const spot = edgeSpot(el, true);
			if (spot) return spot;
		}
	}
	const edge = kids[kids.length - 1];
	if (edge.nodeType === 3) {
		r.setStart(edge, (edge as Text).length);
		return r;
	}
	const el = edge as Element;
	const spot = el.matches(NO_TEXT) ? null : edgeSpot(el, false);
	if (spot) return spot;
	const p = typingLine(doc);
	el.after(p);
	r.setStart(p, 0);
	return r;
}

/**
 * Marks a typing line: a paragraph the editor made for the caret, not saved
 * while it is empty (also when it is typed in and emptied again). The mark is
 * listed in data-bf-ui, so it never reaches the saved HTML.
 */
export const TYPING_LINE = 'data-bf-typing';

/** A typing line: an empty paragraph marked as the editor's (see TYPING_LINE), its mark listed in data-bf-ui so saving takes it off. */
export function typingLine(doc: Document): HTMLElement {
	const p = doc.createElement('p');
	p.setAttribute(TYPING_LINE, '');
	p.setAttribute('data-bf-ui', TYPING_LINE);
	p.append(doc.createElement('br'));
	return p;
}

/** Take out the typing lines still empty (for saving), wherever they are. */
export function dropTypingLines(root: Element): void {
	for (const el of Array.from(root.querySelectorAll(`[${TYPING_LINE}]`))) if (isEmptyContent(el)) el.remove();
}

/** A caret at the first or last place inside a block that can hold one (text, a line break, an image). */
function edgeSpot(block: Element, atStart: boolean): Range | null {
	const doc = block.ownerDocument;
	const r = doc.createRange();
	const walker = doc.createTreeWalker(block, 1 | 4 /* elements and text */);
	const nodes: Node[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
	if (!atStart) nodes.reverse();
	for (const n of nodes) {
		if (n.nodeType === 3) {
			if (!n.textContent?.trim()) continue;
			r.setStart(n, atStart ? 0 : (n as Text).length);
			return r;
		}
		const e = n as Element;
		if (e.closest('[data-bf-embed]')) continue;
		if (e.matches('br')) {
			r.setStartBefore(e);
			return r;
		}
		if (e.matches('img')) {
			if (atStart) r.setStartBefore(e);
			else r.setStartAfter(e);
			return r;
		}
	}
	// Nothing to stand beside: inside the innermost first or last element (an empty cell or item)
	let inner: Element = block;
	for (let c = atStart ? inner.firstElementChild : inner.lastElementChild; c && !c.matches(NO_TEXT); c = atStart ? inner.firstElementChild : inner.lastElementChild) inner = c;
	if (inner.matches(NO_TEXT) || inner.querySelector(NO_TEXT)) return null;
	r.selectNodeContents(inner);
	r.collapse(atStart);
	return r;
}
