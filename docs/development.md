# Development

## Building and the demos

```sh
npm install
npm run build        # dist/blockfusion.js, .mjs, .css, -grid.css, -assistant.js and .mjs (esbuild)
npm run watch        # rebuild on change
npm test             # vitest + jsdom
npm run test:e2e     # Playwright: the built editor in real browsers (build first)
npm run typecheck    # tsc --noEmit
npm run demo         # serves the repo on http://localhost:8080; open /demo/
npm run screenshots  # the documentation's pictures in docs/images (build first)
```

The demo (`demo/index.html`) runs the editor on a textarea in a form. It has:

- a framework switcher (Bootstrap 5 and 6 and the Tailwind build have a dark mode, so the Preview dark mode toggle shows for them);
- a light/dark toggle;
- a demo media provider, whose uploads become data URLs;
- a "Show output" panel;
- blocks loaded from `demo/blocks.json`.

Everything loads locally:

- **Framework CSS.** `node scripts/vendor.mjs [fusionCSS dir] [axe.min.js]` fetches the framework stylesheets into `demo/vendor/` with `npm pack` (Bootstrap 3, 5 and 6 alpha 2, Foundation 5 and 6), builds the Tailwind CSS, and copies fusionCSS from a local checkout. The results are committed.
- **axe-core.** The script can also copy axe-core into `demo/vendor` for local accessibility testing; that file is git-ignored.

### Screenshots

