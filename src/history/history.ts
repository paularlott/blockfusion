/**
 * Undo/redo history. Each entry holds a snapshot of the document before and
 * after a change. Consecutive changes with the same merge key (typing in one
 * column) inside the merge window fold into one entry.
 */
import { clone } from '../model/doc';
import type { Sel } from '../edit/position';
import type { Doc } from '../model/types';

export interface HistoryEntry {
	label: string;
	before: Doc;
	after: Doc;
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

	/**
	 * Record a change. Snapshots are cloned, so callers may keep mutating
	 * their documents. Returns the entry that now holds the change.
	 */
	record(label: string, before: Doc, after: Doc, opts: RecordOptions = {}): HistoryEntry {
		const time = this.now();
		const top = this.undoStack[this.undoStack.length - 1];
		this.redoStack = [];
		if (
			!this.sealed &&
			top &&
			opts.mergeKey &&
			top.mergeKey === opts.mergeKey &&
			time - top.time <= this.mergeWindow
		) {
			top.after = clone(after);
			top.time = time;
			// The caret before the first change of the run, and after the latest
			if (opts.caret) top.caret = { ...opts.caret, before: top.caret?.col === opts.caret.col ? top.caret.before : opts.caret.before };
			return top;
		}
		const entry: HistoryEntry = {
			label,
			before: clone(before),
			after: clone(after),
			mergeKey: opts.mergeKey,
			time,
			meta: opts.meta,
			caret: opts.caret,
		};
		this.undoStack.push(entry);
		if (this.undoStack.length > this.limit) this.undoStack.shift();
		this.sealed = !opts.mergeKey;
		return entry;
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
		first.after = second.after;
		first.time = second.time;
		this.sealed = true;
	}

	/** Stop the current entry from absorbing further changes. */
	seal(): void {
		this.sealed = true;
	}

	/** Pop the last change; the caller restores `entry.before`. */
	undo(): HistoryEntry | null {
		const entry = this.undoStack.pop();
		if (!entry) return null;
		this.redoStack.push(entry);
		this.sealed = true;
		return entry;
	}

	/** Re-apply the last undone change; the caller restores `entry.after`. */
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

	clear(): void {
		this.undoStack = [];
		this.redoStack = [];
		this.sealed = true;
	}
}
