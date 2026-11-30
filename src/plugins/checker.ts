/**
 * Check page: a side panel listing problems in the page content, grouped by
 * kind, each with a plain explanation, a "Go to" button and, where the fix is
 * obvious, a button that makes it. The rules are in src/a11y/page-check.ts;
 * text contrast is measured here on the rendered canvas (so theme, row and
 * column backgrounds count), in both of the site's colour modes when the
 * editor can preview them. It can't judge everything: meaning, reading order,
 * colour used as the only cue and so on still need a person.
 */
import { formatRatio, textContrast } from '../a11y/contrast';
import { checkColumns, GROUPS, namer, RULES, summarise, type CheckColumn, type Issue, type IssueGroup, type PageCheckOptions, type RuleId } from '../a11y/page-check';
import type { Editor } from '../editor';
import type { ColorMode, Plugin } from '../types';
import { imageDialog } from '../ui/dialogs/image';
import { linkDialog } from '../ui/dialogs/link';
import { h } from '../ui/dom';
import { fragment } from '../converters/html';

export type { Issue, IssueGroup, IssueLevel, RuleId } from '../a11y/page-check';

/** @deprecated The old name for an Issue. */
export type ContentIssue = Issue;

export interface CheckOptions extends PageCheckOptions {
	/** Run the rules other than contrast. Default true. */
	structure?: boolean;
	/** Run the contrast check (needs the canvas). Default true. */
	contrast?: boolean;
	/** Tag contrast issues with this colour mode. */
	mode?: ColorMode;
}

/** The rich columns of the page, live from the canvas when it is there. Code rows and columns are left out. */
function pageColumns(editor: Editor): Array<CheckColumn & { live: boolean }> {
	const cols: Array<CheckColumn & { live: boolean }> = [];
	editor.doc.rows.forEach((row, ri) => {
		if (row.kind === 'raw') return;
		row.cols.forEach((col, ci) => {
			if (col.kind !== 'rich') return;
			const live = editor.canvas?.doc ? editor.canvas.content(col.id) : null;
			cols.push({ rowId: row.id, colId: col.id, root: live ?? fragment(col.html), where: `row ${ri + 1}, column ${ci + 1}`, live: !!live });
		});
	});
	return cols;
}

/**
 * Check the content as the canvas shows it now (contrast in the colour mode
 * shown). `editor.checkPage()` calls this.
 */
export function checkPage(editor: Editor, opts: CheckOptions = {}): Issue[] {
	const cols = pageColumns(editor);
	const issues: Issue[] = [];
	if (opts.contrast !== false) {
		const name = namer(cols);
		for (const c of cols) {
			if (!c.live) continue;
			checkContrast(c.root as HTMLElement, (rule, message, el) => {
				const r = RULES[rule];
				issues.push({ rule, level: r.level, group: r.group, message, help: r.help, rowId: c.rowId, colId: c.colId, where: c.where, target: name(el, c), el, mode: opts.mode });
			});
		}
	}
	if (opts.structure !== false) issues.push(...checkColumns(cols, { headingStart: opts.headingStart ?? editor.options.headingStart }));
	// An element from a stored copy can't be gone to
	for (const i of issues) if (i.el && !i.el.isConnected) delete i.el;
	return issues;
}

/** The old name for checkPage. */
export const checkContent = checkPage;

/** One issue per distinct failing colour pairing in a column, quoting the first text. */
function checkContrast(content: HTMLElement, add: (rule: RuleId, message: string, el: Element) => void): void {
	const seen = new Set<Element>();
	const reported = new Set<string>();
	let unknown: Element | undefined;
	const walker = content.ownerDocument.createTreeWalker(content, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const el = n.parentElement;
		if (!el || seen.has(el) || !n.textContent?.trim()) continue;
		seen.add(el);
		if (!el.getClientRects().length) continue;
		const res = textContrast(el);
		if (!res) {
			unknown ??= el;
			continue;
		}
		if (res.ratio >= res.required) continue;
		const key = formatRatio(res.ratio) + res.required;
		if (reported.has(key)) continue;
		reported.add(key);
		const sample = n.textContent.trim().replace(/\s+/g, ' ');
		const quote = sample.length > 30 ? sample.slice(0, 30) + '…' : sample;
		add('contrast', `“${quote}” has a contrast of ${formatRatio(res.ratio)}, needs ${res.required}:1`, el);
	}
	if (unknown) add('contrast-image', 'Text over a background image', unknown);
}

