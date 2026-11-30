/**
 * Find and replace: a bar docked under the toolbar, like a browser's find
 * bar. Mod+F opens it with the selected text, Enter and Shift+Enter go to
 * the next and previous match (wrapping round), and the replace row
 * replaces the current match or all of them (one undo step).
 *
 * It searches the text of every text column in page order; HTML and
 * JavaScript code is left out. Matches are marked with the CSS Custom
 * Highlight API where the browser has it, so the content is never changed
 * to show them, and the current one also gets a ring drawn over the page
 * (an overlay outside the content), which works everywhere.
 */
import { findInText, replaceInHtml, textMap, matchRange, type FindOptions } from '../commands/find';
import { matchShortcut, type Editor } from '../editor';
import { findCol } from '../model/doc';
import type { Plugin } from '../types';
import { deepActiveElement } from '../ui/dialog';
import { h, isMac, nextId } from '../ui/dom';
import { icon } from '../ui/icons';
import { describeShortcut } from '../ui/toolbar';

/** A match on the canvas. */
interface Hit {
	colId: string;
	/** The column's place in the page, for ordering. */
	order: number;
	/** Which match in its column (for replacing it in the model). */
	nth: number;
	start: number;
	range: Range;
}

/** Cmd+H hides the app on macOS, so Replace is Cmd+Option+F there (as in VS Code), Ctrl+H elsewhere (as in Word). */
export const REPLACE_SHORTCUT = isMac ? 'Mod+Alt+F' : 'Mod+H';

type HighlightWin = Window & { Highlight?: typeof Highlight; CSS: typeof CSS };

class FindBar {
	readonly el: HTMLElement;
	private input: HTMLInputElement;
	private replaceInput: HTMLInputElement;
	private replaceRow: HTMLElement;
	private toggleReplace: HTMLButtonElement;
	private caseBtn: HTMLButtonElement;
	private wordBtn: HTMLButtonElement;
	private prevBtn: HTMLButtonElement;
	private nextBtn: HTMLButtonElement;
	private replaceBtn: HTMLButtonElement;
	private replaceAllBtn: HTMLButtonElement;
	private status: HTMLElement;

	isOpen = false;
	private opts: Required<FindOptions> = { matchCase: false, wholeWord: false };
	private hits: Hit[] = [];
	private current = -1;
	private returnTo: HTMLElement | null = null;
	private syncTimer = 0;
	private sayTimer = 0;
	private offs: Array<() => void> = [];

