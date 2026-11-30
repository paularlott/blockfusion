/**
 * The status bar (the `statusbar` option, on by default): a line under the
 * page with the word count and reading time, and "12 of 1,234 words
 * selected" while text is selected. It is plain text, not a live region, so a
 * screen reader isn't interrupted as you type; the Word count command (Mod+;
 * then W) announces the figures when asked. Counts are updated shortly after
 * the content or selection changes.
 */
import type { Editor } from '../editor';
import { countText, readingLabel, textOf } from '../model/stats';
import type { Plugin } from '../types';
import { h } from '../ui/dom';

const nf = (ed: Editor) => {
	const lang = ed.canvas?.doc?.documentElement.lang || document.documentElement.lang || 'en';
	try {
		return new Intl.NumberFormat(lang);
	} catch {
		return new Intl.NumberFormat('en');
	}
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The words in the text selected in a rich column, or 0. */
function selectedWords(ed: Editor): number {
	const sel = ed.canvas?.doc?.getSelection();
	if (!sel || !sel.rangeCount || sel.isCollapsed) return 0;
	const range = sel.getRangeAt(0);
	if (!ed.canvas.colOf(range.commonAncestorContainer)) return 0;
	return countText(textOf(range.cloneContents() as unknown as Element)).words;
}

/** The figures as the status bar shows them (long: as announced, with characters). */
function figures(ed: Editor) {
	const { words, characters, readingMinutes } = ed.wordCount();
	const f = nf(ed);
	const picked = selectedWords(ed);
	return {
		words,
		count: picked ? `${f.format(picked)} of ${f.format(words)} ${plural(words, 'word', 'words')} selected` : `${f.format(words)} ${plural(words, 'word', 'words')}`,
		time: readingLabel(words),
		spoken: !words ? '' : readingMinutes <= 1 && words < 200 ? 'under a minute to read' : `${readingMinutes} ${plural(readingMinutes, 'minute', 'minutes')} to read`,
		chars: `${f.format(characters)} ${plural(characters, 'character', 'characters')}`,
	};
}

export const statusbarPlugin: Plugin = {
	id: 'statusbar',
	install(editor) {
		// The command works with or without the bar
		editor.registerCommand({
			id: 'wordCount',
			label: 'Word count',
			chord: 'w',
			run: (ed) => {
				const f = figures(ed);
				ed.announce([f.count, f.spoken, f.chars].filter(Boolean).join(', '));
			},
		});
		if (editor.options.statusbar === false) return;

		const words = h('span', { className: 'bf-status-words' });
		const time = h('span', { className: 'bf-status-time' });
		const chars = h('span', { className: 'bf-status-chars' });
		const bar = h('div', { className: 'bf-statusbar' }, words, time, chars);
		editor.root.append(bar);

		const update = () => {
			const f = figures(editor);
			words.textContent = f.count;
			time.textContent = f.time;
			time.hidden = !f.time;
			chars.textContent = f.chars;
		};
		let timer = 0;
		const later = () => {
			clearTimeout(timer);
			timer = window.setTimeout(update, 200);
		};
		const offs = [editor.on('change', later), editor.on('ready', update), editor.on('selectionchange', later)];
		update();

		return () => {
			clearTimeout(timer);
			for (const off of offs) off();
			bar.remove();
		};
	},
};
