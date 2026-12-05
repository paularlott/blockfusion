# Changelog

All notable changes to BlockFusion are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Two layouts in the add row dialog: **Half and two quarters** (1/2+1/4+1/4) and **Two quarters
  and half** (1/4+1/4+1/2).
- Spacer rows. **Spacer** in the add row dialog adds empty space between rows,
  `<div class="spacer" style="height:40px"></div>` in a full-width column (no stylesheet needed, any
  framework). On the canvas it shows at its height with − and + buttons, which step it by 20px from
  20px to 300px; the row menu has **Make spacer taller** and **Make spacer shorter**. Old content
  builder spacers (`<div class="spacer height-80"></div>`) step through their `height-N` classes, so
  they keep the site's heights at each screen width. The `addSpacer` command adds one after the
  current row.
- **Edit HTML…** for a row, in its handle menu beside Row settings…: the row with its grid markup,
  as the framework writes it. Applying replaces the row as one undo step; markup for any
  supported framework is converted, and it may become more than one row.
- Image classes and style. The image dialog's **Size and style** (folded away for a new image,
  open when editing one that has any) holds the width, **CSS classes** and **Inline style**. They
  list only the author's own: alignment, size, the fluid image class and the editor's markers stay
  as they are and can't be typed in.
- Stacking order. **Row settings** has *When the columns stack*: **First column on top** (as
  before) or **Last column on top**, so right to left becomes top to bottom on narrow screens while
  the columns keep their order side by side. It's `reverse: true` on the row (and in blocks), and
  each framework writes it in its own classes: `flex-column-reverse flex-md-row` (Bootstrap 5,
  and the fusionCSS, Bootstrap 6 and Foundation 6 equivalents), `max-md:flex max-md:flex-col-reverse`
  (Tailwind), `bf-reverse-below-md` (CSS grid, in the grid stylesheet), and for the float grids
  of Bootstrap 3 and Foundation 5 the columns written last first with push and pull classes.
  Loading reads them back only when they are exactly what the editor writes, and the canvas shows
  the stacked order at narrow widths. Converters have `reverseAt(row)` and `canvasCss`, and
  `createGridConverter` takes `reverse`. See [Stacking order](docs/frameworks.md#stacking-order).

- Block previews. The block menu shows each block as it will look on the page: rendered for the
  active framework in the canvas's stylesheets and colour mode, laid out at desktop width (wider
  when its columns would still stack there), fitted to its card, in a sandboxed
  frame where no scripts run, and loaded as cards scroll into view. Searching and choosing a
  category filter the cards without reloading them. `blockPreviews: false` keeps the drawing of
  the block's columns; a block's own `thumbnail` is still used first. Cards are a little wider (at
  least 180px).
- Markdown columns (off by default; `markdown: true`). Edit as Markdown in a column's menu tags it (a `<!--bf:md-->` comment at its
  start, following `rawMarkers`); clicking or tabbing into a tagged column swaps it for a plain,
  labelled text area holding its content as Markdown, and leaving renders it back as one undo step
  ("Edit Markdown"). Markdown left unchanged keeps the HTML byte for byte. HTML is written as
  CommonMark with GFM tables and strikethrough, and what Markdown can't say (classes, styles,
  embeds, underline, merged cells) stays as HTML inside it, exactly as written. Bold, Italic,
  Link, text styles, lists and Quote act on the Markdown; the other text tools are disabled and say
  why. Options `markdown` (default true) and `markdownColumns` (new empty columns start as
  Markdown, default false). The converter and parser are the editor's own (about 10KB gzipped).
  See [Markdown columns](docs/markdown.md).
- Table and cell styling. The table bar has **Table properties…** (the framework's table styles as
  on/off choices, such as Bootstrap's `table-striped` and `table-hover`, supplied by the converters'
  new `tableStyles` utility and replaced by the `tableStyles` option; borders: none, all cells,
  outside only or horizontal lines, with a palette colour and a width of 1 to 4px; background
  colour, width, cell padding, and text and vertical alignment) and **Cell properties…**
  (background and text colour, alignment and borders, for the cell, the cells a selection reaches
  into, or their whole rows or columns). Both show the text contrast with an AA pass or fail, the
  palette is a keyboard radio group, and each apply is one undo step and announced. Styling is saved
  as tidy inline styles (on the cells, where frameworks let it show) and read back when the dialogs
  open again. New rows and columns copy their neighbour's style, styled cells copied within the
  editor keep their styling when pasted, and Check page measures text on coloured cells, including
  Bootstrap 5's striped and hover tints.