	constructor(private editor: Editor) {
		const statusId = nextId('bf-find-status');
		const replaceId = nextId('bf-find-replace');
		const iconBtn = (label: string, ic: string, extra: Record<string, string> = {}) => {
			// The toolbar's own tooltip (data-tip): on hover and keyboard focus, like the toolbar's buttons
			const b = h('button', { type: 'button', className: 'bf-tbtn bf-find-btn', 'aria-label': label, 'data-tip': label, ...extra });
			b.innerHTML = icon(ic);
			return b;
		};
		this.input = h('input', {
			type: 'text',
			className: 'bf-input bf-find-input',
			'aria-label': 'Find',
			placeholder: 'Find',
			autocomplete: 'off',
			spellcheck: 'false',
			'aria-describedby': statusId,
			'aria-keyshortcuts': 'Enter Shift+Enter',
		});
		this.replaceInput = h('input', {
			type: 'text',
			className: 'bf-input bf-find-input',
			'aria-label': 'Replace with',
			placeholder: 'Replace with',
			autocomplete: 'off',
			spellcheck: 'false',
		});
		this.status = h('span', { className: 'bf-find-count', id: statusId });
		this.toggleReplace = iconBtn('Toggle replace', 'chevron', { 'aria-expanded': 'false', 'aria-controls': replaceId, 'data-tip': `Replace (${describeShortcut(REPLACE_SHORTCUT).text})` }) as HTMLButtonElement;
		this.toggleReplace.classList.add('bf-find-toggle');
		this.caseBtn = iconBtn('Match case', 'matchCase', { 'aria-pressed': 'false' }) as HTMLButtonElement;
		this.wordBtn = iconBtn('Whole words', 'wholeWord', { 'aria-pressed': 'false' }) as HTMLButtonElement;
		this.prevBtn = iconBtn('Previous match', 'arrowUp', { 'data-tip': 'Previous match (Shift+Enter)' }) as HTMLButtonElement;
		this.nextBtn = iconBtn('Next match', 'arrowDown', { 'data-tip': 'Next match (Enter)' }) as HTMLButtonElement;
		const closeBtn = iconBtn('Close find', 'close', { 'data-tip': 'Close find (Escape)' });
		this.replaceBtn = h('button', { type: 'button', className: 'bf-btn bf-find-action', 'data-tip': 'Replace this match and go to the next (Enter)' }, 'Replace');
		this.replaceAllBtn = h('button', { type: 'button', className: 'bf-btn bf-find-action', 'data-tip': `Replace every match (${describeShortcut('Mod+Enter').text})` }, 'Replace all');
		// Each field in a box of the same width, so Find and Replace line up; the count sits inside the Find box
		this.replaceRow = h('div', { className: 'bf-find-row', id: replaceId, hidden: true }, h('div', { className: 'bf-find-field' }, this.replaceInput), h('div', { className: 'bf-find-actions' }, this.replaceBtn, this.replaceAllBtn));
		this.el = h(
			'div',
			{ className: 'bf-findbar', role: 'search', 'aria-label': 'Find and replace', hidden: true },
			this.toggleReplace,
			h(
				'div',
				{ className: 'bf-find-rows' },
				h('div', { className: 'bf-find-row' }, h('div', { className: 'bf-find-field' }, this.input, this.status), h('div', { className: 'bf-find-actions' }, this.caseBtn, this.wordBtn, this.prevBtn, this.nextBtn, closeBtn)),
				this.replaceRow,
			),
		);

		this.input.addEventListener('input', () => this.search(true));
		this.toggleReplace.addEventListener('click', () => this.showReplace(this.replaceRow.hidden, false));
		this.caseBtn.addEventListener('click', () => this.setOption('matchCase', this.caseBtn));
		this.wordBtn.addEventListener('click', () => this.setOption('wholeWord', this.wordBtn));
		this.prevBtn.addEventListener('click', () => this.step(-1));
		this.nextBtn.addEventListener('click', () => this.step(1));
		closeBtn.addEventListener('click', () => this.close());
		this.replaceBtn.addEventListener('click', () => this.replaceOne());
		this.replaceAllBtn.addEventListener('click', () => this.replaceAll());
		this.el.addEventListener('keydown', (e) => this.onKey(e));

		// Mod+F anywhere in the editor opens the bar (or goes back to it), ahead
		// of the browser's own find and of the editor's shortcut handling
		const onFindKey = (e: KeyboardEvent) => {
			const replace = matchShortcut(REPLACE_SHORTCUT, e);
			if (!replace && !matchShortcut('Mod+F', e)) return;
			const t = e.target as Element | null;
			if (t?.closest?.('dialog, .bf-dialog, [role="menu"]')) return;
			e.preventDefault();
			e.stopPropagation();
			this.open({ fromSelection: true, replace });
		};
		editor.root.addEventListener('keydown', onFindKey, true);
		this.offs.push(() => editor.root.removeEventListener('keydown', onFindKey, true));
		void editor.canvas.ready.then(() => {
			const d = editor.canvas.doc;
			if (!d) return;
			d.addEventListener('keydown', onFindKey, true);
			const reflow = () => this.isOpen && this.paint(false);
			editor.canvas.win?.addEventListener('resize', reflow);
			this.offs.push(() => {
				d.removeEventListener('keydown', onFindKey, true);
				editor.canvas.win?.removeEventListener('resize', reflow);
			});
		});
		// Keep the matches in step with edits, undo and redo while the bar is open
		this.offs.push(
			editor.on('change', () => {
				if (!this.isOpen) return;
				clearTimeout(this.syncTimer);
				this.syncTimer = window.setTimeout(() => this.sync(), 120);
			}),
		);
		editor.toolbar.el.after(this.el);
		editor.toolbar.addTipArea(this.el);
	}

	destroy(): void {
		clearTimeout(this.syncTimer);
		clearTimeout(this.sayTimer);
		for (const off of this.offs) off();
		this.clearMarks();
		this.el.remove();
	}

	/* ------------------------------------------------------ open and close */

