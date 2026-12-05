# Plugins

```ts
interface Plugin { id: string; install(editor: Editor): void | (() => void) }
```

Pass plugins in `options.plugins`, or call `editor.use(plugin)`. The function `install` returns, if any, runs on `destroy()`.

The built-in features are plugins themselves (`BlockFusion.plugins`): `historyPlugin`, `formattingPlugin`, `insertPlugin`, `tablePlugin`, `embedsPlugin(options.embeds)`, `dictationPlugin(options)`, `readAloudPlugin(options)`, `blocksPlugin(options)`, `structurePlugin`, `siteThemePlugin`, `sourcePlugin`, `findPlugin`, `outlinePlugin`, `checkerPlugin`, `helpPlugin`, `fullscreenPlugin`, `statusbarPlugin` and `draftsPlugin(options)`. The editor adds them itself, according to the options. The assistant is a plugin too (`assistantPlugin`, in the assistant bundle). A plugin can do the following:

```js
const linkCount = {
	id: 'link-count',
	install(editor) {
		// Commands: run with editor.exec(id); shortcut works in the canvas.
		// chord: 'l' would make it Mod+; then L instead.
		editor.registerCommand({
			id: 'linkCount',
			label: 'Count links',
			icon: 'link',
			shortcut: 'Mod+Shift+K',
			run: (ed) => ed.announce(`${ed.canvas.doc.querySelectorAll('[data-bf-content] a[href]').length} links`),
		});
		// Toolbar items: buttons, menus (with menuitemradio items), split buttons
		// ({ type: 'split', command, items }: a command plus a menu) and separators.
		// On a narrow toolbar (under 600px) items go into a "More" menu unless they
		// say narrow: 'keep'. A button that opens a dialog or panel sets popup: 'dialog'.
		editor.addToolbarItem({ type: 'button', id: 'linkCount', command: 'linkCount' }, { after: 'help' });
		// An item in the toolbar's Insert menu (after Row, Block and HTML), greyed
		// out while its command is disabled; order sorts the added items (the built-in
		// Table…, Video or embed…, Divider and Special character… are 10 to 40).
		editor.addInsertItem({ id: 'insert-note', label: 'Note…', icon: 'plus', command: 'linkCount', order: 50 });
		// A contextual bar (like the image and table bars) that Alt+F10 moves into:
		// focus it and return true, or return false to let the main toolbar take the key.
		const offBar = editor.addContextBar(() => false);
		// Row/column handle menu actions.
		editor.addHandleAction({ id: 'row-log', kind: 'row', label: 'Log row', run: (ed, { rowId }) => console.log(rowId) });
		// Side panels.
		editor.addPanel({ id: 'notes', title: 'Notes', render: (el) => (el.textContent = 'Hello') });
		// Paste filters run before the built-in cleaning.
		const off = editor.addPasteFilter((html) => html.replace(/foo/g, 'bar'));
		// Blocks.
		editor.addBlocks([{ id: 'x', name: 'X', rows: '<div class="row"><div class="col-12">X</div></div>' }]);
		return off; // cleanup
	},
};
```

Structural changes made in code should go through `editor.apply(label, (draft) => { … })`. That makes the change one undo step and announces it. `editor.runText(label, (doc, content) => { … })` does the same for edits inside the column that has the caret: the selection is put back first, and what you change and where you leave the selection are picked up afterwards.

Edits that work with positions rather than the DOM selection can use the transaction, `editor.edit(label, (tr) => { … }, opts)`. `tr.root` is the column, `tr.sel` the selection (`{ col, anchor, focus }`, each a path of element-child indexes to the text block and an offset in its text, where a line break or image counts 1). Change the DOM, call `tr.touch(node)` for what you changed and `tr.setSel(sel)` for where the selection ends; return `false` to cancel before changing anything. Only the touched blocks are tidied, the selection is written once, and undo and redo put back the selection from before and after. `opts.inserting` puts a caret that is between blocks (after a table that ends the column) into a new line first.

## Code editor hook (e.g. Ace)

Raw HTML and the source view use a plain, labelled `<textarea>` by default. To use Ace instead:

```js
editor.setCodeEditor((host, { value, labelId }) => {
	const el = document.createElement('div');
	el.style.height = '24rem';
	host.appendChild(el);
	const ace = window.ace.edit(el, { mode: 'ace/mode/html', value });
	ace.textInput.getElement().setAttribute('aria-labelledby', labelId);
	return { getValue: () => ace.getValue(), focus: () => ace.focus(), destroy: () => ace.destroy() };
});
```

The HTML source view (and **Edit HTML…** for a row or a column) is nearly as large as the window, and the element your factory adds to `host` is stretched to fill it, whatever height it sets; an editor that sizes itself to its container (Ace does) follows. Raw code dialogs keep the height you set.

Make sure the code editor you plug in doesn't trap the Tab key: users must be able to leave it with the keyboard.
