/**
 * The InputRouter (CORE-PLAN 2.10): every `beforeinput` and `input` event on
 * the canvas goes through it.
 *
 * P2 is the skeleton: a table of handlers by `inputType`, each registered
 * behind a phase flag (src/edit/flags.ts). With a handler's flag off, or with
 * no handler for the input type, the event goes to the legacy handlers
 * (Editor.legacyBeforeInput / legacyInput), so behaviour is unchanged until a
 * phase switches its input types over:
 *
 *   P3 (marks)   formatBold, formatItalic, ... and insertText with stored marks
 *   P4 (blocks)  formatJustify*, formatIndent/Outdent, insert(Un)orderedList
 *   P5 (input)   insertParagraph, insertLineBreak, delete*, deleteByCut,
 *                insertFromPaste, insertFromDrop, ...
 *   P6 (typing)  insertText, insertReplacementText, composition
 *
 * A handler returns true when it handled the event (it called
 * preventDefault and ran `editor.edit`, or deliberately let the browser do it
 * on the native route); false hands the event on to the next handler and
 * finally the legacy code.
 *
 * History undo and redo are the one route that is editor-owned from P2 on.
 */
import { flags, type EditFlags } from './flags';

export type InputHandler = (e: InputEvent) => boolean;

/** What the router hands events to when no handler takes them. */
export interface LegacyInput {
	beforeInput(e: InputEvent): void;
	input(e: InputEvent): void;
}

/** Where each input type goes once its phase is on (the plan's handler table), for reference and tests. */
export type Route = 'native' | 'editor' | 'cancel';

/**
 * The planned route of an input type (CORE-PLAN 2.10). `native` types may
 * still go to the editor when the fast-path predicate fails (P6). Not used to
 * route anything in P2.
 */
export function plannedRoute(inputType: string): Route {
	if (/^(insertText|insertReplacementText|insertCompositionText|insertFromComposition|deleteCompositionText)$/.test(inputType)) return 'native';
	if (/^(delete(Content(Backward|Forward)?|Word(Backward|Forward)|(Soft|Hard)Line(Backward|Forward)|EntireSoftLine|ByCut|ByDrag))$/.test(inputType)) return 'editor';
	if (/^(insert(Paragraph|LineBreak|FromPaste|FromPasteAsQuotation|FromDrop|FromYank|OrderedList|UnorderedList|HorizontalRule)|history(Undo|Redo))$/.test(inputType)) return 'editor';
	if (/^format(Bold|Italic|Underline|StrikeThrough|Superscript|Subscript|Justify(Left|Center|Right|Full)|Indent|Outdent|Remove|SetBlockTextDirection|SetInlineTextDirection)$/.test(inputType)) return 'editor';
	return 'cancel';
}

interface Entry {
	fn: InputHandler;
	/** The phase flag that switches this handler on; none: always on. */
	flag?: keyof EditFlags;
}

export class InputRouter {
	private before = new Map<string, Entry[]>();
	private after = new Map<string, Entry[]>();

	constructor(private legacy: LegacyInput) {}

	/**
	 * Handle `beforeinput` for these input types (later registrations run
	 * first). With `flag`, only while that phase flag is on. Returns a remover.
	 */
	onBeforeInput(types: string[], fn: InputHandler, flag?: keyof EditFlags): () => void {
		return add(this.before, types, { fn, flag });
	}

	/** Handle `input` (the native route's commit) for these input types. */
	onInput(types: string[], fn: InputHandler, flag?: keyof EditFlags): () => void {
		return add(this.after, types, { fn, flag });
	}

	beforeInput(e: InputEvent): void {
		if (!run(this.before, e)) this.legacy.beforeInput(e);
	}

	input(e: InputEvent): void {
		if (!run(this.after, e)) this.legacy.input(e);
	}

	/** Whether a handler (with its flag on) is registered for an input type. */
	handles(inputType: string): boolean {
		return (this.before.get(inputType) ?? []).some(on);
	}
}

const on = (h: Entry) => !h.flag || flags[h.flag];

function add(map: Map<string, Entry[]>, types: string[], entry: Entry): () => void {
	for (const t of types) map.set(t, [entry, ...(map.get(t) ?? [])]);
	return () => {
		for (const t of types) map.set(t, (map.get(t) ?? []).filter((x) => x !== entry));
	};
}

function run(map: Map<string, Entry[]>, e: InputEvent): boolean {
	for (const h of map.get(e.inputType) ?? []) if (on(h) && h.fn(e)) return true;
	return false;
}
