# Frameworks and converters

The editor holds content as a neutral model:

```ts
interface Doc  { rows: Row[]; columns?: number }   // grid size, default 12
interface Row  { id; kind: 'grid' | 'raw'; cols: Col[]; raw?: string; attrs?; reverse?: boolean }
interface Col  { id; kind: 'rich' | 'raw'; span: Span; html: string; attrs? }
interface Span { base: number; sm?; md?; lg?; xl?; xxl? }   // 1..columns
```

`base` applies at every width. Each breakpoint overrides it from that width up.

A converter turns this model into one framework's markup and back. Breakpoints map by name; a framework without one leaves that span out and the next smaller one applies:

| Converter | Row | base / sm / md / lg / xl / xxl |
| --- | --- | --- |
| `fusioncss` | `row` | `span-t` / `span-s` / `span-m` / `span-l` / `span-x` / none |
| `bootstrap3` | `row` | `col-xs-` / `col-sm-` / `col-md-` / `col-lg-` / none / none |
| `bootstrap5` | `row` | `col-` / `col-sm-` / `col-md-` / `col-lg-` / `col-xl-` / `col-xxl-` |
| `bootstrap6` | `row` | `col-` / `sm:col-` / `md:col-` / `lg:col-` / `xl:col-` / `2xl:col-` |
| `foundation5` | `row` + `columns` | `small-` / `medium-` / `large-` / `xlarge-` / none / none |
| `foundation6` | `grid-x grid-padding-x` + `cell` | `small-` / `medium-` / `large-` / `xlarge-` / `xxlarge-` / none |
| `tailwind` | `grid grid-cols-12 gap-6` | `col-span-` / `sm:` / `md:` / `lg:` / `xl:` / `2xl:` |
| `cssgrid` | `bf-grid` | `bf-col-` / `bf-sm-` / `bf-md-` / `bf-lg-` / `bf-xl-` / `bf-xxl-` |

Bootstrap 6 is in alpha. Its converter follows the alpha docs (prefix classes, `btn btn-solid theme-*` buttons) and may change when 6.0 ships.

The CSS grid converter needs a stylesheet:

- The editor adds it to the canvas automatically.
- Sites using it include `dist/blockfusion-grid.css` (12 columns) or the CSS from `cssGridStylesheet(n)`,
  as a link or pasted into their own stylesheet.
- It is layout only: the grid, column spans, the `bf-hidden-*` classes, `bf-img` for images
  that fit their column and `bf-img-left`, `bf-img-right` and `bf-img-center` for aligned images.
  Everything else,
  including the `bf-btn` button classes, comes from the site's own CSS.

## Stacking order

On a narrow screen a row's columns stack one above the other, first column on top. **Row settings**
can put the last column on top instead (`reverse: true` on the row): right to left becomes top to
bottom. Side by side, the columns keep their order.

A row stacks below the first breakpoint where one of its columns is narrower than the grid, and
only if every column is full width at `base`. A row that never stacks (one column, or columns side
by side at every width) has nothing to reverse, and the setting says so. Each framework writes it
in its own classes:

| Converter | Reversed below md |
| --- | --- |
| `fusioncss` | `row flex-column-reverse flex-m-row` |
| `bootstrap5` | `row flex-column-reverse flex-md-row` |
| `bootstrap6` | `row flex-column-reverse md:flex-row` |
| `foundation6` | `grid-x … flex-dir-column-reverse large-flex-dir-row` |
| `tailwind` | `grid … max-md:flex max-md:flex-col-reverse` (Tailwind 3.2 or later) |
| `cssgrid` | `bf-grid bf-reverse-below-md` (from the grid stylesheet) |
| `bootstrap3`, `foundation5` | the columns written last first, put back side by side with `col-md-push-N` / `col-md-pull-N` (`large-push-N` / `large-pull-N`) |

Bootstrap 3 and Foundation 5 grids are floats, which stack in source order, so push and pull are
the only way. They can't put back a row whose columns wrap onto a second line side by side; such
a row keeps its order. Bootstrap 3's familiar main-first pattern (`col-md-9 col-md-push-3`,
`col-md-3 col-md-pull-9`) loads as a reversed row.

