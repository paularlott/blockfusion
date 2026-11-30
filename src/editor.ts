/**
 * The Editor ties the model, converter, canvas, toolbar, history and plugins
 * together. Structural changes go through `apply()`, text changes through the
 * transaction `edit()` (or its legacy wrapper `runText()`) or typing, so every
 * change lands in the history.
 */
import { normalizeBlock } from './blocks/normalize';
import { loadHTML } from './converters/convert';
import { getConverter } from './converters/registry';
import type { Converter } from './converters/types';
import { History } from './history/history';
import { clone, codeIn, columnsOf, createRow, emptyDoc, findCol, findRow, insertRows, reId, scaleDoc, scaleRows } from './model/doc';
import { DEFAULT_COLUMNS, type Block, type Breakpoint, type Doc, type Row } from './model/types';
import { docWordCount, textOf, type WordCount } from './model/stats';
import { SCRIPTY } from './converters/html';
import { blockLineBreaks, cleanPasteResult, textToHtml, textToTable, type PasteFilter } from './paste/clean';
import type {
	AssistantProvider,
	CodeEditorFactory,
	ColorMode,
	Command,
	EditorDrafts,
	EditorOptions,
	HandleAction,
	InsertItem,
	ImageDialogHook,
	MediaProvider,
	NamedValue,
	Panel,
	Plugin,
	SiteTheme,
	Skin,
	ToolbarItem,
} from './types';
import { dividerClick, dividerKey, dividerSelectionChanged } from './commands/divider';
import { fluidImage, insertImage } from './commands/image';
import { typeOutsideStyles } from './commands/inline';
import { dropStaleMarks, endComposition, installMarkInput, marksChanged, materialiseForComposition, pasteWithStoredMarks } from './commands/marks';
import { quoteEnter } from './commands/block';
import { authorSpaces, blocksAroundSelection, looseBreaks, normaliseContent, semanticInlineIn, tidyEdgeSpaces, snapshotSpans, tidySpans, type SpanSnapshot } from './commands/normalise-legacy';
import { Canvas, PENDING_COL, dropTypingLines, endsWithoutText, isEmptyContent, stripUiAttrs, textOffsetOf } from './ui/canvas';
import { ensureCaretBlock } from './edit/nav';
import { InputRouter } from './edit/input';
import { spaceHooks } from './edit/dom';
import { flags } from './edit/flags';
import { cutSelection, dropFromCanvas, installStructuralInput, pasteTransfer } from './edit/structural';
import { compositionEnd, compositionStart, insertContentAt, insertPlainText, installTypingInput, isComposing, savedForm, spaceCtx } from './edit/typing';
import type { StoredMarks } from './edit/marks';
import { elementAt, isCollapsed, resolveSel, writeSel, type Sel } from './edit/position';
import { validate } from './edit/schema';
import { normalise, type NormaliseCtx } from './edit/normalise';
import { normaliseSel } from './edit/sel-points';
import { serialiseCol } from './edit/serialise';
import { Transaction, savedSel, touchedByMutations, type EditOptions, type Tr } from './edit/transaction';
import { CanvasDrag } from './ui/drag';
import { deepActiveElement } from './ui/dialog';
import { h, isMac } from './ui/dom';
import { icon } from './ui/icons';
import { ImageBar } from './ui/imagebar';
import { captionAt, insertCaptionText, markNewTables, styleNewTables } from './commands/table';
import { Announcer } from './ui/live';
import { closeMenus, openMenu, placeMenus } from './ui/menu';
import { Toolbar, describeShortcut } from './ui/toolbar';
import { builtinPlugins } from './plugins/index';
import { checkPage, type CheckOptions } from './plugins/checker';
import type { Issue } from './a11y/page-check';
import { textareaCodeEditor } from './ui/code-editor';
import { editorAI, queuedProvider, type EditorAI } from './ai';
import type { InsertAt } from './commands/structure';

/** Where focus goes after a change. For a column, `offset` puts the caret after that many characters of its text. */
export type FocusTarget = { kind: 'row-handle' | 'col-handle' | 'col'; id: string; atStart?: boolean; offset?: number } | null;

export interface ApplyOptions {
	focus?: FocusTarget | ((doc: Doc) => FocusTarget);
	announce?: string | ((doc: Doc) => string);
	/** Typing that follows in the same column (with this key) joins the same undo step. */
	mergeKey?: string;
}

type Listener = (detail?: unknown) => void;

