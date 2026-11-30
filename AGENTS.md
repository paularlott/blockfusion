# AGENTS.md

Guidance for coding agents working on BlockFusion. `README.md` is the overview and `docs/` the
user-facing reference (options, API, frameworks, blocks, plugins, dictation, read aloud, the AI
assistant, accessibility). Update the page in `docs/` that covers what you change. `ARCHITECTURE.md` explains the
design. This file covers the conventions and pitfalls that matter when changing the code.

## Commands

```sh
npm run build       # dist/ (esbuild): run after any src change, dist is committed
npm run typecheck   # tsc --noEmit
npm test            # vitest + jsdom
npm run test:e2e    # Playwright, real browsers (after a build); see docs/development.md
```

All of these must pass before a commit. The demos use the built `dist/`, so rebuild before
checking anything in a browser, and serve them with `npm run demo` (they fetch files, which
doesn't work from `file://`). After changing `extensions/ai`, build it too
(`npm --prefix extensions/ai run build`).

## How the editor is put together

- **Neutral model is the source of truth** (`src/model`): a `Doc` of rows, each with columns
  and their spans (base/sm/md/lg/xl/xxl). Framework classes exist only at the edges: a
  converter turns them into the neutral model on load (`parse`) and back on save (`render`).
  Never store framework classes in the model, and never branch on the framework outside
  `src/converters`.
- **Never assume 12 columns.** Spans count in the document's grid (`columnsOf(doc)`,
  `editor.columns`). Pass the grid size to the span helpers, and rescale with `scaleSpan` /
  `scaleRows` when content crosses grids.
- **Every change goes through the history.** Structural changes use
  `editor.apply(label, draft => ...)`. Text changes are transactions:
  `editor.edit(label, tr => ..., opts)` (`src/edit/transaction.ts`): `fn` changes the
  column's DOM, marks what it changed (`tr.touch`, `tr.created`) and sets the selection
  (`tr.setSel`, positions from `src/edit/position.ts`); the editor normalises only the
  touched blocks, writes the selection once, serialises the column and records one undo
  step with the selection before and after. `editor.runText(label, (doc, content, colId)
  => ...)` is the compatibility wrapper for plugins that edit the DOM and its selection
  directly (changes are picked up by a MutationObserver). Don't mutate the canvas DOM or
  `editor.doc` directly.
