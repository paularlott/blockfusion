/** Public types: options, plugins, commands, toolbar items and media. */
import type { Converter } from './converters/types';
import type { EmbedRatio } from './converters/embed';
import type { Breakpoint, Block } from './model/types';
import type { PasteFilter } from './paste/clean';
import type { Editor } from './editor';
import type { MenuItem } from './ui/menu';

export type { Block, Converter, EmbedRatio, MenuItem, PasteFilter };

export interface ImageResult {
	src: string;
	alt?: string;
	width?: number;
	height?: number;
}

export interface FileResult {
	href: string;
	title?: string;
}

/** Supplied by the host to connect its file manager. Every method is optional. */
export interface MediaProvider {
	pickImage?(opts: { current?: ImageResult }): Promise<ImageResult | null>;
	pickFile?(opts: { current?: string }): Promise<FileResult | null>;
	/** The button that opens pickImage in the image dialog. Default "Browse images…". */
	pickImageLabel?: string;
	/** The button that opens pickFile in the link dialog. Default "Browse files…". */
	pickFileLabel?: string;
	/** Enables drag-and-drop and paste of image files. */
	upload?(file: File): Promise<{ src: string; alt?: string }>;
}

/**
 * A site whose pages can be embedded: share addresses it accepts and the
 * player address each becomes. YouTube and Vimeo are built in; see docs/embeds.md.
 */
export interface EmbedProvider {
	/** Its name in messages, e.g. "YouTube". */
	name: string;
	/** What it shows, for default titles and messages: "video" (default), "map", "podcast". */
	kind?: string;
	/** Addresses it accepts, tested against the whole URL (https or http only). */
	pattern: RegExp;
	/**
	 * The address to embed: a template using the pattern's groups ($1, $2), or
	 * a function of the match and URL returning it (or null to refuse).
	 */
	embed: string | ((match: RegExpExecArray, url: URL) => string | { src: string; ratio?: EmbedRatio; title?: string } | null);
	/** Its shape unless the author picks another. Default '16x9'. */
	ratio?: EmbedRatio;
	/**
	 * The iframe's sandbox. Default "allow-scripts allow-same-origin
	 * allow-popups allow-popups-to-escape-sandbox"; false for none.
	 */
	sandbox?: string | false;
	/** The iframe's permissions (its allow attribute), e.g. "autoplay; encrypted-media". */
	allow?: string;
	/** Whether the player may go full screen. Default true. */
	fullscreen?: boolean;
	/** Default 'strict-origin-when-cross-origin' (some players refuse to play with no referrer). */
	referrerPolicy?: string;
}

/** The `embeds` option. */
export interface EmbedOptions {
	/** More sites to allow, tried before the built-in ones. */
	providers?: EmbedProvider[];
	/** Include YouTube and Vimeo. Default true. */
	builtin?: boolean;
	/** A pasted video address alone on an empty line becomes an embed. Default true. */
	paste?: boolean;
}

/** The id of a one-shot action (see AssistantAction). */
export type AssistantTask = string;

/**
 * A one-shot action on the selection or paragraph, e.g. "Make shorter".
 * `prompt` is the instruction sent to the provider with the text.
 */
export interface AssistantAction {
	id: string;
	label: string;
	prompt: string;
}

/** Model loading or working; progress 0..1 when known. */
export interface AssistantProgress {
	text: string;
	progress?: number;
}

/** An action the assistant can take on the page (JSON Schema parameters). */
export interface AssistantTool {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
}

export interface AssistantToolCall {
	name: string;
	arguments: Record<string, unknown>;
}

/**
 * The conversation so far. 'tool' messages report what an action did, for
 * the model to carry on from.
 */
export interface AssistantMessage {
	role: 'user' | 'assistant' | 'tool';
	content: string;
	/** On assistant messages: the actions it asked for. */
	calls?: AssistantToolCall[];
	/** On tool messages: each action's result, in the order of the calls before it (`content` has them all). */
	results?: string[];
}

/**
 * An AI helper, in the browser (a local model) or on your own server.
 * Every method is optional; the editor offers what the provider has.
 */
