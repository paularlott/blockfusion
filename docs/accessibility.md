# Accessibility

BlockFusion is designed to meet **WCAG 2.2 AA**. It is checked with unit tests (including every colour pairing), axe in light and dark in Chrome, Edge, Firefox and WebKit (the browser tests), and keyboard testing, but it has not had a formal audit or full testing with screen readers. Please report anything that gets in your way.

## Toolbar

- It uses `role=toolbar` with a roving tabindex. Tab enters and leaves it as one stop; Arrow keys, Home and End move within it.
- On a narrow toolbar (under 600px) the main tools stay on the bar and the rest are in a **More tools** menu, in the same order, with on/off tools as `menuitemcheckbox`.
- **Alt+F10** jumps to it from the canvas, and **Escape** goes back.
- Every button has an `aria-label` and a tooltip, shown on hover and keyboard focus. Only one shows at a time, the pointer can move onto it, and Escape hides it wherever focus is (WCAG 1.4.13).
- Buttons that open a panel or dialog (Blocks) have `aria-haspopup` and `aria-expanded`; on/off buttons (Bold) have `aria-pressed`.
- Focus stays on a toolbar button when the toolbar is rebuilt (a plugin adding a button after load), and Undo or Redo pressed on the toolbar leaves focus there, so it can be pressed again.
- Formatting buttons expose `aria-pressed`. Menus use `menuitemradio` with `aria-checked`. Undo and redo are labelled with the step they would take, for example "Undo Insert row".

## Structure from the keyboard

Every row and column has a focusable handle button in the canvas, placed before its content in the tab order. Its menu holds every action:

- move up, down, left or right;
- wider and narrower;
- add, duplicate or delete;
- settings;
- insert a row above or below;
- edit a text column as HTML, or a code column's code.

Some actions have shortcuts on the handle:

- **Alt+↑ / Alt+↓** move a row.
- **Alt+← / Alt+→** move a column.
- **Alt+Shift+← / Alt+Shift+→** resize a column.
- **Mod+D** duplicates.
- **Delete** deletes.
- **Enter**, **Space** or **↓** opens the menu.

**Escape** in a column's text moves focus to that column's handle, and **Escape** on the handle (with its menu closed) goes back to the text. After each structural change, focus stays on the moved or new item.

## Mouse and touch extras

Dragging is a convenience on top of the keyboard routes above, never the only way:

- **Drag a row by its handle** to move it, or **a column by its handle** to move it within its row or into another row. Handles show a grab cursor. A press only becomes a drag after the pointer moves 4px, so a click still opens the menu. While dragging, a label ("Row 2", "Column 1 of row 2") follows the pointer, the item being moved is faded and outlined, and a thick line with round ends shows where it will land. The start is announced ("Moving row 2. Drop where the line shows, or press Escape to cancel."). **Escape** cancels. Dropping is one undo step and the result is announced ("Row moved, now row 2 of 4"). The caret stays where it was if it was in a column; otherwise focus goes to the moved item's handle.
- **Drag the grip between two columns** to resize them. It snaps to the grid, shows the widths as it goes ("4 / 8"), and announces the result ("Columns now 4 and 8 of 12"). The grips are `aria-hidden` and out of the tab order: from the keyboard, use **Make wider** and **Make narrower** (Alt+Shift+← / →) on the column handle.
- **Moving a column to another row from the keyboard:** **Move to row above** and **Move to row below** in the column menu (Alt+↑ / Alt+↓ on the column handle). It goes to the end of the row above or the start of the row below, with the same width rules as dragging: it keeps its width when there is room, and otherwise takes the free space and the widest columns there give way.
- **The "+" buttons** centred just above and just below the active row (HTML rows included; faint until pointed at) open a small menu to add a row, a block or HTML/JavaScript above or below that row. They are named ("Add above row 2", "Add below row 2") but out of the tab order; from the keyboard, use **Insert row above** or **Insert row below** in the row menu, or the toolbar's Insert menu, which adds after the current row.
- **What shows when.** The active row (the one you clicked or are typing in, or that has focus) shows its row handle, column handles, resize grips and "+" buttons. Hovering another row shows only its row handle, faintly and after a short pause, so you can still drag it. Touch screens always show the handles. Clicking outside the rows (the page margins, below the last row) or anywhere on the page outside the editor ends the current row, so the page shows without editing marks, as when it loads; `editor.deselect()` does the same from code.
- **Add buttons.** An empty page shows Add row, Add block and Add HTML as ordinary buttons. Once there are rows, the "+" above and below the active row (and the row menu's Insert row above or below) add the next one.
- **An empty page** has a typing area, labelled "Page text", before the add buttons in the tab order. Focusing it adds nothing; typing, pasting or dropping text into it makes a full-width row (one undo step), with the caret where it was. Clicking empty space on an empty page focuses it.

Handles, grips and the "+" are at least 24×24px, use system colours in forced-colours mode, and dragging uses no animation.

## Text

- **Mod+A** selects the text of the column the caret is in: each column is its own editing area, so it never selects the toolbar or the rest of the page.
- **Tab and Shift+Tab** in a list item nest it under the item before and take it out a level (out of the list from the top level). In the first item, where it can't nest, Tab does nothing and focus stays in the text; elsewhere Tab and Shift+Tab move focus as usual, and Escape always reaches the column's handle. In a table they move between cells (see [Tables](#tables)).
- **Every edit is one undo step**, announced on undo ("Undone: Typing"). A run of typing is one step while the caret carries on from where it stopped, with no pause over a second; moving the caret or pressing Enter starts a new one. An input method's composition is never split.
- **The editor makes the edits**, not the browser's editing commands, so the same keys give the same HTML in Chrome, Edge, Firefox and Safari, and the toolbar's pressed buttons always match the text at the caret.
- **Formatting at the caret.** Bold (and the other styles, fonts, sizes and colours) turned on with nothing selected applies to what is typed next, and the button shows pressed until the caret moves.

## Images

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/image-bar-dark.png">
		<img src="images/image-bar-light.png" alt="A selected image with the image bar above it: Edit…, Align: None, Size: 80% with its menu open (25%, 50%, 75% and 100% of the column, Original size, Custom size…), and a bin icon" width="440">
	</picture>
</p>

- **Selecting.** Click an image, or select it from the keyboard with Shift+Arrow keys (with the caret beside it). The editor announces "Image: *alt text* selected. Press Alt+F10 for image tools."
- **Image bar.** A selected image gets a small `role=toolbar` labelled "Image", above it (over the top of a tall image, never over the text below) and kept inside the visible part of the canvas: Edit…, Align and Size, then Remove image (a bin icon with a tooltip) after a separator. Like the main toolbar it is one tab stop with a roving tabindex (Arrow keys, Home and End). Align and Size open menus (`menuitemradio`, the current choice checked).
- **Keys.** With an image selected, **Alt+F10** moves into the image bar; pressed again, it moves on to the main toolbar. **Escape**, **Tab** or **Shift+Tab** in the bar goes back to the image, still selected (the bar is part of the editing, so Tab doesn't move on out of the editor from it). The bar hides when the image is no longer selected or is removed, and while it scrolls out of sight (unless the bar has focus).
- **Resize handles** sit on the corners on the side the image grows towards (both sides when centred), and never over the canvas's own controls (handles, insert buttons). They are for a mouse or finger only (24px targets, hidden from screen readers). Keyboard users have the same sizes in the bar's Size menu and the image dialog. A drag is one undo step and is announced ("Image width 40% of the column"); Escape during a drag cancels it.
- **Every change** from the bar (align, size, remove) is one undo step and is announced, and focus stays on the bar button used.
- **Image dialog.** It previews the image address as it is typed, picked or uploaded, and says in a `role=status` line inside the dialog whether it loaded ("Preview: 800 × 600 pixels.") or not. The width has a unit, % of the column or pixels, with a labelled select. Width, CSS classes and Inline style are in a **Size and style** disclosure (a native `<details>`), open when editing an image that has any of them; a validation error inside it opens it before focus moves to the field.

## Special characters and dividers

- **Special character…** (Insert menu) opens a dialog with a search box and groups of characters (punctuation and quotes, symbols, currency, accented letters, then any from the `specialChars` option), the ones used lately first. Every character is a button named for what it is ("Em dash"; the non-breaking space says its name). Typing filters by name ("arrow", "e acute"), or by the character itself. **Down** goes from the search box to the characters, the arrow keys then move in two dimensions, Home and End go to the first and last, Enter or Space inserts, and Up from the first row goes back to the search box. Enter in the search box inserts the first match. Escape closes the dialog. The character goes in at the caret as one undo step, focus returns to the text, and the editor announces "Inserted em dash".
- **Divider** (Insert menu) puts a horizontal rule at the caret, splitting the paragraph, and leaves the caret in the paragraph after it ("Divider inserted"). It is saved as a plain `<hr>`. A divider has no text to put a caret in, so click it to select it (it gets a ring, and "Divider selected" is announced), then press Delete or Backspace. Typing over a selected divider replaces it with a paragraph holding the text, and Enter goes on to the text after it. Backspace at the start of the paragraph after a divider, Delete at the end of the one before, or → / ← with the caret right beside it, selects it first (Backspace or Delete again removes it; an arrow key again goes on past it), the same in every browser. Backspace in an empty paragraph after a divider selects the divider and keeps the paragraph (a second Backspace removes the divider and leaves the caret in it). → / ← from one divider go straight to the next one beside it, and Shift+→ / Shift+← take a divider into the selection in one step. Each change is one undo step.

## Videos and embeds

- **One unit.** An embed can't be typed into, and its player is `inert` while editing, so it takes no clicks, keys or focus. In the canvas it is named for screen readers (`role="img"`, "YouTube video: *title*"); none of that is saved.
- **Selecting.** Click it, select it with Shift+Arrow keys, or press Backspace, Delete, ← or → with the caret right beside it: the first press selects it rather than deleting it, and the editor announces "YouTube video: *title*, selected. Press Alt+F10 for its tools."
- **With it selected,** Backspace or Delete removes it (one undo step, announced), ← or ↑ goes to the text before it, → , ↓ or Enter to the text after it, and typing goes on after it.
- **Embed bar.** Like the image bar: a `role=toolbar` named for what it is ("Video", "Map"), with Edit…, Ratio (a menu of `menuitemradio` shapes) and Remove (a bin icon with a tooltip). **Alt+F10** moves into it, **Escape**, **Tab** or **Shift+Tab** goes back to the embed.
- **The dialog** requires a title (an iframe without one has no name for screen readers), says in a `role=status` line which site an address is from, and explains a refused address in an inline message.
- **A pasted video link** that becomes a video is announced, with how to undo it.

## Tables

- **Cells.** Tab and Shift+Tab move between cells (selecting the cell's text, so typing replaces it); Tab in the last cell adds a row, and is announced ("Row added"). Escape leaves the text for the column's handle, so Tab never traps focus for good. ↑ and ↓ go to the cell above or below in the same column (into the caption from the first row, and out of the table from the caption or the last row; ↑ from the line under a table goes to its last row, under the caret), the same in every browser; the other arrow keys are the browser's own. Enter or Shift+Enter in the caption starts a new line in it (a caption is a single block). Arrow Down out of a table that ends a column, or a click below it, gives an empty paragraph to type in.
- **Entering a table** is announced once: "Table. Press Alt+F10 for table tools."
- **Table bar.** A `role=toolbar` labelled "Table", with a roving tabindex like the image bar: Row, Column, Headers and Properties open menus (`aria-haspopup`, `aria-expanded`; Arrow Down opens them too). In Headers, Header row, Header column and Caption are `menuitemcheckbox` items, checked when on. Delete table, an icon button named "Delete table" with a tooltip, comes last after a separator and opens a confirmation (`alertdialog`, Cancel focused first). **Alt+F10** moves into it from a table (pressed again, on to the main toolbar); **Escape**, **Tab** or **Shift+Tab** goes back to the text with the caret where it was, the same in every browser. While an image or embed inside the table is selected, its bar shows and the table bar is hidden (both would sit at the same place): Alt+F10 then goes to the image or embed bar and on to the main toolbar, and the table bar is back once the caret is in the text again (an arrow key, or Escape then an arrow key). Every action is one undo step and is announced ("Row added below", "Header column on", "Table deleted"), and focus stays on the bar button used. A new caption takes the caret, its placeholder text selected to type over.
- **Semantics.** Header rows are `<thead>` with `<th scope="col">`, header columns `<th scope="row">`, and the caption a real `<caption>`, so screen readers can name and navigate the table.
- **Refusals** (a table with merged cells, deleting the only row or column) show a message and change nothing.
- **Insert table dialog.** Labelled number fields with inline errors, the header row ticked by default.
- **Table properties and Cell properties dialogs.** Every group is a fieldset with a legend; one-of-several choices (borders, width, padding, alignment, Apply to) are native radio groups, one tab stop each with the arrow keys to choose; the framework styles are checkboxes. Colours are the palette as a `role=radiogroup` named by its legend: one tab stop (the checked colour), the arrow keys move and choose (Left and Right in order, Up and Down a column), Home and End go to the ends, and each swatch is named ("Dark blue") and shows a tick and a ring when checked; "No background" is a labelled choice under the swatches. A text box with the browser's colour picker takes any other colour, and typing a palette colour checks its swatch. The text contrast of the cells, with the colours chosen, is shown in words with a polite live region ("Text contrast 2.57:1: too low for AA (normal text needs 4.5:1)"), so it never depends on colour alone. Escape closes the dialog and returns to the bar button; applying is one undo step and is announced ("Cell properties saved for 3 cells").
- **Check page and coloured cells.** The contrast rule measures each cell's text on the cell's own background, including a framework's stripes or hover tint drawn as an inset shadow (Bootstrap 5).

## Full screen

With the `fullscreen` option, the Full screen button (`aria-pressed`, also Mod+; then F) makes the editor fill the window. Everything else on the page is made `inert` until it is turned off, so Tab and screen readers stay in the editor, and the page behind doesn't scroll. The toolbar stays at the top and the content scrolls below it.

## Word count and outline

The status bar under the page shows the word count and reading time as plain text. It is deliberately not a live region, so it doesn't interrupt as you type. Press Mod+; then W (Word count) to hear the words, reading time and characters, and the number of words selected if any are. Words are counted in text columns only, not code rows or `pre` blocks; a hyphenated word or a number such as 1,234 is one word, and each Chinese or Japanese character counts as one word. Reading time is at 200 words a minute, rounded up. On a narrow editor the character count is hidden from the bar but still announced.

The Outline button (`aria-pressed`, also Mod+; then O) opens a side panel with a navigation landmark, "Page outline", listing the headings with their level. Each is a button that moves the caret to that heading and scrolls it into view. Up, Down, Home and End move through the list (Tab leaves it), and Escape closes the panel and returns to the text. A level that skips (an h4 straight after an h2) is underlined in the list and read as "skips a level"; [Check page](#check-page) reports it too.

## Find and replace

**Mod+F** opens a find bar under the toolbar (`role=search`, "Find and replace"), with the selected text in it if there is any; pressed again, it goes back to the bar. The toolbar's Find and replace button (`aria-pressed`) opens and closes it. It searches the text of every text column in page order; HTML and JavaScript code rows and columns are not searched.

- **Enter** and **Shift+Enter** in the Find field go to the next and previous match, round from the last to the first. The Previous match and Next match buttons do the same.
- The count ("3 of 12", or "No matches") sits beside the field, which it describes (`aria-describedby`). It is announced once typing pauses, and after each move ("1 of 12, back to the first" when it goes round). Edits while the bar is open update it without announcing.
- **Match case** and **Whole words** are `aria-pressed` buttons.
- **Toggle replace** (`aria-expanded`), or **⌥⌘F** on macOS and **Ctrl+H** elsewhere, shows the Replace with field. **Enter** in it replaces the current match and moves to the next; **Mod+Enter**, or **Replace all**, replaces every match as one undo step and announces "Replaced 12".
- **Escape** closes the bar and puts the caret on the current match selected (or back where it was when nothing matched).
- Every match is marked with the CSS Custom Highlight API, so the content isn't changed to show them; the current one has another colour and a black and white ring around it, so it doesn't rely on colour alone. Both colours are 3:1 against white and black pages, with black text on them (6.5:1). Without the Highlight API (older browsers) only the current match is shown, with its ring and as the selection. In forced-colours mode the system colours are used.
- Replacing changes only text, never markup or attributes. A match can cross inline formatting (`bo<strong>ld</strong>` matches "bold"); its replacement takes the formatting of the match's first letter, and formatting left empty goes. A match never runs from one block (paragraph, heading, list item, line break) into the next.

## Markdown columns

A [Markdown column](markdown.md) is reached like any text column (Tab, or Escape back to its handle). On focus its content is replaced by a native text area, labelled with the column's name and "Markdown" ("Row 1, column 2 of 2, Markdown"), so input methods, spell checking, phone keyboards and the text area's own undo work as usual. Tab and Shift+Tab leave it, Escape goes to the column's handle, and leaving renders the Markdown as one undo step. Alt+F10 reaches the toolbar and Escape there comes back to the text area. The text tools Markdown can't use are `aria-disabled`, with an `aria-description` (and tooltip) saying "Not available in a Markdown column". The text area's text is 14.6:1 on a light preview and 13.3:1 on a dark one, its border at least 3.6:1 and its focus ring the canvas's own; in forced-colours mode it uses the system colours and a Highlight outline.

## Colour palettes

Text colour and Highlight open a palette: a menu of named colours (`menuitemradio`, the current one checked) laid out in rows of five. Arrow keys move in two dimensions, Home and End go to the first and last, Enter or Space picks, and Escape or Tab closes it and returns to the button. Swatches are 32px, ringed in a 3:1 colour so white and pale tints show their edge, and keep their real colours in forced-colours mode. The custom colour dialog shows the contrast of text on its background (or of the text on a new highlight) as you choose.

## Announcements

A polite live region reports what happened, for example:

- "Row moved up, now row 2 of 4"
- "Column is 8 of 12 wide"
- "Undone: Typing"
- "Insert block Hero: row 3 of 5"

## Dialogs

Dialogs are modal `<dialog>` elements that:

- are labelled by their title and described by their help text;
- keep focus inside;
- close with Escape;
- return focus to where it was, including inside the canvas.

The add row dialog's layouts are radio buttons: arrow keys choose and Enter adds. Double-clicking a layout adds it too. The last choice, **Spacer**, adds empty space between rows; focus then goes to its **+** button.

A spacer row isn't a text box. It's a group named for its height ("Row 3: spacer, 40 pixels high") holding a **−** and a **+** button in the tab order ("Make spacer taller, now 40 pixels"), 24px each, on a white pill in both canvas modes. Each press is one undo step and is announced ("Spacer 60 pixels high"), and focus stays on the button; at 20px or 300px that button is disabled, and focus moves to the other one. The row menu has **Make spacer taller** and **Make spacer shorter** too.

The HTML source dialog fills nearly the whole window. **Edit HTML…** in a text column's handle menu opens it for just that column, and in a row's handle menu for that row with its grid markup (it may become several rows, and the announcement says how many). Applying is one undo step, and focus goes back to the handle either way.

**Restore your unsaved changes?** (with [draft recovery](drafts.md)) is a modal dialog described by its message. Focus starts on **Restore**, which can be undone; **Discard…** asks once more in an alert dialog that starts on Cancel; **Not now**, Escape and the close button keep the draft. A restore is one undo step and is announced ("Unsaved changes restored. Undo to go back."), and focus goes to the content. After Not now, a notice above the toolbar (a region named "Unsaved changes", first in tab order) keeps the Restore and Discard… buttons until the author uses one; it has no timer.

The assistant chat is a non-modal popover centred under the toolbar. Its **Expand** button (then **Shrink**) makes it as large as the window allows, for keyboard and touch users; with a mouse, its corner can also be dragged. The size is remembered for the session. On a narrow screen it is full width.

Invalid fields are marked with `aria-invalid` and `aria-describedby`, pointing at a message under the field that stays until the value is fixed; the first invalid field gets focus. There are no browser validation bubbles. The image dialog shows upload progress and errors inside the dialog, in a `role=status` line.

## Visual

- **Focus and targets.** Focus is always visible. Every control is at least 24×24px; toolbar buttons are 32px.
- **Themes.** Light and dark follow `prefers-color-scheme`. The host can override this with `theme` or a `data-theme` attribute on an ancestor.
- **Contrast.** `test/contrast.test.ts` checks every colour token pairing numerically for AA, in both themes, and `test/skins.test.ts` does the same for every [skin](options.md#skins).
- **Skins.** Every skin meets AA in light and dark. Glass surfaces are at least 65% opaque (floating ones) or 80% (the toolbar, panels and status bar), and their text, borders and focus ring are checked against the most see-through surface, with its sheen or a frosted chip on it, blended over white and over black, the worst any page behind can make it. The pressed accent chip stands 3:1 from those surfaces. On the page, glass handles and "+" buttons keep their icon at 4.5:1 on the chip whatever is behind, show on white and on black pages (a light chip with a dark ring, or the reverse in a dark preview), and turn into a 3:1 accent chip when focused; they turn solid with `prefers-reduced-transparency`, without `backdrop-filter` support, and in forced colours. Compact keeps every target at least 24×24px and text at least 12px. High contrast (`skin: 'contrast'`) uses black and white surfaces, text at 7:1 or more, 2px borders, 3px focus rings 2px clear of the control, underlined links, and two-tone black and white handles and outlines on the canvas.
- **Forced colours.** Pressed, focus and disabled states use system colours, in the toolbar and on the canvas handles.
- **Focus not obscured.** Handles and columns brought into view stop below the sticky toolbar. On narrow screens the toolbar is not sticky.
- **Text focus.** A column being typed in has a two-tone ring, so it shows on light and dark rows.
- **Reduced motion.** Transitions are turned off.

## Check page

**Check page…** (in the toolbar's Help menu, or Mod+; then C) opens a side panel that lists what it finds in the page content, grouped by kind under a heading each, with a count. Each item says what is wrong, why it matters in a sentence, and where it is ("Image 2, row 3, column 1"). Its **Go to** button (named "Go to image 2" for screen readers) selects the element in the canvas, scrolls to it and outlines it briefly. Where the fix is obvious there is a button for it, and the list is checked again afterwards with focus on the item now in that place:

| Rule id | Level | What it finds | Quick fix |
| --- | --- | --- | --- |
| `contrast` | Problem | Text below WCAG AA contrast (4.5:1, or 3:1 for large text), measured on the rendered canvas so theme CSS and row and column backgrounds count. Text over a gradient is measured against its worst colour stop. When the site has a dark mode the editor can preview, contrast is checked in both modes, and Go to switches the preview to the mode the problem shows in. | |
| `contrast-image` | Suggestion | Text over a background image, whose contrast can't be measured: check it by eye. | |
| `img-alt-missing` | Problem | An image with no `alt` attribute. `alt=""` is allowed: it marks the image as decorative. | Add a description… (the image dialog) |
| `img-alt-unhelpful` | Problem | Alt text that is a file name (`IMG_1234.jpg`, `DSC0042`, the image's own file name) or a placeholder word ("image", "picture", "photo"). | Change the description… |
| `heading-empty` | Problem | A heading with no text. | |
| `heading-start` | Problem | A content heading above the `headingStart` level (by default an h1, which belongs to the page's title outside the editor). | Make it heading 2 |
| `heading-skipped` | Problem | A heading more than one level below the one before it (h2 then h4), or a first heading below the start level. Levels run on through the page, across columns. | Make it heading N |
| `link-empty` | Problem | A link with no text, `aria-label`, image alt text or title. | Edit link… |
| `link-vague` | Problem | Link text such as "click here", "here", "read more", "more" or "link". | Edit link… |
| `link-same-text` | Problem | The same link text going to different addresses. | Edit link… |
| `link-javascript` | Problem | A `javascript:` link. | Edit link… |
| `table-no-header` | Problem | A table with no header cells (`th`). Tables marked `role="presentation"` are left alone; telling layout tables apart is out of scope. | Make the first row headers (`th scope="col"` in a `thead`) |
| `embed-no-title` | Problem | An `iframe` or `embed` in a text column with no `title` (or `aria-label`). | |
| `list-fake` | Suggestion | Typed bullets or numbers ("• item", "1) item") on two or more paragraphs in a row, or lines of one paragraph, instead of a real list. | |
| `text-long` | Suggestion | A paragraph of more than 150 words (`LONG_PARAGRAPH_WORDS`). | |
| `text-caps` | Suggestion | Five or more words in a row in capitals (`ALL_CAPS_WORDS`); acronyms on their own are fine. | |

Problems fail a check people rely on; suggestions are advice, shown with "Suggestion:" and counted apart. The panel opens with focus on **Check again**, and the result is announced ("4 problems found", "No problems found, 1 suggestion"). When the page changes, the panel says so until it is checked again. Escape or the close button closes the panel and returns focus to where it was. On a narrow editor the panel covers the canvas, so Go to closes it first; Mod+; then C (or Check page… again) brings it back, checked afresh.

Code rows and columns aren't checked, and neither is anything outside the editor. It is a quick check, not a full accessibility audit: whether alt text is accurate, the reading order, colour used as the only cue and so on still need a person. The image dialog asks for alt text unless the image is marked decorative.

## Keyboard shortcuts

**Keyboard help** (Mod+/) lists them all:

| Action | Keys |
| --- | --- |
| Undo / redo | Mod+Z / Mod+Shift+Z (also Ctrl+Y on Windows and Linux) |
| Bold, italic, underline | Mod+B, Mod+I, Mod+U |
| Strikethrough, subscript, superscript | Mod+Shift+X, Mod+,, Mod+. |
| Paragraph, Heading 1–6 | Mod+Alt+0, Mod+Alt+1…6 |
| Bulleted / numbered list | Mod+Shift+8 / Mod+Shift+7 |
| Quote (Enter on an empty line of a quote leaves it) | Mod+Shift+9 |
| Indent / outdent | Mod+] / Mod+[ |
| Nest a list item under the one before / take it out a level (out of the list from the top level; in the first item Tab does nothing and focus stays in the text: Escape leaves it) | Tab / Shift+Tab |
| Align left / centre / right / justify | Mod+Shift+L / E / R / J |
| Link | Mod+K |
| Select the column's text | Mod+A |
| Find and replace / replace | Mod+F / ⌥⌘F on macOS, Ctrl+H elsewhere |
| Next / previous match, in the find bar | Enter / Shift+Enter |
| Replace all, in the Replace with field | Mod+Enter |
| Move to the toolbar / back to the text | Alt+F10 / Escape |
| Leave the text for the column's handle, and back | Escape |
| Open a handle menu | Enter, Space or ↓ on the handle |
| Move a row or column / resize a column / duplicate / delete (on its handle) | Alt+arrow keys / Alt+Shift+← → / Mod+D / Delete |
| Image bar (an image selected) / back to the image | Alt+F10 / Escape, Tab or Shift+Tab |
| Embed bar (a video or embed selected) / back to it | Alt+F10 / Escape, Tab or Shift+Tab |
| Select the embed beside the caret / remove a selected one | Backspace, Delete, ← or → / Backspace or Delete |
| Table bar (caret in a table) / back to the text | Alt+F10 / Escape, Tab or Shift+Tab |
| Next / previous table cell (Tab in the last cell adds a row) | Tab / Shift+Tab |
| Clear formatting | Mod+\ |
| Block menu, add row, HTML source | Mod+; then B, R, H |
| Check page | Mod+; then C |
| Read aloud, dictate, assistant chat | Mod+; then S, D, A |
| Word count (announce), outline panel | Mod+; then W, O |
| Full screen (with the `fullscreen` option) | Mod+; then F |
| Keyboard help | Mod+/ |
| Block menu (on an empty line; / then Escape types a slash; the `slashMenu` option turns it off) | / |

**Mod** is ⌘ on macOS and Ctrl elsewhere. **Mod+; then a letter** is a two-step shortcut: press ⌘; (Ctrl+;), let go, then the letter. The editor shows which letters are on offer, and waits with no time limit; Escape, a click or leaving the window cancels. These replace ⌘⌥ combinations that browsers keep for themselves on macOS. Change the first key with the `chordKey` option (or turn them off with `false`); plugins give a command a letter with `chord`.