	open(o: { query?: string; replace?: boolean; fromSelection?: boolean } = {}): void {
		const ed = this.editor;
		const wasOpen = this.isOpen;
		if (!wasOpen) {
			const active = deepActiveElement();
			this.returnTo = active && !this.el.contains(active) ? active : null;
		}
		// The selected text, when it is a short piece of one line
		let query = o.query;
		const sel = ed.canvas.range;
		if (query === undefined && o.fromSelection && sel && !sel.collapsed && sel.commonAncestorContainer.isConnected) {
			const text = sel.toString();
			if (text.trim() && text.length <= 200 && !/[\n\r]/.test(text)) query = text;
		}
		if (query !== undefined) this.input.value = query;
		if (!wasOpen) {
			this.isOpen = true;
			this.el.hidden = false;
			ed.toolbar.update();
		}
		if (o.replace) this.showReplace(true, true);
		else {
			this.input.focus();
			this.input.select();
		}
		if (!wasOpen || query !== undefined) this.search(false);
	}

	/** Close the bar. With focus in it, the caret goes to the current match, or back where it was. */
	close(): void {
		if (!this.isOpen) return;
		const ed = this.editor;
		const hadFocus = this.el.contains(document.activeElement);
		const hit = this.hits[this.current];
		this.isOpen = false;
		this.el.hidden = true;
		clearTimeout(this.syncTimer);
		clearTimeout(this.sayTimer);
		this.clearMarks();
		ed.toolbar.update();
		if (hadFocus) {
			const content = hit && ed.canvas.content(hit.colId);
			if (hit && content && hit.range.startContainer.isConnected) {
				content.focus({ preventScroll: true });
				const s = ed.canvas.doc.getSelection()!;
				s.removeAllRanges();
				s.addRange(hit.range);
				ed.canvas.saveSelection();
				ed.onCanvasFocus(content);
			} else if (this.returnTo?.isConnected && this.returnTo.ownerDocument === document && this.returnTo !== document.body) this.returnTo.focus();
			else ed.focusCanvas();
		}
		this.hits = [];
		this.current = -1;
		this.returnTo = null;
	}

	toggle(): void {
		if (this.isOpen) this.close();
		else this.open({ fromSelection: true });
	}

	private showReplace(show: boolean, focus: boolean): void {
		this.replaceRow.hidden = !show;
		this.toggleReplace.setAttribute('aria-expanded', String(show));
		this.el.classList.toggle('bf-findbar-replace', show);
		if (show && focus) {
			this.replaceInput.focus();
			this.replaceInput.select();
		} else if (!show && this.replaceRow.contains(document.activeElement)) this.toggleReplace.focus();
		this.updateStatus();
	}

	private setOption(key: keyof FindOptions, btn: HTMLElement): void {
		this.opts[key] = !this.opts[key];
		btn.setAttribute('aria-pressed', String(this.opts[key]));
		this.search(true);
	}

	/* ------------------------------------------------------ keys */

