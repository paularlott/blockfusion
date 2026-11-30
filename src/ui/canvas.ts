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
		d.addEventListener('focusin', (e) => ed.onCanvasFocus(e.target as HTMLElement));
		d.addEventListener('click', (e) => ed.onCanvasClick(e));
		d.addEventListener('paste', (e) => ed.onCanvasPaste(e));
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
		if (typeof ResizeObserver !== 'undefined') {
			// In the next frame, not in the callback: growing the iframe resizes
			// the page it observes, which in the same frame is a loop (WebKit
			// reports it as an error)
			this.resizeObs = new ResizeObserver(() => {
				if (this.resizeFrame) return;
				this.resizeFrame = requestAnimationFrame(() => {
					this.resizeFrame = 0;
					this.fitHeight();
					this.layoutControls();
				});
			});
			this.resizeObs.observe(this.doc.documentElement);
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

	private onSelectionChange(): void {
		this.saveSelection();
		this.editor.onCanvasSelection();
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
		let r: Range;
		if (offset !== undefined) r = rangeAtTextOffset(el, offset);
		else {
			r = this.doc.createRange();
			r.selectNodeContents(el);
			r.collapse(atStart);
		}
		const sel = this.doc.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(r);
		this.savedRange = r.cloneRange();
		el.scrollIntoView({ block: 'nearest' });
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