- Find and replace: a bar under the toolbar (Mod+F, or the `find` toolbar button) that searches the text of the whole page, with match case, whole words, a count ("3 of 12"), next and previous (Enter, Shift+Enter) and Replace or Replace all (one undo step). Code rows and columns are not searched. Matches are marked with the CSS Custom Highlight API, so the content is never changed to show them.
- Tables. Insert › Table… adds one at the caret (columns, rows, header row, header column,
  caption). While the caret is in a table, a table bar (Alt+F10: Row, Column, Headers and Properties
  menus, and Delete table, which asks first) inserts and deletes rows and
  columns, turns the header row, header column and caption on and off, and deletes the table, each
  one undo step and announced. Tab and Shift+Tab move between cells, and Tab in the last cell adds
  a row. Saved tables are plain `thead`/`tbody`, `th scope` and `caption`, one row per line, with
  the framework's table class (Bootstrap's `table`) from the converters' new `table` utility.
  Tables with merged cells are kept, but rows and columns aren't added or removed in them.
- Videos and embeds: Insert › Video or embed… adds a YouTube (through youtube-nocookie.com) or
  Vimeo player from a share link, with start times, playlists and unlisted Vimeo videos, a
  required title and a 16:9, 4:3, 1:1 or 9:16 shape. Only allowed sites are accepted; the
  `embeds` option adds more (a map, a podcast player) or turns them off. A video link pasted
  alone on an empty line becomes the video, and undo gives the link back. Each framework gets
  its own responsive wrapper (`ratio`, `embed-responsive`, `responsive-embed`, `flex-video`,
  `aspect-video`, `bf-embed` in the grid stylesheet), and existing embeds in any of them load
  back. In the canvas an embed is one unit with an inert player, selected with a click or the
  keyboard, removed with Backspace or Delete, and edited from a bar like the image bar.
- Insert > **Special character…**: a searchable, keyboard-navigable grid of common characters (punctuation and quotes, symbols, currency, accented letters), recently used first. The `specialChars` option adds your own.
- Insert > **Divider**: a plain `<hr>` that splits the paragraph at the caret. Click it to select it; Delete, or Backspace from the paragraph after it, removes it.
- A **Style** choice in the link dialog: a plain link or one of the framework's button styles (Bootstrap 3, 5 and 6, Foundation 5 and 6, fusionCSS). Changing it swaps only those classes. A converter supplies its list with `linkStyles` in `utilities`, and the `linkStyles` option replaces it (`[]` hides the choice).
- Check page (Help menu, or Mod+; then C), in a side panel, replaces the Contrast checker. Besides text contrast it finds images with no alt text or a file name for it, empty, skipped and too-high headings, links with no text, vague text ("click here"), the same text for different addresses or a `javascript:` address, tables without header cells, frames without a title, and, as suggestions, typed bullets, paragraphs over 150 words and long runs of capitals. Issues are grouped with a plain explanation each, Go to, and quick fixes (describe an image, edit a link, change a heading's level, make a table's first row headers).
- `editor.checkPage()` returns those issues as data with stable rule ids, and `BlockFusion.checkHtml(html)` runs the rules on HTML without an editor.
- The `headingStart` option (default 2): the heading level the content starts at.
- A status bar under the page with the word count and reading time, and the number of words selected. It is not a live region; the Word count command (Mod+; then W) announces the figures. Turn it off with the `statusbar` option. `editor.wordCount()` returns `{ words, characters, readingMinutes }`.
- An Outline button (Mod+; then O) that opens a panel of the page's headings, indented by level and with skipped levels marked; choosing one moves the caret to it.
- Skins for the editor's own chrome, independent of the light/dark theme: `default`, `glass` (frosted glass with a specular rim, sheen and soft shadows, round chip buttons with a solid accent chip when pressed, and frosted handles and "+" buttons on the page; menus, popovers, dialogs and contextual bars 65% opaque, the toolbar, panels and status bar 80%; solid for reduced transparency, without blur support and in forced colours), `compact` (denser, targets still at least 24×24px) and `contrast` (high contrast, also on the canvas handles and outlines). Chosen with the `skin` option or `editor.setSkin()`, which emits `skinchange`. Every skin is checked for AA in light and dark. A showcase is in `demo/skins.html`.
- Draft recovery (the `drafts` option): unsaved changes are kept as a draft and offered back the next time the document opens, as one undo step. Drafts are AES-256-GCM ciphertext in IndexedDB with a key the host's server supplies (`getKey`) and the editor keeps only in memory, or go to the host's own `store`; with neither, drafts are off. `editor.drafts.clear()` and `flush()`, `BlockFusion.drafts.clear(id)` and `purge()`, and the `draftsave`, `draftrestore`, `draftdiscard` and `drafterror` events. See docs/drafts.md for what the host must provide.
- When a draft can't be saved (an expired session, the server down), the editor says so once, in the host's words if its `store.save` rejects with a `userMessage`, and clears the message once drafts are saved again.
- `editor.addInsertItem()` for plugins' own items in the toolbar's Insert menu.
- `editor.addContextBar(enter)` for plugins' own contextual bars reached with Alt+F10.

