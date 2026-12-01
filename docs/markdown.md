# Markdown columns

A column can be written in Markdown instead of rich text. The page still holds HTML: the
Markdown is turned into HTML when you leave the column, and back into Markdown when you
return to it. Visitors, the CMS and every other part of the editor only ever see the HTML.

Markdown columns are off by default. Turn them on with `markdown: true` (see [Options](#options)).

## Using it

- **Tag a column.** Open the column's menu (its handle, or Tab to it and press Enter) and choose
  **Edit as Markdown**. The content doesn't change. **Edit as rich text** takes the tag off
  again. Each is one undo step.
- **Edit.** Click or Tab into a Markdown column and its content is replaced by a plain text area
  in a fixed-width font, holding the column as Markdown. Typing, spell checking, input methods,
  phone keyboards and the text area's own undo all work as usual.
- **Leave.** Click or Tab anywhere else, or press Escape (which moves to the column's handle, as
  in a rich text column). The Markdown is rendered and shown as normal content. The change is one
  undo step, "Edit Markdown", and undo puts the column's HTML back exactly as it was.
- **Nothing changed, nothing changes.** If you leave with the Markdown as it was, the column's
  HTML is kept byte for byte, even where the Markdown would render it differently (`<b>` stays
  `<b>`).
- **Undo in the text area.** Ctrl+Z (⌘Z) undoes your typing there. With nothing typed yet, it is
  the editor's undo, so it can undo the last Markdown edit of the column.

## The toolbar in a Markdown column

While the text area has focus, the text tools that mean something in Markdown act on the text:

| Tool | In Markdown |
|---|---|
| Bold, Italic (and strikethrough, Mod+Shift+X) | wrap the selection in `**`, `*` or `~~` (again to take them off) |
| Link | the link dialog (address, text, title), then `[text](address "title")` |
| Text style: Paragraph, Heading 1-6 | the `#` prefix of the selected lines |
| Text style: Preformatted | ``` fences round the selected lines (again to take them off) |
| Bulleted list, Numbered list, Quote | `- `, `1. ` or `> ` before each selected line (again to take them off) |

Their shortcuts work too (Mod+B, Mod+I, Mod+Alt+2 and so on). The other text tools (fonts,
colours, underline, alignment, inserts) are unavailable in a Markdown column: they are disabled,
and their tooltip and description say so. Raw HTML can still do what Markdown can't (see below).

## What is written as Markdown

The column's HTML is written as CommonMark, with GitHub's pipe tables and `~~strikethrough~~`:
paragraphs, headings, bold and italic, code, links (with a title), images (alt text, address,
title), bulleted and numbered lists (with a start number, nested), block quotes, dividers, code
blocks (fenced, with the language from `class="language-…"`), hard line breaks (a backslash at
the end of the line), and simple tables: a header row, no merged cells, no caption, cells on one
line, and no classes beyond what Insert › Table gives (left, centre and right alignment are kept).

**Everything else stays as HTML** inside the Markdown, exactly as written: elements with a class,
style, id or other attributes (a centred paragraph, a button link, a responsive image),
underline, sub and superscript, colours, embeds and videos, figures, and tables Markdown can't
say. CommonMark allows HTML blocks and inline HTML, so they come back unchanged. Text inside
inline HTML is still Markdown, so `<span class="lead">some *text*</span>` keeps its emphasis.

Characters Markdown would read as formatting (`*`, `_`, `[`, a `#` or `1.` at the start of a
line, and so on) are escaped with a backslash, so text always comes back as it was. Each block is
checked by rendering its Markdown again: one that wouldn't come back the same is written as HTML
instead.

Empty paragraphs have no Markdown and are dropped when a column is edited.

## What Markdown becomes

You can type the Markdown people commonly use: ATX (`#`) and underlined headings, `*`, `_`, `**`
and `__`, backtick code, fenced and indented code blocks, lists with lazy continuation lines,
block quotes, autolinks (`<https://…>`), reference links (`[text][label]` with `[label]: url`),
hard breaks (two spaces or a backslash at the end of a line), and HTML blocks and inline HTML.

The HTML goes through the same steps as Edit HTML… on a column: the framework's classes are
mapped (a Markdown table gets the classes Insert › Table gives, Bootstrap's `table` for example),
and code a text column can't hold isn't passed through: `<script>`, `<style>` and the other tags
in GitHub's tag filter are shown as text. With `codeBlocks: false`, an iframe from a site that
isn't allowed is shown as text too.

Once a Markdown column is edited, its HTML is what the Markdown renders to: `<b>` becomes
`<strong>`, `<i>` becomes `<em>`, and whitespace between blocks may change. Columns that aren't
tagged, and tagged columns left unchanged, are never rewritten.

## Options

| Option | Default | |
|---|---|---|
| `markdown` | `false` | `true` turns Markdown columns on: Edit as Markdown in the column menu. While it is off, columns already tagged are edited as rich text and keep their tag. |
| `markdownColumns` | `false` | New empty columns start as Markdown columns: new rows (Add row, Insert row above or below), Add column, and the empty columns of an inserted block. A block's own content stays rich text, and the empty page's typing area (rich text as soon as you type) is unchanged. |

## In the saved HTML

A Markdown column starts with a comment; what follows is ordinary HTML:

```html
<div class="col-md-6">
	<!--bf:md-->
	<h2>Opening hours</h2>
	<p>Monday to <strong>Friday</strong></p>
</div>
```

The comment follows the `rawMarkers` option: with `rawMarkers: false` it isn't written, and the
column loads as rich text. In the model (`getDoc()`), a Markdown column has `markdown: true`;
a block can set it on a column too (`{ html: '', markdown: true }`).

## While a Markdown column is open

`getHTML()`, the form's textarea and drafts include what has been typed so far, rendered on
demand. Find and replace, Check page, the word count and the outline read the columns' HTML, so
they see a Markdown column as it was when its text area opened. A structural change (moving the
column, Edit HTML…, undo) closes the text area first, keeping what was typed as its own step.
