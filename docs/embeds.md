# Videos and embeds

Videos, maps and other players from sites on an allow-list go in a column with **Insert › Video
or embed…**. YouTube and Vimeo are built in, and a host can add its own sites. Anything else is
refused: an arbitrary iframe is code, which belongs in an HTML code block.

## Adding one

- **Insert › Video or embed…** (with the caret in a text column) asks for:
  - **Address (URL):** a link as the site shares it. The dialog says which site it is as you type
    ("YouTube video."). Embed code copied from the site (`<iframe src="…">`) works too: its
    address and title are taken out of it.
  - **Title** (required): an iframe needs one, so screen reader users know what the player is
    ("Product tour video"). A provider can suggest one; built-in providers can't without asking
    their servers, so you type it.
  - **Aspect ratio:** 16:9 widescreen (the default), 4:3 standard, 1:1 square or 9:16 portrait.
    YouTube Shorts start as 9:16.
- The embed goes in place of an empty line, before a line when the caret is at its start, or
  otherwise after the line. It is one undo step and is announced.
- **Pasting a link.** A video link pasted on its own on an empty line becomes the video. The paste
  is one undo step and the embed another, so **undo gives the link back**. The editor says so
  ("The pasted link is now a YouTube video. Undo to keep the link."). Its title is the
  provider's name ("YouTube video") until you give it a better one with **Edit…**. The `paste`
  setting turns this off.

## In the editor

An embed is one unit: you can't type inside it, and its player is `inert` while editing, so it
takes no clicks, keys or focus. The player itself shows (sandboxed), so you see what visitors will.

