/**
 * The InputRouter (CORE-PLAN 2.10): every `beforeinput` and `input` event on
 * the canvas goes through it.
 *
 * A table of handlers by `inputType`, registered by the editor's modules:
 *
 *   commands/marks.ts   formatBold, formatItalic, ... and insertText with stored marks
 *   commands/block.ts   formatJustify*, formatIndent/Outdent, insert(Un)orderedList
 *   edit/structural.ts  insertParagraph, insertLineBreak, delete*, deleteByCut,
 *                       insertFromPaste, insertFromDrop, ...
 *   edit/typing.ts      insertText, insertReplacementText, non-cancelable input
 *   editor.ts           historyUndo, historyRedo
 *
 * A handler returns true when it handled the event (it called
 * preventDefault and ran `editor.edit`); false hands the event on to the next
 * handler and finally to the native route (`NativeInput`): the browser makes
 * the edit itself (typing inside one text node, an input method composing),
 * and the editor normalises what it changed and records it at `input`.
 */
export type InputHandler = (e: InputEvent) => boolean;

/** What the router hands events to when no handler takes them: the native route. */
export interface NativeInput {
	beforeInput(e: InputEvent): void;
	input(e: InputEvent): void;
}

/** Where each input type goes (the plan's handler table), for reference and tests. */
export type Route = 'native' | 'editor' | 'cancel';

/**
 * The planned route of an input type (CORE-PLAN 2.10). `native` types still
 * go to the editor when the fast-path predicate fails (src/edit/typing.ts).
 */
export function plannedRoute(inputType: string): Route {
	if (/^(insertText|insertReplacementText|insertCompositionText|insertFromComposition|deleteCompositionText)$/.test(inputType)) return 'native';
	if (/^(delete(Content(Backward|Forward)?|Word(Backward|Forward)|(Soft|Hard)Line(Backward|Forward)|EntireSoftLine|ByCut|ByDrag))$/.test(inputType)) return 'editor';
	if (/^(insert(Paragraph|LineBreak|FromPaste|FromPasteAsQuotation|FromDrop|FromYank|OrderedList|UnorderedList|HorizontalRule)|history(Undo|Redo))$/.test(inputType)) return 'editor';
	if (/^format(Bold|Italic|Underline|StrikeThrough|Superscript|Subscript|Justify(Left|Center|Right|Full)|Indent|Outdent|Remove|SetBlockTextDirection|SetInlineTextDirection)$/.test(inputType)) return 'editor';
	return 'cancel';
}

export class InputRouter {
	private before = new Map<string, InputHandler[]>();
	private after = new Map<string, InputHandler[]>();

	constructor(private native: NativeInput) {}

	/** Handle `beforeinput` for these input types (later registrations run first). Returns a remover. */
	onBeforeInput(types: string[], fn: InputHandler): () => void {
		return add(this.before, types, fn);
	}

	/** Handle `input` (the native route's commit) for these input types. */
	onInput(types: string[], fn: InputHandler): () => void {
		return add(this.after, types, fn);
	}

	beforeInput(e: InputEvent): void {
		if (!run(this.before, e)) this.native.beforeInput(e);
	}

	input(e: InputEvent): void {
		if (!run(this.after, e)) this.native.input(e);
	}

	/** Whether a handler is registered for an input type. */
	handles(inputType: string): boolean {
		return (this.before.get(inputType) ?? []).length > 0;
	}
}

function add(map: Map<string, InputHandler[]>, types: string[], fn: InputHandler): () => void {
	// A wrapper of its own, so removing this registration leaves another of the same function
	const entry: InputHandler = (e) => fn(e);
	for (const t of types) map.set(t, [entry, ...(map.get(t) ?? [])]);
	return () => {
		for (const t of types) map.set(t, (map.get(t) ?? []).filter((x) => x !== entry));
	};
}

function run(map: Map<string, InputHandler[]>, e: InputEvent): boolean {
	for (const fn of map.get(e.inputType) ?? []) if (fn(e)) return true;
	return false;
}