Loading reads the classes back only when they are exactly what the editor would write for that
row, so other uses of them stay as the row's or column's own classes. The canvas shows the
stacked order at narrow widths.

## Link styles

A link can look like a button. The link dialog has a **Style** choice: Link (plain), then the styles the active framework offers (see Utility classes below). Choosing one adds its classes to the `<a>`; choosing another, or Link (plain), takes off only the classes of the style that was there and leaves any others (a class you added in the HTML source, say). Editing a link shows its current style by matching its classes (the most specific match wins, so `button primary` shows as Primary, not Button). The list shows names, not previews: the editor's own dialog does not carry the site's stylesheets.

To offer your own, set the `linkStyles` option; it replaces the framework's list, and `[]` hides the choice:

```js
BlockFusion.create(el, { linkStyles: [{ name: 'Call to action', value: 'cta cta-large' }] });
```

A converter supplies its list with `linkStyles` in `utilities` (see Registering a converter).

## Table styles

Table properties… (the table bar) offers the framework's own table classes as **Style** choices. They are on and off separately, as they combine (striped and bordered, say); turning one off takes off only its classes. Each converter supplies its list with `tableStyles` in `utilities`:

- Bootstrap 3: `table-striped`, `table-bordered`, `table-hover`, `table-condensed`;
- Bootstrap 5 and 6: `table-striped`, `table-bordered`, `table-borderless`, `table-hover`, `table-sm`;
- Foundation 6: `hover`, `unstriped` (Foundation stripes tables by default), `stack` (cells stacked on small screens);
- fusionCSS: `striped`, `bordered` (lines between rows), `rowhover`;
- Foundation 5, Tailwind and CSS grid: none (they have no table classes), so the choice is hidden.

**Switching framework** translates these styles through neutral names, so a striped Bootstrap table is a striped fusionCSS table and back again:

| Neutral | Bootstrap 3 | Bootstrap 5 and 6 | fusionCSS | Foundation 6 |
| --- | --- | --- | --- | --- |
| striped | `table-striped` | `table-striped` | `striped` | (the default; `unstriped` when not) |
| bordered | `table-bordered` | `table-bordered` | `bordered` | |
| borderless | | `table-borderless` | | |
| hover | `table-hover` | `table-hover` | `rowhover` | `hover` |
| compact | `table-condensed` | `table-sm` | | |
| stack | | | | `stack` |

A style the target framework has no class for is dropped (Foundation 5, Tailwind and CSS grid have none). Foundation 6 stripes every table, so a table that isn't striped elsewhere is written with `unstriped` there, and a Foundation 6 table without it is striped in Bootstrap. Foundation 5 stripes every table too, with no class to turn it off: its tables are striped in every other framework, and a table can't be written unstriped in Foundation 5 (it gets the stripes whatever it was). A grid converter sets its classes with `tableClasses` in `utilities` (`{ striped: 'zebra', hover: 'hover' }`; a style left out is one the framework lacks, and without `tableClasses` the neutral `table-striped`, `table-bordered`, ... are written as they are), and `unstriped` names the class that turns off stripes a framework draws by default (`alwaysStriped: true` when there is no such class).

The rest of the dialog (borders, background, width, padding, alignment) is written as inline styles in every framework. To offer your own classes, set the `tableStyles` option; it replaces the framework's list, and `[]` hides the choice:

```js
BlockFusion.create(el, { tableStyles: [{ name: 'Price list', value: 'prices' }] });
```

## Grid size

Every converter defaults to 12 columns. A site built with another count sets the `columns` option, and the converter is rebuilt for it (`converter.withColumns(24)`):

```js
BlockFusion.create(el, { converter: 'fusioncss', columns: 24 });
```

- Spans, the layout picker, column settings, resizing and announcements all use the grid size. Layout presets appear when they divide it exactly (thirds need a multiple of 3).
- A document records its grid size. Content meeting a different one is rescaled with rounding: switching framework, undo across a switch, `setDoc`, blocks.
- Tailwind writes `grid-cols-N`; CSS grid generates its stylesheet for N.
- A converter without `withColumns` has a fixed grid; the option is ignored with a console warning.

