# Getting started

Include the built files. They are committed in `dist/`, so you don't need Node to use them.

```html
<link rel="stylesheet" href="dist/blockfusion.css">
<script src="dist/blockfusion.js"></script>

<form method="post">
	<textarea name="content"><div class="row"><div class="span-s12"><p>Hello</p></div></div></textarea>
	<button>Save</button>
</form>

<script>
	const editor = BlockFusion.create(document.querySelector('textarea[name=content]'), {
		converter: 'fusioncss',
		stylesheets: ['/theme/fusioncss.css', '/theme/site.css'],
		bodyClass: 'page-content',
	});
</script>
```

You can also use it as an ES module:

```js
import { create } from './dist/blockfusion.mjs';
const editor = create('#page', { converter: 'bootstrap5', stylesheets: ['/css/bootstrap.min.css'] });
```

## Textarea mode

When created on a `<textarea>`, BlockFusion:

- hides the textarea;
- loads its value as the content;
- keeps the value up to date after each change, and again on `submit` and `formdata`.

Normal form posts therefore just work. On any other element, its current HTML becomes the content.

## What you get

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/editor-dark.png">
		<img src="images/editor-light.png" alt="The editor: the toolbar, a page of rows and columns with the active row's handles and plus buttons, and the status bar with the word count" width="900">
	</picture>
</p>

- **WYSIWYG canvas.** It's a same-origin iframe that loads your `stylesheets` and `bodyClass`, so the content looks exactly as it does on the site. The toolbar, panels and dialogs sit outside it, styled by `blockfusion.css` and prefixed `bf-`.
- **Rows and columns.**
  - Add a row with a layout picker: 1, 1/2+1/2, 1/3×3, 1/4×4, 2/3+1/3, 1/3+2/3, 3/4+1/4, 1/4+3/4, a wide centre with narrow sides (1/4+1/2+1/4), 1/2+1/4+1/4 or 1/4+1/4+1/2. Columns can be added, removed and resized afterwards, and exact spans set in column settings.
  - **Spacers.** *Spacer* in the same picker adds empty space between rows: `<div class="spacer" style="height:40px"></div>` in a full-width column, so it needs no stylesheet and suits any framework. Its − and + buttons (or **Make spacer taller** and **Make spacer shorter** in its row menu) step the height by 20px, from 20px to 300px. A spacer from the old content builder (`<div class="spacer height-80"></div>`) steps through its `height-N` classes instead, so it keeps the heights the site's stylesheet gives it at each screen width.
  - Add, remove, move, resize, duplicate and delete rows and columns.
  - Drag a row or column by its handle to move it (a column can go into another row), and drag the grip between two columns to resize them on the grid. Every drag also has a keyboard route on the handles.
  - On an empty page, Add row, Add block and Add HTML; after that, a "+" just above and just below the active row to add a row, block or HTML/JavaScript there.
  - Click outside the rows (or anywhere outside the editor) to see the page without editing marks.
  - An empty page can be typed into straight away: the first thing typed (or pasted) becomes a full-width row.
  - Clicking anywhere in a column, including the space below its text, puts the cursor at the end of its text. An empty column is outlined and shows a "Type here…" prompt. A row with no text that is shorter than 24px (a spacer, a rule, an empty box) is shown 24px high, outlined and lightly shaded, so it can be seen and clicked into; it is the one place the canvas is taller than the page, and its content is saved as it was.
  - Row and column settings: background colour and image (browse, upload or an address, with a preview, a fit of cover, contain, tile or natural size, and a position), and under **Id, classes and style** (the same for rows and columns, open when any of it is set) id, CSS classes, inline style, HTML element and custom attributes; for columns, the width at each screen size.
