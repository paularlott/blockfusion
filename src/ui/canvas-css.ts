/**
 * Styles for the editing affordances inside the canvas iframe: handles,
 * outlines, raw code placeholders and the add-row bar. Everything is
 * prefixed bf- and scoped to editor-only elements, so the site's own styles
 * render the content exactly. Colours are fixed (the canvas follows the
 * site's look, not the editor theme) and meet AA against white and black.
 *
 * The site's stylesheets load in the same document, and broad rules there
 * (".row [class*=span-] { position: static }", "button:hover { background:
 * transparent }", ...) outrank plain editor rules. So the properties the
 * affordances depend on are !important.
 */
export const CANVAS_CSS = `
:root { --bf-c-accent: #0e7490; --bf-c-accent-ink: #ffffff; --bf-c-ring: #0e7490; --bf-c-muted: #475569; --bf-c-line: #7c8797; }
/* The left gutter holds the row handles, clear of every column */
/* 32px at the top: room for the first row's "+" above it */
.bf-root { position: relative; padding: 32px 0 8px 40px; min-height: 120px; }
.bf-root.bf-root-empty { padding-left: 16px; padding-right: 16px; }
/* Inside the row's box: rows sit edge to edge, so an outline outside it would cross into the next row */
[data-bf-row] { position: relative !important; outline: 1px dashed transparent; outline-offset: -1px; }
[data-bf-row]:hover, [data-bf-row].bf-active, [data-bf-row]:focus-within { outline-color: var(--bf-c-line); }
[data-bf-col] { position: relative !important; outline: 1px dashed transparent; outline-offset: -1px; }
[data-bf-col]:hover, [data-bf-col].bf-active { outline-color: var(--bf-c-line); }
/* The outline inside the content's box: an empty column's content reaches the row's edges, so one outside it would cross the row's outline */
[data-bf-col] > .bf-col-content { position: relative; min-height: 1.6em; outline: 1px dotted transparent; outline-offset: -1px; border-radius: 2px; }
/* A line's height only while it holds nothing (or one empty element, an author's <p></p>, or empty wrappers with no line in them, an imported page's nested rows, which have no height of their own); a column holding a spacer, an element with a height of its own and nothing in it, isn't empty and takes the spacer's height: with content, a min-height taller than it (a site whose paragraphs have line-height normal) keeps the last block's bottom margin from collapsing out, so the column lost the space below it that it has above it and on the page */
[data-bf-col] > .bf-col-content:has(> *):not(:has(> :only-child:empty)):not(.bf-is-empty:not(:has(br))),
[data-bf-col] > .bf-col-content:not(.bf-is-empty):has(> *) { min-height: 0; }
/* The typing area shows on hover; the column's empty space also takes clicks (see Editor.onCanvasPointerDown) */
[data-bf-col]:hover > .bf-col-content { outline-color: var(--bf-c-line); }
/* Two tones, so the ring shows on any row background, light or dark (WCAG 1.4.11) */
[data-bf-col] > .bf-col-content:focus { outline-color: transparent; box-shadow: 0 0 0 2px var(--bf-c-ring), 0 0 0 4px #ffffff; }
/* Clear of the editor's sticky toolbar when brought into view (WCAG 2.4.11) */
[data-bf-row], [data-bf-col] > .bf-col-content, .bf-handle, .bf-cbtn { scroll-margin-top: calc(var(--bf-cover-top, 0px) + 12px); }
/* An empty column (no text, images or media; kept current by the canvas): outlined, with a prompt */
[data-bf-col] > .bf-col-content.bf-is-empty { outline: 1px dashed var(--bf-c-line); margin-block: var(--bf-empty-gap, 0px); }
/* A column holding only a spacer: its own height, outlined like an empty column and lightly shaded, with no prompt.
   A column with no text shorter than a pointer target (a spacer, a rule, an empty box): 24px high in the editor
   (WCAG 2.5.8), outlined and shaded to show the editor has made it taller than it is on the page */
[data-bf-col] > .bf-col-content.bf-is-thin { min-height: 24px !important; }
[data-bf-col] > .bf-col-content.bf-is-spacer,
[data-bf-col] > .bf-col-content.bf-is-thin {
	outline: 1px dashed var(--bf-c-line);
	background-image: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--bf-c-line) 40%, transparent) 6px 7px);
}
[data-bf-col] > .bf-col-content.bf-is-empty::before {
	content: attr(data-placeholder); position: absolute; inset: 0 auto auto 0.25em; pointer-events: none;
	color: var(--bf-c-muted); font: italic 15px/1.4 system-ui, sans-serif;
}
[data-bf-col] > .bf-col-content.bf-is-empty:focus::before { content: none; }
/* The empty page's typing area: a line with its prompt, not a row (no box,
   no row outline); the prompt stays while it has focus, and focus shows as the ring */
.bf-pending-row { margin: 0 0 4px; }
.bf-pending-row > [data-bf-col], .bf-pending-row > [data-bf-col]:hover { outline: none; }
.bf-pending-row > [data-bf-col] > .bf-col-content { min-height: 1.6em; padding: 4px 6px; text-align: left; }
.bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty,
.bf-pending-row > [data-bf-col]:hover > .bf-col-content { outline: none; }
/* Empty, the prompt is centred over the add buttons; typing makes a row, which takes the page's own alignment */
.bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty { text-align: center; }
.bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty::before { inset: 4px 0 auto 0; text-align: center; font-style: normal; }
.bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty:focus::before { content: attr(data-placeholder); }

/* Handles: 28px targets, shown for the active or focused row (a faint row handle on hover); always on touch screens. */
.bf-handle {
	all: unset; box-sizing: border-box; position: absolute !important; z-index: 20;
	width: 28px !important; height: 28px !important; min-width: 0 !important; max-width: none !important;
	padding: 0 !important; margin: 0 !important; flex: none !important; float: none !important;
	display: inline-flex !important; align-items: center; justify-content: center;
	border: 0 !important; border-radius: 6px !important; background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important;
	box-shadow: 0 0 0 2px #ffffff !important; cursor: grab !important; opacity: 0; visibility: visible !important;
	transform: none !important; text-decoration: none !important; touch-action: none; user-select: none; -webkit-user-select: none;
	font: 600 12px/1 system-ui, sans-serif !important;
}
.bf-handle:hover { background: #0c6278 !important; color: #ffffff !important; }
.bf-handle svg { width: 16px; height: 16px; pointer-events: none; }
.bf-row-handle { top: 0 !important; left: -38px !important; right: auto !important; bottom: auto !important; }
/* On the column's top edge, half above it, so it never covers the first line of text */
.bf-col-handle { top: -14px !important; right: calc(4px + var(--bf-nudge, 0px)) !important; left: auto !important; bottom: auto !important; background: #ffffff !important; color: var(--bf-c-accent) !important; box-shadow: 0 0 0 1px var(--bf-c-accent), 0 0 0 3px #ffffff !important; }
.bf-col-handle:hover { background: #e3f3f7 !important; color: #0c4a5c !important; }
/* Less clutter: the active (or focused) row shows all its controls. Hovering
   another row shows only its row handle, faint and after a short pause so a
   passing pointer doesn't flicker; enough to see it and drag it. Hidden
   handles take no clicks, so nothing invisible is clicked by accident. */
.bf-handle { pointer-events: none; }
[data-bf-row]:hover > .bf-row-handle { pointer-events: auto; opacity: 0.55; transition: opacity 0s linear 150ms; }
[data-bf-row]:hover > .bf-row-handle:hover { opacity: 1; transition: none; }
[data-bf-row].bf-active > .bf-row-handle, [data-bf-row]:focus-within > .bf-row-handle,
[data-bf-row].bf-active > [data-bf-col] > .bf-col-handle, [data-bf-row]:focus-within > [data-bf-col] > .bf-col-handle,
.bf-handle:focus, .bf-handle[aria-expanded="true"] { opacity: 1; pointer-events: auto; transition: none; }
.bf-handle:focus-visible { outline: 3px solid var(--bf-c-ring) !important; outline-offset: 2px !important; box-shadow: 0 0 0 2px #ffffff !important; }
@media (hover: none) { .bf-handle { opacity: 1; pointer-events: auto; } }

/* Dragging: the row or column being moved is faded, and the pointer shows what is happening */
.bf-dragged { opacity: 0.4 !important; outline: 2px dashed var(--bf-c-ring) !important; outline-offset: 2px !important; }
/* The chip that follows the pointer while dragging ("Row 2", "Column 1 of row 2") */
.bf-drag-chip {
	position: absolute !important; z-index: 2147483001; pointer-events: none; box-sizing: border-box; white-space: nowrap;
	padding: 4px 10px; border-radius: 6px; background: var(--bf-c-accent); color: #ffffff;
	box-shadow: 0 0 0 2px #ffffff, 0 4px 12px rgba(15, 23, 42, 0.35); font: 600 13px/1.4 system-ui, sans-serif;
}
html.bf-moving, html.bf-moving * { cursor: grabbing !important; user-select: none !important; -webkit-user-select: none !important; }
html.bf-resizing, html.bf-resizing * { cursor: col-resize !important; user-select: none !important; -webkit-user-select: none !important; }

/* Column resize grip: a 24px wide strip on the boundary with the next column, with a slim bar
   (centred in the space between the two when the framework spaces columns with a gap: --bf-grip-gap, set by the canvas).
   Mouse and touch only (aria-hidden); the column menu and Alt+Shift+arrows resize from the keyboard. */
.bf-col-grip {
	all: unset; box-sizing: border-box; display: block !important; position: absolute !important; z-index: 15;
	/* Clear of the row's top and bottom edges, where the column handles and "+" buttons are,
	   but never shorter than 24px: a one-line column has its grip centred */
	top: clamp(0px, calc(50% - 12px), 16px) !important; bottom: clamp(0px, calc(50% - 12px), 16px) !important; right: calc(-12px - var(--bf-grip-gap, 0px)) !important; left: auto !important; width: 24px !important; height: auto !important;
	margin: 0 !important; padding: 0 !important; cursor: col-resize !important; touch-action: none; user-select: none; -webkit-user-select: none;
	opacity: 0; pointer-events: none;
}
.bf-col-grip::after {
	content: ''; position: absolute; top: 6px; bottom: 6px; left: 10px; width: 4px; border-radius: 2px;
	background: var(--bf-c-ring); box-shadow: 0 0 0 1px #ffffff;
}
.bf-col-grip:hover::after, html.bf-resizing .bf-col-grip::after { left: 9px; width: 6px; }
.bf-canvas-dark .bf-col-grip::after { box-shadow: 0 0 0 1px #0f172a; }
[data-bf-row].bf-active > [data-bf-col] > .bf-col-grip { opacity: 1; pointer-events: auto; }
.bf-col-grip.bf-grip-off, html.bf-moving .bf-col-grip { display: none !important; }

/* The live widths while a boundary is dragged */
.bf-size-label {
	position: absolute !important; z-index: 2147483000; pointer-events: none; box-sizing: border-box; min-width: 64px; text-align: center;
	padding: 3px 8px; border-radius: 4px; background: #0f172a; color: #ffffff; box-shadow: 0 0 0 2px #ffffff;
	font: 600 13px/1.4 system-ui, sans-serif; white-space: nowrap;
}

/* A spacer row: its height between a minus and a plus, centred on the spacer. A white pill in both
   canvas themes (teal icons 5.4:1, label 10:1 on white); 24px buttons (WCAG 2.5.8). Faint until the
   row is active, pointed at or focused; Make spacer taller/shorter in the row menu do the same. */
.bf-spacer-bar {
	all: unset; box-sizing: border-box; position: absolute !important; z-index: 20;
	top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;
	display: inline-flex !important; align-items: center; gap: 2px; padding: 1px !important; margin: 0 !important;
	background: #ffffff !important; border-radius: 14px !important; box-shadow: 0 0 0 1px var(--bf-c-line), 0 1px 3px rgb(0 0 0 / 0.15) !important;
	opacity: 0.6; white-space: nowrap; user-select: none;
}
[data-bf-row].bf-active .bf-spacer-bar, .bf-spacer-bar:hover, .bf-spacer-bar:focus-within { opacity: 1; }
.bf-spacer-step {
	all: unset; box-sizing: border-box; width: 24px !important; height: 24px !important; min-width: 0 !important;
	display: inline-flex !important; align-items: center; justify-content: center; padding: 0 !important; margin: 0 !important;
	border: 0 !important; border-radius: 50% !important; background: transparent !important; color: var(--bf-c-accent) !important;
	cursor: pointer !important; touch-action: manipulation;
}
.bf-spacer-step svg { width: 16px; height: 16px; pointer-events: none; }
.bf-spacer-step:hover:not(:disabled) { background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important; }
.bf-spacer-step:focus-visible { outline: 3px solid var(--bf-c-ring) !important; outline-offset: 1px !important; }
.bf-spacer-step:disabled { opacity: 0.35; cursor: default !important; }
.bf-spacer-size { font: 600 12px/24px system-ui, sans-serif !important; color: #334155 !important; min-width: 3.4em; text-align: center; }
.bf-skin-contrast .bf-spacer-size { color: #000000 !important; }
html.bf-moving .bf-spacer-bar, html.bf-resizing .bf-spacer-bar { display: none !important; }

/* "+" centred just above each row (add above) and just below it (add below), shown for the
   active row. It is always centred: resize grips stop short of the edges, and a column handle that
   would sit under it moves aside (--bf-nudge, set by the canvas).
   Keyboard: Insert row above/below in the row menu. */
.bf-gap-add {
	all: unset; box-sizing: border-box; position: absolute !important; z-index: 21;
	left: calc(50% - 12px) !important; right: auto !important;
	width: 24px !important; height: 24px !important; min-width: 0 !important; max-width: none !important;
	padding: 0 !important; margin: 0 !important; flex: none !important; float: none !important;
	display: inline-flex !important; align-items: center; justify-content: center;
	border: 0 !important; border-radius: 50% !important; background: #ffffff !important; color: var(--bf-c-accent) !important;
	box-shadow: 0 0 0 1px var(--bf-c-accent), 0 0 0 3px #ffffff !important; cursor: pointer !important;
	opacity: 0; pointer-events: none; transform: none !important; touch-action: manipulation;
}
/* Just outside the row, clear of its edges and text */
.bf-gap-add.bf-gap-top { top: -28px !important; bottom: auto !important; }
.bf-gap-add.bf-gap-bottom { bottom: -28px !important; top: auto !important; }
.bf-gap-add svg { width: 16px; height: 16px; pointer-events: none; }
/* Faint in the active row until pointed at, then solid teal: they are quick mouse extras (Insert row
   above/below in the row menu does the same from the keyboard), so they stay out of the way */
[data-bf-row].bf-active > .bf-gap-add { opacity: 0.5; pointer-events: auto; }
[data-bf-row].bf-active > .bf-gap-add:hover, .bf-gap-add:focus, .bf-gap-add[aria-expanded="true"] {
	opacity: 1; pointer-events: auto; background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important;
}
.bf-gap-add:focus-visible { outline: 3px solid var(--bf-c-ring) !important; outline-offset: 2px !important; }
html.bf-moving .bf-gap-add, html.bf-resizing .bf-gap-add { opacity: 0 !important; pointer-events: none !important; }
/* Outside the active row the "+" buttons and resize grips (mouse extras, out of the tab order) are
   not drawn at all: hidden but laid out, the thousands of them on a long page cost every frame */
[data-bf-row]:not(.bf-active) > .bf-gap-add:not(:focus):not([aria-expanded="true"]), [data-bf-row]:not(.bf-active) > [data-bf-col] > .bf-col-grip { display: none !important; }

/* Raw HTML/JavaScript placeholders. */
.bf-raw-box {
	box-sizing: border-box; margin: 6px 0; padding: 12px; border: 2px dashed var(--bf-c-line); border-radius: 8px;
	background: #f8fafc; color: #0f172a; font: 14px/1.4 system-ui, sans-serif;
}
.bf-raw-title { display: block; font-weight: 700; margin: 0 0 6px; }
.bf-raw-code { display: block; margin: 0 0 8px; color: #334155; font: 12px/1.4 ui-monospace, monospace; white-space: pre-wrap; word-break: break-all; max-height: 4.2em; overflow: hidden; }
.bf-raw-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.bf-cbtn {
	all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; min-height: 28px; min-width: 28px;
	padding: 4px 10px; border-radius: 6px !important; border: 1px solid var(--bf-c-accent) !important; background: #ffffff !important; color: #0c4a5c !important;
	box-shadow: none !important; text-decoration: none !important; font: 600 13px/1.2 system-ui, sans-serif !important; cursor: pointer !important;
}
.bf-cbtn:hover { background: #e3f3f7 !important; }
.bf-cbtn[aria-pressed="true"] { background: var(--bf-c-accent) !important; color: #ffffff !important; }
.bf-cbtn:focus-visible { outline: 3px solid var(--bf-c-ring); outline-offset: 2px; }
.bf-cbtn svg { width: 16px; height: 16px; }
.bf-raw-preview { display: block; width: 100%; min-height: 120px; margin-top: 8px; border: 1px solid #cbd3dd; background: #ffffff; }
/* Dark preview: lighter muted text and ring, and a dark placeholder box (all AA on #0f172a to #1e293b) */
.bf-canvas-dark { --bf-c-ring: #22d3ee; --bf-c-muted: #a3b0c2; --bf-c-line: #8a96a8; }
.bf-canvas-dark .bf-raw-box { background: #1e293b; color: #f1f5f9; }
.bf-canvas-dark .bf-raw-code { color: #cbd5e1; }
.bf-canvas-dark .bf-cbtn { border-color: #22d3ee !important; background: #0f172a !important; color: #a5f3fc !important; }
.bf-canvas-dark .bf-cbtn:hover { background: #164e63 !important; color: #ffffff !important; }
.bf-canvas-dark .bf-cbtn[aria-pressed="true"] { background: #22d3ee !important; color: #0f172a !important; }
.bf-canvas-dark .bf-raw-preview { border-color: #475569; }

/* A Markdown column being edited: its text area in place of the content (text 14:1, border and ring 3:1 or more, on white and on #1e293b). */
.bf-md-editing > .bf-col-content { display: none !important; }
.bf-md-input {
	display: block !important; box-sizing: border-box !important; width: 100% !important; min-height: 4.5em; margin: 0 !important; padding: 8px 10px !important; resize: vertical;
	border: 1px solid var(--bf-c-line) !important; border-radius: 6px !important; background: #ffffff !important; color: #1e293b !important; box-shadow: none;
	font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; tab-size: 4; overflow: hidden; field-sizing: content;
}
.bf-md-input:focus { outline: 2px solid transparent; box-shadow: 0 0 0 2px var(--bf-c-ring), 0 0 0 4px #ffffff; }
.bf-canvas-dark .bf-md-input { background: #1e293b !important; color: #f1f5f9 !important; }
.bf-canvas-dark .bf-md-input:focus { box-shadow: 0 0 0 2px var(--bf-c-ring), 0 0 0 4px #0f172a; }

/* Add bar at the end of the canvas: always there, a light dashed line above it once the page has rows. */
.bf-addbar { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; padding: 16px 0; margin-top: 8px; }
.bf-addbar-end { padding: 12px 0 4px; margin-top: 20px; border-top: 1px dashed var(--bf-c-line); }
.bf-drop-target { box-shadow: inset 0 0 0 3px var(--bf-c-ring) !important; }
/* Dictation: words still being recognised, shown in place but never saved */
.bf-dictation { color: var(--bf-c-muted); font-style: italic; border-bottom: 2px dotted var(--bf-c-ring); }
.bf-dictation:empty { display: inline-block; width: 2px; height: 1em; vertical-align: text-bottom; border: 0; background: var(--bf-c-ring); animation: bf-blink 1s steps(1) infinite; }
@keyframes bf-blink { 50% { opacity: 0; } }
/* Read aloud: the word being spoken */
::highlight(bf-reading) { background-color: #fde68a; color: #0f172a; }
/* Find: every match, and the current one in another colour with a ring (not colour alone).
   Both colours are 3:1 against white and black pages, with black text on them at 6.5:1 */
::highlight(bf-find) { background-color: #d97706; color: #000000; }
::highlight(bf-find-current) { background-color: #10a0b8; color: #000000; }
.bf-find-ring { position: absolute !important; z-index: 2147483000; pointer-events: none; box-sizing: border-box; border: 2px solid #000000; border-radius: 3px; box-shadow: 0 0 0 2px #ffffff; scroll-margin-top: calc(var(--bf-cover-top, 0px) + 12px); scroll-margin-bottom: 12px; }
img.bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 2px; }
/* A divider is a thin line: a click selects it, and it gets a ring (also on hover) so it can be seen and found */
[data-bf-content] hr { cursor: pointer; }
[data-bf-content] hr:hover { outline: 2px dotted var(--bf-c-line); outline-offset: 4px; }
[data-bf-content] hr.bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 4px; }
/* An embed is one unit while editing: its player takes no clicks (it is inert too), a click selects it */
[data-bf-embed] { cursor: default; background-color: #e2e8f0; }
.bf-canvas-dark [data-bf-embed] { background-color: #1e293b; }
[data-bf-embed] iframe, iframe[data-bf-embed] { pointer-events: none !important; }
[data-bf-embed].bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 2px; }
/* "Go to" from the checker: a ring around the element, dark and light so it shows on any background. */
.bf-flash { position: absolute !important; z-index: 2147483000; pointer-events: none; box-sizing: border-box; border: 3px solid #b45309; border-radius: 4px; box-shadow: 0 0 0 2px #fff, inset 0 0 0 2px #fff; animation: bf-flash 2.5s ease-out forwards; }
.bf-drop-line { position: absolute !important; z-index: 2147483000; height: 6px; pointer-events: none; border-radius: 3px; background: #0e7490; box-shadow: 0 0 0 2px #fff; }
/* End caps, so the landing spot reads as a marker, not a border */
.bf-drop-line::before, .bf-drop-line::after {
	content: ''; position: absolute; top: -5px; width: 16px; height: 16px; box-sizing: border-box; border-radius: 50%;
	background: #0e7490; box-shadow: 0 0 0 2px #fff;
}
.bf-drop-line::before { left: -8px; }
.bf-drop-line::after { right: -8px; }
.bf-drop-line.bf-drop-line-v::before, .bf-drop-line.bf-drop-line-v::after { left: -5px; right: auto; }
.bf-drop-line.bf-drop-line-v::before { top: -8px; }
.bf-drop-line.bf-drop-line-v::after { top: auto; bottom: -8px; }
/* Tables: each cell's edge shows while editing (the site may draw none), inside the cell so
   the layout stays the site's; an empty cell keeps a line's height to click in. Never saved. */
.bf-col-content td, .bf-col-content th, .bf-col-content caption { outline: 1px dashed var(--bf-c-line); outline-offset: -1px; }
.bf-col-content td, .bf-col-content th { min-width: 2em; }
.bf-col-content td:empty, .bf-col-content th:empty { height: 1.6em; }
@keyframes bf-flash { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }

/* The high contrast skin (the editor's skin option, a class on the canvas root): black and white,
   always two-tone (a line with a halo of the other colour) so it shows on any background, 2px lines,
   handles at full strength and 3px focus rings 2px clear of the control. The halo is black and the
   line white in a dark preview. Not in forced colours, which has its own rules below. */
@media (forced-colors: none) {
.bf-skin-contrast { --bf-c-accent: #000000; --bf-c-accent-ink: #ffffff; --bf-c-ring: #000000; --bf-c-muted: #000000; --bf-c-line: #000000; --bf-c-halo: #ffffff; }
.bf-canvas-dark .bf-skin-contrast { --bf-c-accent: #ffffff; --bf-c-accent-ink: #000000; --bf-c-ring: #ffffff; --bf-c-muted: #ffffff; --bf-c-line: #ffffff; --bf-c-halo: #000000; }
.bf-skin-contrast [data-bf-row]:hover, .bf-skin-contrast [data-bf-row].bf-active, .bf-skin-contrast [data-bf-row]:focus-within { outline: 2px solid var(--bf-c-line); outline-offset: 2px; box-shadow: 0 0 0 6px var(--bf-c-halo); }
.bf-skin-contrast [data-bf-col]:hover, .bf-skin-contrast [data-bf-col].bf-active { outline: 2px solid var(--bf-c-line); outline-offset: -2px; box-shadow: inset 0 0 0 4px var(--bf-c-halo); }
.bf-skin-contrast [data-bf-col]:hover > .bf-col-content, .bf-skin-contrast [data-bf-col] > .bf-col-content.bf-is-empty,
.bf-skin-contrast [data-bf-col] > .bf-col-content.bf-is-spacer, .bf-skin-contrast [data-bf-col] > .bf-col-content.bf-is-thin { outline: 2px dashed var(--bf-c-line); outline-offset: -2px; }
.bf-skin-contrast [data-bf-col] > .bf-col-content:focus { outline-color: transparent; box-shadow: 0 0 0 2px var(--bf-c-halo), 0 0 0 5px var(--bf-c-ring), 0 0 0 7px var(--bf-c-halo); }
.bf-skin-contrast .bf-handle, .bf-skin-contrast .bf-handle:hover { background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important; box-shadow: 0 0 0 2px var(--bf-c-halo), 0 0 0 4px var(--bf-c-line) !important; }
.bf-skin-contrast .bf-col-handle, .bf-skin-contrast .bf-gap-add { background: var(--bf-c-halo) !important; color: var(--bf-c-line) !important; box-shadow: 0 0 0 2px var(--bf-c-line), 0 0 0 4px var(--bf-c-halo) !important; }
.bf-skin-contrast .bf-col-handle:hover, .bf-skin-contrast [data-bf-row].bf-active > .bf-gap-add:hover, .bf-skin-contrast .bf-gap-add:focus, .bf-skin-contrast .bf-gap-add[aria-expanded="true"] { background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important; }
.bf-skin-contrast [data-bf-row]:hover > .bf-row-handle, .bf-skin-contrast [data-bf-row].bf-active > .bf-gap-add { opacity: 1; }
.bf-skin-contrast .bf-handle:focus-visible, .bf-skin-contrast .bf-gap-add:focus-visible, .bf-skin-contrast .bf-cbtn:focus-visible { outline: 3px solid var(--bf-c-ring) !important; outline-offset: 2px !important; box-shadow: 0 0 0 2px var(--bf-c-halo), 0 0 0 7px var(--bf-c-halo) !important; }
.bf-skin-contrast .bf-raw-box { border: 2px solid var(--bf-c-line); background: var(--bf-c-halo); color: var(--bf-c-line); }
.bf-skin-contrast .bf-raw-code { color: var(--bf-c-line); }
.bf-skin-contrast .bf-md-input { border: 2px solid var(--bf-c-line) !important; }
.bf-skin-contrast .bf-cbtn { border: 2px solid var(--bf-c-line) !important; background: var(--bf-c-halo) !important; color: var(--bf-c-line) !important; }
.bf-skin-contrast .bf-cbtn:hover { box-shadow: inset 0 0 0 1px var(--bf-c-line) !important; }
.bf-skin-contrast .bf-cbtn[aria-pressed="true"] { background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important; }
.bf-skin-contrast .bf-addbar-end { border-top: 2px dashed var(--bf-c-line); }
.bf-skin-contrast .bf-dragged { outline: 2px dashed var(--bf-c-ring) !important; box-shadow: 0 0 0 6px var(--bf-c-halo) !important; }
.bf-skin-contrast .bf-drop-target { box-shadow: inset 0 0 0 3px var(--bf-c-ring), inset 0 0 0 5px var(--bf-c-halo) !important; }
.bf-skin-contrast img.bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 2px; box-shadow: 0 0 0 2px var(--bf-c-halo), 0 0 0 7px var(--bf-c-halo); }
.bf-skin-contrast .bf-dictation { border-bottom-color: var(--bf-c-ring); }
}

/* The glass skin (a bf-skin-glass class on the canvas root): handles and "+" buttons are frosted
   chips with a bright rim, an accent chip when pointed at, focused or open; the resize grip a glass
   pill; softer, solid outlines with a glow on the active row; rounded placeholders. The chips sit
   over any site content, so each is two-tone: a light chip with a dark icon and a faint dark outer
   ring in a light preview (the chip shows on black, the ring on white), the reverse in a dark one.
   The icon is 3:1 or more on the chip, and chip text 4.5:1, blended over white and over black; the
   accent is 3:1 or more on white and on black, its ink 4.5:1. Solid chips with less transparency
   or no blur; not in forced colours, which has its own rules below. */
@media (forced-colors: none) {
.bf-skin-glass {
	--bf-c-accent: #2f6bd3; --bf-c-accent-ink: #ffffff; --bf-c-ring: #2f6bd3; --bf-c-muted: #334155;
	--bf-g-chip: rgb(255 255 255 / 0.72); --bf-g-ink: #0b3a75; --bf-g-rim: rgb(255 255 255 / 0.95); --bf-g-ring: rgb(15 23 42 / 0.55);
	--bf-g-glow: rgb(47 107 211 / 0.22); --bf-g-filter: blur(10px) saturate(1.8);
	--bf-g-raw: rgb(248 250 252 / 0.75); --bf-g-raw-ink: #0f172a; --bf-g-raw-code: #334155;
	--bf-g-pending: rgb(255 255 255 / 0.7);
}
.bf-canvas-dark .bf-skin-glass {
	--bf-c-muted: #b4c0d0;
	--bf-g-chip: rgb(15 23 42 / 0.66); --bf-g-ink: #e6f0ff; --bf-g-rim: rgb(255 255 255 / 0.35); --bf-g-ring: rgb(255 255 255 / 0.6);
	--bf-g-raw: rgb(30 41 59 / 0.8); --bf-g-raw-ink: #f1f5f9; --bf-g-raw-code: #cbd5e1;
	--bf-g-pending: rgb(15 23 42 / 0.8);
}
.bf-skin-glass [data-bf-row]:hover, .bf-skin-glass [data-bf-col]:hover, .bf-skin-glass [data-bf-col].bf-active, .bf-skin-glass [data-bf-col]:hover > .bf-col-content { outline-style: solid; }
.bf-skin-glass [data-bf-row].bf-active, .bf-skin-glass [data-bf-row]:focus-within { outline: 2px solid var(--bf-c-ring); outline-offset: 3px; box-shadow: 0 0 0 8px var(--bf-g-glow); }
.bf-skin-glass [data-bf-col] > .bf-col-content { border-radius: 10px; }
.bf-skin-glass [data-bf-col] > .bf-col-content:focus { box-shadow: 0 0 0 2px var(--bf-c-ring), 0 0 0 6px var(--bf-g-glow); }
.bf-skin-glass .bf-handle, .bf-skin-glass .bf-col-handle, .bf-skin-glass .bf-gap-add {
	background: var(--bf-g-chip) !important; color: var(--bf-g-ink) !important;
	box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 0 0 1px var(--bf-g-ring), 0 4px 12px -4px rgb(15 23 42 / 0.45) !important;
	-webkit-backdrop-filter: var(--bf-g-filter); backdrop-filter: var(--bf-g-filter);
	transition: background-color 0.15s ease, color 0.15s ease;
}
.bf-skin-glass .bf-handle { border-radius: 10px !important; }
.bf-skin-glass .bf-gap-add { border-radius: 50% !important; }
.bf-skin-glass .bf-handle:hover, .bf-skin-glass .bf-handle:focus, .bf-skin-glass .bf-handle[aria-expanded="true"],
.bf-skin-glass [data-bf-row].bf-active > .bf-gap-add:hover, .bf-skin-glass .bf-gap-add:focus, .bf-skin-glass .bf-gap-add[aria-expanded="true"] {
	background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important;
	box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.4), 0 0 0 1px var(--bf-g-rim), 0 6px 14px -6px var(--bf-c-accent) !important;
}
.bf-skin-glass .bf-handle:focus-visible, .bf-skin-glass .bf-gap-add:focus-visible, .bf-skin-glass .bf-cbtn:focus-visible { outline: 3px solid var(--bf-c-ring) !important; outline-offset: 2px !important; }
.bf-skin-glass .bf-col-grip::after {
	left: 8px; width: 8px; border-radius: 999px; background: var(--bf-g-chip);
	box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 0 0 1px var(--bf-g-ring);
	-webkit-backdrop-filter: var(--bf-g-filter); backdrop-filter: var(--bf-g-filter);
}
.bf-skin-glass .bf-col-grip:hover::after, html.bf-resizing .bf-skin-glass .bf-col-grip::after { left: 7px; width: 10px; background: var(--bf-c-accent); box-shadow: 0 0 0 1px var(--bf-g-rim); }
.bf-skin-glass .bf-raw-box {
	border: 1px solid var(--bf-g-ring); border-radius: 18px; background: var(--bf-g-raw); color: var(--bf-g-raw-ink);
	box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 10px 24px -12px rgb(15 23 42 / 0.35);
	-webkit-backdrop-filter: var(--bf-g-filter); backdrop-filter: var(--bf-g-filter);
}
.bf-skin-glass .bf-raw-code { color: var(--bf-g-raw-code); }
.bf-skin-glass .bf-cbtn {
	border: 0 !important; border-radius: 999px !important; background: var(--bf-g-chip) !important; color: var(--bf-g-ink) !important;
	box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 0 0 1px var(--bf-g-ring) !important;
	-webkit-backdrop-filter: var(--bf-g-filter); backdrop-filter: var(--bf-g-filter);
}
.bf-skin-glass .bf-cbtn:hover, .bf-skin-glass .bf-cbtn[aria-pressed="true"] { background: var(--bf-c-accent) !important; color: var(--bf-c-accent-ink) !important; }
.bf-skin-glass .bf-raw-preview { border-radius: 12px; }
.bf-skin-glass .bf-addbar-end { border-top-style: solid; }
.bf-skin-glass .bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty {
	border-radius: 999px; background: var(--bf-g-pending); box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 0 0 1px var(--bf-g-ring);
	-webkit-backdrop-filter: var(--bf-g-filter); backdrop-filter: var(--bf-g-filter);
}
.bf-skin-glass .bf-pending-row > [data-bf-col] > .bf-col-content.bf-is-empty:focus { box-shadow: inset 0 1px 0 var(--bf-g-rim), 0 0 0 2px var(--bf-c-ring), 0 0 0 6px var(--bf-g-glow); }
.bf-skin-glass img.bf-selected, .bf-skin-glass [data-bf-embed].bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 3px; box-shadow: 0 0 0 10px var(--bf-g-glow); }
.bf-skin-glass [data-bf-content] hr.bf-selected { outline: 3px solid var(--bf-c-ring); outline-offset: 5px; box-shadow: 0 0 0 12px var(--bf-g-glow); }
.bf-skin-glass [data-bf-content] hr:hover { outline-style: solid; }
.bf-skin-glass .bf-drop-target { box-shadow: inset 0 0 0 3px var(--bf-c-ring), inset 0 0 0 8px var(--bf-g-glow) !important; }
}
/* Less transparency, or no blur: the chips and placeholders are solid */
@media (forced-colors: none) and (prefers-reduced-transparency: reduce) {
	.bf-skin-glass { --bf-g-chip: #ffffff; --bf-g-raw: #f8fafc; --bf-g-pending: #ffffff; --bf-g-filter: none; }
	.bf-canvas-dark .bf-skin-glass { --bf-g-chip: #0f172a; --bf-g-raw: #1e293b; --bf-g-pending: #0f172a; }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
	.bf-skin-glass { --bf-g-chip: #ffffff; --bf-g-raw: #f8fafc; --bf-g-pending: #ffffff; --bf-g-filter: none; }
	.bf-canvas-dark .bf-skin-glass { --bf-g-chip: #0f172a; --bf-g-raw: #1e293b; --bf-g-pending: #0f172a; }
}

@media (forced-colors: active) {
	/* !important: the base rules above use it against site CSS */
	.bf-handle, .bf-cbtn, .bf-gap-add { forced-color-adjust: none; background: ButtonFace !important; color: ButtonText !important; border: 1px solid ButtonText !important; box-shadow: none !important; }
	/* Handles and "+" show as above (active row, faint row handle on hover) */
	.bf-cbtn { opacity: 1; }
	.bf-handle:hover, .bf-col-handle:hover, .bf-cbtn:hover, .bf-gap-add:hover { background: ButtonFace !important; color: Highlight !important; border-color: Highlight !important; }
	.bf-handle:focus-visible, .bf-cbtn:focus-visible, .bf-gap-add:focus-visible { outline: 3px solid Highlight !important; outline-offset: 2px !important; box-shadow: none !important; }
	[data-bf-col] > .bf-col-content:focus { outline: 3px solid Highlight; box-shadow: none; }
	.bf-cbtn[aria-pressed="true"] { background: Highlight !important; color: HighlightText !important; }
	[data-bf-row]:hover, [data-bf-row].bf-active { outline-color: CanvasText; }
	[data-bf-col] > .bf-col-content.bf-is-empty, [data-bf-col] > .bf-col-content.bf-is-spacer, [data-bf-col] > .bf-col-content.bf-is-thin { outline-color: CanvasText; }
	.bf-col-content td, .bf-col-content th, .bf-col-content caption { outline-color: CanvasText; }
	.bf-raw-box { border-color: CanvasText; }
	.bf-md-input:focus { outline: 3px solid Highlight; box-shadow: none; }
	.bf-flash { forced-color-adjust: none; border-color: Highlight; box-shadow: none; }
	.bf-drop-line, .bf-drop-line::before, .bf-drop-line::after { forced-color-adjust: none; background: Highlight; box-shadow: none; }
	.bf-drag-chip { forced-color-adjust: none; background: Canvas; color: CanvasText; border: 2px solid Highlight; box-shadow: none; }
	.bf-dragged { outline-color: Highlight !important; }
	img.bf-selected, [data-bf-embed].bf-selected { outline-color: Highlight; }
	.bf-col-grip::after { forced-color-adjust: none; background: Highlight; box-shadow: none; }
	.bf-size-label { forced-color-adjust: none; background: Canvas; color: CanvasText; border: 1px solid CanvasText; box-shadow: none; }
	::highlight(bf-reading) { background-color: Highlight; color: HighlightText; }
	::highlight(bf-find) { background-color: Mark; color: MarkText; }
	::highlight(bf-find-current) { background-color: Highlight; color: HighlightText; }
	.bf-find-ring { forced-color-adjust: none; border-color: CanvasText; box-shadow: 0 0 0 2px Canvas; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; } .bf-flash, .bf-dictation { animation: none; } .bf-skin-glass .bf-handle, .bf-skin-glass .bf-gap-add { transition: none; } }
`;
