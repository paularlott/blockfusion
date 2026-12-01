<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
		<img src="docs/images/logo.svg" alt="BlockFusion" width="400">
	</picture>
</p>

<p align="center">An accessible WYSIWYG page editor built on rows, columns and blocks, that writes clean markup for your site's own CSS framework.</p>

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/images/editor-dark.png">
		<img src="docs/images/editor-light.png" alt="The BlockFusion editor: a toolbar above a restaurant page laid out in rows and columns, with a heading, a list, a picture and a table, the active row's handles showing and the word count below" width="900">
	</picture>
</p>

## Why BlockFusion

- **True WYSIWYG.** The page is edited inside your site's own stylesheets, in an iframe, so what you see is how it looks.
- **Your framework's markup.** Content is written as clean grid markup for fusionCSS, Bootstrap 3, 5 or 6, Foundation 5 or 6, Tailwind CSS or a plain CSS grid, and markup from any of them converts to the others.
- **Rows, columns and blocks.** Lay a page out in rows of columns, move and resize them, and insert ready-made blocks.
- **Built with accessibility in mind.** To WCAG 2.2 AA in light and dark, usable from the keyboard, with announcements for screen readers and a built-in page checker (contrast, alt text, headings, links, tables and readability). It is checked with automated tests and axe; see [Accessibility](docs/accessibility.md).
- **No dependencies.** One script and one stylesheet, no CDN, MIT licensed.
- **Optional extras.** Dictation and read aloud with the browser's speech APIs, and an AI assistant that rewrites text, describes images and changes the page on request, with models in the browser or on your server.

## Quick start

The built files are in `dist/`, so you don't need Node to use them.

```html
<link rel="stylesheet" href="dist/blockfusion.css">
<script src="dist/blockfusion.js"></script>

<form method="post">
	<textarea name="content"><div class="row"><div class="span-s12"><p>Hello</p></div></div></textarea>
	<button>Save</button>
</form>

<script>
	BlockFusion.create(document.querySelector('textarea[name=content]'), {
		converter: 'fusioncss',
		stylesheets: ['/theme/fusioncss.css', '/theme/site.css'],
	});
</script>
```

On a `<textarea>` the editor keeps the field up to date, so normal form posts just work. It's also an ES module (`dist/blockfusion.mjs`). See [Getting started](docs/getting-started.md).

## What it does

- **Layout:** add rows from a layout picker, then add, move, resize, duplicate and delete rows and columns, with spans per breakpoint and settings for backgrounds (colour, or an image with fit and position), class, id and attributes.
- **Rich text:** headings, fonts and sizes, bold, italic and the rest, lists, quotes, alignment, links (also as buttons), images, tables (with a table bar, Tab between cells, and table and cell properties: borders, colours, width, padding and alignment), videos and embeds from allowed sites, dividers, special characters and colour, an HTML source view, and paste cleaning for Word and Google Docs.
- **Word count and outline:** a status bar with the word count and reading time, and an Outline panel listing the page's headings to jump between.
- **Blocks:** a searchable block menu; blocks are data, so each one renders for whichever framework is active.
- **Markdown columns** (opt-in, `markdown: true`): tag a column to write it in Markdown; it is saved as HTML, and HTML Markdown can't say stays as it is. See [Markdown columns](docs/markdown.md).
- **Raw HTML and JavaScript** rows and columns, written out as they are and never run in the editor.
- **Find and replace** across the page's text, with match case, whole words and Replace all.
- **Check page:** accessibility and quality checks (contrast, alt text, headings, links, tables and more), each with Go to and, where it can, a quick fix.
- **Undo and redo** for structure and text, as one step per change.
- **Draft recovery:** unsaved changes are kept, encrypted with a key from your server (or on your server), and offered back after a crash or a failed save. See [Draft recovery](docs/drafts.md).
- **Site colour modes:** when the site has a dark mode, the editor previews the page in it.
- **Skins:** the default look, glass, compact or high contrast, each in light and dark (see [Options](docs/options.md#skins)).
- **Extensible:** add frameworks, blocks, toolbar items, commands, menu items and a code editor, and connect your own file manager.

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/images/table-bar-dark.png">
		<img src="docs/images/table-bar-light.png" alt="The table bar above a table: Row, Column, Headers and Properties menus and a bin icon, with the Properties menu open" width="440">
	</picture>
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/images/find-dark.png">
		<img src="docs/images/find-light.png" alt="Find and replace: the find bar under the toolbar with a search, its count and a replacement, and the current match marked in the page" width="440">
	</picture>
</p>

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/images/skins-dark.png">
		<img src="docs/images/skins-light.png" alt="The four skins side by side, each with the Insert menu open: default, glass (translucent over a colourful page), compact and high contrast" width="900">
	</picture>
</p>

## AI assistant

<p align="center"><img src="docs/images/assistant.png" alt="Improve writing: the assistant's suggestion for a paragraph in a dialog over the page, ready to edit, with Cancel and Replace text" width="700"></p>

The optional assistant fixes or rewrites the selected text and keeps its formatting, suggests alt text for images, and in its chat changes the page on request ("add a row with 3 columns"). Every change is shown first and can be undone. It can use:

- **models in the browser** (the `blockfusion-ai` extension), so nothing leaves the device; or
- **any OpenAI-compatible model on your server** (`completionsAssistant`), with your backend relaying the requests.

See [AI assistant](docs/ai-assistant.md).

## Documentation

- [Getting started](docs/getting-started.md)
- [Options](docs/options.md) and [API](docs/api.md)
- [Frameworks and converters](docs/frameworks.md)
- [Blocks](docs/blocks.md), [Media provider](docs/media.md), [Videos and embeds](docs/embeds.md) and [Plugins](docs/plugins.md)
- [Markdown columns](docs/markdown.md)
- [Dictation and read aloud](docs/speech.md)
- [Draft recovery](docs/drafts.md)
- [AI assistant](docs/ai-assistant.md)
- [Accessibility](docs/accessibility.md)
- [Development](docs/development.md), including known limitations
- [Architecture](ARCHITECTURE.md)

## Demos

Serve the repository (`npm run demo`, then open http://localhost:8080/demo/):

- `demo/index.html`: the editor, with a framework switcher, light and dark, and the output;
- `demo/skins.html`: the four skins, in light and dark, over a colourful page;
- `demo/ai.html`: the assistant with models in the browser;
- `demo/ai-server.html`: the assistant with a model on a server (a local Ollama).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests need the shared [Contributor License Agreement](CONTRIBUTOR_LICENSE_AGREEMENT.md), signed once for every project under [github.com/paularlott](https://github.com/paularlott); a GitHub check confirms it on each pull request. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence

BlockFusion is released under the [MIT License](LICENSE.txt). Copyright (c) 2026 Paul Arlott.