## Utility classes

Converters also map the utility classes the original contentbuilder converter handled:

- **Visibility.** The neutral form is `hidden-xs` to `hidden-xxl`, one per width range; "visible only at X" is stored as hidden everywhere else. A framework's widest range runs on to the widest screens, so Bootstrap 3's `hidden-lg` is neutral `hidden-lg hidden-xl hidden-xxl`. A state a framework can't express (hidden at xl only, in Bootstrap 3) keeps its neutral classes. Each converter writes its own form:
  - fusionCSS: `hidden-t`, `visible-m`;
  - Bootstrap 3: `hidden-xs`, `visible-md`;
  - Bootstrap 5: `d-none d-md-block`;
  - Bootstrap 6: `d-none md:d-block`;
  - Foundation: `hide-for-small-only`, `show-for-large-only`;
  - Tailwind: `hidden md:block`;
  - CSS grid: `bf-hidden-xs`.
- **Buttons.** The neutral form is `button primary` and `button accent`, as in fusionCSS:
  - Bootstrap 3: `btn btn-default` and `btn btn-primary`, as in the original mapping;
  - Bootstrap 5: `btn btn-secondary` and `btn btn-primary`;
  - Bootstrap 6: `btn btn-solid theme-secondary` and `btn btn-solid theme-primary`;
  - Foundation: `button secondary` and `button primary`;
  - Tailwind: a set of utilities;
  - CSS grid: `bf-btn bf-btn-primary` and `bf-btn bf-btn-accent` (styled by the site's CSS).
- **Link styles.** The link dialog's Style choice (a plain link, or one of the framework's button looks)
  comes from the converter's `linkStyles`, in the framework's own classes:
  - Bootstrap 3: `btn btn-primary`, `btn btn-default`;
  - Bootstrap 5: `btn btn-primary`, `btn btn-secondary`, `btn btn-outline-primary`;
  - Bootstrap 6: `btn btn-solid theme-primary`, `btn btn-solid theme-secondary`, `btn btn-outline theme-primary`;
  - Foundation 6: `button`, `button secondary`, `button hollow` (Foundation 5 has no hollow button, so it offers `button success`);
  - fusionCSS: `button`, `button primary`, `button accent`;
  - Tailwind and CSS grid: none, so the choice is hidden until you set the `linkStyles` option.
- **Fluid images.** The neutral form is `img-fluid`, an image that shrinks to fit its column
  (`max-width: 100%; height: auto`). New and edited images get it (see the `fluidImages` option):
  - Bootstrap 5 and 6: `img-fluid`;
  - Bootstrap 3: `img-responsive`;
  - Tailwind: `max-w-full h-auto`;
  - CSS grid: `bf-img`, from the grid stylesheet;
  - fusionCSS and Foundation: `img-fluid`. Both already make every image fluid in their base CSS;
    the class keeps it so on conversion to another framework, and a site's own CSS can style it.