- **Blocks.** A block menu with search and categories, opened from Insert › Block… (or `/` on an empty line) in a popover over the middle of the page. A block is one or more rows, given as neutral rows or as HTML for any known framework. Inserting a block converts it to the active framework.
- **Rich text.**
  - Paragraph, H1–H6 and preformatted.
  - Font family and size.
  - Bold, italic and underline, and in a More text styles menu: strikethrough, subscript, superscript, and Capitalise, Uppercase and Lowercase.
  - Quote, indent and outdent, bulleted and numbered lists, and alignment from one Align menu (its icon shows the current alignment).
  - Links, with a **Style** choice for the framework's button styles (see [Link styles](frameworks.md#link-styles)). Images, text colour and highlight: split buttons (a click applies the colour last used, shown in the icon's bar; the arrow opens a palette of round swatches, with Remove, Custom… and recent custom colours).
  - Image tools. A selected image (click it, or select it with Shift+Arrow keys) gets a small toolbar beside it: Edit, Align (none, left, centre, right), Size (25%, 50%, 75%, 100% of the column, original or custom), and Remove (the bin icon). Edit… opens the image dialog, which also changes the picture (with **Browse images…** when there is a [media provider](media.md)). Drag a corner to resize it in proportion. Alignment is written with the framework's own classes, and sizes as a share of the column (`width: 40%; height: auto`), so images scale with the page, small ones included.
  - Videos and embeds from YouTube, Vimeo or sites you allow (Insert › Video or embed…, or paste a video link on an empty line), in the framework's responsive wrapper, with a required title. See [Videos and embeds](embeds.md).
  - Tables (see [Tables](#tables) below).
  - The **Insert** menu: Row…, Block… and HTML or JavaScript…, then Table…, Video or embed…, Divider (a plain `<hr>`, selected with a click and removed with Delete) and Special character… (a searchable grid, recently used first), and what plugins add.
  - The image dialog previews the address as it is entered, and says when it doesn't load. Its width is a share of the column or a number of pixels.
  - Clear formatting, and an HTML source view.
  - Automatic paste cleaning. Pastes from Word, Google Docs, Excel and web pages keep their headings, lists, links, emphasis, tables and images, and lose the styles, classes and Office markup. Word's lists become real nested lists. Pictures that are files on the copier's computer are left out, with a message. Rows copied from a spreadsheet as text become a table. When the clipboard holds both text and a picture of it (as Word and Excel put there), the text is pasted. Paragraphs pasted into a table cell or list item of plain text become lines in it, a list pasted into a list item adds its items to that list, and text pasted into a code block goes in as text, its lines and indentation kept. Copying and cutting in the editor keep links and image addresses as written, the formatting around the copied text, and the list or table that copied items or cells belong to, so a copy pasted back over the same selection changes nothing, and a cut pasted elsewhere (a video, an image, a table's cells) moves it whole. Pasted content brings its own formatting: pasted into bold text, it isn't made bold.
- **Raw HTML/JavaScript** rows and columns.
  - **Add HTML** puts the code in a row and column, so it follows the page grid like any other row and can take more columns. Ticking **Custom row, without row and column markup** writes only the code.
  - The row menu switches between the two: **Make custom HTML row** on a row whose only column is code, **Wrap in row and column** on a custom row. When the row or column has its own class, id, style or attributes, they go into the custom row's code so the page doesn't change.
  - **Convert to HTML code** (column menu) turns a text column into a code column, keeping its place and width. To add a code column, add a column and convert it.
  - Saving empty code removes the code row or column.
  - They're written to the output verbatim.
  - In the canvas they show as a labelled placeholder with a sandboxed preview, so scripts never run in the editor.
- **Undo and redo** for structure and text. Every edit is one undo step that puts back the whole selection; a run of typing is one step until the caret moves, you pause for over a second, or press Enter.
- **The same result in every browser.** Formatting, Enter, deletes, cut, paste and drop are done by the editor rather than the browser, so Chrome, Edge, Firefox and Safari give the same HTML for the same edit. Content you don't edit is saved exactly as it was loaded; only the blocks you change are tidied.
- **Find and replace** (Mod+F; see [below](#find-and-replace)).
- **Check page** (Help menu, or Mod+; then C): accessibility and quality checks in a side panel, with Go to and quick fixes. See [Accessibility](accessibility.md#check-page).
- **Status bar and outline.** Under the page, the word count and reading time (and the words selected); the **Outline** button lists the page's headings to jump between.
- **Skins**: default, glass, compact and high contrast, each in light and dark (see [Options](options.md#skins)).
- **Draft recovery** (optional): unsaved changes kept and offered back after a crash or a failed save. See [Draft recovery](drafts.md).

### Selecting and moving around

- **Mod+A** selects the text of the column the caret is in (each column is its own editing area), not the whole page.
- **Dividers, embeds and images** are selected before they are deleted: Backspace or Delete beside one (or an arrow key) selects it first, and a second press removes it. Typing over a selected divider or embed replaces it with a paragraph holding the text.
- **Tab and Shift+Tab** in a list item nest it under the item before and take it out again; in a table they move between cells. Elsewhere Tab leaves the editor as usual, and Escape always reaches the column's handle.
- **Copy and paste within the editor** keep everything: formatting, links as written, classes and styles, images, videos and embeds, and the list or table that copied items or cells belong to. A copy pasted back over the same selection changes nothing.

## Find and replace

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/find-dark.png">
		<img src="images/find-light.png" alt="The find bar under the toolbar, searching for soup with 2 of 2 matches and broth in the Replace with field; the current match is marked in the page" width="900">
	</picture>
</p>

**Mod+F** (or the magnifier on the toolbar) opens a bar under the toolbar that searches the text of the whole page, with **Match case**, **Whole words**, a count ("2 of 2"), and the next and previous match (Enter and Shift+Enter, or the arrow buttons). The chevron at the start (or ⌥⌘F on macOS, Ctrl+H elsewhere) shows **Replace with**, with **Replace** and **Replace all** (one undo step). Escape closes the bar and selects the current match. HTML and JavaScript code is not searched, and replacing changes only text, never markup. Keyboard details are in [Accessibility](accessibility.md#find-and-replace).

## Tables

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/table-bar-dark.png">
		<img src="images/table-bar-light.png" alt="The table bar above a table: Row, Column, Headers and Properties menus and a bin icon; the Properties menu is open with Table properties… and Cell properties…" width="900">
	</picture>
</p>

- **Insert › Table…** (with the caret in a text column) asks for the number of columns and rows (not counting the header row), a header row (on by default), a header column and an optional caption. The table goes in at the caret: a paragraph or heading splits around it, and in a list or quote it goes after that block. An empty paragraph follows it if nothing else does, so there is always somewhere to type after it. The caret starts in the first cell.
- **Tab and Shift+Tab** move to the next and previous cell, selecting what it holds. **Tab in the last cell adds a row.** From the caption, Tab goes to the first cell. **↑ and ↓** go to the cell above or below in the same column (and into and out of the caption), the same in every browser; ← and → move through the text. **Escape** leaves the text for the column's handle, as anywhere else.
- **The table bar** shows above the table while the caret is in it (below it, or over it, when there is no room, never over the cell being edited): four menus in one line, **Row** (insert above or below, delete), **Column** (insert left or right, delete), **Headers** (header row, header column and caption, each ticked when on) and **Properties** (Table properties… and Cell properties…), then **Delete table** (the bin icon), which asks before deleting. Each change is one undo step and is announced. **Alt+F10** moves into the bar, as for images; **Escape**, **Tab** or **Shift+Tab** goes back to the text. When an image or video in a cell is selected, its own bar shows and the table bar steps aside until the selection moves back to the text.
- **Table properties…** styles the whole table:
  - **Style**: the framework's own table classes as on/off choices, since they combine (Bootstrap's `table-striped`, `table-bordered`, `table-hover`, …; see [Frameworks](frameworks.md#table-styles)). Hidden when the framework has none (Tailwind, CSS grid), unless the `tableStyles` option gives a list.
  - **Borders**: site default, none, all cells, outside only or horizontal lines only, with a colour from the palette (or any CSS colour) and a width of 1 to 4px.
  - **Background colour**, **Width** (fit the content, full width or a percentage), **Cell padding** (site default, compact, normal, roomy), and the default **Text alignment** and **Vertical alignment**.
  - The text contrast on the chosen background is shown as you choose, with whether it passes AA.
- **Cell properties…** styles the cell the caret is in, or every cell a selection reaches into (drag across cells), or, with **Apply to**, their whole rows or columns: **background** and **text colour** (with the contrast and AA pass or fail), **text** and **vertical alignment**, and **borders** (site default, none, all sides, top and bottom). When the selected cells differ, nothing is pre-selected and only what you change is applied.
- **Saved styling is inline and tidy.** The framework's classes go on the `<table>`. Everything else is inline: what the table's cells share (background, padding, alignment, borders for all cells or horizontal lines) is written on each cell, because frameworks paint cells over the table (Bootstrap 5 gives each cell its own background) and alignment doesn't reliably inherit; the table itself gets only its width, an outside border and `border-collapse: collapse`. For example `<td style="border: 1px solid #8a94a3; background-color: #fbefb7; text-align: center">`. Your colours are kept as you wrote them (hex from the palette). Table properties reads the table back from the value most cells have, and changing it changes only the cells that had the old value, so a cell given its own colour keeps it. New rows and columns copy the style of the cells beside them.
- **Saved markup is plain:** a header row is a `<thead>` of `<th scope="col">`, a header column is `<th scope="row">` at the start of each body row, the caption is a `<caption>`, empty cells are `<td></td>`, and each row is one line. The table gets the framework's table class, if it has one (Bootstrap's `table`; see [Frameworks](frameworks.md#utility-classes)).
- **Pasted tables** (from Word, Excel, Google Docs or web pages) are cleaned as before, and a first row made only of header cells becomes the `<thead>`, header cells get a `scope`, and the table gets the framework's class. Their styling is dropped (a copied web page carries its own theme's colours). Styled cells copied **within the editor** keep their styling and the table's classes: the editor writes that copy to the clipboard itself, and the paste keeps only the values the table dialogs make.
- **Cells copied or cut in the editor** are kept a table, as wide as the table they came from (empty cells pad the rows a selection only partly covered). Pasted with the caret in a table cell, or over a selection of cells, they fill cells from there: the first cell's content goes in at the caret, each other cell's into a cell the selection covered or an empty cell. When they don't fit, or would land in a cell that already holds text, they are pasted as a table after the table instead: a paste never runs text from two cells together and never puts a table inside a cell. Pasted at the end of the paragraph just before the table a selection ended in (copying and pasting back over the same selection), they fill that table's first cells. Any other **table pasted into a table cell** goes inside that cell, as a table within the table (the browser has no other place for it). It is cleaned like any pasted table: a header row, `scope`s and the framework's class. To add its rows to the table instead, paste the rows' text from a spreadsheet into an empty paragraph after the table, or add rows with the table bar and paste cell by cell.
- **Merged cells** (`colspan`, `rowspan`) in pasted or loaded tables are kept, and header rows and columns still work, but rows and columns can't be added or removed in such a table: the editor says so and changes nothing. Edit those in the HTML source.
- **While editing**, every cell edge shows as a faint dashed line (also when the site's CSS draws no borders) and an empty cell keeps a line's height. These are editor-only and never saved.
