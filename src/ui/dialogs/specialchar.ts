/**
 * Special character picker: a search box and grids of characters in groups,
 * recently used first. Every tile is a button named for its character ("Em
 * dash"). Keyboard: Down from the search box enters the grid; the arrow keys
 * then move in two dimensions (as in the colour palette), Home and End go to
 * the first and last, Enter or Space inserts, Up from the first row goes back
 * to the search box. Enter in the search box inserts the first match. Escape
 * closes and focus goes back to the text.
 */
import { addRecent, charGroups, recentChars, searchGroups, type CharGroup } from '../../commands/specialchars';
import { authorSpaces } from '../../commands/normalise-legacy';
import type { Editor } from '../../editor';
import type { NamedValue } from '../../types';
import { field, input, openDialog } from '../dialog';
import { h, nextId } from '../dom';

const STORE = 'blockfusion.recentChars';

function loadRecent(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
		return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 12) : [];
	} catch {
		return [];
	}
}

let recent: string[] | null = null;

function remember(value: string): void {
	recent = addRecent(recent ?? loadRecent(), value);
	try {
		localStorage.setItem(STORE, JSON.stringify(recent));
	} catch {
		/* private mode or blocked: the list lasts for this page */
	}
}

/** Put a character at the caret (one undo step). */
export function insertChar(editor: Editor, ch: NamedValue): boolean {
	const done = editor.runText('Insert character', (d) => {
		if (ch.value.trim()) return void d.execCommand('insertText', false, ch.value);
		// A space (the non-breaking one): the browser's own insertText turns it back
		// into an ordinary space where it thinks that reads the same, so put it in directly
		const sel = d.getSelection()!;
		const r = sel.getRangeAt(0);
		r.deleteContents();
		const text = d.createTextNode(ch.value);
		// The author's own: never made an ordinary space (see tidyEdgeSpaces)
		authorSpaces.add(text);
		r.insertNode(text);
		const caret = d.createRange();
		caret.setStartAfter(text);
		caret.collapse(true);
		sel.removeAllRanges();
		sel.addRange(caret);
	});
	if (done) {
		remember(ch.value);
		editor.announce(`Inserted ${ch.name.toLowerCase()}`);
	}
	return done;
}

export async function specialCharDialog(editor: Editor): Promise<void> {
	if (!editor.canvas.selectionCol) {
		editor.announce('Place the cursor in a text column first');
		return;
	}
	const groups = charGroups(editor.options.specialChars);
	const search = input({ type: 'search', autocomplete: 'off', placeholder: 'For example arrow, euro or e acute' });
	const status = h('p', { className: 'bf-sr-only', role: 'status' });
	const list = h('div', { className: 'bf-chars' });
	let tiles: HTMLButtonElement[] = [];
	let close: (ok: boolean) => void = () => {};

	const pick = (c: NamedValue) => {
		close(true);
		insertChar(editor, c);
	};

	const tile = (c: NamedValue) => {
		const blank = !c.value.trim();
		// A space can't be drawn: its tile says its name, which is then also its accessible name
		const b = h('button', { type: 'button', className: 'bf-char' + (blank ? ' bf-char-blank' : ''), 'aria-label': blank ? null : c.name, title: c.name, tabindex: '-1' }, blank ? c.name : c.value);
		b.addEventListener('click', () => pick(c));
		return b;
	};

	const render = () => {
		const q = search.value;
		let shown: CharGroup[] = searchGroups(groups, q);
		if (!q.trim()) {
			const r = recentChars(recent ?? loadRecent(), groups);
			if (r.length) shown = [{ id: 'recent', name: 'Recently used', chars: r }, ...shown];
		}
		list.replaceChildren();
		tiles = [];
		for (const g of shown) {
			const id = nextId('bf-chars');
			const grid = h('div', { className: 'bf-chars-grid', role: 'group', 'aria-labelledby': id });
			for (const c of g.chars) {
				const t = tile(c) as HTMLButtonElement;
				(t as HTMLButtonElement & { _char?: NamedValue })._char = c;
				tiles.push(t);
				grid.append(t);
			}
			list.append(h('section', { className: 'bf-chars-group' }, h('h3', { id, className: 'bf-chars-title' }, g.name), grid));
		}
		if (!shown.length) list.append(h('p', { className: 'bf-hint' }, 'No characters match.'));
		if (tiles[0]) tiles[0].tabIndex = 0;
		return tiles.length;
	};

	let first = true;
	const update = () => {
		const n = render();
		if (!first) status.textContent = n ? `${n} ${n === 1 ? 'character' : 'characters'}` : 'No characters match';
		first = false;
	};
	search.addEventListener('input', update);
	update();

	const focusTile = (t: HTMLButtonElement) => {
		for (const x of tiles) x.tabIndex = x === t ? 0 : -1;
		t.focus();
	};
	/** The tile nearest across, in the next row up or down. */
	const vertical = (from: HTMLElement, dir: 1 | -1): HTMLButtonElement | null => {
		const r = from.getBoundingClientRect();
		const cx = r.left + r.width / 2;
		const rows = tiles.filter((t) => (dir > 0 ? t.getBoundingClientRect().top > r.top + 4 : t.getBoundingClientRect().top < r.top - 4));
		if (!rows.length) return null;
		const top = dir > 0 ? Math.min(...rows.map((t) => t.getBoundingClientRect().top)) : Math.max(...rows.map((t) => t.getBoundingClientRect().top));
		const row = rows.filter((t) => Math.abs(t.getBoundingClientRect().top - top) < 4);
		return row.reduce((a, b) => (Math.abs(b.getBoundingClientRect().left + b.getBoundingClientRect().width / 2 - cx) < Math.abs(a.getBoundingClientRect().left + a.getBoundingClientRect().width / 2 - cx) ? b : a));
	};

	list.addEventListener('keydown', (e) => {
		const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0) return;
		let to: HTMLElement | null | undefined;
		switch (e.key) {
			case 'ArrowRight':
				to = tiles[(at + 1) % tiles.length];
				break;
			case 'ArrowLeft':
				to = tiles[(at - 1 + tiles.length) % tiles.length];
				break;
			case 'ArrowDown':
				to = vertical(tiles[at], 1);
				break;
			case 'ArrowUp':
				to = vertical(tiles[at], -1) ?? search;
				break;
			case 'Home':
				to = tiles[0];
				break;
			case 'End':
				to = tiles[tiles.length - 1];
				break;
			default:
				return;
		}
		e.preventDefault();
		if (to === search) search.focus();
		else if (to) focusTile(to as HTMLButtonElement);
	});
	search.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowDown' && tiles[0]) {
			e.preventDefault();
			focusTile(tiles[0]);
		}
	});

	await openDialog(editor.root, {
		title: 'Special character',
		description: 'Choose a character to insert at the cursor.',
		body: [field('Search', search), status, list],
		submitLabel: null,
		cancelLabel: 'Close',
		initialFocus: search,
		onSubmit: () => {
			// Enter in the search box: the first match
			const c = (tiles[0] as (HTMLButtonElement & { _char?: NamedValue }) | undefined)?._char;
			if (c) pick(c);
			return false;
		},
		onReady: (c) => (close = c),
	});
}
