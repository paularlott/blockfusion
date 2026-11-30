/**
 * Undo/redo history.
 *
 * Two kinds of entry:
 * - a structural change holds a snapshot of the whole document before and
 *   after it (`before`, `after`);
 * - a text change holds only what changed: each column's saved HTML before
 *   and after it (`text`), so a keystroke on a long page copies nothing but
 *   the one column's HTML string (CORE-PLAN P7).
 *
 * Typing runs. Consecutive changes with the same merge key (the kind of
 * change and its column, `typing:c` or `delete:c`) fold into one entry while
 * the run is open: not sealed, within the merge window of the last change
 * (a pause of more than a second ends it), and the selection the change
 * started from is the one the previous change ended at (moving the caret,
 * even within the same block, ends it). A step without a merge key (Enter,
 * a structural change, a command) seals the run, as do `seal()`, undo and
 * redo.
 */
import { clone, findCol } from '../model/doc';
import type { Pos, Sel } from '../edit/position';
import type { Doc } from '../model/types';

/** One column's saved HTML before and after a text change. */
export interface TextChange {
	col: string;
	before: string;
	after: string;
}

export interface HistoryEntry {
	label: string;
	/** A structural entry: the document before the change. */
	before?: Doc;
	/** A structural entry: the document after the change. */
	after?: Doc;
	/** A text entry: the columns it changed, in the order they were changed. */
	text?: TextChange[];
	mergeKey?: string;
	time: number;
	/** Extra state the editor wants back on undo (e.g. which column had focus). */
	meta?: Record<string, unknown>;
	/** The selection in a column before and after the change, to put it back on undo and redo. */
	caret?: CaretMarks;
}

/**
 * The selection (anchor and focus) before and after a text change. Positions
 * are valid against the column's saved HTML for that step rendered into the
 * canvas (empty typing lines left out: see savedSel in src/edit/transaction.ts).
 */
export interface CaretMarks {
	col: string;
	before?: Sel;
	after?: Sel;
}

export interface RecordOptions {
	mergeKey?: string;
	meta?: Record<string, unknown>;
	caret?: CaretMarks;
	/** Part of a composition, which is never split: the caret only has to stay in the same block. */
	composing?: boolean;
}

/** The same point, whichever side of an inline boundary it binds to. */
const samePoint = (a: Pos, b: Pos) => a.offset === b.offset && !!a.gap === !!b.gap && a.block.length === b.block.length && a.block.every((x, i) => x === b.block[i]);

/** Whether a change starting at `next.before` carries on from where `prev` ended. Unknown either side: it does. */
function continues(prev: CaretMarks | undefined, next: CaretMarks | undefined, composing = false): boolean {
	if (!prev?.after || !next?.before) return true;
	if (prev.col !== next.col) return false;
	const a = prev.after.focus.block;
	const b = next.before.focus.block;
	if (composing) return a.length === b.length && a.every((x, i) => x === b[i]);
	return samePoint(prev.after.anchor, next.before.anchor) && samePoint(prev.after.focus, next.before.focus);
}

export class History {
	private undoStack: HistoryEntry[] = [];
	private redoStack: HistoryEntry[] = [];
	private sealed = true;

	constructor(
		public limit = 200,
		/** Typing pauses longer than this start a new entry (ms). */
		public mergeWindow = 1000,
		private now: () => number = () => Date.now(),
	) {}

	/** The open entry a change with these options would join, or null. */
	private joinable(opts: RecordOptions, time: number): HistoryEntry | null {
		const top = this.undoStack[this.undoStack.length - 1];
		if (this.sealed || !top || !opts.mergeKey || top.mergeKey !== opts.mergeKey || time - top.time > this.mergeWindow) return null;
		return continues(top.caret, opts.caret, opts.composing) ? top : null;
	}

	/** The caret before the first change of the run, and after the latest. */
	private extend(top: HistoryEntry, opts: RecordOptions, time: number): void {
		top.time = time;
		if (opts.caret) top.caret = { ...opts.caret, before: top.caret?.col === opts.caret.col ? top.caret.before : opts.caret.before };
	}

	private push(entry: HistoryEntry): HistoryEntry {
		this.undoStack.push(entry);
		if (this.undoStack.length > this.limit) this.undoStack.shift();
		this.sealed = !entry.mergeKey;
		return entry;
	}