export interface AssistantProvider {
	/** The model's or service's name, for the host (editor.ai.name); the editor doesn't show it. */
	name?: string;
	/**
	 * rewrite() takes and returns HTML (for capable, server-side models). The
	 * editor sanitises the reply before it goes into the page. Otherwise the
	 * text goes out with Markdown-style marks for its formatting.
	 */
	html?: boolean;
	/**
	 * The model takes long prompts (a server model): the chat's page context
	 * then carries the whole selection and the whole text of the column the
	 * cursor is in, so the model can rewrite them. Otherwise it gets short
	 * previews, which suit small in-browser models.
	 */
	largeContext?: boolean;
	/** Describe an image for its alt text. `image` is the file when the editor could read it. */
	describeImage?(req: {
		src: string;
		image: Blob | null;
		lang: string;
		signal: AbortSignal;
		onProgress?(p: AssistantProgress): void;
	}): Promise<string>;
	/**
	 * Chat: answer, or ask for actions on the page. `context` describes the
	 * page (rows, columns, the start of their text, the cursor); the editor
	 * runs the actions, reports back as 'tool' messages and asks again until
	 * the reply has no more actions.
	 */
	chat?(req: {
		messages: AssistantMessage[];
		tools: AssistantTool[];
		context: string;
		lang: string;
		signal: AbortSignal;
		onToken?(text: string): void;
		onProgress?(p: AssistantProgress): void;
	}): Promise<{ text: string; calls: AssistantToolCall[] }>;
	/**
	 * A general request: an optional system instruction and a prompt; resolves
	 * with the reply's text. Hosts use it through `editor.ai` for jobs of their
	 * own, such as suggesting a page's title or description. With `json` the
	 * reply should be one JSON object (the prompt should say so too: not every
	 * model can be held to it).
	 */
	complete?(req: {
		system?: string;
		prompt: string;
		json?: boolean;
		maxTokens?: number;
		signal: AbortSignal;
		onToken?(text: string): void;
		onProgress?(p: AssistantProgress): void;
	}): Promise<string>;
	/** Rewrite text; may stream with onToken. Resolves with the whole result. */
	rewrite?(req: {
		text: string;
		/** The action's id. */
		task: AssistantTask;
		/** The action's instruction, e.g. "Make the text shorter…". */
		instruction: string;
		/** How `text` (and the reply) carries formatting: HTML, or Markdown-style marks. */
		format: 'html' | 'marked';
		lang: string;
		signal: AbortSignal;
		onToken?(text: string): void;
		onProgress?(p: AssistantProgress): void;
	}): Promise<string>;
}

/**
 * Lets a plugin add to the image dialog (the assistant's Suggest a
 * description). Called each time the dialog opens.
 */
export type ImageDialogHook = (ctx: {
	editor: Editor;
	src: HTMLInputElement;
	alt: HTMLInputElement;
	/** Untick "Decorative" and enable the alt field. */
	setDescribed(): void;
}) => ImageDialogAddition | void;

export interface ImageDialogAddition {
	/** Shown under the alt text field. */
	field?: HTMLElement;
	/** Run when the dialog was opened asking for it (exec('image', { suggest: true })). */
	start?(): void;
	/** The dialog closed. */
	close?(): void;
}

export interface ReadAloudOptions {
	/** A voice name from speechSynthesis.getVoices(); default: one for the content's language. */
	voice?: string;
	/** Speaking rate, 0.5 to 2. Default 1. */
	rate?: number;
}

/** Callbacks a dictation session reports to. */
export interface DictationHandlers {
	/** Words heard so far that may still change; replaces the previous interim text. */
	onInterim(text: string): void;
	/** Words that are settled and go into the content. */
	onFinal(text: string): void;
	/** A problem the user should hear about (microphone blocked, no service). */
	onError(message: string): void;
	/** The session ended on its own (not by stop()). */
	onEnd(): void;
}

export interface DictationSession {
	stop(): void;
}

/**
 * Speech to text. The built-in provider uses the browser's speech
 * recognition (Web Speech API); a host can supply its own (a server-side
 * model, a desktop app, ...).
 */