### Changed

- Row and column settings have the same **Id, classes and style** section (was More): Id, CSS
  classes, Inline style (was "Other inline style"), HTML element and Custom attributes, in that
  order, folded away unless any of them is set. Id, CSS classes and HTML element were in an Element group of their own.
- An empty column's typing line sits evenly in its row: the editor gives it its paragraph's larger
  margin above and below. Most frameworks give a paragraph no top margin, so a new row's empty
  boxes sat against the top of the row. Only the editor's view changes; typing returns the column
  to the framework's own spacing, and nothing is saved.
- The toolbar's default order groups like tools together: Text colour and Highlight follow Underline;
  Align leads the lists group instead of standing alone; Insert sits with Link and Image; Dictate and
  Read aloud join Find, Outline and HTML source; Preview and Full screen form a view group; Help is
  last. The `toolbar` option still sets any order.
- **Rewritten editing core.** Text editing no longer relies on the browser's editing commands:
  formatting, block types, lists, quotes, alignment, links, Enter, deletes, cut, paste, drop and
  inserts are all done by the editor, so Chrome, Edge, Firefox and Safari give the same HTML for the
  same edit, each edit is one undo step that puts back the whole selection, and the toolbar's state
  always matches the text. Content you don't edit is saved exactly as it was loaded, down to an
  author's `<b>`, no-break spaces, empty paragraphs and line breaks; only the blocks you change are
  tidied. Typing stays fast on long pages. The details follow.
- Typing, Enter and Backspace on a long page cost about the same as on a short one: a column is
  read back block by block with each unchanged block's HTML cached, a text undo step holds only the
  changed column's HTML (no copy of the whole page), the canvas places its row and column controls
  again only when its width changes, and the word count, outline and saved HTML reuse what didn't
  change. Enter on a 1,000-row page went from about 430 ms to under 10 ms in Chrome.
- Undo steps for typing follow explicit rules: a run of typing (or of deleting) is one step while
  the caret carries on from where it stopped, in the same column, with no pause over a second;
  moving the caret, even within a paragraph, switching between typing and deleting, or Enter starts
  a new step. An input method's composition is never split.

- Enter, Shift+Enter, Backspace and Delete at the edge of a block or over a selection, cut, paste
  and dragging text within the page are now done by the editor rather than the browser, so every
  browser gives the same HTML (one undo step each). Enter follows the place it is pressed in: an
  empty list item or quote line leaves the list or quote, the end of a heading starts a
  paragraph, a caption, term or cell of text gets a line break, preformatted text a newline.
  Deleting across table cells clears them and never removes the table. A paste changes only the
  block it goes into. Typing over a selected divider or embed replaces it.

- Text edits are transactions (`editor.edit`; `runText` now wraps it): only the blocks an edit
  changed are tidied, the selection is written once, and undo and redo put back the whole selection
  (anchor and focus), not just the caret. Selecting no longer changes the content: a caret left
  between blocks by an arrow key or a click is moved when the key is released or the press ends.