- **Aligned images.** The neutral forms are `img-left` and `img-right` (floated, with text beside
  them) and `img-center` (centred on its own line). The image bar sets them. Floats get a margin
  on the side the text is, from the framework's spacing utilities where it has them, otherwise
  inline (`margin: 0 1rem 1rem 0`):

  | Framework | Left | Right | Centre |
  | --- | --- | --- | --- |
  | Bootstrap 5 and 6 | `float-start me-3 mb-3` | `float-end ms-3 mb-3` | `d-block mx-auto` |
  | Bootstrap 3 | `pull-left` + inline margin | `pull-right` + inline margin | `center-block` |
  | Foundation 6 | `float-left` + inline margin | `float-right` + inline margin | `float-center` |
  | Foundation 5 | `left` + inline margin | `right` + inline margin | `img-center` + inline `display: block; margin-left: auto; margin-right: auto` (Foundation 5 has no centring class) |
  | fusionCSS | `pull-left` + inline margin | `pull-right` + inline margin | `block-center` + inline `display: block` |
  | Tailwind | `float-left mr-4 mb-4` | `float-right ml-4 mb-4` | `block mx-auto` |
  | CSS grid | `bf-img-left` | `bf-img-right` | `bf-img-center` (from the grid stylesheet) |

  The mapping applies to `<img>` only, so Foundation 5's `left` or Tailwind's `block mx-auto` on
  other elements is left alone. The model holds only the neutral class: the converter adds the
  inline margin when it writes a framework that needs it and takes it off when it reads one (only
  when it is exactly as written, and never over the image's own margin), so every conversion
  (loading, pasting, switching framework, undo) gets it right. All the classes of a set must be
  there to convert, so a bare `float-start` in existing content is written back unchanged; the
  image bar still shows it as aligned left, and choosing another alignment replaces it. A
  converter without alignment classes keeps the neutral classes and styles them inline (set
  `imageAlign` in a grid converter's `utilities`).
- **Tables.** The neutral form is `table` on the `<table>` element (not on other elements), a
  table styled the framework's way. New tables from Insert › Table… and pasted tables get it:
  - Bootstrap 3, 5 and 6: `table`;
  - fusionCSS, Foundation 5 and 6, Tailwind and CSS grid: no class, as their base CSS styles bare
    tables (or, for Tailwind and CSS grid, leaves them to the site). Every table loaded from these
    is a neutral `table`, so converting it to Bootstrap adds `table`; a `table` class written by
    hand on a table there is dropped on save. In Bootstrap a table without `table` stays bare.

  Table styles (striped, bordered, hover, ...) are translated too: see [Table styles](#table-styles).

  A grid converter sets these with `table` in its `utilities` (an empty list for none); without it,
  the neutral class is written as it is.
- **Image sizes** are not classes: a size from the image bar, the dialog or a drag is inline
  `width: N%; height: auto`, a share of the column (small images scale up to it), the same in every framework. The
  `width` and `height` attributes, when present, are the image's natural size: they give the
  browser its shape before it loads (no layout shift) and never fix its size, as they always
  come with `height: auto`. A width in pixels from the dialog is the `width` attribute, as
  before; an unchanged width keeps the height it has.

- **Videos and embeds.** The neutral form is `bf-embed bf-embed-16x9` (or `-4x3`, `-1x1`,
  `-9x16`) on a `<div>` around one iframe. Each converter writes its framework's responsive
  wrapper (`ratio ratio-16x9`, `embed-responsive embed-responsive-16by9`, `responsive-embed
  widescreen`, `flex-video widescreen`, `aspect-video`, ...), with an inline style for a shape it
  has no class for, and reads them all back. See [Videos and embeds](embeds.md#the-markup).

## Guarantees (all tested)

- **Lossless round trip.** `parse(render(doc))` gives back the same model for every built-in converter, including classes, ids, styles, custom attributes, element names and raw code.
- **Cross-conversion.** Markup from any converter loads into any other. The framework is detected, parsed into the model and rendered again.
- **Nothing is lost.**
  - Markup that isn't recognised, such as a wrapping `div.container` or a row with an auto-width `col`, becomes a full-width column holding it unchanged.
  - Unrecognised markup that contains scripts becomes a raw row.
  - Classes a converter doesn't own stay on the element.
- **Raw code is verbatim.** It's written byte for byte between `<!--bf:raw-->` markers.
- **Readable, stable output.** Each column's content is indented one level inside its column, with each block element (paragraph, heading, list, table row, quote, figure, div…) on its own line and nested blocks indented further. Only whitespace between block elements, in an element holding nothing but blocks, is added, so the page renders the same. Lists stay on one line (list items are often inline-block, where spaces between them would show). Text and inline markup beside blocks, `pre`, `textarea`, `script`, `style`, raw code, and anything inside an element whose `style` sets `white-space: pre`, `pre-wrap`, `pre-line` or `break-spaces` are left exactly as they are. Loading removes the added whitespace again (code is never touched), so load and save, repeated, give identical output with no growing indentation.

## Registering a converter

Most grids can be described declaratively:

```js
BlockFusion.registerConverter(BlockFusion.createGridConverter({
	id: 'mygrid',
	name: 'My grid',
	row: { tokens: ['grid-row'] },
	col: {
		tokens: ['grid-col'],                     // classes every column carries (optional)
		spanClass: (bp, n) => `w-${bp}-${n}`,      // bp is 'base' | 'sm' | 'md' | 'lg'
		// spanParser(regex, map): group 1 is the breakpoint name, group 2 the number.
		parseSpan: BlockFusion.spanParser(/^w-(base|sm|md|lg)-(\d+)$/, { base: 'base', sm: 'sm', md: 'md', lg: 'lg' }),
		base12Implicit: true,                     // a column without a base span is full width
	},
	utilities: {
		buttons: [[['button', 'primary'], ['btn', 'btn-light']], [['button', 'accent'], ['btn', 'btn-brand']]],
		linkStyles: [{ name: 'Brand button', value: 'btn btn-brand' }],   // the link dialog's Style choice
		tableStyles: [{ name: 'Striped rows', value: 'table-zebra' }],  // Table properties' Style choices
		tableClasses: { striped: 'table-zebra' },  // the same style when switching framework (others dropped)
		visibility: { kind: 'classes', hidden: { xs: 'hide-xs', sm: 'hide-sm', md: 'hide-md', lg: 'hide-lg' } },
	},
}));
```

`parseSpan(token)` returns `{ bp, n }` or `null`.

To support the stacking order, add `reverse`. A flex or CSS grid gives the row's classes for each
breakpoint the columns go side by side at; a float grid gives push and pull classes instead:

```js
reverse: { row: { md: ['flex-column-reverse', 'flex-md-row'] /* sm, lg, ... */ } }
// or
reverse: {
	shift: {
		push: (bp, n) => `push-${bp}-${n}`,
		pull: (bp, n) => `pull-${bp}-${n}`,
		parse: (t) => { const m = /^(push|pull)-(sm|md|lg)-(\d+)$/.exec(t); return m && { bp: m[2], n: +m[3], pull: m[1] === 'pull' }; },
		widths: { sm: 768, md: 992, lg: 1200 },   // min widths, so the canvas can show the stacked order
	},
}
```

You can also implement the full interface yourself:

```ts
interface Converter {
	id: string; name: string; stylesheet?: string;
	detect(root: Element): number;                    // 0..1
	parse(root: Element, ctx?: { raws?: string[] }): Doc;
	render(doc: Doc, opts?: { rawMarkers?: boolean }): string;
	rowClass(row: Row): string;
	colClass(col: Col): string;
	reverseAt?(row: Row): Breakpoint | null;       // below which the row can stack last first
	canvasCss?: string;                               // canvas-only CSS for this framework
	toFramework(tokens: string[]): string[];
	toNeutral(tokens: string[]): string[];
	mapHtml(html: string, direction: 'out' | 'in'): string;
}
```

## Site colour modes

The editor's own `theme` only styles its chrome. The page being edited always shows the site as it is, and when the editor knows how the site switches light and dark, a **Preview dark mode** toggle appears in the toolbar. It changes the canvas only, never the content.

How the site switches comes from, in order:

1. the `siteTheme` option;
2. the converter's convention: Bootstrap 5 and 6 use `data-bs-theme` on `<html>`;
3. a dark theme in the canvas stylesheets (readable, same-origin sheets): `prefers-color-scheme` rules that change colours, or colours written with `light-dark()`. They're previewed with the canvas's `color-scheme`. Rules that only show or hide things, like Foundation 6's `show-for-dark-mode`, don't count.

Frameworks themselves rarely ship a dark theme: Bootstrap 5.3+ and 6 do (`data-bs-theme`); fusionCSS, Bootstrap 3 and Foundation don't. Tailwind builds only the classes a site uses, so a Tailwind site gets the toggle once it uses `dark:` utilities (media strategy) or sets `siteTheme: { className: 'dark' }` (class strategy).

```js
siteTheme: 'media'                                              // prefers-color-scheme / light-dark()
siteTheme: { attribute: 'data-bs-theme', light: 'light', dark: 'dark' }
siteTheme: { attribute: 'data-theme', on: 'body' }               // dark="dark", light removes it
siteTheme: { className: 'dark' }                                 // Tailwind's class strategy
siteTheme: (doc, mode) => doc.documentElement.classList.toggle('night', mode === 'dark')
siteTheme: false                                                 // no preview
```