export interface DictationProvider {
	/** Shown in the button's tooltip, e.g. "browser speech recognition". */
	name?: string;
	start(handlers: DictationHandlers, opts: { lang: string }): DictationSession;
}

/** A code editor for raw HTML and source view (e.g. an Ace adapter). */
export interface CodeEditorInstance {
	getValue(): string;
	focus(): void;
	destroy?(): void;
}
export type CodeEditorFactory = (
	host: HTMLElement,
	opts: { value: string; mode: 'html'; label: string; labelId: string },
) => CodeEditorInstance;

export interface Plugin {
	id: string;
	/** Return a function to undo anything the plugin set up. */
	install(editor: Editor): void | (() => void);
}

export interface Command {
	id: string;
	label: string;
	icon?: string;
	/** e.g. "Mod+B", "Mod+Shift+7", "Mod+Alt+1". Mod is Cmd on Mac, Ctrl elsewhere. */
	shortcut?: string;
	/**
	 * A letter pressed after the chord key (the `chordKey` option, ⌘; or
	 * Ctrl+; by default): "b" makes ⌘; then B run the command. Two short steps
	 * keep clear of the ⌘⌥ combinations browsers claim on macOS.
	 */
	chord?: string;
	/** Whether the command needs a caret in a rich column. */
	text?: boolean;
	run(editor: Editor, arg?: unknown): void | Promise<void>;
	isActive?(editor: Editor): boolean;
	isEnabled?(editor: Editor): boolean;
}

/**
 * A column being edited in a field of its own rather than as rich text (a
 * Markdown column's text area), set as `editor.field` while it is open. The
 * editor reads the column's HTML from it (getHTML, drafts), ends it before
 * structural changes and undo, and hands it the text commands: those it
 * can't run are unavailable, with `reason` saying why.
 */
export interface ColumnField {
	col: string;
	/** The column's HTML as the field has it now. */
	html(): string;
	/** Close the field, keeping what changed as one undo step. */
	end(): void;
	focus(): void;
	/** Whether a text command (or toolbar menu, by id) works in the field. */
	can(id: string): boolean;
	/** Run a text command in the field; false when it can't. */
	run(id: string): boolean;
	reason: string;
}

/**
 * On a narrow toolbar (under 600px) items marked `narrow: 'more'` move into a
 * "More" menu; 'keep' stays on the bar. Unmarked items use the editor's
 * defaults: undo, redo, text style, bold, italic, lists, link, image, blocks,
 * add row and the assistant stay; the rest move.
 */
export type ToolbarItem =
	| { type: 'button'; id: string; command: string; label?: string; icon?: string; toggle?: boolean; text?: string; /** Opens a dialog or panel: aria-haspopup and aria-expanded instead of aria-pressed */ popup?: 'dialog' | 'menu'; narrow?: 'keep' | 'more'; /** A colour shown in the icon's bar (--bf-swatch): the one a click applies */ swatch?: (editor: Editor) => string | null }
	| {
			type: 'menu';
			id: string;
			label: string;
			icon?: string;
			/** Text shown on the button (e.g. the current font); also part of its name. */
			value?: (editor: Editor) => string;
			items: (editor: Editor) => MenuItem[];
			minWidth?: string;
			isEnabled?: (editor: Editor) => boolean;
			narrow?: 'keep' | 'more';
			/** Open a popup of its own (the colour palette) instead of a list of `items`. */
			open?: (editor: Editor, anchor: HTMLElement) => void;
			/** The icon to show now (the current alignment's), in place of `icon`. */
			iconOf?: (editor: Editor) => string;
			/** `value` is only in the button's name, not shown (an icon-only menu). */
			valueHidden?: boolean;
			/** Text shown beside the icon ("Insert"); the name is still `label`. */
			text?: string;
	  }
	| {
			/**
			 * Two buttons side by side: the main part runs `command`, the arrow
			 * part opens a menu of `items` (the assistant: Chat, then its actions).
			 */
			type: 'split';
			id: string;
			command: string;
			label: string;
			icon?: string;
			/** Name of the arrow part. Default "More <label> options". */
			menuLabel?: string;
			items: (editor: Editor) => MenuItem[];
			/** The main part opens a dialog or panel (aria-haspopup and aria-expanded). */
			popup?: 'dialog' | 'menu';
			narrow?: 'keep' | 'more';
			/** The arrow part opens a popup of its own instead of a menu of `items`. */
			open?: (editor: Editor, anchor: HTMLElement) => void;
			/** A colour shown in the main part's icon bar. */
			swatch?: (editor: Editor) => string | null;
			isEnabled?: (editor: Editor) => boolean;
	  }
	| { type: 'separator'; id: string };