	/**
	 * Record a structural change. Snapshots are cloned, so callers may keep
	 * mutating their documents. Returns the entry that now holds the change.
	 */
	record(label: string, before: Doc, after: Doc, opts: RecordOptions = {}): HistoryEntry {
		const time = this.now();
		this.redoStack = [];
		const top = this.joinable(opts, time);
		if (top) {
			// (A structural change only joins a run when it says so: the empty page's first row, typed into)
			if (top.text) {
				// The run's "before": this change's, with the run's columns as they were when it began
				const was = clone(before);
				for (const c of top.text) {
					const ref = findCol(was, c.col);
					if (ref) ref.col.html = c.before;
				}
				top.before = was;
				delete top.text;
			}
			top.after = clone(after);
			this.extend(top, opts, time);
			return top;
		}
		return this.push({ label, before: clone(before), after: clone(after), mergeKey: opts.mergeKey, time, meta: opts.meta, caret: opts.caret });
	}

	/**
	 * Record a change to one column's text: its saved HTML before and after
	 * (strings, nothing else is copied). Joins the open typing run when the
	 * merge key matches and the caret carries on (see the module comment).
	 */
	recordText(label: string, change: TextChange, opts: RecordOptions = {}): HistoryEntry {
		const time = this.now();
		this.redoStack = [];
		const top = this.joinable(opts, time);
		if (top) {
			if (top.text) {
				const same = top.text.find((c) => c.col === change.col);
				if (same) same.after = change.after;
				else top.text.push({ ...change });
			} else if (top.after) {
				// The run began with a structural step (the empty page's first row): its "after" carries the text
				const ref = findCol(top.after, change.col);
				if (ref) ref.col.html = change.after;
			}
			this.extend(top, opts, time);
			return top;
		}
		return this.push({ label, text: [{ ...change }], mergeKey: opts.mergeKey, time, meta: opts.meta, caret: opts.caret });
	}

	/**
	 * Make the last two entries one (a change recorded as two column commits,
	 * such as text dragged from one column to another): undo goes back to
	 * before the first, redo to after the second.
	 */
	joinLast(label: string): void {
		const second = this.undoStack.pop();
		const first = this.undoStack[this.undoStack.length - 1];
		if (!second || !first) {
			if (second) this.undoStack.push(second);
			return;
		}
		first.label = label;
		if (first.text && second.text) first.text.push(...second.text);
		else if (second.after) {
			// A structural second step: the first's "before" as a whole document
			if (first.text) {
				const before = clone(second.before!);
				for (const c of first.text) {
					const ref = findCol(before, c.col);
					if (ref) ref.col.html = c.before;
				}
				first.before = before;
				delete first.text;
			}
			first.after = second.after;
		} else if (first.after && second.text) {
			for (const c of second.text) {
				const ref = findCol(first.after, c.col);
				if (ref) ref.col.html = c.after;
			}
		}
		first.time = second.time;
		this.sealed = true;
	}

	/** Whether a change starting at this selection would carry on from where the open run ended. */
	carriesOn(col: string, sel: Sel): boolean {
		const top = this.undoStack[this.undoStack.length - 1];
		return !this.sealed && !!top && continues(top.caret, { col, before: sel });
	}

	/** Stop the current entry from absorbing further changes. */
	seal(): void {
		this.sealed = true;
	}

	/** Pop the last change; the caller restores `entry.before` (or each `text` change's `before`, last first). */
	undo(): HistoryEntry | null {
		const entry = this.undoStack.pop();
		if (!entry) return null;
		this.redoStack.push(entry);
		this.sealed = true;
		return entry;
	}

	/** Re-apply the last undone change; the caller restores `entry.after` (or each `text` change's `after`). */
	redo(): HistoryEntry | null {
		const entry = this.redoStack.pop();
		if (!entry) return null;
		this.undoStack.push(entry);
		this.sealed = true;
		return entry;
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	/** Label of the step undo would revert, or null. */
	get undoLabel(): string | null {
		return this.undoStack[this.undoStack.length - 1]?.label ?? null;
	}

	get redoLabel(): string | null {
		return this.redoStack[this.redoStack.length - 1]?.label ?? null;
	}

	get size(): { undo: number; redo: number } {
		return { undo: this.undoStack.length, redo: this.redoStack.length };
	}

	/**
	 * Roughly how much the history holds, in characters: the HTML of text
	 * entries (a string kept by two entries, or twice in one, counts once) and
	 * the JSON of document snapshots. For tests and diagnostics.
	 */
	get weight(): number {
		const seen = new Set<string>();
		let n = 0;
		const str = (s: string) => {
			if (seen.has(s)) return;
			seen.add(s);
			n += s.length;
		};
		for (const e of [...this.undoStack, ...this.redoStack]) {
			for (const c of e.text ?? []) {
				str(c.before);
				str(c.after);
			}
			if (e.before) n += JSON.stringify(e.before).length;
			if (e.after) n += JSON.stringify(e.after).length;
		}
		return n;
	}

	clear(): void {
		this.undoStack = [];
		this.redoStack = [];
		this.sealed = true;
	}
}