- Bold, italic, underline, strikethrough, subscript, superscript, fonts, sizes, colours, highlight,
  letter case, Clear formatting and links are the editor's own (no browser editing commands). Over a
  selection they change only the selected text; at the caret they set the formatting for what is
  typed next (stored marks, kept across Enter and a plain-text paste, dropped when the caret moves
  or on undo), and that now includes fonts, sizes and colours. The toolbar's pressed buttons and
  menu values come from the marks at the selection, so a heading no longer shows Bold pressed in
  Firefox. Adjacent identical marks in an edited block merge (`<strong>a</strong><strong>b</strong>`
  becomes `<strong>ab</strong>`); untouched blocks, including an author's `<b>`, are saved as they were.
  New `debugEditing` option.
- Spaces are the editor's: a space typed where it would not show (at the end or start of a line,
  next to another space) is written as a no-break space while you type and becomes an ordinary
  space once a word follows it, or when it ends its paragraph; no other no-break space is ever
  changed, so one inserted as a special character, or already in the content, stays one (after
  undo too). Letters typed inside words are still the browser's own; next to white space, the
  editor types and deletes them so every browser gives the same result.
- Input methods (Japanese, Chinese, Korean, dead keys, accents): nothing is tidied while you
  compose, and each composition is one undo step, joined with the typing just before it when the
  caret didn't move. Formatting turned on
  at the caret applies to the composed text when the composition ends. On keyboards whose edits
  can't be cancelled (Android), Enter and deletes are put back and made by the editor.
- Dictation, special characters, the slash menu, the assistant's text inserts and the table and
  embed inserts go through the editor's own text operations (no browser editing commands). New
  `editor.insertText(text, label?)` and `editor.insertContent(html, label?)`.
- The image bar is Edit…, Align and Size, then Remove as a bin icon (as on the table bar); Replace… is gone, since Edit… (with Browse images… when there is a file manager) does the same. The video bar's Remove is the bin icon too.
- Glass: the Add a block cards are light outlined cards, like the Add row layouts, instead of solid chips.
- The Insert menu lists Row… before Block…, as the "+" menus on rows do.
- The Add row layouts get the same hover as the block cards, and the Add a block popup the same close button as the dialogs and panels.
- The row menu no longer has Add column: the column menu's Add column before and Add column after do it, in the place you choose.
- The `check` command opens the Check page panel instead of a dialog. `checkContent(editor)` is now another name for `editor.checkPage()`: its issues carry `rule`, `level` and `target`, and `message` no longer ends with the row and column (see `where`).
- Pasted tables get a `thead` when their first row is all header cells, a `scope` on header
  cells, and the framework's table class; empty column groups go.
- Empty table cells are saved as `<td></td>`, without the line break the browser keeps in them.

- With `codeBlocks: false`, the HTML source view and a column's Edit HTML also refuse a new iframe from a site that isn't allowed for embeds.
- Tab and Shift+Tab in the table, image and embed bars go back to the text (or the image or
  embed), like Escape, the same in every browser, instead of leaving the editor.
- While an image or embed in a table cell is selected, the table bar steps aside for its bar
  (they showed at the same place); Alt+F10 goes to the image or embed bar, then the toolbar.
- Table styles are translated between frameworks through neutral names (Bootstrap's
  `table-striped` is fusionCSS's `striped`; Foundation 6's default stripes and `unstriped` are
  understood), and a style the target framework lacks is dropped. Converters set them with the new
  `tableClasses` and `unstriped` utilities.

### Fixed

- The fields in a folded section (row and column settings' More, now Id, classes and style) were drawn with no space between them
  in Chrome: a gap set on a `<details>` doesn't reach its contents there.
- A row with no text shorter than a pointer target (a spacer, a rule, an empty box with a border,
  whatever classes it has) is 24px high in the editor (WCAG 2.5.8), outlined and lightly shaded, so
  it can be seen and clicked into. It is the one place the canvas is taller than the page; the
  content is saved as it was.
- A column holding only an element the site's stylesheets give a height, with nothing in it (an
  old content builder spacer, `<div class="spacer height-20">`), is no longer shown as an empty
  column: it takes the spacer's height, as on the page, without the "Type here…" prompt and the
  empty column's spacing, and is outlined and lightly shaded so the row can still be seen.