export const DEFAULT_FONTS: NamedValue[] = [
	{ name: 'Sans serif', value: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif' },
	{ name: 'Serif', value: 'Georgia, "Times New Roman", serif' },
	{ name: 'Monospace', value: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
	{ name: 'Rounded', value: '"Trebuchet MS", "Segoe UI", sans-serif' },
];

export const DEFAULT_SIZES: NamedValue[] = [
	{ name: 'Small', value: '0.875rem' },
	{ name: 'Normal', value: '1rem' },
	{ name: 'Large', value: '1.25rem' },
	{ name: 'Larger', value: '1.5rem' },
	{ name: 'Huge', value: '2rem' },
];

/** Text colours with at least 4.5:1 contrast on white. */
/**
 * The colour palette: five hues as a pale tint, the colour and a dark shade
 * (rows of five), then greys from white to black. A site's own palette
 * replaces it with the `colors` option.
 */
export const DEFAULT_COLORS: NamedValue[] = [
	{ name: 'Light green', value: '#c8ecd3' },
	{ name: 'Light yellow', value: '#fbefb7' },
	{ name: 'Light red', value: '#f6c9c3' },
	{ name: 'Light purple', value: '#e6d0f2' },
	{ name: 'Light blue', value: '#c9def2' },
	{ name: 'Green', value: '#2f9e57' },
	{ name: 'Yellow', value: '#f2c12e' },
	{ name: 'Red', value: '#d93a2b' },
	{ name: 'Purple', value: '#9b51e0' },
	{ name: 'Blue', value: '#2f7fd8' },
	{ name: 'Dark green', value: '#1e6b3a' },
	{ name: 'Dark yellow', value: '#a86f0a' },
	{ name: 'Dark red', value: '#9c2a1f' },
	{ name: 'Dark purple', value: '#6b2fa0' },
	{ name: 'Dark blue', value: '#1f4f8f' },
	{ name: 'White', value: '#ffffff' },
	{ name: 'Light grey', value: '#d1d5db' },
	{ name: 'Grey', value: '#8a94a3' },
	{ name: 'Dark grey', value: '#4b5563' },
	{ name: 'Black', value: '#000000' },
];

interface ResolvedOptions extends EditorOptions {
	converter: string;
	stylesheets: string[];
	bodyClass: string;
	fonts: NamedValue[];
	fontSizes: NamedValue[];
	colors: NamedValue[];
	theme: 'auto' | 'light' | 'dark';
	skin: Skin;
	breakpoint: Exclude<Breakpoint, 'base'>;
	height: string;
	minHeight: string;
	label: string;
	rawMarkers: boolean;
	fluidImages: boolean;
	codeBlocks: boolean;
	htmlSource: boolean;
}

/** Whether a block would add HTML or JavaScript code. */
function blockHasCode(b: Block): boolean {
	return typeof b.rows === 'string' ? SCRIPTY.test(b.rows) : codeIn(b.rows).length > 0;
}

/** Parse "Mod+Shift+7" and test a keyboard event against it. */
export function matchShortcut(shortcut: string, e: KeyboardEvent): boolean {
	const parts = shortcut.split('+');
	const key = parts.pop()!;
	const want = { mod: parts.includes('Mod'), shift: parts.includes('Shift'), alt: parts.includes('Alt') };
	const mod = isMac ? e.metaKey : e.ctrlKey;
	if (mod !== want.mod || e.shiftKey !== want.shift || e.altKey !== want.alt) return false;
	if (isMac && e.ctrlKey && want.mod) return false;
	const codes: Record<string, string> = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ',': 'Comma', '.': 'Period', '/': 'Slash', ';': 'Semicolon' };
	let code = codes[key];
	if (!code) code = /^\d$/.test(key) ? 'Digit' + key : /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key;
	return e.code === code || (e.code === '' && e.key.toLowerCase() === key.toLowerCase());
}

export class Editor {
	readonly root: HTMLElement;
	readonly options: ResolvedOptions;
	readonly history = new History();
	readonly commands = new Map<string, Command>();
	readonly toolbar: Toolbar;
	readonly canvas: Canvas;
	readonly live: Announcer;
	/** Dragging rows, columns and column boundaries in the canvas. */
	readonly drag: CanvasDrag;
	readonly ready: Promise<void>;
	doc: Doc;
	converter: Converter;
	media: MediaProvider | null;
	/** The AI assistant, when the host gives one (queued: one request at a time). */
	assistant: AssistantProvider | null;
	/** The host's view of the assistant: what it can do and general requests. null without one. */
	readonly ai: EditorAI | null;
	blocks: Block[] = [];
	handleActions: HandleAction[] = [];
	/** Items plugins add to the Insert menu. */
	insertItems: InsertItem[] = [];
	/** Additions to the image dialog from plugins. */
	imageDialogHooks: ImageDialogHook[] = [];
	private plugins = new Set<string>();
	pasteFilters: PasteFilter[] = [];
	codeEditor: CodeEditorFactory;
	activeRow: string | null = null;
	activeCol: string | null = null;
	selectedImage: HTMLImageElement | null = null;
	/** Tools for the selected image: the floating image bar and resize handles. */
	readonly imageBar: ImageBar;
	/** Other contextual bars (the table bar) that Alt+F10 moves into. */
	private contextBars: Array<() => boolean> = [];
	isReady = false;
	/** How the site switches light/dark, or null when the preview isn't available. */
	siteTheme: SiteTheme | null = null;
	/** The colour mode the canvas shows the site in. */
	colorMode: ColorMode = 'light';
	/** Draft recovery (the drafts option): clear() after a confirmed save. A no-op when drafts are off. */
	drafts: EditorDrafts = Object.freeze({ clear: () => Promise.resolve(), flush: () => Promise.resolve() });

	private target: HTMLElement;
	private textarea: HTMLTextAreaElement | null = null;
	private listeners = new Map<string, Set<Listener>>();
	private cleanups: Array<() => void> = [];
	private panels = new Map<string, { panel: Panel; el: HTMLElement; built: boolean }>();
	private panelHost: HTMLElement;
	private openPanelId: string | null = null;
	private fitPanel: () => void = () => {};
	private panelReturn: HTMLElement | null = null;
	/**
	 * Non-zero while a transaction runs (edit, runText): selectionchange and
	 * input handlers return at once, so events the transaction's own DOM
	 * changes fire are not taken for the author's.
	 */
	locked = 0;
	/** Stored marks (CORE-PLAN 2.6, phase P3): formatting to apply to the next text typed at the caret. */
	storedMarks: StoredMarks | null = null;
	/** Routes the canvas's beforeinput and input events (src/edit/input.ts). */
	readonly input: InputRouter;
	/** The selection before the native edit being made (beforeinput), as saved positions, for undo to put it back. */
	private caretBefore: { col: string; sel: Sel | null } | null = null;
	/** The selection before a key made a typing line to type in (onCanvasKeyDown): the "before" of the typing that follows. */
	private spotBefore: { col: string; sel: Sel | null } | null = null;
	/** The column's span styles before a browser edit that can join blocks (see tidySpans). */
	private spanSnap: { col: string; snap: SpanSnapshot } | null = null;
	private syncTimer = 0;
	private destroyed = false;

	constructor(target: HTMLElement, opts: EditorOptions = {}) {
		this.target = target;
		this.options = {
			...opts,
			converter: opts.converter ?? 'fusioncss',
			stylesheets: opts.stylesheets ?? [],
			bodyClass: opts.bodyClass ?? '',
			fonts: opts.fonts ?? DEFAULT_FONTS,
			fontSizes: opts.fontSizes ?? DEFAULT_SIZES,
			colors: opts.colors ?? DEFAULT_COLORS,
			theme: opts.theme ?? 'auto',
			skin: skinName(opts.skin),
			breakpoint: opts.breakpoint ?? 'md',
			height: opts.height ?? 'auto',
			minHeight: opts.minHeight ?? '320px',
			label: opts.label ?? 'Page editor',
			rawMarkers: opts.rawMarkers !== false,
			fluidImages: opts.fluidImages !== false,
			codeBlocks: opts.codeBlocks !== false,
			htmlSource: opts.htmlSource !== false,
			statusbar: opts.statusbar !== false,
		};
		this.converter = this.resolveConverter(this.options.converter);
		this.media = opts.media ?? null;
		this.assistant = opts.assistant ? queuedProvider(opts.assistant) : null;
		this.ai = this.assistant ? editorAI(this.assistant, () => this.canvas?.doc?.documentElement.lang || document.documentElement.lang || 'en') : null;
		this.codeEditor = opts.codeEditor ?? textareaCodeEditor;
		this.input = new InputRouter({ beforeInput: (e) => this.legacyBeforeInput(e), input: (e) => this.legacyInput(e) });
		// Undo and redo from the browser (a context menu, a shake): always the editor's own
		this.input.onBeforeInput(['historyUndo', 'historyRedo'], (e) => {
			e.preventDefault();
			if (e.inputType === 'historyUndo') this.undo();
			else this.redo();
			return true;
		});
		// Enter, line breaks, deletes over blocks and ranges, cut, paste and drop: the editor's own (flag `input`)
		installStructuralInput(this);
		// The author's no-break spaces stay as they are when text is inserted after them (until P6)
		spaceHooks.authored = authorSpaces;
		// Formatting input types and typing with stored marks (phase P3, flag marks)
		installMarkInput(this);
		// Typing, input methods and spaces (phase P6, flag typing)
		installTypingInput(this);

		let initial = opts.value;
		if (target instanceof HTMLTextAreaElement) {
			this.textarea = target;
			initial ??= target.value;
		} else {
			initial ??= target.innerHTML;
		}
		this.doc = this.fitDoc(initial && initial.trim() ? loadHTML(initial, this.converter) : emptyDoc());

		// Chrome: toolbar, then the canvas and side panel, then the live region.
		this.root = h('div', {
			className: 'bf-editor',
			role: 'region',
			'aria-label': this.options.label,
			'data-bf-theme': this.options.theme,
			'data-bf-skin': this.options.skin,
		});
		const header = h('div', { className: 'bf-header' });
		const main = h('div', { className: 'bf-main' });
		const stage = h('div', { className: 'bf-stage' });
		this.panelHost = h('aside', { className: 'bf-panel', hidden: true });
		main.append(stage, this.panelHost);
		this.root.append(header, main);
		this.live = new Announcer(this.root);
		this.toolbar = new Toolbar(this, header, `${this.options.label} toolbar`);

		// A click on the page outside the editor (not on its toasts) ends the
		// current row, as a click outside the rows does
		const outside = (e: PointerEvent) => {
			const t = e.target as Element | null;
			if (!t || this.root.contains(t) || t.closest?.('.bf-toasts')) return;
			this.deselect();
		};
		document.addEventListener('pointerdown', outside, true);
		this.cleanups.push(() => document.removeEventListener('pointerdown', outside, true));
		this.drag = new CanvasDrag(this);

		// The side panel sticks below the toolbar, whose height changes as it
		// wraps (and is 0 when the toolbar scrolls away on narrow screens).
		if (typeof ResizeObserver !== 'undefined') {
			const measure = () => {
				const sticky = getComputedStyle(header).position === 'sticky';
				this.root.style.setProperty('--bf-header-h', `${sticky ? Math.ceil(header.getBoundingClientRect().height) : 0}px`);
				this.syncScrollMargin();
			};
			const ro = new ResizeObserver(measure);
			ro.observe(header);
			ro.observe(this.root);
			this.cleanups.push(() => ro.disconnect());
		}

		// Near the end of the editor there is less room below the toolbar than
		// the panel's height: shrink it to fit rather than slide under the toolbar.
		let roomFrame = 0;
		const fitPanel = () => {
			roomFrame = 0;
			if (this.panelHost.hidden) return;
			const below = header.getBoundingClientRect().bottom;
			const end = main.getBoundingClientRect().bottom;
			this.root.style.setProperty('--bf-panel-room', `${Math.max(120, Math.floor(end - Math.max(below, main.getBoundingClientRect().top)))}px`);
		};
		const onScroll = () => {
			if (!roomFrame && !this.panelHost.hidden) roomFrame = requestAnimationFrame(fitPanel);
		};
		document.addEventListener('scroll', onScroll, { capture: true, passive: true });
		window.addEventListener('resize', onScroll, { passive: true });
		this.fitPanel = fitPanel;
		this.cleanups.push(() => {
			document.removeEventListener('scroll', onScroll, { capture: true });
			window.removeEventListener('resize', onScroll);
			cancelAnimationFrame(roomFrame);
		});

		if (this.textarea) {
			this.textarea.hidden = true;
			this.textarea.insertAdjacentElement('afterend', this.root);
			const form = this.textarea.form;
			if (form) {
				const sync = () => this.syncTextarea();
				form.addEventListener('submit', sync, true);
				form.addEventListener('formdata', sync);
				this.cleanups.push(() => {
					form.removeEventListener('submit', sync, true);
					form.removeEventListener('formdata', sync);
				});
			}
		} else {
			target.textContent = '';
			target.appendChild(this.root);
		}

		this.canvas = new Canvas(this, stage, {
			stylesheets: this.options.stylesheets,
			bodyClass: this.options.bodyClass,
			canvasCss: opts.canvasCss ?? '',
			lang: opts.lang ?? document.documentElement.lang ?? 'en',
			dir: opts.dir ?? 'ltr',
			title: `${this.options.label} content`,
		});
		this.canvas.setSkin(this.options.skin);
		if (this.options.height === 'auto') this.canvas.iframe.style.minHeight = this.options.minHeight;
		else this.canvas.iframe.style.height = this.options.height;

		this.imageBar = new ImageBar(this);
		this.cleanups.push(() => this.imageBar.destroy());

		// Chrome keyboard shortcuts (undo/redo etc.) outside the canvas too.
		this.root.addEventListener('keydown', (e) => this.onChromeKeyDown(e));

		for (const p of [...builtinPlugins(this.options), ...(opts.plugins ?? [])]) this.use(p);
		this.colorMode = opts.colorMode === 'dark' ? 'dark' : 'light';
		this.refreshSiteTheme();
		this.toolbar.build(this.options.toolbar);

		this.ready = this.canvas.ready.then(() => {
			if (this.destroyed) return;
			this.canvas.setGridStylesheet(this.converter.stylesheet ?? '');
			this.renderCanvas();
			this.syncScrollMargin();
			this.isReady = true;
			// Stylesheets have loaded: prefers-color-scheme rules can be seen now
			this.refreshSiteTheme();
			this.syncTextarea();
			this.emit('ready');
		});
	}

	/* ================================================== public API */

	/** Install a plugin. */
	use(plugin: Plugin): void {
		// Once each: a plugin both registered globally and passed in options installs once
		if (this.plugins.has(plugin.id)) return;
		this.plugins.add(plugin.id);
		const off = plugin.install(this);
		if (typeof off === 'function') this.cleanups.push(off);
	}

	getHTML(): string {
		return this.converter.render(this.doc, { rawMarkers: this.options.rawMarkers });
	}

	/** Replace the content. Markup from any known framework is converted. */
	setHTML(html: string, opts: { label?: string } = {}): void {
		const next = html.trim() ? loadHTML(html, this.converter) : emptyDoc();
		this.replaceDoc(this.fitDoc(next), opts.label ?? 'Replace content');
	}

	/** Words, characters and reading time (200 words a minute) of the text in rich columns. */
	wordCount(): WordCount {
		return docWordCount(this.doc);
	}

	getDoc(): Doc {
		return clone(this.doc);
	}

	setDoc(doc: Doc, opts: { label?: string } = {}): void {
		this.replaceDoc(this.fitDoc(clone(doc)), opts.label ?? 'Replace content');
	}

	private replaceDoc(next: Doc, label: string): void {
		const before = this.doc;
		this.doc = next;
		this.history.record(label, before, next);
		this.renderCanvas();
		this.changed();
	}

	/**
	 * Work out how the site switches light/dark: the siteTheme option, the
	 * converter's convention, or prefers-color-scheme rules in the canvas
	 * stylesheets. Emits 'sitethemechange' when that changes.
	 */
	refreshSiteTheme(): void {
		const opt = this.options.siteTheme;
		let next: SiteTheme | null;
		if (opt === false) next = null;
		else if (opt) next = opt;
		else next = this.converter.siteTheme ?? (this.canvas?.usesColorSchemeMedia() ? 'media' : null);
		const changed = next !== this.siteTheme;
		this.siteTheme = next;
		if (!next) this.colorMode = 'light';
		this.canvas?.setColorMode(next, this.colorMode);
		if (changed) this.emit('sitethemechange', { available: !!next });
	}

	/** Preview the site in light or dark mode (only the canvas; content is unchanged). */
	setColorMode(mode: ColorMode): void {
		if (!this.siteTheme || mode === this.colorMode) return;
		this.colorMode = mode;
		this.canvas.setColorMode(this.siteTheme, mode);
		this.canvas.fitHeight();
		this.toolbar.update();
		this.emit('colormodechange', { mode });
	}

	/** Columns in the grid being edited (the converter's, 12 by default). */
	get columns(): number {
		return this.converter.columns ?? DEFAULT_COLUMNS;
	}

	/**
	 * A registered converter, built for the `columns` option when that
	 * differs from the converter's own grid size.
	 */
	private resolveConverter(id: string): Converter {
		const conv = getConverter(id);
		if (!conv) throw new Error(`BlockFusion: unknown converter "${id}"`);
		const want = this.options.columns;
		if (!want || want === (conv.columns ?? DEFAULT_COLUMNS)) return conv;
		if (!conv.withColumns) {
			console.warn(`BlockFusion: converter "${id}" has a fixed grid, ignoring columns: ${want}`);
			return conv;
		}
		return conv.withColumns(want);
	}

	/** Bring a document to the grid size being edited. */
	private fitDoc(doc: Doc): Doc {
		return columnsOf(doc) === this.columns ? doc : scaleDoc(doc, this.columns);
	}

	/**
	 * Switch the output framework. The content is re-rendered in its markup,
	 * and spans are rescaled when the new grid has a different column count.
	 */
	setConverter(id: string, opts: { stylesheets?: string[]; bodyClass?: string } = {}): void {
		const conv = this.resolveConverter(id);
		this.converter = conv;
		this.options.converter = id;
		// A copy: history entries share the current document
		this.doc = clone(this.fitDoc(this.doc));
		if (opts.stylesheets) this.setStylesheets(opts.stylesheets);
		if (opts.bodyClass !== undefined) this.setBodyClass(opts.bodyClass);
		this.canvas.setGridStylesheet(conv.stylesheet ?? '');
		this.refreshSiteTheme();
		this.renderCanvas();
		this.announce(`Framework changed to ${conv.name}`);
		this.emit('converterchange', { id });
		this.changed();
	}

	setStylesheets(list: string[]): void {
		this.options.stylesheets = list;
		this.canvas.setStylesheets(list);
	}

	setBodyClass(cls: string): void {
		this.options.bodyClass = cls;
		this.canvas.setBodyClass(cls);
	}

	setTheme(theme: 'auto' | 'light' | 'dark'): void {
		this.options.theme = theme;
		this.root.setAttribute('data-bf-theme', theme);
	}

	/**
	 * Change the skin (the look of the toolbar, menus and dialogs) without
	 * recreating the editor. Works with either theme.
	 */
	setSkin(skin: Skin): void {
		const name = skinName(skin);
		if (name === this.options.skin) return;
		this.options.skin = name;
		this.root.setAttribute('data-bf-skin', name);
		this.canvas.setSkin(name);
		// Bars and the open menu sit by things that have changed size: place them again
		this.imageBar.place();
		this.emit('skinchange', { skin: name });
		placeMenus();
		// and again once the toolbar has refitted its buttons to the new size
		requestAnimationFrame(() => requestAnimationFrame(() => placeMenus()));
	}

	setMediaProvider(media: MediaProvider | null): void {
		this.media = media;
	}

	setCodeEditor(factory: CodeEditorFactory): void {
		this.codeEditor = factory;
	}

	addPasteFilter(fn: PasteFilter): () => void {
		this.pasteFilters.push(fn);
		return () => (this.pasteFilters = this.pasteFilters.filter((f) => f !== fn));
	}

	on(event: string, fn: Listener): () => void {
		if (!this.listeners.has(event)) this.listeners.set(event, new Set());
		this.listeners.get(event)!.add(fn);
		return () => this.off(event, fn);
	}

	off(event: string, fn: Listener): void {
		this.listeners.get(event)?.delete(fn);
	}

	emit(event: string, detail?: unknown): void {
		for (const fn of Array.from(this.listeners.get(event) ?? [])) {
			try {
				fn(detail);
			} catch (err) {
				console.error(err);
			}
		}
	}

	undo(): void {
		this.storedMarks = null;
		const e = this.history.undo();
		if (!e) return this.announce('Nothing to undo');
		if (e.text) this.restoreText(e.text.map((c) => [c.col, c.before] as const).reverse(), `Undone: ${e.label}`, e.caret?.before);
		else this.restore(e.before!, `Undone: ${e.label}`, e.caret?.before);
	}

	redo(): void {
		this.storedMarks = null;
		const e = this.history.redo();
		if (!e) return this.announce('Nothing to redo');
		if (e.text) this.restoreText(e.text.map((c) => [c.col, c.after] as const), `Redone: ${e.label}`, e.caret?.after);
		else this.restore(e.after!, `Redone: ${e.label}`, e.caret?.after);
	}

	announce(message: string): void {
		this.live.say(message);
	}

	/**
	 * Show a short message as a toast at the bottom right of the window, and
	 * announce it.
	 * An info message goes by itself after 6 seconds (an error stays until dismissed), waits while the
	 * pointer or focus is on it, and can be dismissed. A message with the
	 * same `key` replaces the last one; clearNotices(key) removes them.
	 */
	notify(message: string, kind: 'info' | 'error' = 'info', opts: { key?: string } = {}): void {
		// The host's own notifications, when it gives them
		if (this.options.notify) {
			if (opts.key) this.clearNotices(opts.key);
			const remove = this.options.notify(message, kind, opts);
			if (typeof remove === 'function') this.hostNotices.push({ key: opts.key, remove });
			return;
		}
		this.announce(message);
		const host = toastHost();
		if (opts.key) this.clearNotices(opts.key);
		const close = h('button', { type: 'button', className: 'bf-btn bf-btn-icon', 'aria-label': 'Dismiss message' });
		close.innerHTML = icon('close');
		const el = h('div', { className: `bf-toast bf-toast-${kind}`, 'data-key': opts.key ?? null }, h('p', {}, message), close);
		// The toast lives on the page, outside the editor: give it the editor's colours (light or dark)
		const cs = getComputedStyle(this.root);
		for (const v of ['--bf-surface', '--bf-surface-3', '--bf-fg', '--bf-border-strong', '--bf-danger', '--bf-shadow', '--bf-focus', '--bf-control']) el.style.setProperty(v, cs.getPropertyValue(v));
		el.style.colorScheme = cs.colorScheme;
		(el as HTMLElement & { _bfEditor?: Editor })._bfEditor = this;
		let timer = 0;
		const remove = () => {
			clearTimeout(timer);
			// A dismissed (or pushed out) toast that has focus hands it back to the editor
			const hadFocus = el.contains(document.activeElement);
			el.remove();
			if (hadFocus) this.focusCanvas();
		};
		(el as HTMLElement & { _bfRemove?: () => void })._bfRemove = remove;
		const arm = () => {
			clearTimeout(timer);
			// An error stays until dismissed, so it can't be missed
			if (kind !== 'error') timer = window.setTimeout(remove, 6000);
		};
		close.addEventListener('click', remove);
		// Wait while someone is reading or about to dismiss it
		el.addEventListener('pointerenter', () => clearTimeout(timer));
		el.addEventListener('pointerleave', arm);
		el.addEventListener('focusin', () => clearTimeout(timer));
		el.addEventListener('focusout', arm);
		host.append(el);
		// At most three at once
		while (host.children.length > 3) {
			const old = host.firstElementChild as HTMLElement & { _bfRemove?: () => void };
			if (old._bfRemove) old._bfRemove();
			else old.remove();
		}
		arm();
	}

	/** Remove functions for messages shown by the host's notify. */
	private hostNotices: Array<{ key?: string; remove: () => void }> = [];

	/** Remove this editor's toasts: those with a key, or all of them. */
	clearNotices(key?: string): void {
		this.hostNotices = this.hostNotices.filter((n) => {
			if (key && n.key !== key) return true;
			try {
				n.remove();
			} catch {
				/* already gone */
			}
			return false;
		});
		for (const t of Array.from(document.querySelectorAll<HTMLElement>('.bf-toasts > .bf-toast'))) {
			if ((t as HTMLElement & { _bfEditor?: Editor })._bfEditor === this && (!key || t.dataset.key === key)) t.remove();
		}
	}

	/**
	 * What covers the top of the canvas (the sticky toolbar and any host bar
	 * above it), as a scroll margin in the canvas, so a handle or column
	 * brought into view is not hidden under the toolbar (WCAG 2.4.11).
	 */
	syncScrollMargin(): void {
		const root = this.canvas?.doc?.documentElement;
		if (!root) return;
		// Only when the canvas grows with its content and the page scrolls it;
		// a fixed-height canvas scrolls inside itself, under nothing
		const header = this.root.querySelector<HTMLElement>('.bf-header');
		let cover = 0;
		if (header && this.options.height === 'auto') {
			const cs = getComputedStyle(header);
			// The resolved top (the host's --bf-sticky-top, whatever its units) plus the header
			if (cs.position === 'sticky') cover = (parseFloat(cs.top) || 0) + header.getBoundingClientRect().height;
		}
		root.style.setProperty('--bf-cover-top', `${Math.ceil(cover)}px`);
	}

	/** Focus the editor: the active column, else the first one, else the add bar. */
	focus(): void {
		this.focusCanvas();
	}

	/** Focus the canvas: the active column, else the first one (at its start, or its end with `atEnd`), else the empty page's typing area. */
	focusCanvas(atEnd = false): void {
		if (this.activeCol && this.canvas.content(this.activeCol)) {
			if (this.canvas.selectionCol === this.activeCol) this.canvas.restoreSelection();
			else this.canvas.focusCol(this.activeCol);
			return;
		}
		const first = this.doc.rows.find((r) => r.cols.some((c) => c.kind === 'rich'));
		const col = first?.cols.find((c) => c.kind === 'rich');
		if (col) this.canvas.focusCol(col.id, !atEnd);
		// An empty page: its typing area
		else if (!this.canvas.focusCol(PENDING_COL, true)) this.canvas.doc?.querySelector<HTMLElement>('.bf-handle, .bf-addbar button')?.focus();
	}

	exec(id: string, arg?: unknown): void {
		const cmd = this.commands.get(id);
		if (!cmd) {
			console.warn(`BlockFusion: unknown command "${id}"`);
			return;
		}
		if (cmd.isEnabled && !cmd.isEnabled(this)) return;
		void cmd.run(this, arg);
	}

	registerCommand(cmd: Command): void {
		this.commands.set(cmd.id, cmd);
	}

	addToolbarItem(item: ToolbarItem, where?: { before?: string; after?: string }): void {
		this.toolbar.add(item, where);
		if (this.isReady) this.toolbar.build(this.options.toolbar);
	}

	removeToolbarItem(id: string): void {
		this.toolbar.remove(id);
		if (this.isReady) this.toolbar.build(this.options.toolbar);
	}

	/**
	 * Add a contextual bar that Alt+F10 moves into from the canvas: `enter`
	 * focuses it and returns true, or returns false (not showing, or focus is
	 * already there) to let the main toolbar take the key. Returns a remover.
	 */
	addContextBar(enter: () => boolean): () => void {
		this.contextBars.push(enter);
		return () => (this.contextBars = this.contextBars.filter((b) => b !== enter));
	}

	/** Add an item to the toolbar's Insert menu (replacing one with the same id). */
	addInsertItem(item: InsertItem): void {
		this.insertItems = [...this.insertItems.filter((i) => i.id !== item.id), item].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
	}

	/** The styles the link dialog offers: the `linkStyles` option, else the framework's own. */
	linkStyles(): NamedValue[] {
		return this.options.linkStyles ?? this.converter.linkStyles ?? [];
	}

	/** The table styles Table properties offers: the `tableStyles` option, else the framework's own. */
	tableStyles(): NamedValue[] {
		return this.options.tableStyles ?? this.converter.tableStyles ?? [];
	}

	addHandleAction(action: HandleAction): void {
		this.handleActions = this.handleActions.filter((a) => a.id !== action.id);
		this.handleActions.push(action);
	}

	addBlocks(input: Block[] | unknown[]): void {
		// Blocks may be written in the short JSON form; fill in the defaults
		// Without code blocks, a block that would add code isn't offered
		const blocks = (input as unknown[]).map(normalizeBlock).filter((b): b is Block => b !== null && (this.options.codeBlocks || !blockHasCode(b)));
		const ids = new Set(blocks.map((b) => b.id));
		this.blocks = [...this.blocks.filter((b) => !ids.has(b.id)), ...blocks];
		this.emit('blockschange');
	}

	/** Fetch blocks (a JSON array) from a URL and add them. */
	async loadBlocks(url: string): Promise<void> {
		try {
			const res = await fetch(url, { credentials: 'same-origin' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data = await res.json();
			this.addBlocks(Array.isArray(data) ? data : data.blocks ?? []);
		} catch (err) {
			console.error('BlockFusion: could not load blocks from', url, err);
			this.notify('The block library could not be loaded.', 'error');
		}
	}

	/* ------------------------------------------------------ panels */

	addPanel(panel: Panel): void {
		const titleId = `bf-panel-${panel.id}`;
		const closeBtn = h('button', { type: 'button', className: 'bf-btn bf-btn-icon', 'aria-label': `Close ${panel.title}`, onclick: () => this.closePanel() });
		closeBtn.innerHTML = icon('close');
		const el = h(
			'section',
			{ className: 'bf-panel-section', 'aria-labelledby': titleId, hidden: true, 'data-panel': panel.id },
			h('div', { className: 'bf-panel-header' }, h('h2', { id: titleId, className: 'bf-panel-title' }, panel.title), closeBtn),
			h('div', { className: 'bf-panel-body' }),
		);
		el.addEventListener('keydown', (e) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				this.closePanel();
			}
		});
		this.panelHost.append(el);
		this.panels.set(panel.id, { panel, el, built: false });
	}

	get openPanel(): string | null {
		return this.openPanelId;
	}

	togglePanel(id: string): void {
		if (this.openPanelId === id) this.closePanel();
		else this.showPanel(id);
	}

	showPanel(id: string): void {
		const p = this.panels.get(id);
		if (!p) return;
		if (this.openPanelId !== id) this.panelReturn = deepActiveElement();
		for (const other of this.panels.values()) other.el.hidden = other !== p;
		if (!p.built) {
			p.panel.render(p.el.querySelector('.bf-panel-body') as HTMLElement, this);
			p.built = true;
		}
		this.panelHost.hidden = false;
		this.root.classList.add('bf-panel-open');
		this.fitPanel();
		this.openPanelId = id;
		p.panel.onOpen?.(this);
		const first = p.el.querySelector<HTMLElement>('.bf-panel-body input, .bf-panel-body select, .bf-panel-body button');
		(first ?? p.el.querySelector<HTMLElement>('button'))?.focus();
		this.toolbar.update();
	}

	closePanel(): void {
		if (!this.openPanelId) return;
		this.panelHost.hidden = true;
		this.root.classList.remove('bf-panel-open');
		this.openPanelId = null;
		this.toolbar.update();
		const back = this.panelReturn;
		this.panelReturn = null;
		if (back?.isConnected) back.focus();
		else this.toolbar.focus();
	}

	destroy(): void {
		if (this.destroyed) return;
		this.syncTextarea();
		this.destroyed = true;
		closeMenus();
		this.drag.destroy();
		this.toolbar.destroy();
		for (const fn of this.cleanups.reverse()) {
			try {
				fn();
			} catch (err) {
				console.error(err);
			}
		}
		this.clearNotices();
		this.canvas.destroy();
		this.live.destroy();
		this.root.remove();
		if (this.textarea) this.textarea.hidden = false;
		else this.target.innerHTML = this.getHTML();
		this.emit('destroy');
		this.listeners.clear();
	}

	/* ================================================== changes */

	/**
	 * Run a structural change as one history step. The mutator works on a
	 * draft copy; returning false cancels the change.
	 */
	apply(label: string, mutate: (draft: Doc) => boolean | void, opts: ApplyOptions = {}): boolean {
		this.history.seal();
		const before = this.doc;
		const draft = clone(this.doc);
		if (mutate(draft) === false) return false;
		this.doc = draft;
		this.history.record(label, before, draft, { mergeKey: opts.mergeKey });
		this.renderCanvas();
		const focus = typeof opts.focus === 'function' ? opts.focus(draft) : opts.focus;
		if (focus) this.focusTarget(focus);
		const msg = typeof opts.announce === 'function' ? opts.announce(draft) : opts.announce;
		// An empty message: the caller reports it itself (the assistant's chat log)
		if (msg !== '') this.announce(msg ?? label);
		this.changed();
		return true;
	}

	/**
	 * The transaction entry point (CORE-PLAN 2.2): run a text edit in the
	 * column holding the selection as one history step.
	 *
	 * `fn` gets a `Tr` with the resolved selection. It changes the column's DOM,
	 * marks what it changed (`tr.touch`, `tr.created`) and sets where the
	 * selection ends (`tr.setSel`); returning false aborts (fn must not have
	 * changed anything). Then, always in this order: the touched blocks are
	 * normalised (src/edit/normalise.ts, keeping the selection), the selection
	 * is written once, the column is serialised into the model and one history
	 * step is recorded with the selection before and after (undo and redo put
	 * the whole selection back), stored marks are cleared unless `fn` set them
	 * or `opts.keepMarks`, and the toolbar updates.
	 *
	 * Returns false when there is no selection in a text column (announced) or
	 * `fn` aborted.
	 */
	edit(label: string, fn: (tr: Tr) => void | false, opts: EditOptions = {}): boolean {
		return this.transact(label, fn, opts, false);
	}

	/**
	 * Insert plain text at the caret (replacing the selection) as one undo
	 * step, as typing would: spaces kept visible, stored marks applied. Several
	 * lines go in as a plain-text paste does (paragraphs at blank lines).
	 */
	insertText(text: string, label = 'Insert text'): boolean {
		return insertPlainText(this, text, label);
	}

	/** Insert HTML (or a fragment of the canvas document) in place of the selection, as one undo step. */
	insertContent(content: string | DocumentFragment, label = 'Insert'): boolean {
		return insertContentAt(this, content, label);
	}

	/**
	 * Run a text command in the column that last had the caret, as one
	 * history step. `fn` gets the canvas document with the selection restored.
	 *
	 * The compatibility wrapper for plugins: a transaction (see edit) whose fn
	 * calls the old-style `fn(doc, content, colId)`, which edits the DOM and its
	 * selection directly. What it changed is picked up by a MutationObserver,
	 * and the selection is read back from the DOM afterwards.
	 */
	runText(label: string, fn: (doc: Document, content: HTMLElement, colId: string) => void): boolean {
		return this.transact(label, (tr) => fn(tr.doc, tr.root, tr.col), {}, true);
	}

	private transact(label: string, fn: (tr: Tr) => void | false, opts: EditOptions, legacy: boolean): boolean {
		// 1. The selection: the live one when the canvas has focus in a column, else the stored one
		let raw = this.canvas.currentSel();
		if (opts.col && raw?.col !== opts.col) {
			const start = { block: [], offset: 0, gap: true as const };
			raw = this.canvas.content(opts.col) ? { col: opts.col, anchor: start, focus: start } : null;
		}
		if (!raw) {
			this.announce('Place the cursor in a text column first');
			return false;
		}
		const col = raw.col;
		const root = this.canvas.content(col)!;
		const doc = this.canvas.doc;
		// 3. Locked: events the edit's own changes fire are not the author's
		this.locked++;
		const observer = new MutationObserver(() => {});
		try {
			// 2. Resolved, except for legacy commands, which place their own caret from the selection as it is
			let sel = legacy ? raw : resolveSel(root, raw);
			const selBefore = savedSel(root, sel);
			if (opts.inserting && !legacy && isCollapsed(sel) && sel.anchor.gap) {
				const p = ensureCaretBlock(root, sel.anchor);
				sel = { col, anchor: p, focus: p };
			}
			// 4. A new history step, unless typing carries on (the history decides: same kind, column and caret)
			const mergeKey = opts.merge ? `${opts.merge}:${col}` : undefined;
			if (!mergeKey) this.history.seal();
			// The iframe keeps its active element while focus is outside it (the
			// toolbar, a dialog): focus again unless the canvas really has focus
			if (doc.activeElement !== root || !doc.hasFocus()) root.focus({ preventScroll: true });
			if (legacy) writeSel(doc, sel);
			const tr = new Transaction(doc, root, col, sel, this.storedMarks);
			// The block the caret was in, for a legacy command that leaves it empty beside what it made
			const caretBlock = legacy && !sel.focus.gap ? elementAt(root, sel.focus.block) : null;
			observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
			if (fn(tr) === false) return false;
			// 5. Normalise what fn changed. A legacy command's own clean-up (the whole
			// column, as before) first; it placed the selection in the DOM itself
			let records = observer.takeRecords();
			if (legacy) {
				// The old whole-column clean-up (it removes the author's <p></p> too); with structural
				// input on, only the empty paragraphs the command itself left (execCommand's lists and blocks)
				if (!flags.input) normaliseContent(root);
				else dropEmptyParagraphs(root, [...touchedByMutations(root, records), ...(caretBlock && !caretBlock.contains(doc.getSelection()?.focusNode ?? null) ? [caretBlock] : [])]);
				if (!flags.typing) tidyEdgeSpaces(blocksAroundSelection(root));
				// Canonical tags in what the command changed only (the saved copy no longer does the whole column)
				if (flags.marks) semanticInlineIn(root, touchedByMutations(root, records));
				tr.setSel(this.canvas.selIn(col) ?? tr.sel);
				records = [...records, ...observer.takeRecords()];
			}
			const touched = [...new Set([...tr.touched, ...touchedByMutations(root, [...records, ...observer.takeRecords()])])].filter((n) => n.isConnected && root.contains(n));
			if (touched.length) {
				const space = spaceCtx(this, col, tr);
				const ctx = { root, created: tr.made, materialised: tr.materialised, ...space.ctx };
				const n = normaliseSel(touched, ctx, tr.sel);
				space.done();
				tr.setSel(n.sel);
				// A legacy command's selection is in the DOM already: written again only when normalising moved it
				if (legacy && n.changed) writeSel(doc, tr.sel);
				this.debugCheck(label, root, touched, ctx);
			}
			// 6. The selection, written once
			if (!legacy) writeSel(doc, tr.sel);
			this.canvas.sel = tr.sel;
			// 7, 8. Into the model, and one history step with the selection before and after
			this.commitCol(col, label, mergeKey, selBefore, savedSel(root, tr.sel));
			// 9. Stored marks last only as long as the op says
			if (tr.marksSet) this.storedMarks = tr.marks;
			else if (!opts.keepMarks) this.storedMarks = null;
		} finally {
			observer.disconnect();
			this.locked--;
		}
		// 10.
		marksChanged(this);
		this.toolbar.update();
		return true;
	}

	/**
	 * Check page's findings as data: problems and suggestions in the content,
	 * with contrast in the colour mode shown (see docs/accessibility.md).
	 */
	checkPage(opts?: CheckOptions): Issue[] {
		return checkPage(this, opts);
	}

	/** With options.debugEditing: the touched blocks checked against the schema, violations to console.error. */
	private debugCheck(label: string, root: Element, touched: readonly Node[], ctx?: Omit<NormaliseCtx, 'root'>): void {
		if (!this.options.debugEditing) return;
		for (const v of validate(root, { touched, ctx })) console.error(`BlockFusion: ${label}: ${v.rule} ${v.message}: ${v.html}`);
	}

	/**
	 * Changes the browser made in the canvas (native typing and deletes),
	 * collected between beforeinput and input so the input handler can
	 * normalise just the blocks they touched.
	 */
	private nativeChanges: MutationObserver | null = null;
	/** The records collected since the last beforeinput (the observer may deliver them before input fires). */
	private nativeRecords: MutationRecord[] | null = null;

	/**
	 * After a native edit: normalise the nodes the browser changed (the
	 * transaction's normalise step for the native route), keeping the
	 * selection. The selection is written back only when normalising moved
	 * something, so the browser's typing state is kept otherwise.
	 */
	private normaliseNative(colId: string, content: HTMLElement, extra: Node[] = []): void {
		const records = [...(this.nativeRecords ?? []), ...(this.nativeChanges?.takeRecords() ?? [])];
		this.nativeRecords = null;
		const touched = [...new Set([...touchedByMutations(content, records.filter((r) => content.contains(r.target))), ...extra.filter((n) => n.isConnected && content.contains(n))])];
		if (!touched.length) return;
		const sel = this.canvas.selIn(colId);
		// The provisional space (typing flag), or the author's no-break spaces kept in text nodes of their own (legacy)
		const space = spaceCtx(this, colId);
		const ctx = { root: content, ...space.ctx };
		if (!sel) normalise(touched, ctx);
		else {
			const n = normaliseSel(touched, ctx, sel);
			if (n.changed) writeSel(this.canvas.doc, n.sel);
		}
		space.done();
		this.debugCheck('Typing', content, touched.filter((t) => t.isConnected && content.contains(t)), space.ctx);
	}

	/**
	 * The native route's commit (CORE-PLAN 2.10): what the browser changed in
	 * a column (plus `touch`) normalised, and recorded as typing from the
	 * selection `was`. Used at the end of a composition.
	 */
	private commitNative(colId: string, label: string, was: Sel | null, touch: Node[] = []): void {
		const content = this.canvas.content(colId);
		if (content && colId !== PENDING_COL) {
			this.locked++;
			try {
				this.normaliseNative(colId, content, touch);
			} finally {
				this.locked--;
			}
		}
		this.commitCol(colId, label, colId === PENDING_COL ? 'typing:' : `typing:${colId}`, was);
	}

	/** Read a column's content from the canvas into the model (neutral classes). */
	readCol(colId: string): string | null {
		const el = this.canvas.content(colId);
		// (A provisional space that ends its block is saved as an ordinary space: src/edit/typing.ts)
		return el ? savedForm(this, colId, () => serialiseCol(el, this.converter)) : null;
	}

	/**
	 * A column's changed content into the model, as a history step holding
	 * that column's saved HTML before and after (no copy of the document).
	 * `was` and `now` are the selection before and after, as saved positions
	 * (see savedSel); without `now` the live selection is read. `mergeKey`
	 * (`typing:<col>` or `delete:<col>`) joins the open typing run when the
	 * caret carries on from where it ended (src/history/history.ts).
	 * Unchanged content records nothing.
	 */
	private commitCol(colId: string, label: string, mergeKey?: string, was?: Sel | null, now?: Sel | null, composing = false): void {
		if (colId === PENDING_COL) return this.startFromPending(mergeKey !== undefined);
		const html = this.readCol(colId);
		const ref = findCol(this.doc, colId);
		this.caretBefore = null;
		if (html === null || !ref || ref.col.html === html) return;
		const before = ref.col.html;
		ref.col.html = html;
		const root = this.canvas.content(colId)!;
		let after = now;
		if (after === undefined) {
			const live = this.canvas.selIn(colId);
			after = live && savedSel(root, live);
		}
		const caret = { col: colId, before: was ?? undefined, after: after ?? undefined };
		this.history.recordText(label, { col: colId, before, after: html }, { mergeKey, caret, composing });
		this.changed();
	}

	/**
	 * The empty page's typing area has content (typed, pasted, dropped,
	 * dictated): it becomes a real full-width row holding it, with the caret
	 * where it was, as one undo step. Typing straight on joins that step, so
	 * undo goes back to the empty page.
	 */
	private startFromPending(typing: boolean): void {
		const el = this.canvas.content(PENDING_COL);
		if (!el || this.doc.rows.length) return;
		const html = this.readCol(PENDING_COL) ?? '';
		const probe = el.ownerDocument.createElement('div');
		probe.innerHTML = html;
		if (!html || isEmptyContent(probe)) return;
		const sel = this.canvas.doc.getSelection();
		const offset = sel?.rangeCount && sel.focusNode && el.contains(sel.focusNode) ? textOffsetOf(el, sel.focusNode, sel.focusOffset) : undefined;
		const row = createRow([this.columns], this.options.breakpoint, '', this.columns);
		const col = row.cols[0];
		col.html = html;
		this.apply(
			'Add row',
			(d) => {
				insertRows(d, [row], 0);
				// Already the current column: moving focus into it doesn't end the undo step
				this.activeCol = col.id;
				this.activeRow = row.id;
			},
			{
				focus: { kind: 'col', id: col.id, offset },
				// Not mid-word while typing: the caret staying put says enough
				announce: typing ? '' : 'Row added',
				mergeKey: typing ? `typing:${col.id}` : undefined,
			},
		);
	}

	/** Typing with an input method: the empty page's typing area waits for the composed text. */
	onCanvasCompositionEnd(e: Event): void {
		// One step for the composition, normalised now it has ended; it joins the typing run before it
		// only where the caret carried on (`was` is the selection at compositionstart)
		if (flags.typing && compositionEnd(this, e, (col, was, touch) => this.commitNative(col, 'Typing', was, touch))) return;
		if (this.canvas.colOf(e.target as Node) === PENDING_COL) this.commitCol(PENDING_COL, 'Typing', 'typing:');
		// Composed into stored marks: the caret's placeholder goes, as part of the same typing step
		const col = endComposition(this);
		if (col && col !== PENDING_COL) this.commitCol(col, 'Typing', `typing:${col}`, undefined, undefined, true);
	}

	/** Undo from the toolbar (or a chat's undo button) keeps focus there, so it can be pressed again. */
	private focusOutside(): boolean {
		const active = deepActiveElement();
		return !!active && active.ownerDocument === document && active !== document.body;
	}

	/**
	 * Undo or redo of a text entry: each column's HTML put back, in the model
	 * and in its content element, nothing else touched or copied.
	 */
	private restoreText(cols: ReadonlyArray<readonly [string, string]>, message: string, caret?: Sel): void {
		marksChanged(this);
		const keepFocus = this.focusOutside();
		let last: string | null = null;
		for (const [id, html] of cols) {
			const ref = findCol(this.doc, id);
			if (!ref) continue;
			ref.col.html = html;
			this.canvas.setColContent(id, html, this.converter);
			last = id;
		}
		this.placeAfterRestore(keepFocus, caret, last);
		this.announce(message);
		this.toolbar.update();
		this.changed();
	}

	/** Focus after undo or redo changed only text: the step's selection, else the last column changed. */
	private placeAfterRestore(keepFocus: boolean, caret: Sel | undefined, last: string | null): void {
		if (keepFocus) {
			/* focus stays in the toolbar or chat */
		} else if (caret && this.canvas.content(caret.col) && this.canvas.placeSel(caret)) {
			/* the selection the step had */
		} else if (last) this.canvas.focusCol(last);
	}

	private restore(target: Doc, message: string, caret?: Sel): void {
		marksChanged(this);
		const prev = this.doc;
		this.doc = this.fitDoc(clone(target));
		const active = deepActiveElement();
		const keepFocus = this.focusOutside();
		const wasHandle = active?.getAttribute?.('data-bf-handle');
		const handleId = wasHandle === 'row' ? active!.getAttribute('data-bf-for-row') : active?.getAttribute?.('data-bf-for-col');
		const strip = (d: Doc) =>
			JSON.stringify(d.rows.map((r) => ({ ...r, cols: r.cols.map((c) => (c.kind === 'rich' ? { ...c, html: '' } : c)) })));

		if (strip(prev) === strip(this.doc)) {
			// Only text changed: update those columns and keep everything else.
			let last: string | null = null;
			for (const row of this.doc.rows) {
				for (const col of row.cols) {
					const old = findCol(prev, col.id);
					if (old && old.col.html !== col.html) {
						this.canvas.setColContent(col.id, col.html, this.converter);
						last = col.id;
					}
				}
			}
			this.placeAfterRestore(keepFocus, caret, last);
		} else {
			this.renderCanvas();
			if (keepFocus) {
				/* focus stays in the toolbar or chat */
			} else if (wasHandle && handleId && this.canvas.focusHandle(wasHandle as 'row' | 'col', handleId)) {
				/* focus kept on the same handle */
			} else if (caret && this.canvas.content(caret.col) && this.canvas.placeSel(caret)) {
				/* the selection the step had */
			} else if (this.activeCol && this.canvas.content(this.activeCol)) this.canvas.focusCol(this.activeCol);
			// Redo after undoing back to the empty page: carry on at the end of the text
			else this.focusCanvas(true);
		}
		this.announce(message);
		this.toolbar.update();
		this.changed();
	}

	focusTarget(t: NonNullable<FocusTarget>): void {
		if (t.kind === 'col') {
			if (!this.canvas.focusCol(t.id, t.atStart, t.offset)) this.canvas.focusHandle('col', t.id);
		} else this.canvas.focusHandle(t.kind === 'row-handle' ? 'row' : 'col', t.id);
		// Make it the current row and column even if no focus event follows
		// (a closing dialog can hand focus back elsewhere first).
		const el = t.kind === 'col' ? (this.canvas.content(t.id) ?? this.canvas.handleEl('col', t.id)) : this.canvas.handleEl(t.kind === 'row-handle' ? 'row' : 'col', t.id);
		if (el) this.onCanvasFocus(el);
	}

	renderCanvas(): void {
		if (!this.canvas.doc) return;
		this.canvas.render(this.doc, this.converter);
		this.imageBar.select(null);
		if (this.activeRow && !findRow(this.doc, this.activeRow)) this.activeRow = null;
		if (this.activeCol && !findCol(this.doc, this.activeCol)) this.activeCol = null;
		this.canvas.setActive(this.activeRow, this.activeCol);
		this.toolbar.update();
	}

	/** Something in the document changed. */
	private changed(): void {
		this.emit('change');
		clearTimeout(this.syncTimer);
		this.syncTimer = window.setTimeout(() => this.syncTextarea(), 120);
	}

	syncTextarea(): void {
		clearTimeout(this.syncTimer);
		if (this.textarea) this.textarea.value = this.getHTML();
	}

	/** Insert rows (e.g. a block) after the active row, or at the end. */
	insertRowsAfterActive(rows: Row[], label: string): boolean {
		const i = this.activeRow ? this.doc.rows.findIndex((r) => r.id === this.activeRow) : -1;
		return this.insertRowsAt(rows, i >= 0 ? i + 1 : this.doc.rows.length, label);
	}

	/** Insert rows at a row index (0 is the top, rows.length the end). */
	insertRowsAt(rows: Row[], index: number, label: string): boolean {
		const fresh = rows.map((r) => reId(clone(r)));
		return this.apply(label, (d) => insertRows(d, fresh, index), {
			announce: (d) => `${label}: row ${d.rows.findIndex((r) => r.id === fresh[0].id) + 1} of ${d.rows.length}`,
		}) && (this.canvas.rowEl(fresh[0].id)?.scrollIntoView({ block: 'nearest' }), true);
	}

	/** The block being dragged from the block panel, if any. */
	draggedBlock: Block | null = null;

	/** Neutral rows for a block. HTML blocks are detected and converted. */
	blockRows(block: Block): Row[] {
		if (typeof block.rows === 'string') {
			const doc = loadHTML(block.rows, this.converter);
			return scaleRows(doc.rows, columnsOf(doc), this.columns);
		}
		return scaleRows(clone(block.rows), block.columns ?? DEFAULT_COLUMNS, this.columns);
	}

	/* ================================================== canvas events */

	/** beforeinput on the canvas: through the InputRouter. */
	onCanvasBeforeInput(e: InputEvent): void {
		this.input.beforeInput(e);
	}

	/** input on the canvas: through the InputRouter. */
	onCanvasInput(e: InputEvent): void {
		this.input.input(e);
	}

	/** The legacy beforeinput handling: what the router does with input types no phase has switched over. */
	private legacyBeforeInput(e: InputEvent): void {
		if (this.locked || e.defaultPrevented) return;
		// From here to the input event: the browser's own changes (see normaliseNative)
		if (!this.nativeChanges && this.canvas.root) {
			this.nativeChanges = new MutationObserver((list) => {
				if (!this.nativeRecords) return;
				this.nativeRecords.push(...list);
				// No input came (a cancelled edit): stop collecting
				if (this.nativeRecords.length > 5000) this.nativeRecords = null;
			});
			this.nativeChanges.observe(this.canvas.root, { childList: true, subtree: true, characterData: true, attributes: true });
			this.cleanups.push(() => this.nativeChanges?.disconnect());
		}
		// (An input method's changes are collected until it ends: they are normalised then)
		const composing = flags.typing && isComposing(this);
		if (!composing || !this.nativeRecords) {
			this.nativeChanges?.takeRecords();
			this.nativeRecords = [];
		}
		// A style turned off at the caret: the letter goes in outside it
		if (typeOutsideStyles(this, e.inputType === 'insertText' && !e.isComposing ? (e.data ?? '') : '')) {
			e.preventDefault();
			return;
		}
		const colId = this.canvas.colOf(e.target as Node);
		if (!colId) return;
		// An input method's run of updates is one change: keep where it started
		if (this.spotBefore?.col === colId) this.caretBefore = this.spotBefore;
		else if (!(e.isComposing && this.caretBefore?.col === colId)) {
			const live = this.canvas.selIn(colId);
			this.caretBefore = { col: colId, sel: live && savedSel(this.canvas.content(colId)!, live) };
		}
		this.spotBefore = null;
		// Edits that can join or split blocks: the browser may wrap the moved text in styled spans
		const sel = this.canvas.doc.getSelection();
		const joins = /^(delete|insertParagraph|insertLineBreak|insertFromDrop)/.test(e.inputType) || (/^insert(Text|ReplacementText)$/.test(e.inputType) && !!sel && !sel.isCollapsed);
		// (With structural input on, the editor makes every edit that can join or split blocks)
		this.spanSnap = joins && !flags.input ? { col: colId, snap: snapshotSpans(this.canvas.content(colId)!) } : null;
	}

	/** The legacy input handling: the browser made the change; tidy it and commit the column. */
	private legacyInput(e: InputEvent): void {
		if (this.locked) return;
		const colId = this.canvas.colOf(e.target as Node);
		if (!colId) return;
		// Re-rendering mid-composition would lose it: wait for compositionend
		if (colId === PENDING_COL && e.isComposing) return;
		// An input method owns the text until it ends: nothing is normalised or recorded before compositionend
		if (flags.typing && (e.isComposing || isComposing(this))) return;
		const snap = this.spanSnap?.col === colId ? this.spanSnap.snap : null;
		this.spanSnap = null;
		const content = this.canvas.content(colId);
		if (snap && content) tidySpans(content, snap);
		if (content && colId !== PENDING_COL) {
			if (!flags.typing) tidyEdgeSpaces(blocksAroundSelection(content));
			if (e.inputType?.startsWith('delete') && !flags.input) looseBreaks(content);
			// Not during a composition: the input method owns the text until it ends
			if (!e.isComposing) {
				this.locked++;
				try {
					this.normaliseNative(colId, content);
				} finally {
					this.locked--;
				}
			}
		}
		const label = e.inputType?.startsWith('delete') ? 'Delete text' : e.inputType === 'insertFromDrop' ? 'Drop' : 'Typing';
		const was = this.caretBefore?.col === colId ? this.caretBefore.sel : null;
		// (A composition is one step however the input method moves the caret inside it)
		const composing = e.isComposing || /Composition/.test(e.inputType ?? '');
		this.commitCol(colId, label, label === 'Drop' ? undefined : `${label === 'Typing' || composing ? 'typing' : 'delete'}:${colId}`, was, undefined, composing);
	}

	/** An input method starts composing: with stored marks, their elements go in first for the text to land in. */
	onCanvasCompositionStart(e: Event): void {
		// (Typing on: nothing is recorded until compositionend, as one step: src/edit/typing.ts)
		if (flags.typing) return compositionStart(this, e);
		// Legacy: a composition joins the typing run only where the caret carried on; inside it, the
		// input method may move the caret as it likes (see legacyInput)
		const live = this.locked ? null : this.canvas.currentSel();
		const root = live && this.canvas.content(live.col);
		if (live && root && !this.history.carriesOn(live.col, savedSel(root, live))) this.history.seal();
		if (flags.marks && this.storedMarks && !this.locked) materialiseForComposition(this);
	}

	/** Whether an input method is composing in the canvas: nothing may change its DOM or selection until it ends. */
	get composing(): boolean {
		return isComposing(this);
	}

	onCanvasKeyDown(e: KeyboardEvent): void {
		// The pointer can be showing a toolbar tooltip while the caret is here:
		// Escape hides it and does nothing else (WCAG 1.4.13)
		if (e.key === 'Escape' && this.toolbar.tipShowing) {
			this.toolbar.hideTips();
			e.preventDefault();
			return;
		}
		if (this.handleShortcut(e)) return;
		if (dividerKey(this, e)) return;
		// With structural input on, Enter and typing between blocks or over a divider are
		// transactions (src/edit/structural.ts): nothing changes the DOM on keydown
		if (!flags.input && quoteEnter(this, e)) return;
		// Typing with the caret between blocks (selectionchange not yet in), or over a
		// selected divider: into a block first, a new line when there's none
		if (!flags.input && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && (e.key.length === 1 || e.key === 'Enter')) {
			// The selection before the line is made, for undo of the typing that follows (a selected divider comes back selected)
			// (Read only where typingSpot may act: not for a caret in text, the usual keystroke)
			const ds = this.canvas.doc.getSelection();
			const inText = !!ds?.isCollapsed && ds.anchorNode?.nodeType === 3 && !!ds.anchorNode.textContent?.trim();
			const live = inText ? null : this.canvas.currentSel();
			const was = live && { col: live.col, sel: savedSel(this.canvas.content(live.col)!, live) };
			if (this.canvas.typingSpot() === 'line') {
				this.spotBefore = was;
				// Enter's new line is the one just made
				if (e.key === 'Enter') e.preventDefault();
			} else this.spotBefore = null;
		}
		const target = e.target as HTMLElement;
		if (e.key === 'Escape' && target.hasAttribute?.('data-bf-content')) {
			// Escape leaves the text for the column's handle (keyboard structure editing).
			e.preventDefault();
			this.canvas.focusHandle('col', target.getAttribute('data-bf-content')!);
		}
	}

	private onChromeKeyDown(e: KeyboardEvent): void {
		const t = e.target as HTMLElement;
		// Leave text fields (dialogs, search) their own undo.
		if (t.closest('input, textarea, select, [contenteditable="true"], .bf-dialog')) return;
		this.handleShortcut(e, true);
	}

	/* ------------------------------------------------ two-step shortcuts */

	/** Non-zero while a two-step shortcut waits for its letter. */
	private chordTimer = 0;
	private chordOff: (() => void) | null = null;
	private chordHint: HTMLElement | null = null;

	/** Commands reachable as chord key then a letter, enabled ones only. */
	private chordCommands(): Command[] {
		return Array.from(this.commands.values()).filter((c) => c.chord && (c.isEnabled ? c.isEnabled(this) : true));
	}

	private endChord(): void {
		this.chordTimer = 0;
		this.chordOff?.();
		this.chordOff = null;
		this.chordHint?.remove();
		this.chordHint = null;
	}

	private startChord(): void {
		const cmds = this.chordCommands();
		if (!cmds.length) return;
		this.endChord();
		const list = cmds.map((c) => `${c.chord!.toUpperCase()} ${c.label}`);
		this.chordHint = h(
			'div',
			{ className: 'bf-chord-hint', 'aria-hidden': 'true' },
			...cmds.map((c) => h('span', {}, h('kbd', {}, c.chord!.toUpperCase()), ' ', c.label)),
		);
		this.root.append(this.chordHint);
		this.announce(`Shortcut: press ${list.join(', ')}. Escape cancels.`);
		// No time limit (WCAG 2.2.1): it waits for the next key, and a click or
		// leaving the window cancels it
		this.chordTimer = 1;
		const end = () => this.endChord();
		const docs = [document, this.canvas.doc].filter((d): d is Document => !!d);
		// With focus in the canvas, leaving the window blurs the canvas's window, not the page's
		const wins = [window, this.canvas.win].filter((w): w is Window => !!w);
		for (const d of docs) d.addEventListener('pointerdown', end, true);
		for (const w of wins) w.addEventListener('blur', end);
		this.chordOff = () => {
			for (const d of docs) d.removeEventListener('pointerdown', end, true);
			for (const w of wins) w.removeEventListener('blur', end);
		};
	}

	/** The key after the chord key: run its command, or cancel. */
	private finishChord(e: KeyboardEvent): boolean {
		if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return true;
		e.preventDefault();
		e.stopPropagation();
		this.endChord();
		if (e.key === 'Escape' || e.ctrlKey || e.metaKey || e.altKey) return true;
		const cmd = this.chordCommands().find((c) => c.chord!.toLowerCase() === e.key.toLowerCase());
		if (cmd) this.exec(cmd.id);
		else this.announce('No shortcut for that key');
		return true;
	}

	/** Global shortcuts: undo/redo, toolbar focus and every command shortcut. */
	private handleShortcut(e: KeyboardEvent, chrome = false): boolean {
		if (this.chordTimer) return this.finishChord(e);
		const lead = this.options.chordKey ?? 'Mod+;';
		if (lead && matchShortcut(lead, e) && this.chordCommands().length) {
			e.preventDefault();
			e.stopPropagation();
			this.startChord();
			return true;
		}
		const mod = isMac ? e.metaKey : e.ctrlKey;
		let hit: (() => void) | null = null;
		if (mod && !e.altKey && e.code === 'KeyZ') hit = e.shiftKey ? () => this.redo() : () => this.undo();
		else if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyY') hit = () => this.redo();
		// Into the image bar when an image is selected, then on to the toolbar
		else if (e.altKey && e.key === 'F10') hit = () => this.imageBar.enter() || this.contextBars.some((enter) => enter()) || this.toolbar.focus();
		else if (!chrome) {
			for (const cmd of this.commands.values()) {
				if (cmd.shortcut && matchShortcut(cmd.shortcut, e)) {
					hit = () => this.exec(cmd.id);
					break;
				}
			}
		}
		if (!hit) return false;
		e.preventDefault();
		e.stopPropagation();
		hit();
		return true;
	}

	onCanvasFocus(target: HTMLElement): void {
		const rowId = this.canvas.rowOf(target);
		const colId = target.getAttribute('data-bf-content') ?? target.getAttribute('data-bf-for-col') ?? target.closest?.('[data-bf-col]')?.getAttribute('data-bf-col') ?? null;
		if (colId !== this.activeCol) this.history.seal();
		this.activeRow = rowId;
		this.activeCol = colId;
		this.canvas.setActive(rowId, colId);
		this.toolbar.update();
	}

	onCanvasSelection(): void {
		dropStaleMarks(this);
		const colId = this.canvas.selectionCol;
		if (colId && colId !== this.activeCol && this.canvas.doc.activeElement?.getAttribute('data-bf-content') === colId) {
			this.onCanvasFocus(this.canvas.content(colId)!);
		}
		this.imageBar.onSelection();
		dividerSelectionChanged(this);
		this.toolbar.update();
		this.emit('selectionchange', { rowId: this.activeRow, colId: this.activeCol });
	}

	onCanvasClick(e: MouseEvent): void {
		const t = e.target as HTMLElement;
		// Select an image clicked (the image dialog and bar act on it), or none
		this.imageBar.onClick(t);
		dividerClick(this, t);
		if (t.closest('a') && this.canvas.colOf(t)) e.preventDefault();
	}

	onCanvasPointerDown(e: PointerEvent): void {
		this.toolbar.hideTips();
		this.syncScrollMargin();
		closeMenus();
		// Clicking an HTML code row or column selects it, like a text column,
		// so "after the current row" means the row that was clicked. Text
		// columns select themselves when they take focus.
		const t = e.target as HTMLElement;
		// A resize grip; a press on a handle may become a drag
		if (this.drag.onPointerDown(e)) return;
		if (this.typeInEmptySpace(e, t)) return;
		// Empty canvas space on an empty page: the typing area
		if (!this.doc.rows.length && e.button === 0 && !t.closest?.('button, [data-bf-content], .bf-addbar')) {
			e.preventDefault();
			this.canvas.focusCol(PENDING_COL);
			return;
		}
		if (t.closest?.('[data-bf-row]') && !t.closest('[data-bf-content]')) this.onCanvasFocus(t);
		// Outside every row (the margins, the gutter, below the last row): no
		// current row, so the page shows without the editing marks
		else if (e.button === 0 && this.doc.rows.length && !t.closest?.('[data-bf-row], button, a, input, textarea, select, [contenteditable="true"]')) {
			e.preventDefault();
			this.deselect();
		}
	}

	/**
	 * No current row or column, as when the editor loads: the caret leaves
	 * the page and the handles, "+" buttons and outlines go, so the work can
	 * be seen as it will look. Clicking a row (or Tab) brings them back.
	 */
	deselect(): void {
		if (!this.activeRow && !this.activeCol) return;
		this.history.seal();
		this.activeRow = null;
		this.activeCol = null;
		this.canvas.setActive(null, null);
		const doc = this.canvas.doc;
		if (doc) {
			const a = doc.activeElement as HTMLElement | null;
			if (a && a !== doc.body) a.blur();
			doc.getSelection()?.removeAllRanges();
		}
		this.canvas.clearSavedSelection();
		this.imageBar.onSelection();
		this.toolbar.update();
		this.emit('selectionchange', { rowId: null, colId: null });
	}

	/**
	 * A click on the empty part of a column (below its text, or beside a short
	 * column in grids where columns don't stretch) puts the caret at the end
	 * of that column's text, so the whole column is a place to type.
	 */
	private typeInEmptySpace(e: PointerEvent, t: HTMLElement): boolean {
		if (e.button !== 0) return false;
		let col: HTMLElement | null = null;
		if (t.matches?.('[data-bf-col]')) col = t;
		else if (t.matches?.('[data-bf-row]')) {
			// The row itself was hit: take the column under the pointer
			col = Array.from(t.querySelectorAll<HTMLElement>(':scope > [data-bf-col]')).find((c) => {
				const r = c.getBoundingClientRect();
				return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top;
			}) ?? null;
		}
		// Below a table or rule that ends the column, in the column's own space: a line after it
		else if (t.matches?.('[data-bf-content]') && t.getAttribute('data-bf-content') !== PENDING_COL) {
			const last = endsWithoutText(t);
			if (last && e.clientY >= last.getBoundingClientRect().bottom) col = t.closest('[data-bf-col]');
		}
		const colId = col?.getAttribute('data-bf-col');
		if (!colId || !this.canvas.content(colId)) return false;
		e.preventDefault();
		this.canvas.focusCol(colId);
		this.onCanvasFocus(this.canvas.content(colId)!);
		return true;
	}

	/**
	 * Copy or cut from a column: when the selection holds editor-only markup
	 * (an embed's editing attributes, a typing line, a selected image's mark),
	 * the clipboard gets the content as it is saved instead of the browser's
	 * copy of the canvas. Otherwise the browser copies as usual.
	 */
	onCanvasCopy(e: ClipboardEvent): void {
		if (flags.input && e.type === 'cut') return cutSelection(this, e);
		if (e.defaultPrevented || !e.clipboardData) return;
		const sel = this.canvas.doc.getSelection();
		if (!sel?.rangeCount || sel.isCollapsed) return;
		const range = sel.getRangeAt(0);
		const colId = this.canvas.colOf(range.commonAncestorContainer);
		if (!colId || colId === PENDING_COL) return;
		const box = this.canvas.doc.createElement('div');
		box.append(range.cloneContents());
		if (!box.querySelector('[data-bf-ui], .bf-selected, .bf-dictation')) return;
		for (const m of Array.from(box.querySelectorAll('.bf-dictation'))) m.remove();
		dropTypingLines(box);
		stripUiAttrs(box);
		for (const el of Array.from(box.querySelectorAll('.bf-selected'))) {
			el.classList.remove('bf-selected');
			if (!el.getAttribute('class')) el.removeAttribute('class');
		}
		e.preventDefault();
		e.clipboardData.setData('text/html', box.innerHTML);
		e.clipboardData.setData('text/plain', sel.toString());
		if (e.type === 'cut') {
			this.canvas.saveSelection();
			this.runText('Cut', (d) => void d.execCommand('delete'));
		}
	}

	onCanvasPaste(e: ClipboardEvent): void {
		const colId = this.canvas.colOf(e.target as Node);
		if (!colId || !e.clipboardData) return;
		e.preventDefault();
		this.canvas.saveSelection();
		this.insertTransfer(e.clipboardData, 'Paste');
	}

	/**
	 * Insert pasted or dropped content at the caret, cleaned. Word and Excel
	 * put a picture of the copied text on the clipboard too: insert the text,
	 * and take the picture only when there's nothing else.
	 */
	insertTransfer(data: DataTransfer, label: string): void {
		if (flags.input) return pasteTransfer(this, data, label);
		const files = Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/'));
		const html = data.getData('text/html');
		const text = data.getData('text/plain');
		// Without line breaks between blocks: insertHTML would gather them into an empty paragraph
		const cleaned = html ? cleanPasteResult(html, this.pasteFilters, { lineBreaks: false }) : null;
		if (files.length && !cleaned?.hasText) {
			void this.insertImageFiles(files);
			return;
		}
		// Nothing usable (an empty clipboard): leave the text as it is
		if (!cleaned?.html && !text) return;
		// Plain text of one line at a caret with stored marks: it takes them
		if (flags.marks && label === 'Paste' && !cleaned?.html && !/\n/.test(text) && pasteWithStoredMarks(this, text)) return;
		this.runText(label, (doc, content) => {
			// Over a selected divider, or between blocks: into a line of its own
			this.canvas.typingSpot();
			// A caption is one block: what's pasted there goes in as its text, lines kept as line breaks
			const sel = doc.getSelection();
			if (sel?.rangeCount && captionAt(sel.getRangeAt(0))) {
				const r = insertCaptionText(sel.getRangeAt(0), (text || textOf(cleaned?.html ?? '')).replace(/[\t ]+/g, ' ').trim());
				sel.removeAllRanges();
				sel.addRange(r);
				return;
			}
			// Safari wraps pasted text in spans copying the paragraph's computed style: taken off after
			const snap = snapshotSpans(content, true);
			// Pasted tables are marked, to get the framework's table classes once placed
			if (cleaned && (cleaned.html || !text)) doc.execCommand('insertHTML', false, markNewTables(cleaned.html));
			else if (!/\n/.test(text)) doc.execCommand('insertText', false, text);
			else doc.execCommand('insertHTML', false, markNewTables(textToTable(text) ?? textToHtml(text)));
			styleNewTables(content, this.converter);
			tidySpans(content, snap, { whole: true, inherited: true });
			// One block a line in the HTML, added once the browser has placed it
			blockLineBreaks(content);
		});
		const n = cleaned?.droppedImages ?? 0;
		if (n)
			this.notify(
				n === 1
					? 'A picture was left out because it is a file on your computer. Insert it as an image instead.'
					: `${n} pictures were left out because they are files on your computer. Insert them as images instead.`,
			);
	}

	/** A drag that started in the canvas (moving text within the page) is left to the browser. */
	private dragFromCanvas = false;

	onCanvasDragStart(): void {
		this.dragFromCanvas = true;
	}

	onCanvasDragEnd(): void {
		this.dragFromCanvas = false;
	}

	onCanvasDragOver(e: DragEvent): void {
		const types = Array.from(e.dataTransfer?.types ?? []);
		// draggedBlock is set only while a drag from the block panel is under way
		if (this.draggedBlock) {
			// A block from the panel: show where it would land between rows
			e.preventDefault();
			e.dataTransfer!.dropEffect = 'copy';
			this.canvas.showDropLine(this.canvas.dropIndexAt(e.clientY));
			return;
		}
		if (!types.includes('Files')) return;
		const content = (e.target as HTMLElement).closest?.('[data-bf-content]');
		if (!content) return;
		e.preventDefault();
		e.dataTransfer!.dropEffect = 'copy';
		content.classList.add('bf-drop-target');
	}

	onCanvasDrop(e: DragEvent): void {
		const block = this.draggedBlock;
		if (block) {
			e.preventDefault();
			const index = this.canvas.dropIndexAt(e.clientY);
			this.canvas.hideDropLine();
			this.draggedBlock = null;
			const rows = this.blockRows(block);
			if (rows.length) this.insertRowsAt(rows, index, `Insert block ${block.name}`);
			return;
		}
		const content = (e.target as HTMLElement).closest?.('[data-bf-content]') as HTMLElement | null;
		content?.classList.remove('bf-drop-target');
		const data = e.dataTransfer;
		const fromCanvas = this.dragFromCanvas;
		this.dragFromCanvas = false;
		// Text moved within the page: one transaction (src/edit/structural.ts), or the browser's
		if (content && fromCanvas && dropFromCanvas(this, e)) return;
		if (!content || !data || fromCanvas) return;
		const types = Array.from(data.types ?? []);
		if (!types.includes('Files') && !types.includes('text/html') && !types.includes('text/plain')) return;
		e.preventDefault();
		// Put the caret where the image was dropped.
		const d = this.canvas.doc as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
		let range: Range | null = null;
		if (d.caretRangeFromPoint) range = d.caretRangeFromPoint(e.clientX, e.clientY);
		else if ('caretPositionFromPoint' in d) {
			const pos = (d as unknown as { caretPositionFromPoint(x: number, y: number): { offsetNode: Node; offset: number } | null }).caretPositionFromPoint(e.clientX, e.clientY);
			if (pos) {
				range = d.createRange();
				range.setStart(pos.offsetNode, pos.offset);
			}
		}
		content.focus();
		if (range && content.contains(range.startContainer)) {
			const sel = d.getSelection()!;
			sel.removeAllRanges();
			sel.addRange(range);
			this.canvas.saveSelection();
		}
		// Text or pictures from another window: cleaned like a paste
		this.insertTransfer(data, 'Drop');
	}

	/** Upload image files (drop or paste) and insert them at the caret. */
	async insertImageFiles(files: File[]): Promise<void> {
		if (!this.media?.upload) {
			this.announce('Image upload is not available. Enter an image address instead.');
			this.exec('image');
			return;
		}
		for (const file of files) {
			this.announce(`Uploading ${file.name}`);
			try {
				const res = await this.media.upload(file);
				const alt = res.alt ?? '';
				this.runText('Insert image', (doc, content) => {
					const img = doc.createElement('img');
					img.src = res.src;
					img.alt = alt;
					if (this.options.fluidImages) fluidImage(img, this.converter);
					insertImage(doc, content, img);
				});
				this.announce(alt ? `Image uploaded: ${alt}` : 'Image uploaded. Add alt text with the image button.');
			} catch (err) {
				console.error(err);
				this.notify(`Upload failed for ${file.name}.`, 'error');
			}
		}
	}

	/* ================================================== handles */

	openHandleMenu(kind: 'row' | 'col', rowId: string, colId: string | undefined, btn: HTMLElement): void {
		const ref = { rowId, colId };
		const shown = this.handleActions.filter((a) => a.kind === kind && (a.visible ? a.visible(this, ref) : true));
		// No separator at either end or next to another, once hidden items are gone
		const tidy = shown.filter(
			(a, i, arr) => !a.id.startsWith('---') || (i > 0 && i < arr.length - 1 && !arr[i - 1].id.startsWith('---')),
		);
		const items = tidy
			.map((a) =>
				a.id.startsWith('---')
					? { label: '', separator: true }
					: {
							label: a.label,
							shortcut: a.shortcut ? describeShortcut(a.shortcut).text : undefined,
							danger: a.danger,
							disabled: a.disabled?.(this, ref),
							run: () => a.run(this, ref),
						},
			);
		// The handle is in the iframe; translate its box to page coordinates.
		const anchor = this.canvasRectToPage(btn.getBoundingClientRect());
		btn.setAttribute('aria-expanded', 'true');
		const row = findRow(this.doc, rowId);
		const label = kind === 'row' ? `Row ${this.doc.rows.indexOf(row!) + 1} actions` : `Column ${(row?.cols.findIndex((c) => c.id === colId) ?? 0) + 1} actions`;
		openMenu(this.root, {
			label,
			items,
			anchor,
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	/** A canvas element's box in the page's coordinates (for menus anchored in the canvas). */
	private canvasRectToPage(r: DOMRect): DOMRect {
		const frame = this.canvas.iframe.getBoundingClientRect();
		return new DOMRect(frame.left + r.left, frame.top + r.top, r.width, r.height);
	}

	/** The "+" between rows: add a row or a block before `rowId`. */
	openInsertMenu(rowId: string, btn: HTMLElement, side: 'before' | 'after' = 'before'): void {
		const where: InsertAt = { at: side, rowId };
		const blocks = this.commands.get('blocks');
		const items = [
			{ label: 'Add row here…', run: () => this.exec('addRow', where) },
			...(blocks && (!blocks.isEnabled || blocks.isEnabled(this)) ? [{ label: 'Add block here…', run: () => this.exec('blocks', { anchor: btn, where }) }] : []),
			...(this.commands.has('addRaw') ? [{ label: 'Add HTML or JavaScript here…', run: () => this.exec('addRaw', where) }] : []),
		];
		btn.setAttribute('aria-expanded', 'true');
		const i = this.doc.rows.findIndex((r) => r.id === rowId);
		openMenu(this.root, {
			label: `Add ${side === 'before' ? 'above' : 'below'} row ${i + 1}`,
			items,
			anchor: this.canvasRectToPage(btn.getBoundingClientRect()),
			returnFocus: btn,
			onClose: () => btn.setAttribute('aria-expanded', 'false'),
		});
	}

	onHandleKey(e: KeyboardEvent, kind: 'row' | 'col', rowId: string, colId?: string): void {
		const ref = { rowId, colId };
		for (const a of this.handleActions) {
			if (a.kind === kind && a.shortcut && matchKey(a.shortcut, e)) {
				e.preventDefault();
				e.stopPropagation();
				// A hidden action's shortcut does nothing either
				if ((!a.visible || a.visible(this, ref)) && !a.disabled?.(this, ref)) a.run(this, ref);
				return;
			}
		}
		if (e.key === 'ArrowDown' && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
			e.preventDefault();
			this.openHandleMenu(kind, rowId, colId, e.currentTarget as HTMLElement);
		}
		// Escape on a column's handle goes back to its text: the other half of
		// Escape in the text going to the handle (an HTML code column has none)
		else if (e.key === 'Escape' && kind === 'col' && colId && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && this.canvas.content(colId)) {
			e.preventDefault();
			e.stopPropagation();
			this.canvas.focusCol(colId);
		}
	}

	/** Open the code dialog for a raw row or column. */
	editRaw(rowId: string, colId?: string): void {
		if (this.commands.has('editRaw')) this.exec('editRaw', { rowId, colId });
	}
}

/** A skin name as an attribute value and class name: lower case letters, digits and dashes. */
function skinName(skin: Skin | undefined): Skin {
	const name = String(skin ?? 'default').trim().toLowerCase();
	return /^[a-z][a-z0-9-]*$/.test(name) ? name : 'default';
}

/** The page's toast stack, bottom right of the window, shared by every editor. */
function toastHost(): HTMLElement {
	let host = document.querySelector<HTMLElement>('body > .bf-toasts');
	if (!host) {
		host = h('div', { className: 'bf-toasts' });
		document.body.append(host);
	}
	return host;
}

/** The drag data type of a block dragged from the block panel. */
export const BLOCK_DRAG_TYPE = 'application/x-blockfusion-block';

/** Handle-key matching: like shortcuts, but "Alt+ArrowUp" style names use e.key. */
function matchKey(shortcut: string, e: KeyboardEvent): boolean {
	const parts = shortcut.split('+');
	const key = parts.pop()!;
	const want = { shift: parts.includes('Shift'), alt: parts.includes('Alt'), mod: parts.includes('Mod') };
	const mod = isMac ? e.metaKey : e.ctrlKey;
	const same = key.length === 1 ? e.key.toLowerCase() === key.toLowerCase() : e.key === key;
	return same && e.shiftKey === want.shift && e.altKey === want.alt && mod === want.mod;
}

/**
 * Paragraphs with nothing in them (not even a <br>), and line breaks loose in
 * the column beside blocks, among the nodes a legacy command changed:
 * execCommand leaves them around the blocks it makes. Untouched ones (the
 * author's) stay.
 */
function dropEmptyParagraphs(root: Element, nodes: Node[]): void {
	for (const n of nodes) {
		if (n.nodeType !== 1 || !n.isConnected) continue;
		const el = n as Element;
		if (el.localName === 'br' && el.parentElement === root && root.children.length > 1) {
			el.remove();
			continue;
		}
		for (const p of [el, ...Array.from(el.querySelectorAll('p'))]) if (p.localName === 'p' && !p.firstChild && p.isConnected) p.remove();
	}
}
