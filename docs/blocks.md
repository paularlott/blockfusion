# Blocks

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/blocks-dark.png">
		<img src="images/blocks-light.png" alt="Add a block, over the page: a search box, a category list, the number of blocks, and cards with a preview of each block's layout, its name and a short description" width="900">
	</picture>
</p>

A block is one or more rows of columns, described as data rather than markup, so it is written once and rendered for whichever framework is active when it is inserted:

```json
{
	"id": "text-image",
	"name": "Text and image",
	"category": "Text",
	"description": "Text on the left, image on the right.",
	"thumbnail": "/img/text-image.png",
	"rows": [
		{
			"className": "highlight",
			"cols": [
				{ "span": 6, "html": "<h2>Tell the story</h2><p>…</p>" },
				{ "span": 6, "html": "<img src=\"/img/photo.jpg\" alt=\"…\">" }
			]
		},
		{ "raw": "<iframe src=\"…\" title=\"Map\"></iframe>" }
	]
}
```

- `span`: a number of columns from the md breakpoint up, so columns stack on phones. An object such as `{ "base": 12, "sm": 6, "md": 4 }` sets each breakpoint (`base`, `sm`, `md`, `lg`, `xl`, `xxl`).
- Spans count in a 12 column grid unless the block sets `"columns"` (e.g. `"columns": 24`). They are rescaled to the editor's grid on insert.
- A column with `"kind": "raw"` holds verbatim HTML/JavaScript. A row written as `{ "raw": "…" }` is a raw row.
- `"reverse": true` on a row puts its last column on top when the columns stack on narrow screens (see [Stacking order](frameworks.md#stacking-order)).
- `className`, `id`, `style` and `tag` can go on a row or a column, and any other attributes go in `attrs`.
- Ids and kinds are optional. `category`, `description` and `thumbnail` are optional too; without a thumbnail, the block menu shows the block as it will look (see below).
- `rows` may also be a string of HTML in any known framework. It is detected and converted on insert, which is handy for pasting existing markup, but the JSON form is the one to write by hand.

The block menu shows each block as it will be inserted: rendered for the active framework, in the canvas's stylesheets, body class and colour mode, then scaled to its card. Each preview is a sandboxed frame with no scripts, so code in a block never runs there, and it loads when its card scrolls into view. The schematic (a bar a row, split by span) shows until it loads, and always with `blockPreviews: false`.

In the block menu, click a block (or press Enter on it) to add it after the current row, or drag it onto the page: a line shows where it will go, above or below the row under the pointer. Rows can be moved afterwards from their handle menu (or Alt+Up / Alt+Down).

There are three ways to supply blocks:

- the `blocks` option, as an array;
- the `blocksUrl` option, pointing at a JSON array;
- `editor.addBlocks([...])`, from code or a plugin.

The block list updates live, and fresh ids are assigned on insert. Use the neutral button and visibility classes so blocks look right in every framework.

A block whose id is already in the list replaces the earlier one (it moves to the end of the list). To change or drop built-in blocks, turn them off with `defaultBlocks: false` and pass the ones you want in `blocks`: they are exported as `BlockFusion.DEFAULT_BLOCKS`, and `BlockFusion.placeholder(width, height, label)` gives the grey placeholder picture they use. With no blocks from any source, Block… isn't offered.

The 14 built-in blocks are:

- hero
- heading and introduction
- text and image
- image and text
- two text columns
- three features
- four figures
- call to action
- quote
- image gallery
- questions and answers
- pricing
- team
- contact details