- An empty column made of empty wrappers (an imported page's nested rows and columns, with no
  line in them) keeps its typing line's height and has a paragraph's space above and below it,
  so its "Type here…" prompt no longer overlaps the row below.
- An empty column's outline (and a column's outline on hover) is drawn inside its content, so it no
  longer reaches 1 to 2px past the row's outline at the top and bottom of the row.
- A column keeps the space below its last paragraph, as on the page. Where a site's paragraphs are
  shorter than the typing line (`line-height: normal`), the column's minimum height swallowed the
  paragraph's bottom margin, so an empty column's box had space above it and none below, and rows
  were shorter than on the page. The minimum height now applies only while a column is empty.
- The column resize bar sits in the middle of the space between two columns in frameworks that
  space columns with a CSS gap (Bootstrap 6, Tailwind, CSS grid), not on the left column's edge.
- The dashed outline on the current row is drawn just inside the row, so it no longer crosses 3px into
  the row below (or above).
- On a toolbar under 600px wide, which scrolls away with the page, a host's `--bf-sticky-top` no
  longer pushes the toolbar down over the top of the page.
- The demo's Two cards block hides its right-hand paragraph on phones in every framework, not only
  fusionCSS: it used fusionCSS's `hidden-t` where blocks take the neutral `hidden-xs`.
- Typing or composing over the whole text of a link (or a bold word) keeps the link, and typing on
  stays in it; a word delete never reaches past an icon; composing beside an author's no-break
  space keeps it; composing after a trailing line break in a cell writes on the new line (Chrome).
- Pasting the editor's own copy of nothing but paragraph ends no longer fails: it makes the
  paragraph breaks it held. Copied cells are a rectangular table as wide as their table; pasted in a
  cell they fill empty or selected cells, and otherwise go in as a table after the table, never one
  inside a cell or run into another cell's text. A heading or paragraph copied with list items and
  pasted into a list item becomes items, not blocks inside the item.