The pictures in `docs/images` are taken by `scripts/screenshots.mjs` from the built editor, in Chrome (or Playwright's Chromium) at 1400×960 and twice the pixel density, on `scripts/screenshots.html`: a restaurant page in Bootstrap 5, with a drawn picture and no personal data. The assistant is shown with a stand-in provider, so no model is needed.

```sh
npm run build && npm run screenshots      # every picture, light and dark
npm run screenshots -- table find         # only those named: editor, skins, table, find, blocks, insert, image, assistant
```

The skins picture puts the four skins side by side, one picture a theme. Check the results by eye before committing them, and keep each under about 400 KB.

### Source layout

```
src/
  model/        neutral document model and pure operations
  converters/   generic grid converter, the eight frameworks, class mapping, detection
  history/      undo/redo with typing merge
  paste/        paste cleaning
  edit/         the editing core: schema, normaliser, positions, transactions, inline runs and
                stored marks, block transforms, structural primitives, the InputRouter, typing and
                input methods, caret navigation, the column serialiser (see ARCHITECTURE.md)
  commands/     the toolbar's commands on the editing core (marks.ts and inline.ts formatting,
                block.ts block types, lists, quotes and alignment, link.ts, image.ts, divider,
                tables, embeds) and structure commands
  plugins/      built-in plugins (formatting, insert, table, embeds, blocks, structure, source, find,
                outline, status bar, checker, help, history, full screen, drafts, dictation, read aloud,
                site theme) and the assistant's UI
  assistant/    assistant bundle: completionsAssistant, page tools, formatting marks, sanitising
  a11y/         contrast maths
  ui/           canvas, toolbar, menus, dialogs, the image, table and embed bars, live region, icons
  blocks/       built-in blocks
  styles/       editor chrome CSS
  editor.ts     the Editor class
  index.ts      public entry (global BlockFusion)
extensions/ai/  blockfusion-ai: localAssistant, models in the browser
examples/       relay.mjs, a backend for completionsAssistant
```

## Browser tests

The unit tests run in jsdom, which has no layout, real selection, clipboard or
pointer events. `e2e/` checks those with [Playwright](https://playwright.dev)
against the built `dist/`, on a bare page (`e2e/harness.html`) served for the
run:

- typing, formatting shortcuts, undo and redo, lists, the empty page;
- pasting (Word, plain text, unsafe HTML);
- dragging rows, resizing columns, the "+" buttons and handle menus;
- the image bar and image resizing, full screen, the `codeBlocks` and
  `htmlSource` options;
- videos and embeds: inserting, pasting a link, selecting, removing and
  editing;
- tables and the table bar, table and cell properties, find and replace,
  Check page, the outline and status bar, skins and draft recovery;
- axe (WCAG 2.2 A and AA) on the editor, the canvas, menus, a dialog and the
  colour palette, in light and dark, and keyboard routes;
- a size budget for `dist/` (gzip) and the speed of a 200-row page.

They run in five projects: `chrome` and `edge` (the browsers installed on the
machine), `firefox` and `webkit` (Playwright's own builds, as it can't drive
an installed Firefox or Safari; its WebKit is Safari's engine), and `phone`
(Chrome with a phone's screen and touch).

```sh
npx playwright install firefox webkit     # once
npm run build && npm run test:e2e
npm run test:e2e -- --project=webkit      # one browser
npx playwright show-report e2e-report     # the last run, with traces of failures
```

Paste tests send a paste event with the data attached; a scripted event can't
read the real clipboard. Check a real paste from Word by hand.

### Editing tests

The rich-text editing core (`src/edit`) has its own safety net:

- **Regression specs**, `e2e/regressions/r1..r5-*.spec.ts`: one test per bug
  found in the five rounds of testing, named by its id (`R5-3`), with the
  exact column HTML expected, the same in every browser. All pass; a bug found
  later goes in as `test.fail()` with its id until it is fixed.
  `e2e/editing.ts` has the helpers (fixtures with the selection written
  in, the column's saved HTML, paste, undo all).
- **Selection markers**: fixtures and expectations carry the selection as
  `|` (caret), `[` (anchor) and `]` (focus), stored marks as a trailing
  `{+bold -italic}` (`test/edit/markers.ts`).
- **Level A tables** (vitest): `test/edit/<name>.table.ts` files of rows
  `{ name, html, op, expect, fail? }`, run by `test/edit/tables.test.ts`.
- **The browser matrix**, `e2e/matrix/`: contexts, selections and operations
  in `tables/`, oracles in `run.ts` (exact HTML, caret by a typed sentinel,
  locality, artefacts, invented styles, undo and redo, round trip, toolbar
  state, errors, clipboard). Tier T1 is the golden rows of
  `tables/golden.ts`, in every browser on every run; tier T2, the generated
  cross product, runs on request against a baseline of known failures:

  ```sh
  npx playwright test e2e/matrix/t1.spec.ts
  BF_MATRIX=t2 npx playwright test e2e/matrix/t2.spec.ts --project=chrome
  BF_MATRIX=t2 BF_MATRIX_UPDATE=1 npx playwright test e2e/matrix/t2.spec.ts --project=chrome   # rewrite the baseline
  ```

- **The invariant checker**, `test/edit/invariants.ts` (with the schema
  check in `test/edit/validate.ts`), is plain DOM code shared by vitest and,
  bundled into the page as `window.bfTest`, the browser tests.
- **Per-key cost**, `e2e/perf-baseline.spec.ts` against
  `e2e/perf-baseline.json` (10, 200 and 1,000 rows and a 1,500-paragraph
  column): `BF_PERF=compare npx playwright test e2e/perf-baseline.spec.ts --workers=1`
  (`BF_PERF=record` to record). Tracing is off in that file: a Playwright trace
  snapshots the whole page on every key, a cost that grows with the page. The
  recorded numbers are wall time a key including Playwright's round trip (about
  1.6 ms), so they only compare on the same machine; a slower scenario than the
  baseline by more than `BF_PERF_TOLERANCE` (1.25) plus `BF_PERF_NOISE` (5 ms: timings come in
  steps of about 1.7 ms, a frame) fails. WebKit's Enter on 1,000 rows is about 70 or 130 ms from
  run to run: WebKit lays out the whole canvas again whenever its auto height changes.

### Manual checks before a release

Input methods, keyboards on phones and real clipboards can't be driven by
the browser tests (the Chromium tests compose through the DevTools Protocol,
which is not a real input method). Before a release, check these by hand in
the demo (`npm run demo`), each with the result saved (Source view) and one
Undo afterwards taking back exactly what was typed:

- **Browsers:** Safari, Firefox and Chrome on macOS; Edge on Windows; Chrome on
  Android with Gboard; Safari on iOS.
- **Input methods**, each in every browser above that has it:
  - Japanese: romaji to kana to kanji, choosing a candidate with the arrow
    keys and Space, and cancelling with Escape.
  - Korean: jamo combining into syllables, and a syllable carried over to the
    next one as you type.
  - Chinese pinyin: a phrase chosen from the candidate list.
  - Dead keys (for example Option+E then E on a Mac for é, or a US
    International layout on Windows).
  - macOS press-and-hold accents (hold E, pick a number).
  - The emoji picker (Ctrl+Cmd+Space on a Mac, Win+. on Windows).
- **Where**, for each input method: in a paragraph, at the start of an empty
  paragraph, in a list item, in a table cell, in a table caption, with Bold
  turned on at the caret beforehand (the composed text must come out bold),
  and over a selection (it is replaced). Then Undo once: back to before the
  composition, with nothing else undone. No invisible characters in the
  saved HTML (search the source for `&#8203;` or a zero-width space).
- **Spaces:** a space at the end of a paragraph, two spaces between words,
  a space before and after a link and after bold text, and Insert › Special
  character › No-break space between "10" and "km": saved as `10&nbsp;km`,
  still after Undo and Redo and after typing next to it.
- **Android (Gboard):** Backspace at the start of a paragraph (joins it to
  the one before), Enter in the middle of a word (splits it, no `<div>`),
  an autocorrect replacement, swipe typing a few words, tapping a suggestion,
  and Backspace through a word the keyboard is still composing.
- **iOS and macOS:** autocorrect, text replacement (System Settings ›
  Keyboard › Text Replacements), a double space typing a full stop, and a
  spelling correction picked from the context menu.
- **Clipboard and drag:** real pastes from Word, Excel, Google Docs and a web
  page; dragging text from one column to another (one Undo puts it back).
- **Dictation** (Chrome or Safari, with a microphone): words appear grey while
  heard and settle into the text; "new line", "new paragraph" and "delete
  last" work; the grey words are never in the saved HTML.

## Known limitations

- **Input methods and phone keyboards are checked by hand.** The browser tests compose through the DevTools Protocol in Chromium only, and the `phone` project does not emulate a real keyboard: Japanese, Chinese and Korean input methods, dead keys, autocorrect and Android keyboards (whose edits can't be cancelled) need the manual checks above before a release.
- **WebKit lays out the whole canvas on Enter.** On a very long page (1,000 rows) Enter in WebKit costs 70 to 130 ms however little changed, because WebKit lays out the whole canvas again whenever its auto height changes. Typing is not affected, and other browsers stay under 10 ms.
- **Empty table cells.** A cell holding only a line break is saved empty (`<td></td>`), even in a block that wasn't edited: the editor can't tell an author's `<td><br></td>` from the placeholder that holds the caret.
- **Offsets, push and pull.** These classes (e.g. `span-s-push6`, `col-md-offset-2`, `offset-md-2`, `medium-offset-2`, Tailwind's `md:col-start-3`) are kept as plain classes. They round-trip within one framework but aren't translated between frameworks.
- **Missing breakpoints.** A span at a breakpoint the target framework lacks (an `xl` span going to Bootstrap 3) is left out, so the next smaller span applies there.
- **Grid size changes round.** Converting 24 column content to a 12 column grid halves the spans; odd spans round, so a 5 + 19 split becomes 3 + 10, which adds up to 13 and wraps. Check such rows after converting.
- **Foundation 5 `lg` spans.** Foundation 5 has no xlarge grid. An `lg` span is written as `xlarge-N`, which round-trips but isn't styled by Foundation 5 itself.
- **Bootstrap and Foundation breakpoint names.** These map by name, not by pixel width; for example, Bootstrap 5's `md` is 768px while fusionCSS's `m` is 992px.
- **Tailwind's default gap.** A row whose own class is exactly the default gap (`gap-6`) loses that class on a round trip, since the converter adds it anyway.
- **Table styles between frameworks.** A table style the target framework has no class for is dropped: Bootstrap 5's `table-borderless` going to Bootstrap 3, compact rows going to fusionCSS or Foundation, every style going to Foundation 5, Tailwind or CSS grid. fusionCSS's `bordered` (lines between rows) and Bootstrap's `table-bordered` (every cell) are treated as the same style, though they look different. Foundation 5 stripes every table and has no class to turn it off: its tables read as striped, and a table that isn't striped can't be written there, so a plain Bootstrap table converted to Foundation 5 and back comes back striped. These losses are only between frameworks: within one framework a table loads and saves exactly as it was (its classes in their order, caption, header rows and columns, merged cells, inline styles).
- **Bare Bootstrap tables.** A Bootstrap table without the `table` class (deliberately unstyled) gains it after going through a framework that styles every table (fusionCSS, Foundation, Tailwind, CSS grid). Those frameworks have no way to say "unstyled", and keeping the difference would need a marker in the saved HTML, which the editor never writes. Within Bootstrap, a bare table stays bare.
- **Nested rows between frameworks.** A row inside a column is part of that column's content, not a grid the converter reads, so its row and span classes stay as they were: a fusionCSS `span-t6` inside a column converted to Bootstrap 5 is still `span-t6`. Within one framework nested rows load and save unchanged.
- **Gutters between frameworks.** Gutter classes on a row are kept as plain classes, not translated: fusionCSS `gutterless`, Bootstrap's `g-0`, Foundation 5's `collapse`, Foundation 6's `grid-margin-x`, Tailwind's `gap-4`. Most do nothing in another framework, but Tailwind's `gap-1` to `gap-5` are Bootstrap 5 and 6 utilities too: there they add a gap beside the gutters, and columns that fill the row wrap. A row converted to Foundation 6 gains `grid-padding-x` unless it has `grid-margin-x`.
- **Auto and shrink columns.** Bootstrap's `col`, `col-auto` and `col-md` have no span, so a row using them is kept as markup in one full-width column, and isn't converted. Foundation 6's `auto` and `shrink` cells are read as full width with the class kept, so in another framework they become full-width columns.
- **Buttons other than the two standard ones.** Only `button primary` and `button accent` have a neutral form. Outline buttons (Bootstrap's `btn-outline-primary`, Foundation 6's `button hollow`), other colours (`btn-success`, `button success`) and a bare `button` (Foundation's default button, which its link dialog offers as Primary button, and fusionCSS's plain button) keep their classes, which other frameworks don't style.
- **Visibility Bootstrap 3 can't express.** Bootstrap 3's widest range, `lg`, runs on to the widest screens, so "hidden at lg but not at xl" (from a framework with more ranges) has no Bootstrap 3 form and keeps the neutral classes. One of them, `hidden-lg`, is also Bootstrap 3's own class, so the column is hidden at every width from lg up, and loading the page again reads it that way. In other frameworks a kept neutral class (`hidden-xl` in Foundation) isn't styled, so the column shows at that width.
- **Bootstrap 3 read as Bootstrap 5.** Bootstrap 3 markup is only told apart by classes Bootstrap 5 lacks (`col-xs-*`, `btn-default`, `hidden-xs`, `visible-md`, `embed-responsive-16by9`, ...). Markup without any (only `col-md-6` and the like) is read as Bootstrap 5 unless Bootstrap 3 is the active framework, so its `img-responsive`, `pull-left` and `table-condensed` classes aren't converted. Bootstrap 5's signature also matches Bootstrap 3's `col-sm-offset-3`, so offsets don't tell them apart.
- **Embeds pasted from elsewhere.** A paste from outside the editor removes iframes, so an embed copied from another page or another editor is left out; add it with Insert › Video or embed…. Copies made in the editor keep embeds from allowed sites.
- **Comments inside rows.** A row containing HTML comments (other than raw markers) is kept as wrapped markup rather than editable columns, so the comments aren't lost.