- **Select it** with a click, Shift+Arrow keys, or Backspace / Delete / ← / → with the caret
  right beside it. The editor announces it ("YouTube video: Product tour, selected. Press
  Alt+F10 for its tools.").
- **With it selected:** Backspace or Delete removes it (one undo step, announced); ← or ↑ goes to
  the text before it and → , ↓ or Enter to the text after it (making an empty line when there is
  none); typing goes on after it, never over it.
- **The embed bar** (above it, like the image bar): **Edit…** (address, title, ratio),
  **Ratio** (a menu of the four shapes) and **Remove** (the bin icon). Alt+F10 moves into it, Escape goes back
  to the embed.
- None of this reaches the saved HTML: the editor's attributes on the embed are listed in
  `data-bf-ui` and taken off when the column is read.

## The markup

Each framework gets its own responsive wrapper around the iframe. The model stores a neutral
form, `<div class="bf-embed bf-embed-16x9">`, and the converter maps it both ways, so loading
content with embeds from any of these frameworks reads them back, and switching framework
converts them:

| Framework | 16:9 | 4:3 | 1:1 | 9:16 |
| --- | --- | --- | --- | --- |
| Bootstrap 5 | `ratio ratio-16x9` | `ratio ratio-4x3` | `ratio ratio-1x1` | `ratio` + `--bs-aspect-ratio: 177.78%` |
| Bootstrap 6 | `ratio ratio-16x9`, iframe `w-100 h-100` | `ratio ratio-4x3` | `ratio ratio-1x1` | `ratio` + `aspect-ratio: 9 / 16` |
| Bootstrap 3 | `embed-responsive embed-responsive-16by9`, iframe `embed-responsive-item` | `… embed-responsive-4by3` | `embed-responsive` + `padding-bottom: 100%` | `embed-responsive` + `padding-bottom: 177.78%` |
| Foundation 6 | `responsive-embed widescreen` | `responsive-embed` | + `padding-bottom: 100%` | + `padding-bottom: 177.78%` |
| Foundation 5 | `flex-video widescreen` | `flex-video` | + `padding-bottom: 100%` | + `padding-bottom: 177.78%` |
| Tailwind | `aspect-video`, iframe `w-full h-full` | `aspect-[4/3]` | `aspect-square` | `aspect-[9/16]` |
| fusionCSS | `embed-responsive responsive-16by9` | `embed-responsive responsive-4by3` | `embed-responsive` + `padding-bottom: 100%` | `embed-responsive` + `padding-bottom: 177.78%` |
| CSS grid | `bf-embed bf-embed-16x9` | `bf-embed-4x3` | `bf-embed-1x1` | `bf-embed-9x16` |

The CSS grid classes come from `dist/blockfusion-grid.css`. fusionCSS's own `embed-responsive`
has 16:9 and 4:3; the other shapes are an inline padding. With Tailwind, make sure your build
includes the `aspect-*` classes (Tailwind only writes classes it finds in your sources). Other
classes and styles on a wrapper are kept. A converter you write yourself sets the wrapper with
`embed` in `createGridConverter` (see `src/converters/embed.ts`); without it, the neutral classes
are kept.

The iframe is written as:

```html
<iframe src="https://www.youtube-nocookie.com/embed/ID?start=90" title="Product tour" loading="lazy"
	referrerpolicy="strict-origin-when-cross-origin" allow="…" allowfullscreen
	sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
	style="border: 0"></iframe>
```

## Built-in providers

- **YouTube:** `watch?v=`, `youtu.be/`, `shorts/`, `live/`, `embed/` and playlist links, on
  youtube.com, m.youtube.com and youtube-nocookie.com. The player is
  `youtube-nocookie.com` (no tracking cookies until the video plays). A start time (`t=90`,
  `t=1m30s`, `#t=…`) becomes `start=`, and a playlist (`list=`) is kept.
- **Vimeo:** video pages, channels, groups and showcases, and player links. An unlisted
  video's hash (`vimeo.com/123/abcdef`, or `h=`) is kept, `dnt=1` asks for no tracking, and a
  `#t=` start time is kept.

The referrer policy is `strict-origin-when-cross-origin`: both players refuse to play with no
referrer at all, and only the site's address is sent, not the page's.

## More providers

```js
BlockFusion.create(textarea, {
	embeds: {
		providers: [
			// A template: the pattern's groups go into $1, $2, …
			{ name: 'Town maps', kind: 'map', pattern: /^https:\/\/maps\.example\.com\/place\/(\w+)$/, embed: 'https://maps.example.com/embed/$1', ratio: '4x3' },
			// Or a function, which can also suggest a title and a ratio, or return null to refuse
			{
				name: 'Our podcast',
				kind: 'podcast',
				pattern: /^https:\/\/pod\.example\.com\/episodes\/\d+/,
				embed: (match, url) => ({ src: url.href.replace('/episodes/', '/player/'), ratio: '16x9' }),
				sandbox: 'allow-scripts allow-same-origin',
				allow: 'autoplay',
			},
		],
	},
});
```

| Setting | Default | Description |
| --- | --- | --- |
| `name` | required | The site's name in messages ("Use a link from YouTube, Vimeo or Town maps"). |
| `kind` | `'video'` | What it shows, for titles and announcements ("Town maps map: Harbour"). |
| `pattern` | required | A regular expression tested against the whole address (http and https only). |
| `embed` | required | The player address: a template using `$1`, `$2`, …, or `(match, url) => src`, `{ src, ratio?, title? }` or `null`. It must give an http or https address. |
| `ratio` | `'16x9'` | Its shape unless the author picks another. |
| `sandbox` | as above | The iframe's sandbox; `false` for none. `allow-same-origin` with `allow-scripts` is only safe for a player on another origin than the site. |
| `allow` | none | The iframe's permissions policy. |
| `fullscreen` | `true` | `allowfullscreen`. |
| `referrerPolicy` | `'strict-origin-when-cross-origin'` | The iframe's `referrerpolicy`. |

Providers are tried in order, the host's before the built-in ones. The option itself:

| `embeds` | Default | Description |
| --- | --- | --- |
| `providers` | `[]` | More sites to allow. |
| `builtin` | `true` | Include YouTube and Vimeo. |
| `paste` | `true` | A pasted video link alone on an empty line becomes an embed. |

`embeds: false` turns adding them off (no menu item, no paste conversion, no Edit…). Embeds
already in the page stay as units, with their player inert while editing, that can be selected,
given another ratio and removed.

## Embeds and code blocks

Embeds are allowed whatever the `codeBlocks` option says: they come only from listed sites, with
a sandbox and a fixed set of attributes, so they are not arbitrary code. With `codeBlocks: false`
the refusal message doesn't suggest an HTML code block. Neither option decides what your
server accepts: check saved content there too.

## Limits

- An iframe already in the page that isn't from a listed site (from old content or the HTML
  source) is shown as a unit too. It can be edited only if its address is kept, or replaced by
  an allowed one.
- Copying or cutting an embed in the editor and pasting it elsewhere in the page keeps it, when
  it is from an allowed site. An embed copied from another page or application is left out, as
  paste cleaning removes iframes: add it with Insert › Video or embed… instead.
- The player in the editor loads from the provider, so editing a page with videos talks to
  YouTube or Vimeo (through `youtube-nocookie.com` and `dnt=1`).