- **The editing core is the editor's, not the browser's** (`src/edit`, see ARCHITECTURE.md
  "Editing core"). No `execCommand` that changes content and no `queryCommandState` /
  `queryCommandValue` anywhere in `src`: `test/source-layout.test.ts` fails on one (the only
  call left is `defaultParagraphSeparator` at canvas start-up). What a tag is comes from one
  place, the schema's role table (`src/edit/schema.ts`: `roleOf`, `isAtom`, `leafBlockOf`, ...);
  don't add another list of block tags. Text edits and history use `Pos`/`Sel` from
  `src/edit/position.ts` (counted in a leaf's units, a `<br>` or inline atom being one), never
  DOM offsets kept across an edit. Text history entries hold the column's saved HTML before and
  after with the selection, not a copy of the document.
- **The round trip is strict.** A block nobody edited is saved byte for byte as it was (the
  author's `<b>`, `&nbsp;`, empty paragraphs, trailing `<br>`, `style=""`), in a column where
  another block was edited too. Canonical tags, merged marks and placeholders come from the
  normaliser (`src/edit/normalise.ts`, rules N1-N10) in the blocks an edit touched only. Never
  add a pass that rewrites the whole column, on an edit or on read-back.
- **Content is read back through `editor.readCol()`** (`serialiseCol`, block by block with a
  cache), which strips only editor-only markup (UI attributes, empty typing lines, the
  placeholder `<br>` of an empty cell).
- **Inline formatting** goes through `src/edit/runs.ts` (`addMark`, `removeMark`, `setStyle`,
  `clearMarks`, `addLink`) and the stored marks of `src/edit/marks.ts`; toolbar state reads
  `currentMarks(editor)` (`src/commands/marks.ts`). Insert text with `insertText(tr, text)` from
  `src/edit/dom.ts`: its plain-text hook (`plainTextMarks`) gives the text the stored marks that
  apply.
- **The canvas is a same-origin iframe** carrying the site's own stylesheets, so content looks
  as it will on the site. Selection lives in the iframe document. The stored selection is
  `canvas.sel` (a `Sel`, recorded on selectionchange, so it survives a dialog taking focus);
  `canvas.currentSel()`, `canvas.range` and `canvas.selectionCol` read it (the live one when
  the canvas has focus) and `canvas.restoreSelection()` puts it back. Nothing that runs on
  selectionchange may change the DOM: caret repair after navigation is `src/edit/nav.ts`
  (key release, pointer up). Input events go through `editor.input` (`src/edit/input.ts`), a
  table of handlers by `inputType`; what no handler takes is the native route (the browser
  types inside a text node, the editor normalises and records it at `input`).
- **Structural edits are the editor's.** Enter, line breaks, deletes at block edges and over
  ranges, cut, paste, drop and block inserts are made with the primitives in `src/edit/dom.ts`
  (`splitBlock`, `insertLineBreak`, `deleteRange`, `joinBackward`/`joinForward`,
  `insertText`, `insertFragment`, `insertBlockAtom`) inside `editor.edit`;
  `src/edit/structural.ts` routes the input, clipboard and drop events to them. Use them for
  new inserts and deletes rather than DOM ranges. Enter in a cell of bare text inserts `<br>`;
  typing or pasting over a selected atom (embed, divider, image) replaces it (owner decisions).
- **Typing is mostly the browser's, spaces are the editor's** (`src/edit/typing.ts`). Never
  turn an existing U+00A0 into a space or back: only the provisional space the editor wrote is
  ever changed. Insert text with `editor.insertText(text)` (or `insertText(tr, text)` in a
  transaction), content with `editor.insertContent(html)`; no `execCommand`. Nothing may change
  the canvas DOM or selection while `editor.composing` is true, and nothing invisible
  (zero-width characters) may be written into content.
- **Plugins** register commands, toolbar items and menu items through the editor API:
  `registerCommand`, `addToolbarItem`, and `addHandleAction` for the row and column menus.
  Built-in features are plugins too (`src/plugins`). Add a feature as a plugin, not by
  special-casing the editor.
- **The media provider** (`editor.media`) is optional. Every file-picking feature must still
  work with a typed URL when it's absent.

## The AI assistant

- **It stays out of the core.** The assistant's UI and `completionsAssistant` are in their own
  bundle (`src/assistant`, `src/plugins/assistant.ts`); in-browser models are a separate package
  (`extensions/ai`). Nothing in `blockfusion.js` may import them.
- **Providers are interchangeable.** The editor only calls `rewrite`, `chat` and
  `describeImage` (`AssistantProvider` in `src/types.ts`). Prompts for server models are built in
  `src/assistant/completions.ts`; the relay (`examples/relay.mjs`) must stay a pass-through.
- **Model output is untrusted.** HTML from a model goes through `sanitizeHtml`
  (`src/assistant/sanitize.ts`); marked text through `rebuild` (`src/assistant/marked.ts`), which
  only makes `strong`, `em`, `code`, `br` and clones of the original elements. Never insert a
  reply as HTML any other way.
- **Small models are unreliable.** Rewrite each paragraph separately, and don't rely on a model
  keeping marks or structure; check what came back (as `rebuild` does) and tell the author what
  couldn't be kept.

## Styling

There are two separate style layers. Don't mix them.

- **Editor chrome** (`src/styles/blockfusion.css`): toolbar, menus, dialogs. Classes are
  `bf-*`, colours only through the `--bf-*` tokens, which have light and dark values (OS
  preference, `theme` option or `data-theme`). `test/contrast.test.ts` checks every token
  pairing for AA numerically. Extend it when you add a pairing, and never tune a colour by
  eye.
- **Canvas affordances** (`src/ui/canvas-css.ts`): row and column handles, outlines, the
  "Go to" ring. These sit inside the site's page, so:
  - colours are fixed (they follow the site, not the editor theme) and must meet 3:1
    against both white and black, or carry a light and a dark ring;
  - site CSS is hostile (fusionCSS sets `.row [class*=span-] { position: static }` and
    `button:hover { background: transparent }`), so properties an affordance depends on
    are `!important`;
  - anything the editor draws over content is an overlay outside the column content (see
    `canvas.flash()`), never a class or element added to the content itself. Otherwise it
    can leak into the saved HTML.
- Keep `forced-colors` and `prefers-reduced-motion` rules up to date for anything new in
  either layer.
- The editor's `theme` and the site's colour mode are separate. The canvas iframe's
  `color-scheme` is set from the site colour mode (`canvas.setColorMode`), so a dark editor
  never darkens the page being edited.

## Accessibility (AA or better)

- Every control is a real button or input, reachable by keyboard, with a visible focus ring
  and an accessible name. Toolbar and menus follow the WAI-ARIA toolbar and menu patterns
  already in `src/ui/toolbar.ts` and `src/ui/menu.ts`. Reuse them.
- Dialogs go through `openDialog()` (`src/ui/dialog.ts`). It handles labelling, the focus trap,
  Escape and returning focus (including back into the canvas). Use `field()` and `input()`
  so labels and hints are wired up.
- Announce structural changes with `editor.announce()`: after a move, delete or insert, the
  user must hear what happened.
- Don't use colour as the only signal. Pair it with text (see the contrast status in the
  colour dialog).
- Check page (`src/plugins/checker.ts`) measures contrast on the rendered canvas with
  `src/a11y/contrast.ts`; its other rules are pure functions in `src/a11y/page-check.ts`
  (unit-tested in jsdom). Rule ids are public API: don't rename them. It is a quick check, not an audit. Don't describe it as more than
  that in UI text.

## Converters

- A converter implements detect, parse and render for one framework. Generic grid behaviour
  lives in `grid.ts` and class mapping in `classmap.ts`. New frameworks reuse them.
- Round trips are tested: framework A → model → framework A must be lossless, and A → B must
  keep the layout. Add the new framework to those tests (`test/converters.test.ts`).
- Breakpoints map by name, not pixel width (see Known limitations in `docs/development.md`). Document
  any new lossy mapping there.

## Testing in a browser

Unit tests run in jsdom, which has no layout. Anything involving layout, computed styles,
selection or handles needs a real browser: open `demo/index.html` (headless Chrome or Edge
over CDP works) and switch frameworks. Handle and overlay bugs often show up under only one
framework's CSS.

## Commits

- `main` branch. Don't push unless asked.
- Messages describe the change for a human reader. No AI or tool attribution lines.
- Commit the rebuilt `dist/` with the source change.