export interface Panel {
	id: string;
	title: string;
	/** Build the panel content; called once, the first time it opens. */
	render(container: HTMLElement, editor: Editor): void;
	onOpen?(editor: Editor): void;
}

/** An item a plugin adds to the toolbar's Insert menu (after Block, Row and HTML). */
export interface InsertItem {
	id: string;
	label: string;
	icon?: string;
	/**
	 * The command it runs, with `arg`. Left out while the command doesn't
	 * exist; shown greyed out while it is disabled (`isEnabled` false).
	 */
	command: string;
	arg?: unknown;
	/** Sorts the added items, lowest first (default 100). */
	order?: number;
}

/** An action in a row or column handle menu. */
export interface HandleAction {
	id: string;
	label: string;
	kind: 'row' | 'col';
	shortcut?: string;
	danger?: boolean;
	/** Return false to hide the action for this row/column. */
	visible?(editor: Editor, ref: { rowId: string; colId?: string }): boolean;
	disabled?(editor: Editor, ref: { rowId: string; colId?: string }): boolean;
	run(editor: Editor, ref: { rowId: string; colId?: string }): void;
}

export interface NamedValue {
	name: string;
	value: string;
}

/** A site colour mode to preview in the canvas. */
export type ColorMode = 'light' | 'dark';

/**
 * How the site being edited switches between light and dark, so the canvas
 * can preview both:
 * - 'media': the site follows prefers-color-scheme (also covers light-dark()).
 * - { attribute }: an attribute on <html> (or <body> with on: 'body'), e.g.
 *   Bootstrap's data-bs-theme. `dark` defaults to "dark"; `light` is the
 *   light value, or the attribute is removed when omitted.
 * - { className }: a class present in dark mode (Tailwind's `dark`), with an
 *   optional lightClassName for light mode.
 * - a function that applies a mode to the canvas document itself.
 */
/** The editor's skins (see the skin option); a host may add its own by name. */
export type Skin = 'default' | 'glass' | 'compact' | 'contrast' | (string & {});

export type SiteTheme =
	| 'media'
	| { attribute: string; light?: string; dark?: string; on?: 'html' | 'body' }
	| { className: string; lightClassName?: string; on?: 'html' | 'body' }
	| ((doc: Document, mode: ColorMode) => void);

/** What a draft holds (see DraftsOptions). */
export interface DraftPayload {
	v: 1;
	/** editor.getHTML() when it was written. */
	html: string;
	/** The converter id it was written with. */
	converter: string;
	/** When it was written (ms since the epoch). */
	savedAt: number;
	/** Hex SHA-256 of the content the editor was created with, to tell whether the page was saved since. */
	base: string;
}

/** editor.drafts: works (as a no-op) whether or not drafts are on. */
export interface EditorDrafts {
	/** Delete this editor's draft; call it once the host has confirmed a save. */
	clear(): Promise<void>;
	/** Write the draft now. */
	flush(): Promise<void>;
}

/**
 * Draft recovery (docs/drafts.md). Off unless the host gives `id` and either
 * `getKey` (drafts encrypted in this browser with a key held by the host) or
 * `store` (drafts kept by the host). There is no mode that keeps drafts in
 * the browser without a key from the host.
 */