- More editing fixes: the arrow keys (and Shift with them) step over an icon as one unit, and a
  word delete stops at an icon; text from an input method (or the browser's insert-text) lands
  where typed text would (over a selected divider or image, before a leading space, after an
  icon), with newlines and spaces in it written as typing writes them; Shift+Enter at the end of a
  list item's text before its nested list keeps the line break; Enter in an item that holds only a
  nested list adds an empty item before it; Backspace in an empty paragraph under a divider selects
  the divider and keeps the paragraph; ↑/↓ in tables go into and out of the caption, from the line
  under a table into its last row under the caret, and out of a cell spanning the last rows; the
  arrows go from one divider straight to the next, and Shift+→ takes a divider in one step; joining
  into a paragraph that ends in a blank line puts the text on that line.
- Copy and paste within the editor: a copy of list items or table cells is valid HTML on its own
  (items in their list, keeping its type and start; cells in their rows and table; an item's text
  with its nested list in the item), and copying then pasting over the same selection changes
  nothing. Cells pasted back fill the cells one each instead of landing in one cell; a list pasted
  into an item of paragraphs adds items; blocks ending in a heading keep the heading for the text
  after them; pasted content keeps its own formatting instead of taking the styled text's around
  the caret; and adjacent links to the same address join after a paste. The editor's own copies
  keep their classes and styles when pasted back (made safe first), and their images, media, dividers
  and embeds (those the embed providers accept), so moving a video by cut and paste keeps it.
- Editing fixes after the new editing core: joining two blocks (Backspace or Delete at their edge)
  no longer pulls the second block's text into the first block's last bold, italic, link or
  coloured span; Backspace and Delete next to an icon (an empty element with a class) delete the
  icon, not the character beside it; a divider is selected before it is deleted (Backspace, Delete
  or an arrow key beside it), Backspace in an empty paragraph after one removes only the paragraph,
  and the arrow keys pass a divider in every browser; Enter at the end of a list item that holds a
  nested list starts a new item before the nested list; typing before a space at the start of a
  line keeps the space; Enter at the end of preformatted text then typing saves no stray trailing
  newline; Shift+Tab on a top-level list item takes it out of the list, and Tab in the first item
  keeps focus in the text; Backspace at the start of a quote of plain text (also at the very start
  of the column in Safari) lifts it out; Enter on a selected inline image moves past it instead of
  deleting it; typing in an empty `<p></p>` uses it; and ↑/↓ in a table go to the cell above or
  below, not the next cell in the row.
- Clipboard and paste: text cut or dragged from inside bold, italic or a link keeps that formatting
  when pasted or dropped; copies keep links and image sources as written (a link to `#top` no
  longer pastes as the page's full address), as the editor now writes every copy itself; a list
  pasted into a list item adds its items to that list instead of nesting a new one; paragraphs
  pasted into a table cell or list item of plain text become lines in it, as Enter makes them there;
  text pasted into a code block keeps its lines as new lines (and its indentation); an image cut and
  pasted back keeps the spaces either side; and Replace and Replace all give the paragraphs they
  change the same tidy tags as any other edit (`<b>` to `<strong>`), leaving the others as written.
- Block commands are the editor's own, the same in every browser: Paragraph, Heading 1-6 and
  Preformatted keep the block's attributes (a right-to-left paragraph made a heading keeps
  `dir="rtl"`); a bulleted or numbered list on a paragraph with line breaks keeps it as one item in
  order; a quote over a selection from a table cell into a list quotes the table whole and keeps
  headings and nested lists; alignment is always CSS (Firefox no longer writes `align=`), and Left
  takes it off unless the block needs it (a right-to-left one). A block command no longer removes
  the author's empty paragraphs elsewhere in the column. A new list joins a list of the same kind
  directly above or below it, and a list over several table cells is made in each cell. Tab and
  Shift+Tab in a list item nest it under the item before and take it out again (where they can't,
  Tab moves on out of the editor as before), and list, quote, block type and alignment show their
  state in the toolbar from the content itself.
- Enter now ends the typing run, so undo after typing on a new line takes off that line's typing
  only. An author's empty paragraph is no longer removed by an edit elsewhere in the column. A
  paste no longer re-formats the white space of the whole column, goes above a table that starts
  the column when the caret is there, and in Firefox joins the first pasted paragraph to the one
  at the caret. Cutting every cell of a table in Chrome and Edge keeps the table. Joining a
  coloured paragraph into a heading in Firefox no longer colours the rest of the line.

- Bold then Italic from the toolbar, then typing, gives both (the second button no longer resets the
  first's pending style).
- Turning bold off and pressing Enter no longer carries bold into the new line.
- Turning bold off inside a link in bold no longer splits the link or leaves an empty one.
- A plain-text paste after turning bold off is not bold, and a space typed after turning a style off
  is saved as an ordinary space, not `&nbsp;`.
- Clicks, arrow keys and focus no longer add empty paragraphs to the saved page. Where the caret has
  no block to type in (beside a table, divider or embed), the editor gives it a typing line that is
  only saved while it holds text (typed in and emptied again, it isn't saved either), wherever it
  is; between two such blocks, or before one that starts a column, the line is made only when you
  type or paste. Clicking a divider no longer moves it. ArrowDown from the last line before a table,
  divider or embed reaches the text after it (or a typing line when it ends the column) in every
  browser, and the caret never stays inside an embed (Firefox lost what was typed there).
- Typing over a selected divider replaces it with a paragraph holding the text (one undo step), as
  a paste does; Enter on a selected divider goes on to the text after it. Typing never leaves loose
  text in the column.
- Enter inside a span whose style matches what it inherits (such as `font-size: 16px` in 16px text)
  keeps the style on both halves.
- Typing and Enter in a very long column are as fast as before the span tidying: only the blocks
  around the caret are looked at, and the canvas grows to fit its content in the same frame again.
- Firefox no longer makes `<div>` lines after Enter at the end of a list or a heading. The author's
  own `<div>` lines are saved as they are.
- A new line made a list (or a numbered list) keeps what is typed next in the list, and a command
  run straight after a key or a click acts where the caret is now.
- A quote keeps its lines in one quote, as paragraphs (`<blockquote><p>…</p><p>…</p></blockquote>`),
  in every browser, and Enter on an empty line of a quote leaves it, as it leaves a list.
- Pasted HTML no longer brings the paragraph's computed styles with it (Safari), and a copy that
  holds an embed or a typing line puts the content as it is saved on the clipboard, without the
  editor's markers.
- Alignment is saved as `style="text-align: center"` in every browser (Firefox wrote
  `align="center"`), on each paragraph, heading, list item, quote line or cell the selection
  reaches: never a wrapping `<div>` or a table's margins.
- Bold, italic, underline, strikethrough, subscript and superscript turn off while typing (the
  next letters go in outside the style), and their buttons follow; Chrome and Safari nested a
  second subscript or superscript instead.
- Making a paragraph a list keeps the caret where it was (Chrome put it at the start of the item).
- Cutting a selection of table cells no longer leaves a loose line break in the column (Chrome).
- A quote in a table cell holds a paragraph like any other quote, and taking the quote off a
  line takes it off that line only, keeping the lines around it quoted.
- A space typed next to a link or bold text, or at the end of a heading, is saved as an ordinary
  space rather than `&nbsp;`; a non-breaking space inserted as a special character is kept.
- Embeds no longer ask for `allow-presentation` in their sandbox, which Safari rejected with a
  warning for every embed.
- Typing, including with an input method, in another cell, caption or paragraph starts a new undo
  step.
- Foundation 5 tables read as striped (Foundation 5 stripes every table), so converting them keeps
  the stripes; a table can't be written unstriped in Foundation 5.
- Foundation 6's `unstriped` keeps its place among a table's classes when loaded and saved.
- The assistant's quick actions work in a table caption, and in definition lists (`dt`, `dd`),
  `summary` and `address`; they refused there.
- The draft restore prompt waits until no other editor dialog is open. Coming up over Insert ›
  Table… and restoring made the insert fail ("Place the cursor in a text column first").

- An empty line left after a column's last table, divider or embed (where the editor lets you type below it) isn't saved.
- Converting a table from fusionCSS, Foundation, Tailwind or CSS grid to Bootstrap now adds
  Bootstrap's `table` class (Bootstrap 5 to fusionCSS and back lost it).
- Restoring a draft whose prompt came up over another open dialog (Insert › Table…) moved focus
  out of that dialog into the page; focus now goes back to the dialog.
- An open menu or colour palette moves with its button when the skin changes (`setSkin`).
- WebKit logged "ResizeObserver loop completed with undelivered notifications" while the canvas
  grew to fit its content.
- The `InsertItem.command` comment said items were hidden while their command is disabled; they
  are shown greyed out.

- A host page's own `fieldset` or `legend` styles (such as `display: flex`) no longer break the editor's dialogs; the Add row layouts lost their grid on the skins demo.
- In the table and cell properties dialogs, a wrapped line of choices (Borders: Horizontal lines only) sat too close to the line above for the 24px target spacing (WCAG 2.5.8); lines of choices are now 8px apart.
- A host page's styles for `header` and `footer` elements (such as a dark, sticky site header) no longer restyle the dialog and side panel headers, which could hide the dialog title.
- Undo and redo put the caret back where the change was (in the cell or paragraph typed in, or where
  the change ended for redo), instead of at the end of the column. A caret can no longer be left
  between blocks, where typing landed as bare text in the column: after a table, rule or embed that
  ends a column (focusing the column, a click in the space below, an arrow key out of the last row)
  it goes into a new empty paragraph, and a click beside a rule goes into the text next to it.
- Enter and Shift+Enter in a table caption start a new line in it (a line break), and pasting
  paragraphs into a caption puts their lines in as line breaks, instead of making a second caption.
- Deleting or typing over a selection across blocks (a caption or cell and the paragraph after the
  table, a heading and a paragraph, a list and a paragraph) no longer leaves the browser's copied
  styles on the joined text, such as `<span style="color: rgb(33, 37, 41)">` or Safari's
  `font-family: var(--bs-body-font-family)`. Colours and sizes the author set are kept.
- The word count, and the count of words selected, no longer join a table caption to the first
  header cell ("CapAlpha"): every element that isn't inline text, such as `caption`, `thead`,
  `summary` or `figcaption`, separates words.
