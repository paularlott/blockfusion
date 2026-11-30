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
- **Delete** deletes.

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

## Images

- **Selecting.** Click an image, or select it from the keyboard with Shift+Arrow keys (with the caret beside it). The editor announces "Image: *alt text* selected. Press Alt+F10 for image tools."
- **Image bar.** A selected image gets a small `role=toolbar` labelled "Image", above it (over the top of a tall image, never over the text below) and kept inside the visible part of the canvas: Edit…, Align, Size, Replace… and Remove. Like the main toolbar it is one tab stop with a roving tabindex (Arrow keys, Home and End). Align and Size open menus (`menuitemradio`, the current choice checked).
- **Keys.** With an image selected, **Alt+F10** moves into the image bar; pressed again, it moves on to the main toolbar. **Escape** in the bar goes back to the image, still selected. The bar hides when the image is no longer selected or is removed, and while it scrolls out of sight (unless the bar has focus).
- **Resize handles** sit on the corners on the side the image grows towards (both sides when centred), and never over the canvas's own controls (handles, insert buttons). They are for a mouse or finger only (24px targets, hidden from screen readers). Keyboard users have the same sizes in the bar's Size menu and the image dialog. A drag is one undo step and is announced ("Image width 40% of the column"); Escape during a drag cancels it.
- **Every change** from the bar (align, size, replace, remove) is one undo step and is announced, and focus stays on the bar button used.
- **Image dialog.** It previews the image address as it is typed, picked or uploaded, and says in a `role=status` line inside the dialog whether it loaded ("Preview: 800 × 600 pixels.") or not. The width has a unit, % of the column or pixels, with a labelled select.

## Full screen

With the `fullscreen` option, the Full screen button (`aria-pressed`, also Mod+; then F) makes the editor fill the window. Everything else on the page is made `inert` until it is turned off, so Tab and screen readers stay in the editor, and the page behind doesn't scroll. The toolbar stays at the top and the content scrolls below it.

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

The add row dialog's layouts are radio buttons: arrow keys choose and Enter adds. Double-clicking a layout adds it too.

The HTML source dialog fills nearly the whole window. **Edit HTML…** in a text column's handle menu opens it for just that column; applying is one undo step, and focus goes back to the column's handle either way.

The assistant chat is a non-modal popover centred under the toolbar. Its **Expand** button (then **Shrink**) makes it as large as the window allows, for keyboard and touch users; with a mouse, its corner can also be dragged. The size is remembered for the session. On a narrow screen it is full width.

Invalid fields are marked with `aria-invalid` and `aria-describedby`, pointing at a message under the field that stays until the value is fixed; the first invalid field gets focus. There are no browser validation bubbles. The image dialog shows upload progress and errors inside the dialog, in a `role=status` line.

## Visual

- **Focus and targets.** Focus is always visible. Every control is at least 24×24px; toolbar buttons are 32px.
- **Themes.** Light and dark follow `prefers-color-scheme`. The host can override this with `theme` or a `data-theme` attribute on an ancestor.
- **Contrast.** `test/contrast.test.ts` checks every colour token pairing numerically for AA, in both themes.
- **Forced colours.** Pressed, focus and disabled states use system colours, in the toolbar and on the canvas handles.
- **Focus not obscured.** Handles and columns brought into view stop below the sticky toolbar. On narrow screens the toolbar is not sticky.
- **Text focus.** A column being typed in has a two-tone ring, so it shows on light and dark rows.
- **Reduced motion.** Transitions are turned off.

## Contrast checker

The Contrast checker (in the toolbar's Help menu) lists problems, each with a "Go to" button:

- text below WCAG AA contrast (4.5:1, or 3:1 for large text), measured on the rendered canvas so theme CSS and row and column backgrounds count; text over a gradient is measured against its worst colour stop, and text over a background image is flagged to check by eye. When the site has a dark mode the editor can preview, contrast is checked in both modes, and "Go to" switches the preview to the mode the problem shows in;
- images without alt text (or with placeholder alt text);
- skipped or empty heading levels;
- links without text.

It is a quick check, not a full accessibility audit. The image dialog asks for alt text unless the image is marked decorative.

## Keyboard shortcuts

**Keyboard help** (Mod+/) lists them all:

| Action | Keys |
| --- | --- |
| Undo / redo | Mod+Z / Mod+Shift+Z, Ctrl+Y |
| Bold, italic, underline | Mod+B, Mod+I, Mod+U |
| Strikethrough, subscript, superscript | Mod+Shift+X, Mod+,, Mod+. |
| Paragraph, Heading 1–6 | Mod+Alt+0, Mod+Alt+1…6 |
| Bulleted / numbered list | Mod+Shift+8 / Mod+Shift+7 |
| Quote | Mod+Shift+9 |
| Indent / outdent | Mod+] / Mod+[ |
| Align left / centre / right / justify | Mod+Shift+L / E / R / J |
| Link | Mod+K |
| Image bar (an image selected) / back to the image | Alt+F10 / Escape |
| Clear formatting | Mod+\ |
| Block menu, add row, HTML source | Mod+; then B, R, H |
| Read aloud, dictate, assistant chat | Mod+; then S, D, A |
| Block menu (on an empty line; / then Escape types a slash; the `slashMenu` option turns it off) | / |

**Mod** is ⌘ on macOS and Ctrl elsewhere. **Mod+; then a letter** is a two-step shortcut: press ⌘; (Ctrl+;), let go, then the letter. The editor shows which letters are on offer, and waits with no time limit; Escape, a click or leaving the window cancels. These replace ⌘⌥ combinations that browsers keep for themselves on macOS. Change the first key with the `chordKey` option (or turn them off with `false`); plugins give a command a letter with `chord`.
