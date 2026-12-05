# Options

| Option | Default | Description |
| --- | --- | --- |
| `converter` | `'fusioncss'` | Output and editing framework: `fusioncss`, `bootstrap3`, `bootstrap5`, `bootstrap6`, `foundation5`, `foundation6`, `tailwind`, `cssgrid`, or any registered id. |
| `columns` | the converter's (12) | Columns in the site's grid, for a build with another count (fusionCSS `@numColumns`, Bootstrap `$grid-columns`, ...). See [Grid size](frameworks.md#grid-size). |
| `siteTheme` | see [Site colour modes](frameworks.md#site-colour-modes) | How the site switches light/dark, so the canvas can preview both. `false` turns the preview off. |
| `colorMode` | `'light'` | Colour mode the canvas starts in when the site has one. |
| `stylesheets` | `[]` | Stylesheet URLs loaded into the canvas: theme CSS, framework CSS or a Tailwind build. |
| `bodyClass` | `''` | Class for the canvas `<body>`, e.g. `container`. |
| `canvasCss` | `''` | Extra CSS for the canvas, added after the stylesheets. |
| `value` | textarea value or element HTML | Initial HTML. Markup for any known framework is detected and converted. |
| `blocks` | `[]` | Extra blocks (see [Blocks](blocks.md)). |
| `blocksUrl` | none | URL of a JSON array of blocks, fetched on start. |
| `defaultBlocks` | `true` | Include the 14 built-in blocks. |
| `blockPreviews` | `true` | Show each block in the block menu as it will look: drawn in the canvas's stylesheets, framework and colour mode, and scaled down. `false` shows a drawing of its columns instead. A block's `thumbnail` is used either way. |
| `media` | none | A [media provider](media.md). |
| `fonts` | four defaults | `[{ name, value }]` for the font menu. `value` is a CSS `font-family`. |
| `fontSizes` | five defaults | `[{ name, value }]` for the size menu. `value` is a CSS length. |
| `linkStyles` | the framework's own | `[{ name, value }]` for the Style choice in the link dialog, `value` being the classes to add (`'btn btn-primary'`). Replaces the framework's list (see [Link styles](frameworks.md#link-styles)); `[]` hides the choice. A plain link is always offered. |
| `tableStyles` | the framework's own | `[{ name, value }]` for the Style choices in Table properties, `value` being the classes to add to the table (`'table-striped'`). They are on/off choices that combine. Replaces the framework's list (see [Table styles](frameworks.md#table-styles)); `[]` hides the choice. |
| `specialChars` | none | `[{ name, value }]` of extra characters for Insert > Special character…, shown under "More characters" and found by their name when searching. |
| `colors` | 20 defaults | `[{ name, value }]` for the Text colour and Highlight palettes, shown in rows of five (use a multiple of five for full rows). The defaults are five hues as a pale tint, the colour and a dark shade, then greys from white to black: they include pale colours for highlights, so not every one is readable as text on white. The custom colour dialog and Check page show the contrast. |
| `theme` | `'auto'` | The editor's own light/dark. `'auto'` follows a `data-theme="light\|dark"` attribute on an ancestor, then `prefers-color-scheme`. `'light'` or `'dark'` forces one. It doesn't change how the page being edited looks (see `siteTheme`). |
| `skin` | `'default'` | The look of the editor's toolbar, menus, dialogs and panels: `'default'`, `'glass'`, `'compact'` or `'contrast'` (high contrast). Independent of `theme`: every skin has a light and a dark. See [Skins](#skins). |
| `chordKey` | `'Mod+;'` | First key of the two-step shortcuts (Mod+; then B opens the block menu). `false` turns them off. |
| `slashMenu` | `true` | Typing "/" on an empty line opens the block menu. `false` turns it off, for example for people who dictate, so saying "slash" types one. |
| `breakpoint` | `'md'` | Breakpoint that new layouts and resizes apply to (`sm`, `md`, `lg`, `xl` or `xxl`). Columns stack below it. |
| `height` | `'auto'` | `'auto'` grows the canvas with its content. Any CSS length fixes it and scrolls. |
| `minHeight` | `'320px'` | Minimum canvas height in auto mode. |
| `label` | `'Page editor'` | Accessible name of the editor region. |
| `rawMarkers` | `true` | Wrap raw code in `<!--bf:raw-->…<!--/bf:raw-->` so it's recognised again on load. |
| `fluidImages` | `true` | Give inserted, uploaded and edited images the framework's fluid image class (`img-fluid`, `img-responsive`, `bf-img`, ...) so a large image shrinks to fit its column. See [Frameworks](frameworks.md). |
| `toolbar` | all items | Toolbar item ids in order, with `'\|'` for a separator. |
| `codeEditor` | textarea | A code editor factory (see [the Ace example](plugins.md#code-editor-hook-eg-ace)). |
| `plugins` | `[]` | Extra [plugins](plugins.md). |
| `lang`, `dir` | page values | Language and direction of the content, set on the canvas. |
| `notify` | the editor's toasts | `(message, kind, { key }) => remove?`: show the editor's messages with the page's own notifications. Return a function that removes the message. |
| `dictation` | `false` | `true`, or a speech provider, for the microphone button (see [Dictation](speech.md#dictation)). |
| `readAloud` | `false` | `true`, or `{ voice, rate }`, for the Read aloud button (see [Read aloud](speech.md#read-aloud)). |
| `fullscreen` | `false` | `true` adds a Full screen button (also Mod+; then F): the editor fills the browser window with its toolbar at the top, and the page behind is inert until it is pressed again. |
| `statusbar` | `true` | A status bar under the page with the word count and reading time ("1,234 words · 6 min read"), and "12 of 1,234 words selected" while text is selected. It isn't announced as you type; Mod+; then W (the Word count command) announces the figures. `false` removes the bar; `editor.wordCount()` and the command stay. |
| `debugEditing` | `false` | Check every text edit against the editing schema: after each edit the blocks it changed are validated and any problem goes to the console as an error. For development and tests. |
| `codeBlocks` | `true` | HTML and JavaScript code rows and columns. `false` takes away every way to add or edit code: the Insert and "+" menus, the handle menus' code actions, blocks containing code, and new code typed into the HTML source. Code already in the page stays, and can be previewed, moved and deleted. It shapes the editor only; check what the server accepts too. |
| `embeds` | YouTube and Vimeo | Videos and other embeds from allowed sites (Insert › Video or embed…, and a pasted video link on an empty line): `{ providers, builtin, paste }`. Allowed whatever `codeBlocks` says. `false` turns adding them off. See [Videos and embeds](embeds.md). |
| `htmlSource` | `true` | The HTML source view (toolbar) and Edit HTML… on a row or a column. `false` removes them all. |
| `markdown` | `false` | Markdown columns: `true` adds Edit as Markdown to the column menu. While it is off, columns already tagged are edited as rich text and keep their tag. See [Markdown columns](markdown.md). |
| `markdownColumns` | `false` | New empty columns (new rows, Add column, a block's empty columns) start as Markdown columns. |
| `headingStart` | `2` | The heading level the content starts at, for [Check page](accessibility.md#check-page). The page's title is usually an h1 outside the editor, so content headings above this level are flagged, and so is a first heading below it. Use `1` when the content holds the page's main heading. |
| `drafts` | off | `{ id, getKey }` or `{ id, store }`: keep unsaved changes as a draft and offer them back next time. Needs work on the server; see [Draft recovery](drafts.md). Also `ttl` (seconds, default 7 days, at most 30) and `debounce` (ms, default 2000). |
| `assistant` | none | An AI [assistant provider](ai-assistant.md). Needs the assistant bundle. |
| `assistantActions` | four defaults | The assistant's one-shot actions, `[{ id, label, prompt }]`; `[]` for none. |
| `assistantChat` | `false` | Offer the assistant's chat, when the provider can chat. |

## Skins

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/skins-dark.png">
		<img src="images/skins-light.png" alt="The four skins, each with the Insert menu open: default; glass, translucent over a colourful page; compact, with smaller buttons; and high contrast, with black borders and focus rings" width="900">
	</picture>
</p>

A skin changes how the editor's own chrome looks; `theme` still chooses light or dark, so each skin works in both. Change it later with `editor.setSkin(name)`, without recreating the editor. The page being edited isn't affected, except that the high contrast skin also strengthens the handles and outlines on the canvas.

- **`default`**: the standard look.
- **`glass`**: frosted glass, for an editor placed over a colourful page: translucent surfaces with a strong blur, a bright rim along the top edge, a soft sheen and large soft shadows, and rounded shapes. The toolbar is a rounded bar inside the frame; its buttons are round chips, frosted when pointed at or open and a solid accent chip when pressed; buttons in dialogs are pills, fields and cards rounded. On the page, the row and column handles and the "+" buttons are frosted chips (the accent chip when pointed at, focused or open), the resize grip a glass pill, the active row has a soft glow, and code placeholders and the empty page's prompt are frosted too. Floating surfaces (menus, popovers, dialogs, and the image, embed and table bars) are 65% opaque, so the page shows through them; the docked chrome (toolbar and find bar, side panels, status bar, draft notice) is 80% opaque, as it is always on screen with the page scrolling under it. The text, border and focus colours are chosen so contrast holds whatever is behind the most see-through surface, with its sheen or a chip on it (checked against it blended over white and over black), so muted text is close to the main text colour and the accent is deep in light and pale in dark; for the same reason a chip in dark is a near-solid raised tile rather than a white frost. The page's chips are two-tone (a light chip with a faint dark ring, or the reverse in a dark preview), so they show on white and on black. Everything, on the page too, turns solid when the user asks for reduced transparency, when the browser can't blur, and in forced colours.
- **`compact`**: denser, for small screens or a lot of tools: 28px toolbar buttons and menu items, tighter padding and 13px text. Targets stay at least 24×24px and text at least 12px.
- **`contrast`**: high contrast. Pure white or black surfaces, black or white text (7:1 or more), 2px borders, 3px focus rings set 2px clear of the control, underlined links, and black and white two-tone handles and outlines on the canvas.

A skin is a set of `--bf-*` colour tokens plus a few rules keyed off `data-bf-skin` on `.bf-editor` (see `src/styles/skins.css`). UI styled with the tokens and the shared classes (`bf-tbtn`, `bf-btn`, `bf-input`, `bf-menu`, ...) follows the skin by itself. A floating surface of a plugin's own can join the glass look with `background: var(--bf-float-bg, var(--bf-surface))` and `backdrop-filter: var(--bf-float-filter, none)`; a docked one uses `var(--bf-dock-bg, var(--bf-surface))` instead. A host can add a skin of its own: pass its name (lower case letters, digits and dashes) and style `.bf-editor[data-bf-skin="name"]`.

The toolbar sticks to the top of the window as the page scrolls, and an open side panel stays just below it. A host page with its own sticky bar sets the CSS variable `--bf-sticky-top` (on the editor or an ancestor) to that bar's height, so the toolbar sits below it.

The default toolbar ids are:

```
undo redo | block font size | bold italic underline textStyles color highlight clear |
ul ol outdent indent quote | align | link image dictate readAloud | insert preview |
find source outline assistant help fullscreen
```

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="images/insert-menu-dark.png">
		<img src="images/insert-menu-light.png" alt="The Insert menu open from the toolbar: Row… and Block… with their shortcuts, HTML or JavaScript…, then Table…, Video or embed…, Divider and Special character…" width="440">
	</picture>
</p>

The default order, in groups: Undo, Redo | Text style, Font, Size | Bold, Italic, Underline, Text colour, Highlight, More text styles, Clear formatting | Align, Bulleted list, Numbered list, Decrease indent, Increase indent, Quote | Link, Image, Insert | Find and replace, Outline, HTML source, Dictate, Read aloud | Preview, Full screen | Assistant, Help. Items that are turned off are left out, and a plugin's own button goes at the end of the tools group unless it says where. As ids: `undo redo | block font size | bold italic underline color highlight textStyles clear | align ul ol outdent indent quote | link image insert | find outline source dictate readAloud | preview fullscreen | assistant help`.

Some are menus: `textStyles` (strikethrough, subscript, superscript, and Capitalise, Uppercase and Lowercase), `align`, `insert` (Row…, Block…, HTML or JavaScript…, then Table…, Video or embed…, Divider, Special character… and what plugins add), `preview` (the width to show the page at, and Dark mode when the editor knows how the site switches) and `help` (Keyboard help and Check page…). Their commands and shortcuts work as before; to have one as its own button again, add it with `editor.addToolbarItem({ type: 'button', id: 'strike', command: 'strike' })` (the command ids are `strike`, `subscript`, `superscript`, `capitalise`, `uppercase`, `lowercase`, `blocks`, `addRow`, `addSpacer`, `addRaw`, `table`, `embed`, `divider`, `specialChar`, `colorMode`, `help` and `check`). `find` is Find and replace (see [Accessibility](accessibility.md#find-and-replace)) and `outline` the Outline panel; on a narrow toolbar both are in More tools. `dictate`, `readAloud` and `assistant` appear only when turned on; the assistant adds its button before `help`. Block… is offered only when blocks are set up: the built-in ones, the `blocks` option or `blocksUrl` (offered straight away, while it loads), or blocks added with `addBlocks()`.
