# API

```js
const editor = BlockFusion.create(textareaOrElementOrSelector, options);

editor.getHTML();                       // markup from the active converter, indented (see Frameworks)
editor.setHTML(html);                   // any known framework, converted (undoable)
editor.wordCount();                     // { words, characters, readingMinutes } for the text in rich columns
editor.getDoc(); editor.setDoc(doc);    // the neutral model
editor.setConverter('bootstrap5', { stylesheets: [...], bodyClass: 'container' }); // re-renders
editor.setStylesheets([...]); editor.setBodyClass('...'); editor.setTheme('dark');
editor.setSkin('glass');                // 'default', 'glass', 'compact' or 'contrast' (see Options: Skins)
editor.setColorMode('dark');            // preview the site's dark mode (canvas only)
editor.columns;                         // grid size being edited
editor.undo(); editor.redo();
editor.exec('bold');                    // run any command by id
editor.exec('find');                    // open or close the find bar; exec('find', 'text') opens it searching for that,
editor.exec('replace');                 //   exec('find', { query, replace: true }) with the replace row; exec('replace') opens that row
editor.exec('embed');                   // the video or embed dialog (edits the selected embed); see Videos and embeds
editor.focus();
editor.announce('Saved');               // screen reader live region
editor.notify('Saved', 'info');         // a toast (also announced), or the host's own with the notify option
editor.clearNotices();                  // remove toasts (all, or those with a key)
editor.ready.then(() => {});            // canvas loaded
editor.destroy();                       // restores the textarea (or writes the HTML back into the element)

editor.setMediaProvider(provider);      // see Media provider
editor.addBlocks(blocks); editor.loadBlocks(url);
editor.refreshSiteTheme();              // re-detect the site's colour mode after its CSS changes
editor.focusCanvas();                   // put the caret back in the content
editor.deselect();                      // no current row or column (as a click outside the rows does)
editor.readCol(colId);                  // a column's content as clean HTML
editor.setColumnHtml(colId, html, label); // replace a column's HTML (neutral classes) as one undo step
editor.field;                           // a column open in a field of its own (a Markdown column's text area), or null
editor.edit(label, (tr) => {}, opts);   // a text edit as one undo step with its selection (see Plugins); runText(label, fn) is the DOM-selection form
editor.insertText('text', label?);      // plain text at the caret (replacing the selection) as typing would, one undo step
editor.insertContent(html, label?);     // HTML (or a fragment of the canvas document) in place of the selection, one undo step
editor.exec('table');                   // Insert › Table…: the dialog, then a table at the caret
editor.addContextBar(enter);            // a bar Alt+F10 moves into (see Plugins); returns a remover
editor.togglePanel('blocks'); editor.showPanel(id); editor.closePanel();
editor.checkPage();                     // Check page's findings as data: Issue[] (see below)
editor.ai;                              // the editor's AI for the page's own jobs, or null; see AI assistant
editor.drafts.clear();                  // delete this editor's draft after a confirmed save; see Draft recovery
editor.drafts.flush();                  // write the draft now (both do nothing when drafts are off)

editor.on('change', () => {});          // editor.off(event, fn) removes a listener
editor.on('ready', () => {});
editor.on('selectionchange', ({ rowId, colId }) => {});  // both null after deselect
editor.on('converterchange', ({ id }) => {});
editor.on('colormodechange', ({ mode }) => {});
editor.on('sitethemechange', ({ available }) => {});
editor.on('skinchange', ({ skin }) => {});
editor.on('blockschange', () => {});    // blocks added or loaded
editor.on('destroy', () => {});
editor.on('draftsave', ({ savedAt }) => {});   // and draftrestore, draftdiscard, drafterror ({ reason }, never content)

BlockFusion.use(plugin);                // add a plugin to every editor created from now on
BlockFusion.get(element);               // the editor created on an element
BlockFusion.version;
BlockFusion.drafts.clear(id);           // delete one local draft (no key needed)
BlockFusion.drafts.purge();             // delete every local draft, e.g. on the login page
```

Global helpers on `BlockFusion` include:

- `registerConverter`, `getConverter` and `listConverters`;
- `convertHTML(html, toId, fromId?)` and `detectConverter(html)`;
- `loadHTML(html)`, which parses into the neutral model;
- `cleanPaste(html)`, `cleanPasteResult(html)` (the cleaned HTML, `hasText`, and `droppedImages`: pictures left out because they were local files), `textToHtml(text)`, `textToTable(text)` (tab-separated rows as a table, or null) and `blockLineBreaks(element)` (a line break after each block, adding only those missing);
- `createGridConverter` and `spanParser`;
- `builtinConverters` and `parseWith(converter, html)`;
- `DEFAULT_BLOCKS`, `placeholder(w, h, label)` (an SVG placeholder image for blocks), `CSSGRID_STYLESHEET`, `cssGridStylesheet(columns)`, `History`;
- `checkHtml(html, { headingStart })`, Check page's rules (all but contrast) on HTML with no editor, one column a string, or an array of them; `checkContent(editor)` is the old name for `editor.checkPage()`;
- `webSpeechDictation()`, the browser's speech recognition as a dictation provider;
- `model`, the pure model operations;
- `plugins`, the built-in plugins (`plugins.tablePlugin` is tables: Insert › Table…, the table bar with Table properties… and Cell properties…, Tab between cells);
- `Editor`, the editor class.

## Checking the page

`editor.checkPage(options?)` returns what Check page finds, as an array of issues, so a CMS can show counts or hold back publishing:

```js
const issues = editor.checkPage();
const problems = issues.filter((i) => i.level === 'problem');
if (problems.length) showWarning(`${problems.length} accessibility problems`);
```

Each issue has:

- `rule`: a stable id such as `img-alt-missing` or `heading-skipped` (the full list is in [Accessibility](accessibility.md#check-page));
- `level`: `'problem'` or `'suggestion'`;
- `group`: `contrast`, `images`, `headings`, `links`, `tables`, `embeds`, `lists` or `text`;
- `message` (what is wrong) and `help` (why it matters, the same for every issue of a rule);
- `rowId`, `colId`, `where` ("row 1, column 2") and `target` ("image 2", numbered through the page);
- `el`, the element in the canvas; `mode`, the colour mode a contrast issue was found in; `suggestedLevel` for heading issues.

Options: `headingStart` (default: the editor's option, else 2), `contrast: false` to leave out the contrast check (which needs the canvas laid out), and `structure: false` for contrast only. `checkPage()` measures contrast in the colour mode the canvas shows; the panel also checks the other one. Code rows and columns are not checked.