const frame = (win: Window) => new Promise<void>((r) => win.requestAnimationFrame(() => r()));

/**
 * Check everything, and contrast in each colour mode the site has: the
 * canvas is switched to the other mode, measured and switched back.
 */
export async function checkAllModes(editor: Editor, opts: PageCheckOptions = {}): Promise<Issue[]> {
	if (!editor.siteTheme) return checkPage(editor, opts);
	const start = editor.colorMode;
	const other: ColorMode = start === 'dark' ? 'light' : 'dark';
	const win = editor.canvas.doc.defaultView!;
	const issues = checkPage(editor, { ...opts, mode: start });
	editor.setColorMode(other);
	try {
		// Let the iframe pick up the new colour scheme before measuring
		await frame(win);
		await frame(win);
		issues.unshift(...checkPage(editor, { ...opts, structure: false, mode: other }));
	} finally {
		editor.setColorMode(start);
	}
	return issues;
}

/** Rename an element, keeping its attributes and content. */
function retag(el: Element, tag: string): Element {
	const next = el.ownerDocument.createElement(tag);
	for (const a of Array.from(el.attributes)) next.setAttribute(a.name, a.value);
	next.append(...Array.from(el.childNodes));
	el.replaceWith(next);
	return next;
}

/** Make a table's first row header cells, in a thead when it has none. */
export function firstRowHeaders(table: Element): void {
	const row = table.querySelector('tr');
	if (!row) return;
	for (const cell of Array.from(row.children)) if (cell.tagName === 'TD') retag(cell, 'th').setAttribute('scope', 'col');
	const section = row.parentElement!;
	if (section.tagName === 'TBODY' && !table.querySelector('thead') && section.firstElementChild === row) {
		const head = table.ownerDocument.createElement('thead');
		head.append(row);
		section.before(head);
	}
}

interface Fix {
	label: string;
	dialog?: boolean;
	run(): Promise<boolean | void> | boolean | void;
}

/** The side panel. */
class CheckPanel {
	issues: Issue[] = [];
	private summary = h('p', { className: 'bf-check-summary' }, 'Not checked yet.');
	private again: HTMLButtonElement;
	private stale = h('p', { className: 'bf-hint', hidden: true }, 'The page has changed since this check.');
	private results = h('div', { className: 'bf-check-results' });
	private running: Promise<void> | null = null;
	private checked = false;

	constructor(private ed: Editor, host: HTMLElement) {
		this.again = h('button', { type: 'button', className: 'bf-btn', onclick: () => void this.run() }, 'Check again') as HTMLButtonElement;
		const modes = ed.siteTheme ? ' Contrast is checked in light and dark mode.' : '';
		host.append(
			this.summary,
			h('div', { className: 'bf-row-buttons' }, this.again),
			this.stale,
			h('p', { className: 'bf-hint' }, `A quick check of images, headings, links, tables, contrast and readability. It isn’t a full accessibility audit.${modes}`),
			this.results,
		);
		ed.on('change', () => {
			if (this.checked && !this.running) this.stale.hidden = false;
		});
	}

	/** Check the page and show the results. `focusAt` focuses the issue at that place afterwards. */
	run(focusAt?: number): Promise<void> {
		this.running ??= (async () => {
			this.summary.textContent = 'Checking…';
			this.again.setAttribute('aria-disabled', 'true');
			try {
				this.issues = await checkAllModes(this.ed);
			} finally {
				this.again.removeAttribute('aria-disabled');
			}
			this.checked = true;
			this.stale.hidden = true;
			this.render();
			const text = summarise(this.issues);
			this.summary.textContent = text + '.';
			this.ed.announce(text);
		})().finally(() => (this.running = null));
		const done = this.running;
		if (focusAt !== undefined) {
			void done.then(() => {
				if (this.ed.openPanel !== 'check') return;
				const go = this.results.querySelectorAll<HTMLElement>('.bf-check-go');
				(go[Math.min(focusAt, go.length - 1)] ?? this.again).focus();
			});
		}
		return done;
	}

	private render(): void {
		this.results.replaceChildren();
		const order = Object.keys(GROUPS) as IssueGroup[];
		let n = 0;
		for (const group of order) {
			const list = this.issues.filter((i) => i.group === group);
			if (!list.length) continue;
			const headId = `bf-check-${group}`;
			const ul = h('ul', { className: 'bf-check-list' });
			for (const issue of list) ul.append(this.item(issue, n++));
			this.results.append(
				h('section', { className: 'bf-check-group', 'aria-labelledby': headId }, h('h3', { id: headId, className: 'bf-check-title' }, `${GROUPS[group]} (${list.length})`), ul),
			);
		}
	}