	private onKey(e: KeyboardEvent): void {
		const t = e.target as HTMLElement;
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			this.close();
			return;
		}
		if (matchShortcut(REPLACE_SHORTCUT, e)) {
			e.preventDefault();
			e.stopPropagation();
			this.showReplace(true, true);
			return;
		}
		if (e.key !== 'Enter' || e.isComposing) return;
		if (t === this.input) {
			e.preventDefault();
			this.step(e.shiftKey ? -1 : 1);
		} else if (t === this.replaceInput) {
			e.preventDefault();
			// Mod+Enter replaces every match, as in the browser's and VS Code's bars
			if (isMac ? e.metaKey : e.ctrlKey) this.replaceAll();
			else this.replaceOne();
		}
	}

	/* ------------------------------------------------------ searching */

	/** The text columns in page order (code rows and columns are not searched). */
	private columns(): Array<{ colId: string; content: HTMLElement }> {
		const out: Array<{ colId: string; content: HTMLElement }> = [];
		for (const row of this.editor.doc.rows) {
			if (row.kind !== 'grid') continue;
			for (const col of row.cols) {
				if (col.kind !== 'rich') continue;
				const content = this.editor.canvas.content(col.id);
				if (content) out.push({ colId: col.id, content });
			}
		}
		return out;
	}

	private collect(): Hit[] {
		const query = this.input.value;
		if (!query) return [];
		const hits: Hit[] = [];
		this.columns().forEach(({ colId, content }, order) => {
			const map = textMap(content);
			findInText(map.text, query, this.opts).forEach((m, nth) => {
				const range = matchRange(map, m);
				if (range) hits.push({ colId, order, nth, start: m.start, range });
			});
		});
		return hits;
	}

	/** The first match at or after a point (column order, text offset), wrapping to the first. */
	private indexFrom(order: number, start: number): number {
		if (!this.hits.length) return -1;
		const i = this.hits.findIndex((x) => x.order > order || (x.order === order && x.start >= start));
		return i >= 0 ? i : 0;
	}

	/** Search again after the query or an option changed: from the caret, or the current match. */
	private search(announce: boolean): void {
		const prev = this.hits[this.current];
		this.hits = this.collect();
		if (prev) this.current = this.indexFrom(prev.order, prev.start);
		else this.current = this.fromCaret();
		this.paint(true);
		this.updateStatus();
		if (announce || this.input.value) this.sayCount(400);
	}

	/** The first match at or after the caret, or the first one. */
	private fromCaret(): number {
		if (!this.hits.length) return -1;
		const caret = this.editor.canvas.range;
		if (!caret || !caret.startContainer.isConnected) return 0;
		const i = this.hits.findIndex((x) => {
			try {
				return x.range.compareBoundaryPoints(Range.START_TO_START, caret) >= 0;
			} catch {
				return false;
			}
		});
		return i >= 0 ? i : 0;
	}

	/** The content changed (typing, undo, a replace): find the matches again, staying put. */
	private sync(): void {
		if (!this.isOpen) return;
		const prev = this.hits[this.current];
		this.hits = this.collect();
		this.current = prev ? this.indexFrom(prev.order, prev.start) : this.hits.length ? 0 : -1;
		this.paint(false);
		this.updateStatus();
	}

	private step(dir: 1 | -1): void {
		if (!this.input.value) {
			this.input.focus();
			return;
		}
		// Edits may still be on their way: be up to date before moving
		clearTimeout(this.syncTimer);
		this.sync();
		const n = this.hits.length;
		if (!n) {
			this.sayCount(0);
			return;
		}
		const from = this.current;
		this.current = from < 0 ? (dir > 0 ? 0 : n - 1) : (from + dir + n) % n;
		const wrapped = from >= 0 && n > 1 && (dir > 0 ? this.current < from : this.current > from);
		this.paint(true);
		this.updateStatus();
		this.sayCount(150, wrapped ? (dir > 0 ? 'back to the first' : 'back to the last') : '');
	}

	/* ------------------------------------------------------ replacing */

	private replaceOne(): void {
		clearTimeout(this.syncTimer);
		this.sync();
		const hit = this.hits[this.current];
		if (!hit) {
			this.sayCount(0);
			return;
		}
		const query = this.input.value;
		const replacement = this.replaceInput.value;
		const opts = { ...this.opts };
		const done = this.editor.apply(
			'Replace',
			(d) => {
				const ref = findCol(d, hit.colId);
				if (!ref) return false;
				const res = replaceInHtml(ref.col.html, query, replacement, opts, hit.nth);
				if (!res.count) return false;
				ref.col.html = res.html;
			},
			{ announce: '' },
		);
		if (!done) return;
		// On to the match after the replaced text (the replacement may contain the query)
		this.hits = this.collect();
		this.current = this.indexFrom(hit.order, hit.start + replacement.length);
		this.paint(true);
		this.updateStatus();
		this.sayCount(0, '', 'Replaced');
	}

	private replaceAll(): void {
		clearTimeout(this.syncTimer);
		this.sync();
		if (!this.hits.length) {
			this.sayCount(0);
			return;
		}
		const query = this.input.value;
		const replacement = this.replaceInput.value;
		const opts = { ...this.opts };
		let total = 0;
		this.editor.apply(
			'Replace all',
			(d) => {
				for (const row of d.rows) {
					if (row.kind !== 'grid') continue;
					for (const col of row.cols) {
						if (col.kind !== 'rich') continue;
						const res = replaceInHtml(col.html, query, replacement, opts);
						if (res.count) {
							col.html = res.html;
							total += res.count;
						}
					}
				}
				if (!total) return false;
			},
			{ announce: '' },
		);
		this.hits = this.collect();
		this.current = this.hits.length ? 0 : -1;
		this.paint(false);
		this.updateStatus();
		clearTimeout(this.sayTimer);
		this.editor.announce(total ? `Replaced ${total}` : 'No matches');
	}

	/* ------------------------------------------------------ showing */

	private countText(): string {
		if (!this.input.value) return '';
		if (!this.hits.length) return 'No matches';
		return `${this.current + 1} of ${this.hits.length}`;
	}

	private updateStatus(): void {
		this.status.textContent = this.countText();
		const none = !this.hits.length;
		this.el.classList.toggle('bf-find-none', !!this.input.value && none);
		for (const b of [this.prevBtn, this.nextBtn, this.replaceBtn, this.replaceAllBtn]) b.setAttribute('aria-disabled', String(none));
	}

	/** Announce the count after a pause (typing a query announces once it settles). */
	private sayCount(delay: number, extra = '', lead = ''): void {
		clearTimeout(this.sayTimer);
		this.sayTimer = window.setTimeout(() => {
			if (!this.isOpen) return;
			const count = this.countText();
			if (!count && !lead) return;
			this.editor.announce([lead, count, extra].filter(Boolean).join(', '));
		}, delay);
	}

	private clearMarks(): void {
		const win = this.editor.canvas.win as HighlightWin | undefined;
		try {
			win?.CSS?.highlights?.delete('bf-find');
			win?.CSS?.highlights?.delete('bf-find-current');
		} catch {
			/* no highlights */
		}
		this.editor.canvas.removeOverlay('find-current');
	}

	/** Mark the matches and the current one; bring the current one into view. */
	private paint(reveal: boolean): void {
		const canvas = this.editor.canvas;
		if (!canvas.doc) return;
		const win = canvas.win as HighlightWin;
		const cur = this.hits[this.current];
		if (win.Highlight && win.CSS?.highlights) {
			const others = this.hits.filter((x) => x !== cur).map((x) => x.range);
			win.CSS.highlights.set('bf-find', new win.Highlight(...others));
			const mark = new win.Highlight(...(cur ? [cur.range] : []));
			mark.priority = 1;
			win.CSS.highlights.set('bf-find-current', mark);
		} else if (cur && reveal) {
			// No highlights in this browser: select the current match instead
			const s = canvas.doc.getSelection();
			s?.removeAllRanges();
			s?.addRange(cur.range.cloneRange());
		}
		if (!cur) {
			canvas.removeOverlay('find-current');
			return;
		}
		// (jsdom has no layout)
		const box = typeof cur.range.getBoundingClientRect === 'function' ? cur.range.getBoundingClientRect() : null;
		if (!box || (!box.width && !box.height)) {
			canvas.removeOverlay('find-current');
			return;
		}
		const ring = canvas.placeOverlay('find-current', 'bf-find-ring', { top: box.top - 3, left: box.left - 3, width: box.width + 6, height: box.height + 6 });
		if (reveal && !this.inView(ring)) ring.scrollIntoView({ block: 'center', inline: 'nearest' });
	}

	/** Whether the ring is in sight: in the canvas, and in the window below the toolbar. */
	private inView(el: HTMLElement): boolean {
		const r = el.getBoundingClientRect();
		const win = this.editor.canvas.win;
		if (r.top < 0 || r.bottom > win.innerHeight) return false;
		const frame = this.editor.canvas.iframe.getBoundingClientRect();
		const header = this.el.parentElement?.getBoundingClientRect();
		const top = frame.top + r.top;
		const bottom = frame.top + r.bottom;
		return top >= Math.max(0, header?.bottom ?? 0) && bottom <= window.innerHeight;
	}
}

export const findPlugin: Plugin = {
	id: 'find',
	install(editor) {
		const bar = new FindBar(editor);
		editor.registerCommand({
			id: 'find',
			label: 'Find and replace',
			icon: 'search',
			// Handled by the bar ahead of the editor's shortcuts (so it opens, not toggles); shown in tooltips and help
			shortcut: 'Mod+F',
			isActive: () => bar.isOpen,
			run: (_ed, arg) => {
				if (typeof arg === 'string') bar.open({ query: arg });
				else if (arg && typeof arg === 'object') bar.open(arg as { query?: string; replace?: boolean });
				else bar.toggle();
			},
		});
		editor.registerCommand({
			id: 'replace',
			label: 'Replace text',
			shortcut: REPLACE_SHORTCUT,
			run: () => bar.open({ replace: true, fromSelection: true }),
		});
		// With the other page tools, after HTML source when it is there
		// First in the tools group, before the HTML source: it's used far more often
		if (!editor.commands.has('source')) editor.addToolbarItem({ type: 'separator', id: 'sep-tools' });
		editor.addToolbarItem({ type: 'button', id: 'find', command: 'find', toggle: true }, editor.commands.has('source') ? { before: 'source' } : undefined);
		return () => bar.destroy();
	},
};