export interface DraftsOptions {
	/** Opaque, stable id for this author, document and field, minted by the host. No names or other personal data. */
	id: string;
	/**
	 * Local mode: 32 raw bytes (or a non-extractable 256-bit AES-GCM
	 * CryptoKey) for this id, from the host's authenticated backend. null or
	 * a rejection means no key: drafts are off for this page load. The
	 * editor wipes the bytes once imported and keeps the key in memory only.
	 */
	getKey?: () => Promise<ArrayBuffer | Uint8Array | CryptoKey | null>;
	/** Host storage mode: the editor does no encryption and writes nothing to the browser. */
	store?: {
		load(id: string): Promise<DraftPayload | null>;
		save(id: string, draft: DraftPayload): Promise<void>;
		remove(id: string): Promise<void>;
	};
	/** Seconds a draft is kept. Default 7 days (604800), at most 30 days. */
	ttl?: number;
	/** Milliseconds after the last change before a draft is written. Default 2000; while changes continue, one is written at least every 15 seconds. */
	debounce?: number;
}

export interface EditorOptions {
	/** Converter id for output and editing. Default 'fusioncss'. */
	converter?: string;
	/**
	 * How the site switches light/dark, for the canvas preview toggle.
	 * Defaults to the converter's convention (Bootstrap 5 and 6 use
	 * data-bs-theme), else 'media' when the site's stylesheets have
	 * prefers-color-scheme rules. false turns the preview off.
	 */
	siteTheme?: SiteTheme | false;
	/** Colour mode the canvas starts in. Default 'light'. */
	colorMode?: ColorMode;
	/**
	 * Show the editor's messages (dictation stopped, the assistant couldn't
	 * help, ...) with the host page's own notifications instead of the
	 * editor's toasts. The host shows and announces them. Return a function
	 * that removes the message, so the editor can clear it later
	 * (clearNotices); messages with the same key replace each other.
	 */
	notify?: (message: string, kind: 'info' | 'error', opts: { key?: string }) => void | (() => void);
	/**
	 * Speech to text (the Dictate button). Off by default. true uses the
	 * browser's speech recognition where it exists; a provider uses that.
	 */
	dictation?: DictationProvider | boolean;
	/**
	 * The Read aloud button: the browser speaks the selection or the column.
	 * Off by default; true turns it on, or give a voice name and rate.
	 */
	readAloud?: boolean | ReadAloudOptions;
	/** A Full screen button: the editor fills the window, the page behind inert (default false). */
	fullscreen?: boolean;
	/** A status bar under the page with the word count and reading time (default true). */
	statusbar?: boolean;
	/**
	 * Check every edit against the editing schema (src/edit/schema.ts): after
	 * each transaction the blocks it touched are validated and any violation
	 * goes to console.error. For development and tests (default false).
	 */
	debugEditing?: boolean;
	/**
	 * HTML and JavaScript code rows and columns (default true). false takes
	 * away every way of adding or editing code in the editor; code already in
	 * the page stays, and can be moved or deleted. It shapes the editor, not
	 * what the server accepts: check saved content there.
	 */
	codeBlocks?: boolean;
	/**
	 * Videos and other embeds from allowed sites (Insert, Video or embed…).
	 * Allowed whatever `codeBlocks` says. false turns them off.
	 */
	embeds?: EmbedOptions | false;
	/** The HTML source view and Edit HTML… for a row or a column (default true). */
	htmlSource?: boolean;
	/**
	 * Markdown columns (default false): true adds Edit as Markdown to the column
	 * menu. When off, columns tagged as Markdown are edited as rich text (and
	 * keep their tag).
	 */
	markdown?: boolean;
	/** New empty columns (new rows, Add column, empty columns of a block) start as Markdown columns (default false; needs `markdown: true`). */
	markdownColumns?: boolean;
	/**
	 * The heading level the content starts at, for Check page (default 2):
	 * the page's title is usually an h1 outside the editor. Use 1 when the
	 * content holds the page's main heading.
	 */
	headingStart?: number;
	/**
	 * An AI assistant: "Suggest a description" for images and an Assistant
	 * menu for text. Off by default. See completionsAssistant (in the
	 * assistant bundle) for a model on your server, or the blockfusion-ai
	 * extension's localAssistant for models in the browser.
	 */
	assistant?: AssistantProvider;
	/**
	 * One-shot actions offered on the selection or paragraph (the Assistant
	 * menu, or quick buttons in the chat). Default: improve, fix, shorten,
	 * simplify. An empty list turns them off.
	 */
	assistantActions?: AssistantAction[];
	/** Offer a chat that can change the page, when the provider can chat. Default false. */
	assistantChat?: boolean;
	/**
	 * Columns in the site's grid when it isn't built with the converter's
	 * default (12), e.g. 24 for a fusionCSS or Bootstrap build with
	 * `@numColumns` / `$grid-columns` set to 24.
	 */
	columns?: number;
	/** Stylesheet URLs loaded into the canvas (theme CSS, framework CSS). */
	stylesheets?: string[];
	/** Class for the canvas <body>, e.g. "container" or "page-content". */
	bodyClass?: string;
	/** Inline CSS added to the canvas after the stylesheets. */
	canvasCss?: string;
	/** Initial HTML. Defaults to the textarea value or the element's content. */
	value?: string;
	blocks?: Block[];
	blocksUrl?: string;
	/** Include the built-in blocks. Default true. */
	defaultBlocks?: boolean;
	/**
	 * Show each block in the block menu as it will look on the page (the
	 * site's stylesheets and the current framework, scaled down). Default
	 * true; false shows a drawing of the block's columns instead. A block's
	 * own `thumbnail` is used either way.
	 */
	blockPreviews?: boolean;
	media?: MediaProvider;
	fonts?: NamedValue[];
	fontSizes?: NamedValue[];
	colors?: NamedValue[];
	/**
	 * Styles offered in the link dialog (a plain link is always offered):
	 * `[{ name: 'Button', value: 'btn btn-primary' }]`, `value` being the classes
	 * to add. Replaces the framework's own list; `[]` hides the choice.
	 */
	linkStyles?: NamedValue[];
	/**
	 * Table styles offered in Table properties as on/off choices:
	 * `[{ name: 'Striped rows', value: 'table-striped' }]`, `value` being the
	 * classes to add to the table. Replaces the framework's own list; `[]`
	 * hides the choice.
	 */
	tableStyles?: NamedValue[];
	/** Extra characters for the Special character… picker, `[{ name: 'Euro sign', value: '€' }]`, shown under their own heading. */
	specialChars?: NamedValue[];
	theme?: 'auto' | 'light' | 'dark';
	/**
	 * The look of the editor's own toolbar, menus and dialogs, in light and
	 * dark alike: 'default', 'glass', 'compact' or 'contrast' (high contrast).
	 * Another name selects a skin the host page styles itself
	 * (.bf-editor[data-bf-skin="name"]). Default 'default'.
	 */
	skin?: Skin;
	/**
	 * The first key of two-step shortcuts (⌘; then B opens the block menu).
	 * Default "Mod+;". False turns them off.
	 */
	chordKey?: string | false;
	/**
	 * Typing "/" on an empty line opens the block menu (default true). Set
	 * false for users who dictate, where saying "slash" should type one
	 * (WCAG 2.1.4); the block menu is still on the toolbar and Mod+; then B.
	 */
	slashMenu?: boolean;
	plugins?: Plugin[];
	/** Breakpoint new layouts and resizes apply to. Default 'md'. */
	breakpoint?: Exclude<Breakpoint, 'base'>;
	/** 'auto' grows with the content; any CSS length fixes the canvas height. */
	height?: string;
	minHeight?: string;
	/** Accessible name of the editor. */
	label?: string;
	/** Write raw-code markers in the output so raw blocks are recognised again. Default true. */
	rawMarkers?: boolean;
	/**
	 * Give inserted and edited images the framework's fluid image class
	 * (img-fluid, img-responsive, ...) so a large image shrinks to fit its
	 * column. Default true.
	 */
	fluidImages?: boolean;
	/**
	 * Draft recovery: unsaved changes are kept and offered back after a crash
	 * or a closed tab. Off by default; see docs/drafts.md for what the host
	 * must provide.
	 */
	drafts?: DraftsOptions | false;
	/** Toolbar item ids in order ('|' for a separator). Defaults to all items. */
	toolbar?: string[];
	codeEditor?: CodeEditorFactory;
	/** Language of the content, set on the canvas <html>. */
	lang?: string;
	dir?: 'ltr' | 'rtl';
}