	private item(issue: Issue, index: number): HTMLElement {
		const msgId = `bf-check-msg-${index}`;
		const mode = issue.mode ? ` in ${issue.mode} mode` : '';
		const buttons = h(
			'div',
			{ className: 'bf-row-buttons' },
			h('button', { type: 'button', className: 'bf-btn bf-check-go', 'aria-label': `Go to ${issue.target}${mode}`, 'aria-describedby': msgId, onclick: () => this.go(issue) }, 'Go to'),
		);
		const fix = this.fixFor(issue);
		if (fix) {
			buttons.append(
				h('button', {
					type: 'button',
					className: 'bf-btn',
					'aria-describedby': msgId,
					...(fix.dialog ? { 'aria-haspopup': 'dialog' } : {}),
					onclick: async () => {
						if (!this.go(issue, false)) return;
						const changed = await fix.run();
						if (changed !== false) await this.run(index);
						else if (this.ed.openPanel === 'check') this.results.querySelectorAll<HTMLElement>('.bf-check-go')[index]?.focus();
					},
				}, fix.label),
			);
		}
		return h(
			'li',
			{ className: 'bf-check-item' },
			h('p', { id: msgId, className: 'bf-check-msg' }, h('strong', {}, issue.level === 'problem' ? 'Problem: ' : 'Suggestion: '), issue.message),
			h('p', { className: 'bf-hint' }, issue.help),
			h('p', { className: 'bf-hint bf-check-where' }, `${cap(issue.target)}, ${issue.where}${mode}`),
			buttons,
		);
	}

	/**
	 * Select the element in the canvas and scroll to it. On a narrow editor
	 * the panel covers the canvas, so it closes first (unless a fix follows,
	 * which brings focus back here).
	 */
	private go(issue: Issue, closeNarrow = true): boolean {
		const ed = this.ed;
		if (issue.mode) ed.setColorMode(issue.mode);
		if (closeNarrow && ed.root.clientWidth <= 760) ed.closePanel();
		const el = issue.el?.isConnected ? issue.el : undefined;
		const ok = el ? ed.canvas.focusElement(issue.colId, el) : ed.canvas.focusCol(issue.colId, true);
		if (!ok) ed.announce('That part of the page has gone. Check again.');
		else if (!el && issue.el) ed.announce(`The ${issue.target} has changed. Showing its column; check again to find it.`);
		return ok && (!issue.el || !!el);
	}

	private fixFor(issue: Issue): Fix | null {
		const ed = this.ed;
		const el = issue.el;
		if (!el) return null;
		switch (issue.rule) {
			case 'img-alt-missing':
			case 'img-alt-unhelpful':
				return {
					label: issue.rule === 'img-alt-missing' ? 'Add a description…' : 'Change the description…',
					dialog: true,
					run: () => {
						ed.imageBar.select(el as HTMLImageElement, { selectNode: true });
						return imageDialog(ed);
					},
				};
			case 'link-empty':
			case 'link-vague':
			case 'link-same-text':
			case 'link-javascript':
				return { label: 'Edit link…', dialog: true, run: () => linkDialog(ed) };
			case 'heading-skipped':
			case 'heading-start': {
				const level = issue.suggestedLevel!;
				return {
					label: `Make it heading ${level}`,
					run: () => ed.runText(`Heading ${level}`, () => void retag(el, `h${level}`)),
				};
			}
			case 'table-no-header':
				return { label: 'Make the first row headers', run: () => ed.runText('Table headers', () => firstRowHeaders(el)) };
			default:
				return null;
		}
	}
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const checkerPlugin: Plugin = {
	id: 'checker',
	install(editor) {
		let panel: CheckPanel | null = null;
		editor.addPanel({
			id: 'check',
			title: 'Check page',
			render: (el, ed) => (panel = new CheckPanel(ed, el)),
		});
		editor.registerCommand({
			id: 'check',
			label: 'Check page',
			icon: 'audit',
			chord: 'c',
			run: async (ed) => {
				// Opening focuses Check again; the results are announced when ready
				ed.showPanel('check');
				await panel?.run();
			},
		});
		// In the toolbar's Help menu
	},
};
